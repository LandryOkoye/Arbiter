export const SAGA_STATES = [
  "INTENT_CREATED",
  "AUCTION_OPEN",
  "LEG_DISPATCHED",
  "SETTLED",
  "TIMED_OUT",
  "REFUNDED",
] as const;

export type SagaState = (typeof SAGA_STATES)[number];

/**
 * Valid transitions for the mandatory Async Saga state machine.
 */
export const SAGA_TRANSITIONS: Readonly<Record<SagaState, readonly SagaState[]>> = {
  INTENT_CREATED: ["AUCTION_OPEN", "TIMED_OUT", "REFUNDED"],
  AUCTION_OPEN: ["LEG_DISPATCHED", "TIMED_OUT", "REFUNDED"],
  LEG_DISPATCHED: ["SETTLED", "TIMED_OUT"],
  TIMED_OUT: ["REFUNDED"],
  SETTLED: [],
  REFUNDED: [],
};

export function canTransitionSaga(from: SagaState, to: SagaState): boolean {
  return SAGA_TRANSITIONS[from].includes(to);
}

export type ExecutionGear = "SOLVER_AUCTION" | "DIRECT_ROUTE";
export type CapitalRail = "CIRCLE_CCTP" | "LAYERZERO_USDT0";
export type MessagingRail = "AXELAR_GMP" | "LAYERZERO_V2" | "VIA_LABS";
export type AssetProvenance = "CANONICAL" | "WRAPPED" | "UNVERIFIED";
export type ComplianceMode = "PERMISSIONLESS" | "PERMISSIONED";
export type CorporateActionKind = "SPLIT" | "DIVIDEND" | "REBASE";

export type DestChainKey =
  | "base-sepolia"
  | "base"
  | "arbitrum-sepolia"
  | "arbitrum"
  | "ethereum-sepolia"
  | "ethereum"
  | "solana-devnet"
  | "solana";

/**
 * Shared numeric error codes mirrored by Soroban `arbiter-common`.
 */
export enum ArbiterErrorCode {
  Paused = 1001,
  RateLimitExceeded = 1002,
  Unauthorized = 1003,
  InvalidStateTransition = 1004,
  IntentNotFound = 1005,
  IntentExpired = 1006,
  IntentNotTimedOut = 1007,
  ReplayDetected = 1008,
  InsufficientBalance = 1009,
  SlippageExceeded = 1010,
  ExposureCapExceeded = 1011,
  PegDriftExceeded = 1012,
  VenueNotApproved = 1013,
  IssuerNotApproved = 1014,
  HitlApprovalRequired = 1015,
  ComplianceBlocked = 1016,
  DecimalOverflow = 1017,
  InvalidProof = 1018,
  StaleOracleSnapshot = 1019,
  ChainNotSupported = 1020,
  AlreadyInitialized = 1021,
  NotInitialized = 1022,
  InvalidAmount = 1023,
  AuctionStillOpen = 1024,
  AuctionClosed = 1025,
  BenchmarkNotBeaten = 1026,
  DuplicateIntent = 1027,
  TokenNotRegistered = 1028,
  SolverNotRegistered = 1029,
  FillerNotAllowed = 1030,
  DestinationNotApproved = 1031,
  HitlTermsMismatch = 1032,
  HitlAlreadyUsed = 1033,
  HitlNotApproved = 1034,
}
