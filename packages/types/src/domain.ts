import type { EvmAddress, StellarAddress } from "./addresses.js";
import type {
  AssetProvenance,
  CapitalRail,
  ComplianceMode,
  CorporateActionKind,
  DestChainKey,
  ExecutionGear,
  MessagingRail,
  SagaState,
} from "./saga.js";

/** Amounts are serialized as decimal integer strings to prevent JS float drift. */
export type IntString = string;

export interface NavSnapshot {
  assetId: string;
  referencePrice7d: IntString;
  spotPrice7d: IntString;
  pegDriftBps: number;
  /** Millisecond epoch timestamp (CAP-88 compatible). */
  observedAtMs: number;
  source: string;
}

/** Oracle-signed NAV snapshot consumed by policy checks and Soroban contracts. */
export interface SignedNavSnapshot extends NavSnapshot {
  /** Ed25519 signature over the canonical snapshot payload, `0x` + 128 hex chars. */
  signature: string;
  /** Stellar G... public key of the oracle signer. */
  oraclePublicKey: string;
  /** Raw 32-byte Ed25519 public key as hex, matching Soroban `set_oracle_public_key`. */
  oraclePublicKeyHex: string;
}

export interface PolicyPassport {
  owner: StellarAddress;
  maxExposurePerAsset7d: IntString;
  maxTradeSize7d: IntString;
  dailyVolumeCap7d: IntString;
  maxSlippageBps: number;
  maxPegDriftBps: number;
  hitlThreshold7d: IntString;
  approvedVenues: string[];
  approvedIssuers: string[];
  approvedChains: DestChainKey[];
  complianceMode: ComplianceMode;
  delegatedAgents: Array<{
    agent: StellarAddress;
    expiresAtMs: number;
  }>;
  updatedAtMs: number;
}

export interface PolicyCheckResult {
  allowed: boolean;
  requiresHitl: boolean;
  violations: string[];
  checkedAtMs: number;
}

export interface RouteLeg {
  venue: string;
  chain: string;
  tokenIn: string;
  tokenOut: string;
  amountIn: IntString;
  expectedOut: IntString;
  feeUsd7d: IntString;
  estimatedEtaSec: number;
}

export interface BenchmarkRoute {
  routeHash: string;
  capitalRail: CapitalRail;
  messagingRail: MessagingRail;
  legs: RouteLeg[];
  benchmarkPrice7d: IntString;
  expectedOutRaw: IntString;
  expectedOut7d: IntString;
  minOutRaw: IntString;
  totalFee7d: IntString;
  totalEtaSec: number;
  computedAtMs: number;
  /** Quote source label (e.g., "live-evm-adapter", "live-uniswap-v3", "synthetic"). */
  source?: string;
  /** True when the winning route quote was fetched from a live venue or on-chain pool. */
  live?: boolean;
}

export interface SolverBid {
  bidId: string;
  intentId: string;
  solver: string;
  destChain: DestChainKey;
  promisedOutRaw: IntString;
  promisedOut7d: IntString;
  validUntilMs: number;
  signature: string;
}

export interface FillProof {
  intentId: string;
  chain: DestChainKey;
  router: string;
  token: string;
  recipient: string;
  filler: string;
  amountIn6d: IntString;
  amountOutRaw: IntString;
  filledAtSec: number;
  nonce: string;
}

export interface Intent {
  intentId: string;
  owner: StellarAddress;
  destChain: DestChainKey;
  destRecipient: EvmAddress | string;
  assetId: string;
  assetProvenance: AssetProvenance;
  amountIn7d: IntString;
  minOutRaw: IntString;
  maxSlippageBps: number;
  benchmarkPrice7d: IntString;
  state: SagaState;
  gear: ExecutionGear | null;
  winningSolver: string | null;
  routeHash: string;
  fillProofHash: string | null;
  realizedOutRaw: IntString | null;
  realizedOut7d: IntString | null;
  feePaid7d: IntString | null;
  dust7d: IntString | null;
  auctionDeadlineMs: number;
  fillDeadlineMs: number;
  refundDeadlineMs: number;
  createdAtMs: number;
  updatedAtMs: number;
  /** Set on demo fixtures; never returned by the live API. */
  demo?: boolean;
}

export interface CorporateAction {
  actionId: string;
  assetId: string;
  kind: CorporateActionKind;
  ratioNumerator: IntString;
  ratioDenominator: IntString;
  effectiveAtMs: number;
  sourceTxHash: string | null;
}

export interface ParityConfig {
  paused: boolean;
  perTxCap7d: IntString;
  rollingWindowCap7d: IntString;
  rollingWindowSec: number;
  allowedChains: DestChainKey[];
  allowedVenues: string[];
  allowedBridges: MessagingRail[];
}

export interface ParitySnapshot {
  side: "soroban" | "evm";
  chain: string;
  config: ParityConfig;
  observedAtMs: number;
  inSync: boolean;
  mismatches: string[];
}
