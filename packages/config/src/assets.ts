import type { DestChainKey } from "@arbiter/types";

export interface AssetOracleFeeds {
  /** Underlying equity/ETF Yahoo Finance ticker used as reference NAV. */
  yahooSymbol?: string;
  /** DefiLlama `chain:address` coin identifier used for tokenized spot price. */
  llamaCoinId?: string;
  /** CoinGecko coin ID used as secondary tokenized spot price source. */
  coingeckoId?: string;
}

export interface AssetStellarCompliance {
  /** Stellar asset code (1..12 alphanumeric chars). */
  code: string;
  /** Stellar G... issuer account inspected for AUTH_REQUIRED / AUTH_REVOCABLE / clawback flags. */
  issuer: string;
  /** Optional SEP-8 regulated-asset approval server base URL. */
  sep8ApprovalServer?: string;
}

export interface AssetConfig {
  assetId: string;
  issuer: string;
  canonicalChains: DestChainKey[];
  /** Reference NAV in USD with 7 decimals (for example $200 -> 2_000_000_000). */
  referencePrice7d: bigint;
  /** Destination-chain token decimals registered for this asset. */
  decimals: number;
  /** Permissioned assets require M4 compliance checks (`ENABLE_PERMISSIONED_RWAS=true`). */
  isPermissioned: boolean;
  /** Optional live external price feeds used when `NAV_ORACLE_FEED_MODE=live`. */
  oracleFeeds?: AssetOracleFeeds;
  /** Optional Stellar issuer flag & SEP-8 approval server configuration. */
  stellarCompliance?: AssetStellarCompliance;
}

export const ASSET_REGISTRY: Record<string, AssetConfig> = {
  bAAPL: {
    assetId: "bAAPL",
    issuer: "backed",
    canonicalChains: ["base-sepolia", "base", "ethereum"],
    referencePrice7d: 2_000_000_000n,
    decimals: 18,
    isPermissioned: false,
    oracleFeeds: {
      yahooSymbol: "AAPL",
      coingeckoId: "apple-xstock",
    },
  },
  bCSPX: {
    assetId: "bCSPX",
    issuer: "backed",
    canonicalChains: ["base-sepolia", "base", "arbitrum"],
    referencePrice7d: 5_800_000_000n,
    decimals: 18,
    isPermissioned: false,
    oracleFeeds: {
      yahooSymbol: "CSPX.L",
      llamaCoinId: "ethereum:0x1e2c4fb7ede391d116e6b41cd0608260e8801d59",
      coingeckoId: "backed-cspx-core-s-p-500",
    },
  },
  USDY: {
    assetId: "USDY",
    issuer: "ondo",
    canonicalChains: ["ethereum", "base", "arbitrum", "solana"],
    referencePrice7d: 10_700_000n,
    decimals: 18,
    isPermissioned: true,
    oracleFeeds: {
      llamaCoinId: "ethereum:0x96f6ef951840721adbf46ac996b59e0235cb985c",
      coingeckoId: "ondo-us-dollar-yield",
    },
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
