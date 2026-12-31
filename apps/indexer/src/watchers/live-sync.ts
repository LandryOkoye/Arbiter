import type { CorporateActionKind, ExecutionGear, ParityConfig, SagaState } from "@arbiter/types";
import {
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

export interface RawSorobanEvent {
  ledger: number;
  txHash: string;
  contractId: string;
  type: string;
  topicCount: number;
  ledgerClosedAt: string;
  topics: unknown[];
  value: unknown;
}

export type DecodedArbiterEvent =
  | {
      kind: "SAGA_STATE";
      eventName: string;
      intentId: string;
      state: SagaState;
      txHash: string;
      observedMs: number;
      gear?: ExecutionGear;
      winningSolver?: string;
      fillDeadlineSec?: number;
      refundDeadlineSec?: number;
      realizedOutRaw?: string;
      realizedOut7d?: string;
      dust7d?: string;
    }
  | {
      kind: "CORPORATE_ACTION";
      actionId: string;
      assetId: string;
      actionKind: CorporateActionKind;
      ratioNumerator: string;
      ratioDenominator: string;
      effectiveAtMs: number;
      txHash: string;
    };

const CORPORATE_ACTION_KINDS: Record<number, CorporateActionKind> = {
  0: "SPLIT",
  1: "DIVIDEND",
  2: "REBASE",
};

function bytesToHex(value: unknown): string | null {
  if (value instanceof Uint8Array) {
    return `0x${Buffer.from(value).toString("hex")}`;
  }
  if (typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value)) {
    return value.toLowerCase();
  }
  return null;
}

function safeScValToNative(val: xdr.ScVal): unknown {
  try {
    return scValToNative(val);
  } catch {
    return null;
  }
}

function parseObservedMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Date.now();
}

function decodeGear(value: unknown): ExecutionGear | undefined {
  if (value === 0 || value === 0n || value === "SolverAuction") return "SOLVER_AUCTION";
  if (value === 1 || value === 1n || value === "DirectRoute") return "DIRECT_ROUTE";
  return undefined;
}

/**
 * Decodes Soroban `#[contractevent]` payloads emitted by `intent-escrow` and `clearing-ledger`.
 * Topic[0] symbols follow `soroban-sdk-macros-30.1.0` `to_snake_case()` derivation.
 */
export function decodeSorobanContractEvent(ev: RawSorobanEvent): DecodedArbiterEvent | null {
  const topic0 = typeof ev.topics[0] === "string" ? ev.topics[0] : "";
  const data = (ev.value && typeof ev.value === "object" ? ev.value : {}) as Record<string, unknown>;
  const observedMs = parseObservedMs(ev.ledgerClosedAt);

  if (topic0 === "intent_created_saga_event") {
    const intentId = bytesToHex(ev.topics[1]);
    if (!intentId) return null;
    return { kind: "SAGA_STATE", eventName: topic0, intentId, state: "INTENT_CREATED", txHash: ev.txHash, observedMs };
  }
  if (topic0 === "intent_auction_opened_event") {
    const intentId = bytesToHex(ev.topics[1]);
    if (!intentId) return null;
    return { kind: "SAGA_STATE", eventName: topic0, intentId, state: "AUCTION_OPEN", txHash: ev.txHash, observedMs };
  }
  if (topic0 === "intent_dispatched_saga_event") {
    const intentId = bytesToHex(ev.topics[1]);
    if (!intentId) return null;
    return {
      kind: "SAGA_STATE",
      eventName: topic0,
      intentId,
      state: "LEG_DISPATCHED",
      txHash: ev.txHash,
      observedMs,
      gear: decodeGear(data.gear),
      winningSolver: typeof data.solver === "string" ? data.solver : undefined,
      fillDeadlineSec: data.fill_deadline_sec !== undefined ? Number(data.fill_deadline_sec) : undefined,
      refundDeadlineSec:
        data.refund_deadline_sec !== undefined ? Number(data.refund_deadline_sec) : undefined,
    };
  }
  if (topic0 === "intent_settled_saga_event") {
    const intentId = bytesToHex(ev.topics[1]);
    if (!intentId) return null;
    return {
      kind: "SAGA_STATE",
      eventName: topic0,
      intentId,
      state: "SETTLED",
      txHash: ev.txHash,
      observedMs,
      realizedOutRaw: data.realized_out_raw !== undefined ? String(data.realized_out_raw) : undefined,
      realizedOut7d:
        data.normalized_out_7d !== undefined ? String(data.normalized_out_7d) : undefined,
      dust7d: data.dust_7d !== undefined ? String(data.dust_7d) : undefined,
    };
  }
  if (topic0 === "intent_timed_out_saga_event") {
    const intentId = bytesToHex(ev.topics[1]);
    if (!intentId) return null;
    return { kind: "SAGA_STATE", eventName: topic0, intentId, state: "TIMED_OUT", txHash: ev.txHash, observedMs };
  }
  if (topic0 === "intent_refunded_saga_event") {
    const intentId = bytesToHex(ev.topics[1]);
    if (!intentId) return null;
    return { kind: "SAGA_STATE", eventName: topic0, intentId, state: "REFUNDED", txHash: ev.txHash, observedMs };
  }
  if (topic0 === "corporate_action_recorded_event") {
    const actionId = bytesToHex(ev.topics[1]);
    const kindCode = Number(data.kind);
    const actionKind = CORPORATE_ACTION_KINDS[kindCode];
    if (!actionId || !actionKind || typeof data.asset_id !== "string") return null;
    return {
      kind: "CORPORATE_ACTION",
      actionId,
      assetId: data.asset_id,
      actionKind,
      ratioNumerator: String(data.ratio_numerator ?? "1"),
      ratioDenominator: String(data.ratio_denominator ?? "1"),
      effectiveAtMs: observedMs,
      txHash: ev.txHash,
    };
  }
  return null;
}

/**
 * Fetches the current Protocol 30 ledger sequence for bootstrapping an empty cursor.
 */
export async function fetchLatestSorobanLedger(rpcUrl: string): Promise<number> {
  const server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
  const latest = await server.getLatestLedger();
  return latest.sequence;
}

/**
 * Fetches live Protocol 30 contract events from Soroban RPC starting at `startLedger`.
 */
export async function fetchSorobanEvents(params: {
  rpcUrl: string;
  contractIds: string[];
  startLedger: number;
  limit?: number;
}): Promise<{ latestLedger: number; events: RawSorobanEvent[] }> {
  const ids = params.contractIds.filter(Boolean);
  if (ids.length === 0) {
    return { latestLedger: params.startLedger, events: [] };
  }

  const server = new rpc.Server(params.rpcUrl, { allowHttp: params.rpcUrl.startsWith("http://") });
  const res = await server.getEvents({
    startLedger: params.startLedger,
    filters: [{ type: "contract", contractIds: ids }],
    limit: params.limit ?? 50,
  });

  const events: RawSorobanEvent[] = (res.events ?? []).map((ev) => ({
    ledger: ev.ledger,
    txHash: ev.txHash,
    contractId: ev.contractId?.contractId() ?? "",
    type: ev.type,
    topicCount: ev.topic.length,
    ledgerClosedAt: ev.ledgerClosedAt,
    topics: ev.topic.map(safeScValToNative),
    value: safeScValToNative(ev.value),
  }));

  return { latestLedger: res.latestLedger, events };
}

/**
 * Reads `intent-escrow::get_parity()` over Soroban RPC simulation for dual-side parity checks.
 */
export async function fetchSorobanParitySnapshot(params: {
  rpcUrl: string;
  networkPassphrase: string;
  escrowContractId: string;
  sourceSecret: string;
}): Promise<Pick<ParityConfig, "paused" | "perTxCap7d" | "rollingWindowCap7d" | "rollingWindowSec">> {
  const server = new rpc.Server(params.rpcUrl, { allowHttp: params.rpcUrl.startsWith("http://") });
  const signer = Keypair.fromSecret(params.sourceSecret);
  const account = await server.getAccount(signer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(new Contract(params.escrowContractId).call("get_parity"))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error("Soroban get_parity simulation failed");
  }
  const raw = scValToNative(sim.result.retval) as {
    paused?: boolean;
    per_tx_cap_7d?: bigint | number | string;
    rolling_window_cap_7d?: bigint | number | string;
    rolling_window_sec?: bigint | number | string;
  };
  return {
    paused: Boolean(raw.paused),
    perTxCap7d: String(raw.per_tx_cap_7d ?? "0"),
    rollingWindowCap7d: String(raw.rolling_window_cap_7d ?? "0"),
    rollingWindowSec: Number(raw.rolling_window_sec ?? 0),
  };
}

/**
 * Resolves the exact Soroban TTL bump method + arguments from a tracked `TtlEntry.keyLabel`.
 */
export function resolveTtlBumpCall(
  storageType: "instance" | "persistent",
  keyLabel: string,
): {
  method: "bump_instance" | "bump_intent_ttl" | "bump_balance_ttl" | "bump_policy_ttl" | "bump_record_ttl";
  args: xdr.ScVal[];
} | null {
  if (storageType === "instance") {
    return { method: "bump_instance", args: [] };
  }
  const [prefix, ref] = keyLabel.split(":");
  if (!ref) return null;

  if (prefix === "intent" || prefix === "record") {
    const clean = ref.replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) return null;
    return {
      method: prefix === "intent" ? "bump_intent_ttl" : "bump_record_ttl",
      args: [xdr.ScVal.scvBytes(Buffer.from(clean, "hex"))],
    };
  }
  if (prefix === "policy" || prefix === "balance") {
    try {
      return {
        method: prefix === "policy" ? "bump_policy_ttl" : "bump_balance_ttl",
        args: [Address.fromString(ref).toScVal()],
      };
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Submits a real Soroban `bump_instance` or `bump_*_ttl` transaction using the keeper keypair.
 */
export async function submitSorobanTtlBump(params: {
  rpcUrl: string;
  networkPassphrase: string;
  keeperSecret: string;
  contractId: string;
  method: "bump_instance" | "bump_intent_ttl" | "bump_balance_ttl" | "bump_policy_ttl" | "bump_record_ttl";
  args?: xdr.ScVal[];
}): Promise<string> {
  const server = new rpc.Server(params.rpcUrl, { allowHttp: params.rpcUrl.startsWith("http://") });
  const signer = Keypair.fromSecret(params.keeperSecret);
  const account = await server.getAccount(signer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(new Contract(params.contractId).call(params.method, ...(params.args ?? [])))
    .setTimeout(120)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  return sent.hash;
}
