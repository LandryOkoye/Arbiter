import { Injectable, Logger, Module, Global } from "@nestjs/common";
import {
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

  get networkPassphrase() {
    return process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015";
  }

  private getServer() {
    return new rpc.Server(this.rpcUrl, { allowHttp: this.rpcUrl.startsWith("http://") });
  }

  private toMuxedScVal(address: string): xdr.ScVal {
    // CAP-84: Soroban MuxedAddress accepts G..., M..., C..., and W... strkeys.
    // SDK v17 Address.fromString handles G/C; for M/W pass through Address.fromString where supported.
    return Address.fromString(address).toScVal();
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

    // Extract underlying G... account if a classic muxed M... was passed as tx source.
    const txSource = params.sourceAddress.startsWith("M")
      ? MuxedAccount.fromAddress(params.sourceAddress, "0").baseAccount().accountId()
      : params.sourceAddress;

    const server = this.getServer();
    const account = await server.getAccount(txSource);
    const contract = new Contract(params.contractId);

    const tx = new TransactionBuilder(account, {
      fee: "10000",
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(contract.call(params.method, ...params.args))
      .setTimeout(300)
      .build();

    const prepared = await server.prepareTransaction(tx);
    return {
      unsignedXdr: prepared.toXDR(),
      simulated: true,
    };
  }

  async readVaultBalances(ownerAddress: string): Promise<{
    liquidUsdc7d: string;
    parkedYieldUsdc7d: string;
  }> {
    const vaultId = process.env.SOROBAN_TREASURY_VAULT_ID;
    const yieldId = process.env.SOROBAN_YIELD_ADAPTER_ID;
    if (!vaultId || !ownerAddress.startsWith("G")) {
      return { liquidUsdc7d: "0", parkedYieldUsdc7d: "0" };
    }

    const server = this.getServer();
    let liquid = "0";
    let parked = "0";

    try {
      const account = await server.getAccount(ownerAddress);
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
        const account = await server.getAccount(ownerAddress);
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
    }

    return { liquidUsdc7d: liquid, parkedYieldUsdc7d: parked };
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
    complianceMode: "PERMISSIONLESS" | "PERMISSIONED";
    paused: boolean;
  }) {
    const contractId = process.env.SOROBAN_POLICY_PASSPORT_ID ?? "";
    // Build Soroban PolicyConfig struct directly as sorted scvMap for exact Protocol 30 ABI fidelity.
    const strVec = (items: string[]) =>
      xdr.ScVal.scvVec(items.map((s) => nativeToScVal(s, { type: "string" })));
    const entry = (k: string, val: xdr.ScVal) =>
      new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val });

    const complianceVal = xdr.ScVal.scvU32(params.complianceMode === "PERMISSIONED" ? 1 : 0);
    const configVal = xdr.ScVal.scvMap(
      [
        entry("approved_chains", strVec(params.approvedChains)),
        entry("approved_issuers", strVec(params.approvedIssuers)),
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
      ],
    );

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

  async submitSignedXdr(signedXdr: string) {
    const server = this.getServer();
    const tx = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
    const sendRes = await server.sendTransaction(tx);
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
