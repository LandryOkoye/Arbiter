import { ASSET_REGISTRY, getAssetConfig, type AssetConfig } from "@arbiter/config";
import type { SignedNavSnapshot } from "@arbiter/types";
import {
  Controller,
  Get,
  Global,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { createSignedNavSnapshot, signNavSnapshot } from "./nav-oracle";

export type NavFeedMode = "live" | "registry";

export interface NavFeedOptions {
  mode?: NavFeedMode;
  allowFallback?: boolean;
  cacheTtlMs?: number;
  fetchTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

export interface NavSnapshotEnvelope {
  snapshot: SignedNavSnapshot;
  mode: NavFeedMode;
  cached: boolean;
  referenceSource: string;
  spotSource: string;
  referenceUpdatedAtMs: number | null;
  spotUpdatedAtMs: number | null;
}

interface FeedReading {
  price7d: bigint;
  source: string;
  updatedAtMs: number | null;
}

const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
const U32_MAX = 0xffff_ffff;

export function usdToPrice7d(usd: number): bigint {
  if (!Number.isFinite(usd) || usd <= 0) {
    throw new RangeError(`Invalid USD price: ${usd}`);
  }
  const scaled = Math.round(usd * 10_000_000);
  if (!Number.isSafeInteger(scaled) || scaled <= 0) {
    throw new RangeError(`USD price out of 7d safe integer range: ${usd}`);
  }
  return BigInt(scaled);
}

export function computePegDriftBps(referencePrice7d: bigint, spotPrice7d: bigint): number {
  if (referencePrice7d <= 0n || spotPrice7d <= 0n) {
    throw new RangeError("Prices must be positive to compute peg drift");
  }
  const diff = spotPrice7d >= referencePrice7d
    ? spotPrice7d - referencePrice7d
    : referencePrice7d - spotPrice7d;
  const bps = (diff * 10_000n) / referencePrice7d;
  return bps > BigInt(U32_MAX) ? U32_MAX : Number(bps);
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ArbiterNavOracle/0.1",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYahooPrice(
  symbol: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<FeedReading> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=5m`;
  const data = (await fetchJsonWithTimeout(url, fetchImpl, timeoutMs)) as {
    chart?: { result?: Array<{ meta?: { regularMarketPrice?: number; regularMarketTime?: number } }> };
  };
  const meta = data.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number" || meta.regularMarketPrice <= 0) {
    throw new Error(`Yahoo Finance returned no price for ${symbol}`);
  }
  return {
    price7d: usdToPrice7d(meta.regularMarketPrice),
    source: `yahoo:${symbol}`,
    updatedAtMs: typeof meta.regularMarketTime === "number" ? meta.regularMarketTime * 1000 : null,
  };
}

async function fetchDefiLlamaPrice(
  coinId: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<FeedReading> {
  const url = `https://coins.llama.fi/prices/current/${encodeURIComponent(coinId)}`;
  const data = (await fetchJsonWithTimeout(url, fetchImpl, timeoutMs)) as {
    coins?: Record<string, { price?: number; timestamp?: number }>;
  };
  const entry = data.coins?.[coinId];
  if (!entry || typeof entry.price !== "number" || entry.price <= 0) {
    throw new Error(`DefiLlama returned no price for ${coinId}`);
  }
  return {
    price7d: usdToPrice7d(entry.price),
    source: `defillama:${coinId}`,
    updatedAtMs: typeof entry.timestamp === "number" ? entry.timestamp * 1000 : null,
  };
}

async function fetchCoinGeckoPrice(
  coinId: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<FeedReading> {
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coinId)}&vs_currencies=usd&include_last_updated_at=true`;
  const data = (await fetchJsonWithTimeout(url, fetchImpl, timeoutMs)) as Record<
    string,
    { usd?: number; last_updated_at?: number } | undefined
  >;
  const entry = data[coinId];
  if (!entry || typeof entry.usd !== "number" || entry.usd <= 0) {
    throw new Error(`CoinGecko returned no price for ${coinId}`);
  }
  return {
    price7d: usdToPrice7d(entry.usd),
    source: `coingecko:${coinId}`,
    updatedAtMs: typeof entry.last_updated_at === "number" ? entry.last_updated_at * 1000 : null,
  };
}

@Injectable()
export class NavFeedService {
  private readonly logger = new Logger(NavFeedService.name);
  private readonly cache = new Map<string, { expiresAtMs: number; envelope: NavSnapshotEnvelope }>();

  constructor(private readonly opts: NavFeedOptions = {}) {}

  private get mode(): NavFeedMode {
    if (this.opts.mode) return this.opts.mode;
    return process.env.NAV_ORACLE_FEED_MODE?.trim().toLowerCase() === "live" ? "live" : "registry";
  }

  private get allowFallback(): boolean {
    if (this.opts.allowFallback !== undefined) return this.opts.allowFallback;
    return process.env.NAV_ORACLE_ALLOW_FALLBACK?.trim().toLowerCase() === "true";
  }

  private get cacheTtlMs(): number {
    if (this.opts.cacheTtlMs !== undefined) return this.opts.cacheTtlMs;
    const raw = Number(process.env.NAV_ORACLE_CACHE_TTL_MS ?? DEFAULT_CACHE_TTL_MS);
    return Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_CACHE_TTL_MS;
  }

  private get fetchTimeoutMs(): number {
    return this.opts.fetchTimeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  }

  private get fetchImpl(): typeof fetch {
    return this.opts.fetchImpl ?? fetch;
  }

  private now(): number {
    return (this.opts.nowMs ?? Date.now)();
  }

  clearCache(): void {
    this.cache.clear();
  }

  async getSignedSnapshot(assetOrId: AssetConfig | string): Promise<SignedNavSnapshot> {
    return (await this.getSnapshotEnvelope(assetOrId)).snapshot;
  }

  async getSnapshotEnvelope(assetOrId: AssetConfig | string): Promise<NavSnapshotEnvelope> {
    const asset = typeof assetOrId === "string" ? getAssetConfig(assetOrId) : assetOrId;
    if (!asset) {
      throw new NotFoundException(`Unsupported asset: ${String(assetOrId)}`);
    }

    const nowMs = this.now();
    const mode = this.mode;
    if (mode === "registry") {
      const snapshot = createSignedNavSnapshot(asset, { nowMs });
      return {
        snapshot,
        mode: "registry",
        cached: false,
        referenceSource: "registry",
        spotSource: "registry",
        referenceUpdatedAtMs: nowMs,
        spotUpdatedAtMs: nowMs,
      };
    }

    const hit = this.cache.get(asset.assetId);
    if (hit && nowMs < hit.expiresAtMs) {
      return { ...hit.envelope, cached: true };
    }

    try {
      const { reference, spot } = await this.fetchLivePair(asset);
      const pegDriftBps = computePegDriftBps(reference.price7d, spot.price7d);
      const snapshot = signNavSnapshot({
        assetId: asset.assetId,
        referencePrice7d: reference.price7d.toString(),
        spotPrice7d: spot.price7d.toString(),
        pegDriftBps,
        observedAtMs: nowMs,
        source: `${reference.source}+${spot.source}`,
      });
      const envelope: NavSnapshotEnvelope = {
        snapshot,
        mode: "live",
        cached: false,
        referenceSource: reference.source,
        spotSource: spot.source,
        referenceUpdatedAtMs: reference.updatedAtMs,
        spotUpdatedAtMs: spot.updatedAtMs,
      };
      this.cache.set(asset.assetId, { expiresAtMs: nowMs + this.cacheTtlMs, envelope });
      return envelope;
    } catch (err) {
      const msg = (err as Error).message;
      if (this.allowFallback) {
        this.logger.warn(`Live NAV feed failed for ${asset.assetId} (${msg}); falling back to registry`);
        const snapshot = createSignedNavSnapshot(asset, { nowMs });
        return {
          snapshot: { ...snapshot, source: "arbiter-nav-registry-fallback" },
          mode: "live",
          cached: false,
          referenceSource: "registry-fallback",
          spotSource: "registry-fallback",
          referenceUpdatedAtMs: nowMs,
          spotUpdatedAtMs: nowMs,
        };
      }
      throw new ServiceUnavailableException(`Live NAV feed unavailable for ${asset.assetId}: ${msg}`);
    }
  }

  private async fetchLivePair(
    asset: AssetConfig,
  ): Promise<{ reference: FeedReading; spot: FeedReading }> {
    const feeds = asset.oracleFeeds;
    const fetchImpl = this.fetchImpl;
    const timeoutMs = this.fetchTimeoutMs;

    let spot: FeedReading | null = null;
    const errors: string[] = [];

    if (feeds?.llamaCoinId) {
      try {
        spot = await fetchDefiLlamaPrice(feeds.llamaCoinId, fetchImpl, timeoutMs);
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
    if (!spot && feeds?.coingeckoId) {
      try {
        spot = await fetchCoinGeckoPrice(feeds.coingeckoId, fetchImpl, timeoutMs);
      } catch (err) {
        errors.push((err as Error).message);
      }
    }

    let reference: FeedReading | null = null;
    if (feeds?.yahooSymbol) {
      try {
        reference = await fetchYahooPrice(feeds.yahooSymbol, fetchImpl, timeoutMs);
      } catch (err) {
        errors.push((err as Error).message);
      }
    }

    if (!reference && spot) {
      reference = spot;
    } else if (!spot && reference) {
      spot = reference;
    }

    if (!reference || !spot) {
      throw new Error(errors.join("; ") || `No live oracle feeds configured for ${asset.assetId}`);
    }
    return { reference, spot };
  }

  async listAll(): Promise<NavSnapshotEnvelope[]> {
    const assets = Object.values(ASSET_REGISTRY);
    const settled = await Promise.allSettled(assets.map((asset) => this.getSnapshotEnvelope(asset)));
    const results: NavSnapshotEnvelope[] = [];
    for (const item of settled) {
      if (item.status === "fulfilled") results.push(item.value);
    }
    return results;
  }
}

@ApiTags("oracle")
@Controller("v1/oracle")
export class OracleController {
  constructor(private readonly navFeed: NavFeedService) {}

  @Get("nav")
  listNav() {
    return this.navFeed.listAll();
  }

  @Get("nav/:assetId")
  getNav(@Param("assetId") assetId: string) {
    return this.navFeed.getSnapshotEnvelope(assetId);
  }
}

@Global()
@Module({
  controllers: [OracleController],
  providers: [{ provide: NavFeedService, useFactory: () => new NavFeedService() }],
  exports: [NavFeedService],
})
export class OracleModule {}
