import { ArbiterDestRouterAbi } from "@arbiter/contracts-bindings";
import type { SagaState } from "@arbiter/types";
import {
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  padHex,
  parseAbi,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const MESSAGE_TRANSMITTER_V2_ABI = parseAbi([
  "function receiveMessage(bytes message, bytes attestation) external returns (bool success)",
]);

function hexToBytes32(hex: string): Buffer {
  const clean = hex.replace(/^0x/, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error(`Expected 32-byte hex string, got "${hex}"`);
  }
  return Buffer.from(clean, "hex");
}

function evmAddressToBytes32(addr: string): Buffer {
  return Buffer.from(padHex(addr as Hex, { size: 32 }).slice(2), "hex");
}

export interface SorobanExecutorConfig {
  rpcUrl: string;
  networkPassphrase: string;
  agentSecret: string;
  escrowContractId: string;
  cctpTokenMessengerId: string;
  usdcSacId: string;
  confirmationAttempts?: number;
  confirmationPollMs?: number;
}

export interface SorobanConfirmationOptions {
  attempts?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface OnChainIntent {
  state: SagaState;
  fillDeadlineSec: number;
  refundDeadlineSec: number;
}

const ON_CHAIN_SAGA_STATES: Record<number, SagaState> = {
  0: "INTENT_CREATED",
  1: "AUCTION_OPEN",
  2: "LEG_DISPATCHED",
  3: "SETTLED",
  4: "TIMED_OUT",
  5: "REFUNDED",
};

function decodeOnChainSagaState(value: unknown): SagaState {
  if (typeof value === "number" || typeof value === "bigint") {
    const state = ON_CHAIN_SAGA_STATES[Number(value)];
    if (state) return state;
  }
  if (
    typeof value === "string" &&
    (Object.values(ON_CHAIN_SAGA_STATES) as string[]).includes(value)
  ) {
    return value as SagaState;
  }
  throw new Error(`Unexpected on-chain intent state: ${String(value)}`);
}

function decodeOnChainDeadlineSec(value: unknown, field: string): number {
  let seconds: number;
  if (typeof value === "bigint" || typeof value === "number") {
    seconds = Number(value);
  } else if (typeof value === "string" && value.trim() !== "") {
    seconds = Number(value);
  } else {
    throw new Error(`Unexpected on-chain intent ${field}: ${String(value)}`);
  }
  if (!Number.isSafeInteger(seconds) || seconds < 0) {
    throw new Error(`Invalid on-chain intent ${field}: ${String(value)}`);
  }
  return seconds;
}

export async function waitForSorobanConfirmation(
  server: Pick<rpc.Server, "getTransaction">,
  hash: string,
  opts: SorobanConfirmationOptions = {},
): Promise<void> {
  const attempts = opts.attempts ?? 20;
  const intervalMs = opts.intervalMs ?? 1500;
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  for (let i = 0; i < attempts; i++) {
    await sleep(intervalMs);
    const res = await server.getTransaction(hash);
    if (res.status === "SUCCESS") return;
    if (res.status === "FAILED") {
      throw new Error(`Soroban transaction reverted (tx=${hash})`);
    }
  }

  throw new Error(`Soroban transaction was not confirmed after ${attempts} polls (tx=${hash})`);
}

/**
 * Live Protocol 30 Soroban signer/executor for Gear A/B saga transitions,
 * Circle CCTP domain-27 burns, and permissionless timeout/refund invocations.
 */
export class LiveSorobanExecutor {
  private readonly server: rpc.Server;
  private readonly signer: Keypair;

  constructor(private readonly cfg: SorobanExecutorConfig) {
    this.server = new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
    this.signer = Keypair.fromSecret(cfg.agentSecret);
  }

  get publicKey(): string {
    return this.signer.publicKey();
  }

  private async invoke(contractId: string, method: string, args: xdr.ScVal[]): Promise<string> {
    const account = await this.server.getAccount(this.signer.publicKey());
    const tx = new TransactionBuilder(account, {
      fee: "10000",
      networkPassphrase: this.cfg.networkPassphrase,
    })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(180)
      .build();

    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(this.signer);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") {
      throw new Error(`Soroban ${method} failed: ${sent.errorResult?.toXDR("base64") ?? "unknown"}`);
    }

    try {
      await waitForSorobanConfirmation(this.server, sent.hash, {
        attempts: this.cfg.confirmationAttempts,
        intervalMs: this.cfg.confirmationPollMs,
      });
    } catch (err) {
      throw new Error(`Soroban ${method} failed: ${(err as Error).message}`);
    }
    return sent.hash;
  }

  openAuction(intentIdHex: string) {
    return this.invoke(this.cfg.escrowContractId, "open_auction", [
      xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
    ]);
  }

  dispatchDirectRoute(intentIdHex: string) {
    return this.invoke(this.cfg.escrowContractId, "dispatch_direct_route", [
      xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
    ]);
  }

  async getIntent(intentIdHex: string): Promise<OnChainIntent | null> {
    try {
      const account = await this.server.getAccount(this.signer.publicKey());
      const tx = new TransactionBuilder(account, {
        fee: "100",
        networkPassphrase: this.cfg.networkPassphrase,
      })
        .addOperation(
          new Contract(this.cfg.escrowContractId).call(
            "get_intent",
            xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
          ),
        )
        .setTimeout(30)
        .build();
      const sim = await this.server.simulateTransaction(tx);
      if (!rpc.Api.isSimulationSuccess(sim)) {
        throw new Error("simulation failed");
      }
      if (!sim.result?.retval) return null;
      const native = scValToNative(sim.result.retval);
      if (native === null || native === undefined) return null;
      const raw = native as {
        state?: unknown;
        fill_deadline_sec?: unknown;
        refund_deadline_sec?: unknown;
      };
      return {
        state: decodeOnChainSagaState(raw.state),
        fillDeadlineSec: decodeOnChainDeadlineSec(raw.fill_deadline_sec, "fill_deadline_sec"),
        refundDeadlineSec: decodeOnChainDeadlineSec(
          raw.refund_deadline_sec,
          "refund_deadline_sec",
        ),
      };
    } catch (err) {
      throw new Error(`Soroban get_intent failed: ${(err as Error).message}`);
    }
  }

  timeoutIntent(intentIdHex: string) {
    return this.invoke(this.cfg.escrowContractId, "timeout_intent", [
      xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
    ]);
  }

  refundIntent(intentIdHex: string) {
    return this.invoke(this.cfg.escrowContractId, "refund_intent", [
      xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
    ]);
  }

  settleIntent(payloadHex: string) {
    const clean = payloadHex.replace(/^0x/, "");
    if (clean.length !== 488 || !/^[0-9a-fA-F]+$/.test(clean)) {
      throw new Error("settleIntent expects a 244-byte canonical FillProof payload");
    }
    return this.invoke(this.cfg.escrowContractId, "settle_intent", [
      xdr.ScVal.scvBytes(Buffer.from(clean, "hex")),
    ]);
  }

  /**
   * Matches live Circle CCTP V2 Stellar Testnet `TokenMessengerMinter::deposit_for_burn`.
   */
  depositForBurnCctp(params: {
    amount7d: bigint;
    destinationDomain: number; // Base Sepolia = 6
    mintRecipientEvm: string;
    maxFee7d?: bigint;
    minFinalityThreshold?: number;
  }) {
    const recipientBytes32 = evmAddressToBytes32(params.mintRecipientEvm);
    const zeroBytes32 = Buffer.alloc(32, 0);
    return this.invoke(this.cfg.cctpTokenMessengerId, "deposit_for_burn", [
      Address.fromString(this.signer.publicKey()).toScVal(),
      nativeToScVal(params.amount7d, { type: "i128" }),
      nativeToScVal(params.destinationDomain, { type: "u32" }),
      xdr.ScVal.scvBytes(recipientBytes32),
      Address.fromString(this.cfg.usdcSacId).toScVal(),
      xdr.ScVal.scvBytes(zeroBytes32),
      nativeToScVal(params.maxFee7d ?? 0n, { type: "i128" }),
      nativeToScVal(params.minFinalityThreshold ?? 2000, { type: "u32" }),
    ]);
  }
}

export function normalizeEvmPrivateKey(raw: string): Hex {
  const trimmed = raw.trim();
  const clean = trimmed.startsWith("0x") || trimmed.startsWith("0X") ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error("Invalid EVM private key: expected 32-byte hex string (with or without 0x prefix)");
  }
  return `0x${clean}` as Hex;
}

export interface EvmExecutorConfig {
  rpcUrl: string;
  privateKey: string;
  messageTransmitterV2: Hex;
  destRouter?: Hex;
}

/**
 * Live Base Sepolia wallet executor for Circle CCTP V2 minting and `ArbiterDestRouter` swaps.
 */
export class LiveBaseSepoliaExecutor {
  private readonly account;
  private readonly publicClient;
  private readonly walletClient;

  constructor(private readonly cfg: EvmExecutorConfig) {
    this.account = privateKeyToAccount(normalizeEvmPrivateKey(cfg.privateKey));
    this.publicClient = createPublicClient({ chain: baseSepolia, transport: http(cfg.rpcUrl) });
    this.walletClient = createWalletClient({
      account: this.account,
      chain: baseSepolia,
      transport: http(cfg.rpcUrl),
    });
  }

  get address(): Hex {
    return this.account.address;
  }

  async receiveCctpMessage(message: Hex, attestation: Hex): Promise<Hex> {
    const hash = await this.walletClient.writeContract({
      address: this.cfg.messageTransmitterV2,
      abi: MESSAGE_TRANSMITTER_V2_ABI,
      functionName: "receiveMessage",
      args: [message, attestation],
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }

  async executeSwapAndProve(params: {
    intentId: Hex;
    tokenIn: Hex;
    amountIn6d: bigint;
    tokenOut: Hex;
    minOutRaw: bigint;
    recipient: Hex;
    venueAdapter: Hex;
    swapData?: Hex;
    deadlineSec: bigint;
    nativeGasValueWei?: bigint;
  }): Promise<Hex> {
    if (!this.cfg.destRouter) {
      throw new Error("EVM_ARB_DEST_ROUTER_ADDRESS not configured in .env");
    }
    const hash = await this.walletClient.writeContract({
      address: this.cfg.destRouter,
      abi: ArbiterDestRouterAbi,
      functionName: "executeSwapAndProve",
      args: [
        {
          intentId: params.intentId,
          tokenIn: params.tokenIn,
          amountIn6d: params.amountIn6d,
          tokenOut: params.tokenOut,
          minOutRaw: params.minOutRaw,
          recipient: params.recipient,
          venueAdapter: params.venueAdapter,
          swapData: params.swapData ?? "0x",
          deadlineSec: params.deadlineSec,
        },
      ],
      value: params.nativeGasValueWei ?? 0n,
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
  }
}
