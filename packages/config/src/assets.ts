import type { DestChainKey } from "@arbiter/types";

export interface AssetConfig {
  assetId: string;
  issuer: string;
  canonicalChains: DestChainKey[];
  /** Reference NAV in USD with 7 decimals (for example $200 -> 2_000_000_000). */
  referencePrice7d: bigint;
  /** Destination-chain token decimals registered for this asset. */
  decimals: number;
  /** M1 rejects permissioned assets until SEP-8 / AUTH_REQUIRED is implemented. */
  isPermissioned: boolean;
}

export const ASSET_REGISTRY: Record<string, AssetConfig> = {
  bAAPL: {
    assetId: "bAAPL",
    issuer: "backed",
    canonicalChains: ["base-sepolia", "base", "ethereum"],
    referencePrice7d: 2_000_000_000n,
    decimals: 18,
    isPermissioned: false,
  },
  bCSPX: {
    assetId: "bCSPX",
    issuer: "backed",
    canonicalChains: ["base-sepolia", "base", "arbitrum"],
    referencePrice7d: 5_800_000_000n,
    decimals: 18,
    isPermissioned: false,
  },
  USDY: {
    assetId: "USDY",
    issuer: "ondo",
    canonicalChains: ["ethereum", "base", "arbitrum", "solana"],
    referencePrice7d: 10_700_000n,
    decimals: 18,
    isPermissioned: true,
  },
};

export function getAssetConfig(assetId: string): AssetConfig | null {
  return ASSET_REGISTRY[assetId] ?? null;
}

/** Scale a 7-decimal amount to an asset's registered token decimals (rounding down). */
export function normalize7ToDecimals(amount7d: bigint, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError(`Unsupported token decimals: ${decimals}`);
  }
  if (decimals === 7) return amount7d;
  if (decimals > 7) return amount7d * 10n ** BigInt(decimals - 7);
  return amount7d / 10n ** BigInt(7 - decimals);
}
