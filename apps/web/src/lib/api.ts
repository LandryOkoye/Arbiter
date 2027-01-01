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

export function formatFriendlyError(status: number, rawBody: string): string {
  let message = rawBody.trim();
  try {
    const parsed = JSON.parse(rawBody) as { message?: string | string[]; error?: string };
    if (Array.isArray(parsed.message)) {
      message = parsed.message.join(", ");
    } else if (typeof parsed.message === "string" && parsed.message.trim()) {
      message = parsed.message.trim();
    } else if (typeof parsed.error === "string" && parsed.error.trim()) {
      message = parsed.error.trim();
    }
  } catch {
    // plain text response
  }

  const lower = message.toLowerCase();
  if (/error\(contract,\s*#10\)(?!\d)/i.test(message)) {
    return "Not enough USDC in your wallet for this transaction. Enter a smaller amount or add funds.";
  }
  if (lower.includes("error(contract, #1009)") || lower.includes("insufficient balance") || lower.includes("underfunded")) {
    return "Not enough balance for this transaction. Enter a smaller amount.";
  }
  if (lower.includes("error(contract, #1001)") || lower.includes("policy passport is paused")) {
    return "This action is temporarily paused.";
  }
  if (lower.includes("error(contract, #1010)")) {
    return "Price moved past your slippage limit. Adjust your limit or try again.";
  }
  if (lower.includes("error(contract, #1011)")) {
    return "This trade exceeds your exposure limit. Enter a smaller amount or update your limits.";
  }
  if (lower.includes("error(contract, #1016)")) {
    return "Additional compliance approval is required for this asset.";
  }
  if (lower.includes("error(contract, #1019)") || lower.includes("stale oracle")) {
    return "Price data expired. Refresh and try again.";
  }
  if (lower.includes("error(contract, #1012)") || lower.includes("peg drift")) {
    return "Price moved too far from the reference price. Try again in a moment.";
  }
  if (lower.includes("error(contract, #1022)")) {
    return "This feature isn't set up yet.";
  }
  if (lower.includes("error(contract, #1023)")) {
    return "Enter a valid positive amount.";
  }
  if (lower.includes("trustline")) {
    return "Your wallet needs a USDC trustline on Testnet before depositing.";
  }
  if (lower.includes("not configured")) {
    return "Network setup isn't finished yet. Please try again shortly.";
  }
  if (lower.includes("account not found") || lower.includes("was not found on")) {
    return "Wallet account wasn't found on Testnet. Make sure Freighter is set to Testnet and funded.";
  }
  if (lower.includes("user rejected") || lower.includes("declined") || lower.includes("canceled")) {
    return "Action was canceled in Freighter.";
  }
  if (status === 401 && (!message || lower === "unauthorized")) {
    return "Your session expired — please sign in again.";
  }
  if (status === 502 || status === 503 || status === 504) {
    return "The service is temporarily unavailable. Please try again shortly.";
  }
  if (status >= 500 || lower === "internal server error") {
    return "Something went wrong on our end. Please try again in a moment.";
  }
  return message || "Something went wrong. Please try again.";
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new Error("Unable to reach the service. Please check your connection and try again.");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => res.statusText);
    throw new Error(formatFriendlyError(res.status, body));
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
    throw new Error("Enter a valid USDC amount (up to 7 decimal places).");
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
