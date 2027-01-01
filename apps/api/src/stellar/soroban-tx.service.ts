import { BadRequestException, Global, Injectable, Logger, Module } from "@nestjs/common";
import type { AssetProvenance, SagaState, SignedNavSnapshot } from "@arbiter/types";
import { describeSimulationError } from "./simulation-error";
import {
  Account,
  Address,
  Contract,
  MuxedAccount,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const ON_CHAIN_SAGA_STATES: Record<number, SagaState> = {
  0: "INTENT_CREATED",
  1: "AUCTION_OPEN",
  2: "LEG_DISPATCHED",
  3: "SETTLED",
  4: "TIMED_OUT",
  5: "REFUNDED",
};

const PROVENANCE_TO_CODE: Record<AssetProvenance, number> = {
  CANONICAL: 0,
  WRAPPED: 1,
  UNVERIFIED: 2,
};

function hexToFixedBytes(hex: string, byteLength: number, label: string): Buffer {
  const clean = hex.trim().replace(/^0x/i, "");
  if (clean.length !== byteLength * 2 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error(`${label} must be a ${byteLength}-byte hex string`);
  }
  return Buffer.from(clean, "hex");
}

function decodeSagaState(value: unknown): SagaState {
  if (typeof value === "number" || typeof value === "bigint") {
    const mapped = ON_CHAIN_SAGA_STATES[Number(value)];
    if (mapped) return mapped;
  }
  if (typeof value === "string" && (Object.values(ON_CHAIN_SAGA_STATES) as string[]).includes(value)) {
    return value as SagaState;
  }
  throw new Error(`Unexpected on-chain SagaState: ${String(value)}`);
}

function decodeSec(value: unknown, field: string): number {
  const n = typeof value === "bigint" || typeof value === "number" ? Number(value) : Number(String(value ?? ""));
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`Invalid on-chain ${field}: ${String(value)}`);
  }
  return n;
}

export interface OnChainIntentSnapshot {
  owner: string;
  state: SagaState;
  amountIn7d: string;
  minOutRaw: string;
  destToken: string;
  destTokenDecimals: number;
  auctionDeadlineSec: number;
  fillDeadlineSec: number;
  refundDeadlineSec: number;
}

export interface BuildCreateIntentTxParams {
  intentId: string;
  ownerAddress: string;
  callerAddress: string;
  destChain: string;
  destRecipientBytes32: string;
  assetId: string;
  venue: string;
  issuer: string;
  assetProvenance: AssetProvenance;
  amountIn7d: string;
  minOutRaw: string;
  maxSlippageBps: number;
  routeHash: string;
  auctionDurationSec: number;
  ttlSec: number;
  nav: SignedNavSnapshot;
}

/**
 * Builds real simulated unsigned Soroban XDR transactions (Protocol 30 / CAP-84 aware)
 * and reads live contract state over Soroban RPC.
 */
@Injectable()
export class SorobanTxService {
  private readonly logger = new Logger(SorobanTxService.name);

  get rpcUrl() {
    return process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
  }

  get horizonUrl() {
    return (process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org").replace(
      /\/+$/,
      "",
    );
  }

  get networkPassphrase() {
    return process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015";
  }

  private getServer() {
    return new rpc.Server(this.rpcUrl, { allowHttp: this.rpcUrl.startsWith("http://") });
  }

  /**
   * Loads account sequence from Soroban RPC with brief retry and Horizon fallback
   * to tolerate intermittent Soroban RPC "Account not found" lag on funded accounts.
   */
  async loadAccountWithFallback(
    address: string,
    server: Pick<rpc.Server, "getAccount"> = this.getServer(),
    fetchImpl: typeof fetch = fetch,
  ): Promise<Account> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await server.getAccount(address);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (!/account not found|fetch failed|timeout|503|502|429/i.test(msg)) {
          throw err;
        }
        if (attempt === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 350));
        }
      }
    }

    try {
      const res = await fetchImpl(`${this.horizonUrl}/accounts/${address}`, {
        headers: { Accept: "application/json" },
      });
      if (res.status === 404) {
        throw new BadRequestException(
          `Stellar account ${address} was not found on ${this.horizonUrl}. Switch Freighter to Testnet or fund this account via Friendbot.`,
        );
      }
      if (res.ok) {
        const body = (await res.json()) as { sequence?: string };
        if (body.sequence) {
          this.logger.warn(
            `Soroban RPC getAccount flaked for ${address}; recovered sequence from Horizon`,
          );
          return new Account(address, body.sequence);
        }
      }
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
    }

    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    throw new BadRequestException(`Failed to load Stellar account ${address}: ${msg}`);
  }

  private toMuxedScVal(address: string): xdr.ScVal {
    // CAP-84: Soroban MuxedAddress accepts G..., M..., C..., and W... strkeys.
    return Address.fromString(address).toScVal();
  }

  private toTxSource(address: string): string {
    return address.startsWith("M")
      ? MuxedAccount.fromAddress(address, "0").baseAccount().accountId()
      : address;
  }

  async prepareContractCall(params: {
    sourceAddress: string;
    contractId: string;
    method: string;
    args: xdr.ScVal[];
  }): Promise<{ unsignedXdr: string; simulated: boolean; error?: string }> {
    if (!params.contractId) {
      return {
        unsignedXdr: "",
        simulated: false,
        error: "Target Soroban contract ID is not configured in .env",
      };
    }

    const txSource = this.toTxSource(params.sourceAddress);
    const server = this.getServer();
    const account = await this.loadAccountWithFallback(txSource, server);
    const contract = new Contract(params.contractId);

    const tx = new TransactionBuilder(account, {
      fee: "10000",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(params.method, ...params.args))
      .setTimeout(300)
      .build();

    let prepared: ReturnType<typeof TransactionBuilder.fromXDR>;
    try {
      prepared = await server.prepareTransaction(tx);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      this.logger.warn(
        `Soroban simulation failed for ${params.method} on ${params.contractId}: ${raw}`,
      );
      throw new BadRequestException(describeSimulationError(params.method, raw));
    }
    return {
      unsignedXdr: prepared.toXDR(),
      simulated: true,
    };
  }

  async readVaultBalances(ownerAddress: string): Promise<{
    liquidUsdc7d: string;
    parkedYieldUsdc7d: string;
    yieldExchangeRate12d?: string;
  }> {
    const vaultId = process.env.SOROBAN_TREASURY_VAULT_ID;
    const yieldId = process.env.SOROBAN_YIELD_ADAPTER_ID;
    if (!vaultId || !ownerAddress.startsWith("G")) {
      return { liquidUsdc7d: "0", parkedYieldUsdc7d: "0" };
    }

    const server = this.getServer();
    let liquid = "0";
    let parked = "0";
    let yieldExchangeRate12d: string | undefined;

    try {
      const account = await this.loadAccountWithFallback(ownerAddress, server);
      const tx = new TransactionBuilder(account, {
        fee: "100",
        networkPassphrase: this.networkPassphrase,
      })
        .addOperation(new Contract(vaultId).call("balance", this.toMuxedScVal(ownerAddress)))
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      if (rpc.Api.isSimulationSuccess(sim) && sim.result?.retval) {
        liquid = String(scValToNative(sim.result.retval));
      }
    } catch (err) {
      this.logger.warn(`Failed to read vault balance for ${ownerAddress}: ${(err as Error).message}`);
    }

    if (yieldId) {
      try {
        const account = await this.loadAccountWithFallback(ownerAddress, server);
        const tx = new TransactionBuilder(account, {
          fee: "100",
          networkPassphrase: this.networkPassphrase,
        })
          .addOperation(
            new Contract(yieldId).call("parked_balance", Address.fromString(ownerAddress).toScVal()),
          )
          .setTimeout(30)
          .build();
        const sim = await server.simulateTransaction(tx);
        if (rpc.Api.isSimulationSuccess(sim) && sim.result?.retval) {
          parked = String(scValToNative(sim.result.retval));
        }
      } catch (err) {
        this.logger.warn(`Failed to read yield balance for ${ownerAddress}: ${(err as Error).message}`);
      }

      if (process.env.SOROBAN_BLEND_POOL_ID) {
        try {
          const account = await this.loadAccountWithFallback(ownerAddress, server);
          const tx = new TransactionBuilder(account, {
            fee: "100",
            networkPassphrase: this.networkPassphrase,
          })
            .addOperation(new Contract(yieldId).call("exchange_rate_12d"))
            .setTimeout(30)
            .build();
          const sim = await server.simulateTransaction(tx);
          if (rpc.Api.isSimulationSuccess(sim) && sim.result?.retval) {
            yieldExchangeRate12d = String(scValToNative(sim.result.retval));
          }
        } catch {
          // Optional view present on yield-adapter-blend; omitted on yield-adapter-mock.
        }
      }
    }

    return {
      liquidUsdc7d: liquid,
      parkedYieldUsdc7d: parked,
      ...(yieldExchangeRate12d ? { yieldExchangeRate12d } : {}),
    };
  }

  async readIntentState(
    sourceAddress: string,
    intentIdHex: string,
  ): Promise<OnChainIntentSnapshot | null> {
    const escrowId = process.env.SOROBAN_INTENT_ESCROW_ID ?? "";
    if (!escrowId) {
      throw new Error("SOROBAN_INTENT_ESCROW_ID is not configured in .env");
    }

    const server = this.getServer();
    const account = await this.loadAccountWithFallback(this.toTxSource(sourceAddress), server);
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        new Contract(escrowId).call(
          "get_intent",
          xdr.ScVal.scvBytes(hexToFixedBytes(intentIdHex, 32, "intentId")),
        ),
      )
      .setTimeout(30)
      .build();

    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      throw new Error("Soroban get_intent simulation failed");
    }
    if (!sim.result?.retval) return null;
    const raw = scValToNative(sim.result.retval) as Record<string, unknown> | null | undefined;
    if (!raw) return null;

    const tokenRaw = raw.dest_token;
    const destToken =
      tokenRaw instanceof Uint8Array
        ? `0x${Buffer.from(tokenRaw).toString("hex")}`
        : String(tokenRaw ?? "");

    return {
      owner: String(raw.owner ?? ""),
      state: decodeSagaState(raw.state),
      amountIn7d: String(raw.amount_in_7d ?? "0"),
      minOutRaw: String(raw.min_out_raw ?? "0"),
      destToken,
      destTokenDecimals: Number(raw.dest_token_decimals ?? 0),
      auctionDeadlineSec: decodeSec(raw.auction_deadline_sec, "auction_deadline_sec"),
      fillDeadlineSec: decodeSec(raw.fill_deadline_sec, "fill_deadline_sec"),
      refundDeadlineSec: decodeSec(raw.refund_deadline_sec, "refund_deadline_sec"),
    };
  }

  async waitForTransactionSuccess(
    hash: string,
    opts: { attempts?: number; intervalMs?: number } = {},
  ): Promise<void> {
    const server = this.getServer();
    const attempts = opts.attempts ?? 20;
    const intervalMs = opts.intervalMs ?? 1500;
    for (let i = 0; i < attempts; i++) {
      const res = await server.getTransaction(hash);
      if (res.status === "SUCCESS") return;
      if (res.status === "FAILED") {
        throw new Error(`Soroban transaction reverted (tx=${hash})`);
      }
      if (i + 1 < attempts) {
        await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
      }
    }
    throw new Error(`Soroban transaction not confirmed after ${attempts} polls (tx=${hash})`);
  }

  async buildVaultTx(kind: "deposit" | "withdraw", address: string, amount7d: string) {
    const contractId = process.env.SOROBAN_TREASURY_VAULT_ID ?? "";
    const prepared = await this.prepareContractCall({
      sourceAddress: address,
      contractId,
      method: kind,
      args: [this.toMuxedScVal(address), nativeToScVal(BigInt(amount7d), { type: "i128" })],
    });
    return {
      action: kind,
      contract: "treasury-vault",
      targetContractId: contractId,
      address,
      amount7d,
      networkPassphrase: this.networkPassphrase,
      ...prepared,
    };
  }

  async buildParkYieldTx(address: string, amount7d: string) {
    const contractId = process.env.SOROBAN_TREASURY_VAULT_ID ?? "";
    const prepared = await this.prepareContractCall({
      sourceAddress: address,
      contractId,
      method: "park_idle_yield",
      args: [Address.fromString(address).toScVal(), nativeToScVal(BigInt(amount7d), { type: "i128" })],
    });
    return {
      action: "park_idle_yield",
      contract: "treasury-vault",
      targetContractId: contractId,
      address,
      amount7d,
      networkPassphrase: this.networkPassphrase,
      ...prepared,
    };
  }

  async buildPolicyUpdateTx(params: {
    ownerAddress: string;
    maxExposurePerAsset7d: string;
    maxTradeSize7d: string;
    dailyVolumeCap7d: string;
    maxSlippageBps: number;
    maxPegDriftBps: number;
    maxOracleAgeSec: number;
    hitlThreshold7d: string;
    approvedVenues: string[];
    approvedIssuers: string[];
    approvedChains: string[];
    approvedRecipients?: string[];
    complianceMode: "PERMISSIONLESS" | "PERMISSIONED";
    paused: boolean;
  }) {
    const contractId = process.env.SOROBAN_POLICY_PASSPORT_ID ?? "";
    const strVec = (items: string[]) =>
      xdr.ScVal.scvVec(items.map((s) => nativeToScVal(s, { type: "string" })));
    const recipientVec = (items: string[]) =>
      xdr.ScVal.scvVec(
        items.map((addr) => {
          const clean = addr.trim().replace(/^0x/i, "");
          if (/^[0-9a-fA-F]{40}$/.test(clean)) {
            return xdr.ScVal.scvBytes(Buffer.from(clean.padStart(64, "0"), "hex"));
          }
          return xdr.ScVal.scvBytes(hexToFixedBytes(addr, 32, "approvedRecipients[]"));
        }),
      );
    const entry = (k: string, val: xdr.ScVal) =>
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val });

    const complianceVal = xdr.ScVal.scvU32(params.complianceMode === "PERMISSIONED" ? 1 : 0);
    const configVal = xdr.ScVal.scvMap([
      entry("approved_chains", strVec(params.approvedChains)),
      entry("approved_issuers", strVec(params.approvedIssuers)),
      entry("approved_recipients", recipientVec(params.approvedRecipients ?? [])),
      entry("approved_venues", strVec(params.approvedVenues)),
      entry("compliance_mode", complianceVal),
      entry("daily_volume_cap_7d", nativeToScVal(BigInt(params.dailyVolumeCap7d), { type: "i128" })),
      entry("hitl_threshold_7d", nativeToScVal(BigInt(params.hitlThreshold7d), { type: "i128" })),
      entry(
        "max_exposure_per_asset_7d",
        nativeToScVal(BigInt(params.maxExposurePerAsset7d), { type: "i128" }),
      ),
      entry("max_oracle_age_sec", nativeToScVal(BigInt(params.maxOracleAgeSec), { type: "u64" })),
      entry("max_peg_drift_bps", nativeToScVal(params.maxPegDriftBps, { type: "u32" })),
      entry("max_slippage_bps", nativeToScVal(params.maxSlippageBps, { type: "u32" })),
      entry("max_trade_size_7d", nativeToScVal(BigInt(params.maxTradeSize7d), { type: "i128" })),
      entry("owner", Address.fromString(params.ownerAddress).toScVal()),
      entry("paused", nativeToScVal(params.paused, { type: "bool" })),
      entry("updated_at_sec", nativeToScVal(BigInt(Math.floor(Date.now() / 1000)), { type: "u64" })),
    ]);

    const prepared = await this.prepareContractCall({
      sourceAddress: params.ownerAddress,
      contractId,
      method: "set_policy",
      args: [Address.fromString(params.ownerAddress).toScVal(), configVal],
    });
    return {
      contract: "policy-passport",
      targetContractId: contractId,
      networkPassphrase: this.networkPassphrase,
      ...prepared,
    };
  }

  async buildApproveHitlTx(params: {
    ownerAddress: string;
    intentId: string;
    termsHash: string;
  }) {
    const contractId = process.env.SOROBAN_POLICY_PASSPORT_ID ?? "";
    const prepared = await this.prepareContractCall({
      sourceAddress: params.ownerAddress,
      contractId,
      method: "approve_hitl",
      args: [
        Address.fromString(params.ownerAddress).toScVal(),
        xdr.ScVal.scvBytes(hexToFixedBytes(params.intentId, 32, "intentId")),
        xdr.ScVal.scvBytes(hexToFixedBytes(params.termsHash, 32, "termsHash")),
      ],
    });
    return {
      contract: "policy-passport",
      action: "approve_hitl",
      targetContractId: contractId,
      networkPassphrase: this.networkPassphrase,
      ...prepared,
    };
  }

  buildCreateIntentArgs(params: BuildCreateIntentTxParams): xdr.ScVal {
    const entry = (k: string, val: xdr.ScVal) =>
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val });

    // Keys strictly sorted in ASCII lexicographical order per Soroban ScMap canonical encoding.
    const navVal = xdr.ScVal.scvMap([
      entry("asset_id", nativeToScVal(params.nav.assetId, { type: "string" })),
      entry(
        "observed_at_sec",
        nativeToScVal(BigInt(Math.floor(params.nav.observedAtMs / 1000)), { type: "u64" }),
      ),
      entry("peg_drift_bps", nativeToScVal(params.nav.pegDriftBps, { type: "u32" })),
      entry(
        "reference_price_7d",
        nativeToScVal(BigInt(params.nav.referencePrice7d), { type: "i128" }),
      ),
      entry("signature", xdr.ScVal.scvBytes(hexToFixedBytes(params.nav.signature, 64, "nav.signature"))),
      entry("spot_price_7d", nativeToScVal(BigInt(params.nav.spotPrice7d), { type: "i128" })),
    ]);

    return xdr.ScVal.scvMap([
      entry("amount_in_7d", nativeToScVal(BigInt(params.amountIn7d), { type: "i128" })),
      entry("asset_id", nativeToScVal(params.assetId, { type: "string" })),
      entry("asset_provenance", xdr.ScVal.scvU32(PROVENANCE_TO_CODE[params.assetProvenance])),
      entry("auction_duration_sec", nativeToScVal(BigInt(params.auctionDurationSec), { type: "u64" })),
      entry("caller", Address.fromString(params.callerAddress).toScVal()),
      entry("dest_chain", nativeToScVal(params.destChain, { type: "string" })),
      entry(
        "dest_recipient",
        xdr.ScVal.scvBytes(hexToFixedBytes(params.destRecipientBytes32, 32, "destRecipient")),
      ),
      entry("intent_id", xdr.ScVal.scvBytes(hexToFixedBytes(params.intentId, 32, "intentId"))),
      entry("issuer", nativeToScVal(params.issuer, { type: "string" })),
      entry("max_slippage_bps", nativeToScVal(params.maxSlippageBps, { type: "u32" })),
      entry("min_out_raw", nativeToScVal(BigInt(params.minOutRaw), { type: "i128" })),
      entry("nav", navVal),
      entry("owner", Address.fromString(params.ownerAddress).toScVal()),
      entry("route_hash", xdr.ScVal.scvBytes(hexToFixedBytes(params.routeHash, 32, "routeHash"))),
      entry("ttl_sec", nativeToScVal(BigInt(params.ttlSec), { type: "u64" })),
      entry("venue", nativeToScVal(params.venue, { type: "string" })),
    ]);
  }

  async buildCreateIntentTx(params: BuildCreateIntentTxParams) {
    const contractId = process.env.SOROBAN_INTENT_ESCROW_ID ?? "";
    const prepared = await this.prepareContractCall({
      sourceAddress: params.callerAddress,
      contractId,
      method: "create_intent",
      args: [this.buildCreateIntentArgs(params)],
    });
    return {
      contract: "intent-escrow",
      action: "create_intent",
      targetContractId: contractId,
      intentId: params.intentId,
      networkPassphrase: this.networkPassphrase,
      ...prepared,
    };
  }

  async submitSignedXdr(signedXdr: string, waitForConfirmation = false) {
    const server = this.getServer();
    const tx = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
    const sendRes = await server.sendTransaction(tx);
    if (waitForConfirmation && sendRes.status !== "ERROR") {
      await this.waitForTransactionSuccess(sendRes.hash);
      return {
        hash: sendRes.hash,
        status: "SUCCESS",
        errorResult: null,
      };
    }
    return {
      hash: sendRes.hash,
      status: sendRes.status,
      errorResult: sendRes.errorResult?.toXDR("base64") ?? null,
    };
  }
}

export { Operation };

@Global()
@Module({
  providers: [SorobanTxService],
  exports: [SorobanTxService],
})
export class SorobanTxModule {}
