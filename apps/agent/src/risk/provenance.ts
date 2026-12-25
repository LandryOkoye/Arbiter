import type { AssetProvenance, DestChainKey, NavSnapshot } from "@arbiter/types";

export interface AssetRegistryEntry {
  assetId: string;
  issuer: string;
  canonicalChains: DestChainKey[];
  referencePrice7d: bigint;
  isPermissioned: boolean;
}

const REGISTRY: Record<string, AssetRegistryEntry> = {
  bAAPL: {
    assetId: "bAAPL",
    issuer: "backed",
    canonicalChains: ["base-sepolia", "base", "ethereum"],
    referencePrice7d: 200_000_000n,
    isPermissioned: false,
  },
  bCSPX: {
    assetId: "bCSPX",
    issuer: "backed",
    canonicalChains: ["base-sepolia", "base", "arbitrum"],
    referencePrice7d: 580_000_000n,
    isPermissioned: false,
  },
  USDY: {
    assetId: "USDY",
    issuer: "ondo",
    canonicalChains: ["ethereum", "base", "arbitrum", "solana"],
    referencePrice7d: 10_700_000n,
    isPermissioned: true,
  },
};

export function getAssetEntry(assetId: string): AssetRegistryEntry | null {
  return REGISTRY[assetId] ?? null;
}

export function classifyAssetProvenance(assetId: string, chain: DestChainKey): AssetProvenance {
  const entry = getAssetEntry(assetId);
  if (!entry) return "UNVERIFIED";
  return entry.canonicalChains.includes(chain) ? "CANONICAL" : "WRAPPED";
}

export function evaluatePegHealth(params: {
  assetId: string;
  referencePrice7d: bigint;
  spotPrice7d: bigint;
  maxPegDriftBps: number;
  maxAgeMs?: number;
  observedAtMs?: number;
  nowMs?: number;
}): { healthy: boolean; snapshot: NavSnapshot; reason: string | null } {
  const observedAtMs = params.observedAtMs ?? Date.now();
  const nowMs = params.nowMs ?? Date.now();
  const maxAgeMs = params.maxAgeMs ?? 300_000;

  const diff =
    params.spotPrice7d >= params.referencePrice7d
      ? params.spotPrice7d - params.referencePrice7d
      : params.referencePrice7d - params.spotPrice7d;
  const pegDriftBps =
    params.referencePrice7d > 0n
      ? Number((diff * 10_000n) / params.referencePrice7d)
      : 10_000;

  const snapshot: NavSnapshot = {
    assetId: params.assetId,
    referencePrice7d: params.referencePrice7d.toString(),
    spotPrice7d: params.spotPrice7d.toString(),
    pegDriftBps,
    observedAtMs,
    source: "arbiter-nav-aggregator",
  };

  if (nowMs - observedAtMs > maxAgeMs) {
    return { healthy: false, snapshot, reason: "Oracle/NAV snapshot is stale" };
  }
  if (pegDriftBps > params.maxPegDriftBps) {
    return {
      healthy: false,
      snapshot,
      reason: `Peg drift ${pegDriftBps} bps exceeds circuit breaker ${params.maxPegDriftBps} bps`,
    };
  }
  return { healthy: true, snapshot, reason: null };
}
