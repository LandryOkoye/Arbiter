import type { AssetProvenance, CorporateActionKind, ExecutionGear, SagaState } from "@arbiter/types";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/v1/stream";
export const STELLAR_NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "mainnet"
    ? "Public Global Stellar Network ; September 2015"
    : "Test SDF Network ; September 2015";

export function authHeaders(accessToken: string | null | undefined): Record<string, string> {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => res.statusText);
    throw new Error(`API ${res.status}: ${body}`);
  }
  return (await res.json()) as T;
}

export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatUsdc7d(raw: string | bigint | null | undefined): string {
  if (raw === null || raw === undefined || raw === "") return "$0.00";
  try {
    const v = typeof raw === "bigint" ? raw : BigInt(raw);
    const neg = v < 0n;
    const abs = neg ? -v : v;
    const whole = abs / 10_000_000n;
    const frac = ((abs % 10_000_000n) / 100_000n).toString().padStart(2, "0");
    const wholeStr = whole.toLocaleString("en-US");
    return `${neg ? "-" : ""}$${wholeStr}.${frac}`;
  } catch {
    return "$0.00";
  }
}

export function formatUnits7d(raw: string | bigint | null | undefined): string {
  if (raw === null || raw === undefined || raw === "") return "0.0000000";
  try {
    const v = typeof raw === "bigint" ? raw : BigInt(raw);
    const neg = v < 0n;
    const abs = neg ? -v : v;
    const whole = abs / 10_000_000n;
    const frac = (abs % 10_000_000n).toString().padStart(7, "0");
    return `${neg ? "-" : ""}${whole.toString()}.${frac}`;
  } catch {
    return "0.0000000";
  }
}

export function usdcTo7d(input: string): string {
  const trimmed = input.trim();
  if (!/^\d+(?:\.\d{1,7})?$/.test(trimmed)) {
    throw new Error("Enter a valid non-negative USDC amount (up to 7 decimal places)");
  }
  const [whole, frac = ""] = trimmed.split(".");
  return (BigInt(whole ?? "0") * 10_000_000n + BigInt(frac.padEnd(7, "0"))).toString();
}

export function shortId(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function exportRowsToCsv(filename: string, header: string, lines: string[]): void {
  const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface TreasurySummaryResponse {
  address: string;
  liquidUsdc7d: string;
  parkedYieldUsdc7d: string;
  escrowedUsdc7d: string;
  openEscrowsCount: number;
  yieldSource: string;
  yieldExchangeRate12d?: string;
  supportsMuxedW?: boolean;
  vaultContractId?: string;
  yieldAdapterContractId?: string;
}

export interface ApiNavSnapshotEnvelope {
  snapshot: {
    assetId: string;
    referencePrice7d: string;
    spotPrice7d: string;
    pegDriftBps: number;
    observedAtMs: number;
    source: string;
  };
  mode: "live" | "registry";
  cached: boolean;
  referenceSource: string;
  spotSource: string;
  referenceUpdatedAtMs: number | null;
  spotUpdatedAtMs: number | null;
}

export interface ApiIssuerFlagsReport {
  issuer: string;
  authRequired: boolean;
  authRevocable: boolean;
  authImmutable: boolean;
  authClawbackEnabled: boolean;
  horizonUrl: string;
  observedAtMs: number;
}

export interface UnsignedTxResponse {
  unsignedXdr: string;
  simulated: boolean;
  networkPassphrase?: string;
  error?: string;
}

export interface ApiIntent {
  id: string;
  intentId: string;
  ownerAddress: string;
  destChain: string;
  destRecipient: string;
  assetId: string;
  assetProvenance: AssetProvenance;
  venue: string;
  issuer: string;
  amountIn7d: string;
  minOutRaw: string;
  maxSlippageBps: number;
  benchmarkPrice7d: string;
  routeHash: string;
  state: SagaState;
  gear: ExecutionGear | null;
  winningSolver: string | null;
  fillProofHash: string | null;
  realizedOutRaw: string | null;
  realizedOut7d: string | null;
  feePaid7d: string | null;
  dust7d: string | null;
  stellarTxHash: string | null;
  cctpBurnTxHash: string | null;
  axelarMessageId: string | null;
  destTxHash: string | null;
  errorReason: string | null;
  auctionDeadlineMs: string;
  fillDeadlineMs: string;
  refundDeadlineMs: string;
  createdAtMs: string;
  updatedAtMs: string;
}

export interface ApiCorporateAction {
  id: string;
  actionId: string;
  assetId: string;
  kind: CorporateActionKind;
  ratioNumerator: string;
  ratioDenominator: string;
  effectiveAtMs: string;
  sourceTxHash: string | null;
}

export interface ApiSolver {
  id: string;
  label: string;
  ownerAddress: string;
  payoutAddr: string;
  evmAddr: string;
  active: boolean;
  fillsWon: number;
  fillsFailed: number;
  avgLatencyMs: number;
}

export interface ApiParitySnapshot {
  id: string;
  side: string;
  chain: string;
  config: {
    paused?: boolean;
    perTxCap7d?: string;
    rollingWindowCap7d?: string;
    rollingWindowSec?: number;
  };
  inSync: boolean;
  mismatches: string[];
  observedAtMs: string;
  createdAt: string;
}

export interface ApiTtlEntry {
  id: string;
  contractName: string;
  contractId: string;
  keyLabel: string;
  storageType: string;
  liveUntilLedger: number;
  lastBumpedAt: string;
  updatedAt: string;
}

export interface ApiPolicyMirror {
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
  delegatedAgents?: Array<{ agent: string; scope?: string; expiresAtMs?: number }>;
  paused: boolean;
  updatedAtMs: string;
}
