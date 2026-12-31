import { getAssetConfig } from "@arbiter/config";
import { ServiceUnavailableException } from "@nestjs/common";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IntentsService } from "../intents/intents.module";
import { PolicyService } from "../policy/policy.module";
import { computePegDriftBps, NavFeedService, usdToPrice7d } from "./nav-feed";
import {
  getNavOraclePublicKeyHex,
  signNavSnapshot,
  verifySignedNavSnapshot,
} from "./nav-oracle";

const TEST_ORACLE_SECRET = Keypair.random().secret();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("NAV oracle live feed", () => {
  const prevSecret = process.env.NAV_ORACLE_SECRET;

  beforeEach(() => {
    process.env.NAV_ORACLE_SECRET = TEST_ORACLE_SECRET;
  });

  afterEach(() => {
    if (prevSecret === undefined) {
      delete process.env.NAV_ORACLE_SECRET;
    } else {
      process.env.NAV_ORACLE_SECRET = prevSecret;
    }
    vi.restoreAllMocks();
  });

  it("converts USD floats to 7-decimal bigints and rejects invalid values", () => {
    expect(usdToPrice7d(337.33)).toBe(3_373_300_000n);
    expect(usdToPrice7d(1.1581)).toBe(11_581_000n);
    expect(() => usdToPrice7d(0)).toThrow(RangeError);
    expect(() => usdToPrice7d(-5)).toThrow(RangeError);
    expect(() => usdToPrice7d(Number.NaN)).toThrow(RangeError);
    expect(() => usdToPrice7d(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });

  it("computes symmetric peg drift in basis points", () => {
    expect(computePegDriftBps(2_000_000_000n, 2_000_000_000n)).toBe(0);
    expect(computePegDriftBps(7_897_400_000n, 7_870_000_000n)).toBe(34);
    expect(computePegDriftBps(3_373_300_000n, 3_381_700_000n)).toBe(24);
    expect(computePegDriftBps(100n, 1_000_000_000_000n)).toBe(0xffff_ffff);
    expect(() => computePegDriftBps(0n, 100n)).toThrow(RangeError);
    expect(() => computePegDriftBps(100n, 0n)).toThrow(RangeError);
  });

  it("serves deterministic registry snapshots with zero drift in registry mode", async () => {
    const fixedNow = 1_800_000_000_000;
    const service = new NavFeedService({ mode: "registry", nowMs: () => fixedNow });
    const env = await service.getSnapshotEnvelope("bAAPL");
    const asset = getAssetConfig("bAAPL")!;

    expect(env.mode).toBe("registry");
    expect(env.cached).toBe(false);
    expect(env.referenceSource).toBe("registry");
    expect(env.spotSource).toBe("registry");
    expect(env.snapshot.referencePrice7d).toBe(asset.referencePrice7d.toString());
    expect(env.snapshot.spotPrice7d).toBe(asset.referencePrice7d.toString());
    expect(env.snapshot.pegDriftBps).toBe(0);
    expect(env.snapshot.observedAtMs).toBe(fixedNow);
    expect(
      verifySignedNavSnapshot(env.snapshot, {
        expectedOraclePublicKeyHex: getNavOraclePublicKeyHex(),
        nowMs: fixedNow,
        maxAgeMs: 300_000,
      }),
    ).toBe(true);
  });

  it("fetches Yahoo reference + DefiLlama spot, signs real drift, and caches within TTL", async () => {
    let now = 1_800_000_000_000;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("coins.llama.fi")) {
        return jsonResponse({
          coins: {
            "ethereum:0x1e2c4fb7ede391d116e6b41cd0608260e8801d59": {
              price: 787.0,
              timestamp: 1_799_999_900,
            },
          },
        });
      }
      if (url.includes("query1.finance.yahoo.com")) {
        return jsonResponse({
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 789.74,
                  regularMarketTime: 1_799_990_000,
                },
              },
            ],
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const service = new NavFeedService({
      mode: "live",
      cacheTtlMs: 60_000,
      fetchImpl,
      nowMs: () => now,
    });

    const first = await service.getSnapshotEnvelope("bCSPX");
    expect(first.mode).toBe("live");
    expect(first.cached).toBe(false);
    expect(first.referenceSource).toBe("yahoo:CSPX.L");
    expect(first.spotSource).toBe("defillama:ethereum:0x1e2c4fb7ede391d116e6b41cd0608260e8801d59");
    expect(first.referenceUpdatedAtMs).toBe(1_799_990_000_000);
    expect(first.spotUpdatedAtMs).toBe(1_799_999_900_000);
    expect(first.snapshot.observedAtMs).toBe(now);
    expect(first.snapshot.referencePrice7d).toBe("7897400000");
    expect(first.snapshot.spotPrice7d).toBe("7870000000");
    expect(first.snapshot.pegDriftBps).toBe(34);
    expect(
      verifySignedNavSnapshot(first.snapshot, {
        expectedOraclePublicKeyHex: getNavOraclePublicKeyHex(),
        nowMs: now,
        maxAgeMs: 300_000,
      }),
    ).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    now += 30_000;
    const cached = await service.getSnapshotEnvelope("bCSPX");
    expect(cached.cached).toBe(true);
    expect(cached.snapshot.observedAtMs).toBe(1_800_000_000_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    now += 35_000;
    const refreshed = await service.getSnapshotEnvelope("bCSPX");
    expect(refreshed.cached).toBe(false);
    expect(refreshed.snapshot.observedAtMs).toBe(now);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("falls back from DefiLlama to CoinGecko when DefiLlama errors", async () => {
    const now = 1_800_000_000_000;
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.includes("coins.llama.fi")) return jsonResponse({ error: "down" }, 503);
      if (url.includes("api.coingecko.com")) {
        return jsonResponse({
          "backed-cspx-core-s-p-500": {
            usd: 785.0,
            last_updated_at: 1_799_999_800,
          },
        });
      }
      if (url.includes("query1.finance.yahoo.com")) {
        return jsonResponse({
          chart: { result: [{ meta: { regularMarketPrice: 789.74, regularMarketTime: 1_799_990_000 } }] },
        });
      }
      return jsonResponse({}, 404);
    });

    const service = new NavFeedService({ mode: "live", fetchImpl, nowMs: () => now });
    const env = await service.getSnapshotEnvelope("bCSPX");
    expect(env.spotSource).toBe("coingecko:backed-cspx-core-s-p-500");
    expect(env.snapshot.spotPrice7d).toBe("7850000000");
    expect(env.snapshot.pegDriftBps).toBe(computePegDriftBps(7_897_400_000n, 7_850_000_000n));
  });

  it("fails closed when live feeds fail and allowFallback is false, and falls back when true", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ error: "boom" }, 502));
    const strict = new NavFeedService({ mode: "live", allowFallback: false, fetchImpl });
    await expect(strict.getSnapshotEnvelope("bAAPL")).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    const relaxed = new NavFeedService({ mode: "live", allowFallback: true, fetchImpl });
    const fallback = await relaxed.getSnapshotEnvelope("bAAPL");
    expect(fallback.referenceSource).toBe("registry-fallback");
    expect(fallback.snapshot.source).toBe("arbiter-nav-registry-fallback");
    expect(fallback.snapshot.pegDriftBps).toBe(0);
    expect(verifySignedNavSnapshot(fallback.snapshot)).toBe(true);
  });

  it("PolicyService rejects trades when live peg drift breaches policy circuit breaker", async () => {
    const now = Date.now();
    const drifted = signNavSnapshot({
      assetId: "bAAPL",
      referencePrice7d: "3373300000",
      spotPrice7d: "3410000000",
      pegDriftBps: computePegDriftBps(3_373_300_000n, 3_410_000_000n),
      observedAtMs: now,
      source: "yahoo:AAPL+coingecko:apple-xstock",
    });
    const navFeed = {
      getSignedSnapshot: vi.fn(async () => drifted),
    } as unknown as NavFeedService;
    const prisma = {
      policyMirror: {
        findUnique: vi.fn(async () => ({
          paused: false,
          maxTradeSize7d: "100000000000",
          maxSlippageBps: 100,
          maxPegDriftBps: 50,
          hitlThreshold7d: "10000000000",
          approvedVenues: ["mock-rwa"],
          approvedIssuers: ["backed"],
          approvedChains: ["base-sepolia"],
          approvedRecipients: [],
          complianceMode: "PERMISSIONLESS",
        })),
      },
    };
    const service = new PolicyService(prisma as any, {} as any, {} as any, navFeed);
    const result = await service.checkPolicy({
      ownerAddress: "GAOWNER",
      callerAddress: "GAOWNER",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      venue: "mock-rwa",
      issuer: "backed",
      amountIn7d: "100000000",
      maxSlippageBps: 50,
    });

    expect(navFeed.getSignedSnapshot).toHaveBeenCalledTimes(1);
    expect(result.allowed).toBe(false);
    expect(result.violations.some((v) => v.includes("Peg drift 108 bps breaches circuit breaker 50 bps"))).toBe(true);
    expect(result.navSnapshot?.pegDriftBps).toBe(108);
  });

  it("IntentsService.buildCreateIntentTx reuses fresh stored navSnapshot when price matches", async () => {
    const owner = "GCOUEOXBV4JPQRVHXT7RCSA7H4JZMLJ2TOZP6G4WU6PCGV6IXP6MGEJS";
    const now = Date.now();
    const storedNav = signNavSnapshot({
      assetId: "bAAPL",
      referencePrice7d: "3373300000",
      spotPrice7d: "3381700000",
      pegDriftBps: 24,
      observedAtMs: now - 30_000,
      source: "yahoo:AAPL+coingecko:apple-xstock",
    });
    const intent = {
      intentId: "0x" + "11".repeat(32),
      ownerAddress: owner,
      destChain: "base-sepolia",
      destRecipient: "0x" + "22".repeat(32),
      assetId: "bAAPL",
      venue: "mock-rwa",
      issuer: "backed",
      assetProvenance: "CANONICAL",
      amountIn7d: "20000000",
      minOutRaw: "58000000000000000",
      maxSlippageBps: 50,
      benchmarkPrice7d: "3373300000",
      routeHash: "0x" + "33".repeat(32),
      benchmarkRoute: { navSnapshot: storedNav },
      state: "INTENT_CREATED",
      stellarTxHash: null,
      createdAtMs: BigInt(now - 30_000),
      auctionDeadlineMs: BigInt(now),
      fillDeadlineMs: BigInt(now + 270_000),
    };
    const prisma = { intent: { findUnique: vi.fn(async () => intent) } };
    const auth = { verifyToken: vi.fn(async () => ({ address: owner })) };
    const soroban = { buildCreateIntentTx: vi.fn(async (input: any) => ({ xdr: "ok", nav: input.nav })) };
    const navFeed = { getSignedSnapshot: vi.fn() };

    const service = new IntentsService(
      prisma as any,
      {} as any,
      auth as any,
      {} as any,
      soroban as any,
      navFeed as any,
    );

    const built = await service.buildCreateIntentTx("Bearer token", intent.intentId, {
      ownerAddress: owner,
    });
    expect(built.nav).toEqual(storedNav);
    expect(navFeed.getSignedSnapshot).not.toHaveBeenCalled();

    intent.benchmarkRoute = {
      navSnapshot: { ...storedNav, observedAtMs: now - 250_000 },
    };
    const refreshedNav = signNavSnapshot({
      ...storedNav,
      observedAtMs: now,
    });
    navFeed.getSignedSnapshot.mockResolvedValueOnce(refreshedNav);
    const rebuilt = await service.buildCreateIntentTx("Bearer token", intent.intentId, {
      ownerAddress: owner,
    });
    expect(navFeed.getSignedSnapshot).toHaveBeenCalledTimes(1);
    expect(rebuilt.nav).toEqual(refreshedNav);
  });
});
