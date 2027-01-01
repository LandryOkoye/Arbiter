import {
  ArbiterDestRouterAbi,
  AxelarGmpBridgeAdapterAbi,
  MockERC20Abi,
  SolverSettlementRouterAbi,
} from "@arbiter/contracts-bindings";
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
  decodeEventLog,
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

const AXELAR_GATEWAY_CONTRACT_CALL_ABI = parseAbi([
  "event ContractCall(address indexed sender, string destinationChain, string destinationContractAddress, bytes32 indexed payloadHash, bytes payload)",
]);

function hexToBytes32(hex: string): Buffer {
  const clean = hex.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error(`Expected 32-byte hex string, got "${hex}"`);
  }
  return Buffer.from(clean, "hex");
}

function evmAddressToBytes32(addr: string): Buffer {
  return Buffer.from(padHex(addr as Hex, { size: 32 }).slice(2), "hex");
}

export function bytes32ToCanonicalEvmAddress(hex: string, field = "address"): Hex {
  const clean = hex.trim().replace(/^0x/i, "");
  if (/^[0-9a-fA-F]{40}$/.test(clean)) {
    return `0x${clean}` as Hex;
  }
  if (/^0{24}[0-9a-fA-F]{40}$/.test(clean)) {
    return `0x${clean.slice(24)}` as Hex;
  }
  throw new Error(`Invalid canonical EVM ${field}: "${hex}"`);
}

function rawBytesToHex(value: unknown): string | undefined {
  if (value instanceof Uint8Array) {
    return `0x${Buffer.from(value).toString("hex")}`;
  }
  if (typeof value === "string" && value.length > 0) {
    return value.startsWith("0x") ? value : `0x${value}`;
  }
  return undefined;
}

export interface SorobanExecutorConfig {
  rpcUrl: string;
  networkPassphrase: string;
  agentSecret: string;
  escrowContractId: string;
  cctpTokenMessengerId: string;
  usdcSacId: string;
  messagingContractId?: string;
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
  auctionDeadlineSec?: number;
  destChain?: string;
  destToken?: string;
  destRecipient?: string;
  amountIn7d?: string;
  minOutRaw?: string;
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
 * Circle CCTP domain-27 burns, messaging approval checks, and timeout/refund calls.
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

  private async simulate(contractId: string, method: string, args: xdr.ScVal[]): Promise<xdr.ScVal | null> {
    const account = await this.server.getAccount(this.signer.publicKey());
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.cfg.networkPassphrase,
    })
      .addOperation(new Contract(contractId).call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim)) {
      throw new Error("simulation failed");
    }
    return sim.result?.retval ?? null;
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

  selectSolverAndDispatch(params: {
    intentIdHex: string;
    solverLabel: string;
    promisedOutRaw: bigint;
    expectedFillerEvm: string;
  }) {
    return this.invoke(this.cfg.escrowContractId, "select_solver_and_dispatch", [
      xdr.ScVal.scvBytes(hexToBytes32(params.intentIdHex)),
      nativeToScVal(params.solverLabel, { type: "string" }),
      nativeToScVal(params.promisedOutRaw, { type: "i128" }),
      xdr.ScVal.scvBytes(evmAddressToBytes32(params.expectedFillerEvm)),
    ]);
  }

  dispatchDirectRoute(intentIdHex: string) {
    return this.invoke(this.cfg.escrowContractId, "dispatch_direct_route", [
      xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
    ]);
  }

  async getIntent(intentIdHex: string): Promise<OnChainIntent | null> {
    try {
      const retval = await this.simulate(this.cfg.escrowContractId, "get_intent", [
        xdr.ScVal.scvBytes(hexToBytes32(intentIdHex)),
      ]);
      if (!retval) return null;
      const native = scValToNative(retval);
      if (native === null || native === undefined) return null;
      const raw = native as Record<string, unknown>;
      const result: OnChainIntent = {
        state: decodeOnChainSagaState(raw.state),
        fillDeadlineSec: decodeOnChainDeadlineSec(raw.fill_deadline_sec, "fill_deadline_sec"),
        refundDeadlineSec: decodeOnChainDeadlineSec(
          raw.refund_deadline_sec,
          "refund_deadline_sec",
        ),
      };
      if (raw.auction_deadline_sec !== undefined) {
        result.auctionDeadlineSec = decodeOnChainDeadlineSec(
          raw.auction_deadline_sec,
          "auction_deadline_sec",
        );
      }
      if (typeof raw.dest_chain === "string") result.destChain = raw.dest_chain;
      const destToken = rawBytesToHex(raw.dest_token);
      if (destToken) result.destToken = destToken;
      const destRecipient = rawBytesToHex(raw.dest_recipient);
      if (destRecipient) result.destRecipient = destRecipient;
      if (raw.amount_in_7d !== undefined) result.amountIn7d = String(raw.amount_in_7d);
      if (raw.min_out_raw !== undefined) result.minOutRaw = String(raw.min_out_raw);
      return result;
    } catch (err) {
      throw new Error(`Soroban get_intent failed: ${(err as Error).message}`);
    }
  }

  async getMessagingMode(): Promise<"AXELAR_GMP" | "MOCK"> {
    if (!this.cfg.messagingContractId) {
      return "AXELAR_GMP";
    }
    const retval = await this.simulate(this.cfg.messagingContractId, "get_mode", []);
    if (!retval) return "AXELAR_GMP";
    const mode = scValToNative(retval);
    if (mode === 1 || mode === 1n || mode === "Mock") return "MOCK";
    return "AXELAR_GMP";
  }

  async isPayloadApproved(payloadHashHex: string): Promise<boolean> {
    if (!this.cfg.messagingContractId) {
      return true;
    }
    const retval = await this.simulate(this.cfg.messagingContractId, "is_payload_approved", [
      xdr.ScVal.scvBytes(hexToBytes32(payloadHashHex)),
    ]);
    if (!retval) return false;
    return Boolean(scValToNative(retval));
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
    const clean = payloadHex.replace(/^0x/i, "");
    if (clean.length !== 488 || !/^[0-9a-fA-F]+$/.test(clean)) {
      throw new Error("settleIntent expects a 244-byte canonical FillProof payload");
    }
    return this.invoke(this.cfg.escrowContractId, "settle_intent", [
      xdr.ScVal.scvBytes(Buffer.from(clean, "hex")),
    ]);
  }

  /**
   * Ensures the CCTP TokenMessengerMinter has sufficient USDC SAC allowance before `deposit_for_burn`.
   */
  async ensureCctpAllowance(amount7d: bigint): Promise<string | null> {
    const owner = Address.fromString(this.signer.publicKey()).toScVal();
    const spender = Address.fromString(this.cfg.cctpTokenMessengerId).toScVal();
    const retval = await this.simulate(this.cfg.usdcSacId, "allowance", [owner, spender]);
    const current = retval ? BigInt(String(scValToNative(retval))) : 0n;
    if (current >= amount7d) {
      return null;
    }

    const latest = await this.server.getLatestLedger();
    const expirationLedger = latest.sequence + 1000;
    return this.invoke(this.cfg.usdcSacId, "approve", [
      owner,
      spender,
      nativeToScVal(amount7d, { type: "i128" }),
      nativeToScVal(expirationLedger, { type: "u32" }),
    ]);
  }

  /**
   * Matches live Circle CCTP V2 Stellar Testnet `TokenMessengerMinter::deposit_for_burn`.
   */
  async depositForBurnCctp(params: {
    amount7d: bigint;
    destinationDomain: number; // Base Sepolia = 6
    mintRecipientEvm: string;
    maxFee7d?: bigint;
    minFinalityThreshold?: number;
  }) {
    await this.ensureCctpAllowance(params.amount7d);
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
  solverRouter?: Hex;
  usdcAddress?: Hex;
  venueAdapter?: Hex;
  nativeGasValueWei?: bigint;
}

export interface SwapAndProveResult {
  txHash: Hex;
  messageId: Hex | null;
  fillProofHash: Hex | null;
  fillProofPayloadHex: Hex | null;
  realizedOutRaw: string | null;
  realizedOut7d: string | null;
  dustRaw: string | null;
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

  get usdcAddress(): Hex | undefined {
    return this.cfg.usdcAddress;
  }

  get venueAdapter(): Hex | undefined {
    return this.cfg.venueAdapter;
  }

  get solverRouter(): Hex | undefined {
    return this.cfg.solverRouter;
  }

  get nativeGasValueWei(): bigint {
    return this.cfg.nativeGasValueWei ?? 0n;
  }

  async ensureAllowance(token: Hex, spender: Hex, amount: bigint): Promise<Hex | null> {
    const allowance = (await this.publicClient.readContract({
      address: token,
      abi: MockERC20Abi,
      functionName: "allowance",
      args: [this.account.address, spender],
    })) as bigint;
    if (allowance >= amount) return null;

    const hash = await this.walletClient.writeContract({
      address: token,
      abi: MockERC20Abi,
      functionName: "approve",
      args: [spender, amount],
    });
    await this.publicClient.waitForTransactionReceipt({ hash });
    return hash;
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
  }): Promise<SwapAndProveResult> {
    if (!this.cfg.destRouter) {
      throw new Error("EVM_ARB_DEST_ROUTER_ADDRESS not configured in .env");
    }

    await this.ensureAllowance(params.tokenIn, this.cfg.destRouter, params.amountIn6d);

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
      value: params.nativeGasValueWei ?? this.cfg.nativeGasValueWei ?? 0n,
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });

    let messageId: Hex | null = null;
    let fillProofHash: Hex | null = null;
    let fillProofPayloadHex: Hex | null = null;
    let realizedOutRaw: string | null = null;
    let realizedOut7d: string | null = null;
    let dustRaw: string | null = null;

    for (const log of receipt.logs) {
      if (!realizedOutRaw) {
        try {
          const ev = decodeEventLog({
            abi: ArbiterDestRouterAbi,
            data: log.data,
            topics: log.topics,
          });
          if (ev.eventName === "FillExecuted") {
            const args = ev.args as {
              amountOutRaw: bigint;
              normalizedOut7d: bigint;
              dustRaw: bigint;
              payloadHash: Hex;
            };
            realizedOutRaw = args.amountOutRaw.toString();
            realizedOut7d = args.normalizedOut7d.toString();
            dustRaw = args.dustRaw.toString();
            fillProofHash = args.payloadHash;
            continue;
          }
        } catch {
          // not a FillExecuted log
        }
      }
      if (!messageId) {
        try {
          const ev = decodeEventLog({
            abi: AxelarGmpBridgeAdapterAbi,
            data: log.data,
            topics: log.topics,
          });
          if (ev.eventName === "FillProofDispatched") {
            const args = ev.args as { messageId: Hex; payloadHash: Hex };
            messageId = args.messageId;
            fillProofHash = fillProofHash ?? args.payloadHash;
            continue;
          }
        } catch {
          // not a FillProofDispatched log
        }
      }
      if (!fillProofPayloadHex) {
        try {
          const ev = decodeEventLog({
            abi: AXELAR_GATEWAY_CONTRACT_CALL_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (ev.eventName === "ContractCall") {
            const args = ev.args as { payload: Hex; payloadHash: Hex };
            if (args.payload.length === 490) {
              fillProofPayloadHex = args.payload;
              fillProofHash = fillProofHash ?? args.payloadHash;
            }
          }
        } catch {
          // not an Axelar ContractCall log
        }
      }
    }

    return {
      txHash: hash,
      messageId,
      fillProofHash,
      fillProofPayloadHex,
      realizedOutRaw,
      realizedOut7d,
      dustRaw,
    };
  }

  async fillIntentAsSolver(params: {
    intentId: Hex;
    recipient: Hex;
    tokenOut: Hex;
    amountIn6d: bigint;
    amountOutRaw: bigint;
    minOutRaw: bigint;
    deadlineSec: bigint;
    nativeGasValueWei?: bigint;
  }): Promise<SwapAndProveResult> {
    if (!this.cfg.solverRouter) {
      throw new Error("EVM_SOLVER_ROUTER_ADDRESS not configured in .env");
    }

    await this.ensureAllowance(params.tokenOut, this.cfg.solverRouter, params.amountOutRaw);

    const hash = await this.walletClient.writeContract({
      address: this.cfg.solverRouter,
      abi: SolverSettlementRouterAbi,
      functionName: "fillIntent",
      args: [
        {
          intentId: params.intentId,
          recipient: params.recipient,
          tokenOut: params.tokenOut,
          amountIn6d: params.amountIn6d,
          amountOutRaw: params.amountOutRaw,
          minOutRaw: params.minOutRaw,
          deadlineSec: params.deadlineSec,
        },
      ],
      value: params.nativeGasValueWei ?? this.cfg.nativeGasValueWei ?? 0n,
    });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });

    let messageId: Hex | null = null;
    let fillProofHash: Hex | null = null;
    let fillProofPayloadHex: Hex | null = null;
    let realizedOutRaw: string | null = null;
    let realizedOut7d: string | null = null;
    let dustRaw: string | null = null;

    for (const log of receipt.logs) {
      if (!realizedOutRaw) {
        try {
          const ev = decodeEventLog({
            abi: SolverSettlementRouterAbi,
            data: log.data,
            topics: log.topics,
          });
          if (ev.eventName === "SolverFillExecuted") {
            const args = ev.args as {
              amountOutRaw: bigint;
              normalizedOut7d: bigint;
              dustRaw: bigint;
              payloadHash: Hex;
            };
            realizedOutRaw = args.amountOutRaw.toString();
            realizedOut7d = args.normalizedOut7d.toString();
            dustRaw = args.dustRaw.toString();
            fillProofHash = args.payloadHash;
            continue;
          }
        } catch {
          // not a SolverFillExecuted log
        }
      }
      if (!messageId) {
        try {
          const ev = decodeEventLog({
            abi: AxelarGmpBridgeAdapterAbi,
            data: log.data,
            topics: log.topics,
          });
          if (ev.eventName === "FillProofDispatched") {
            const args = ev.args as { messageId: Hex; payloadHash: Hex };
            messageId = args.messageId;
            fillProofHash = fillProofHash ?? args.payloadHash;
            continue;
          }
        } catch {
          // not a FillProofDispatched log
        }
      }
      if (!fillProofPayloadHex) {
        try {
          const ev = decodeEventLog({
            abi: AXELAR_GATEWAY_CONTRACT_CALL_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (ev.eventName === "ContractCall") {
            const args = ev.args as { payload: Hex; payloadHash: Hex };
            if (args.payload.length === 490) {
              fillProofPayloadHex = args.payload;
              fillProofHash = fillProofHash ?? args.payloadHash;
            }
          }
        } catch {
          // not an Axelar ContractCall log
        }
      }
    }

    return {
      txHash: hash,
      messageId,
      fillProofHash,
      fillProofPayloadHex,
      realizedOutRaw,
      realizedOut7d,
      dustRaw,
    };
  }
}
