import { describe, expect, it, vi } from "vitest";
import { computeBenchmarkRouteLive } from "../routing/benchmark.js";
import {
  computeImpactBpsVsReference,
  fetchEvmMockAdapterQuote,
  fetchHorizonSdexQuote,
  fetchHttpRfqQuote,
  fetchUniswapV3Quote,
  scaleRawTo7d,
  simulateOrderbookBuy,
  type EvmQuoteClient,
} from "./live-quoters.js";
import { scanVenueQuotesLive } from "./scanner.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const;
const RWA = "0x2BCF675A744d568107b1F67AC63f1640770E72AE" as const;
const ADAPTER = "0x97921cEdCC4Fb622FcaF6f1A9836c8Ae4F1d5C68" as const;
const QUOTER = "0xC5290058841028F1614F3A6F0F5816cAd0df5E27" as const;

describe("Live venue quoters", () => {
  it("scales raw token amounts to 7 decimals and computes reference impact bps", () => {
    expect(scaleRawTo7d(100_000_000_000_000_000n, 18)).toBe(1_000_000n);
    expect(scaleRawTo7d(1_234_567n, 7)).toBe(1_234_567n);
    expect(scaleRawTo7d(1_000_000n, 6)).toBe(10_000_000n);
    expect(() => scaleRawTo7d(1n, 19)).toThrow(RangeError);

    expect(computeImpactBpsVsReference(2_000_000_000n, 2_000_000_000n, 10_000_000n)).toBe(0);
    expect(computeImpactBpsVsReference(2_000_000_000n, 2_000_000_000n, 10_500_000n)).toBe(0);
    expect(computeImpactBpsVsReference(2_000_000_000n, 2_000_000_000n, 9_900_000n)).toBe(100);
  });

  it("walks Horizon orderbook asks to compute weighted fill price and depth impact", () => {
    const sim = simulateOrderbookBuy(
      [
        { price: "2.00", amount: "5.0", price_r: { n: 2, d: 1 } },
        { price: "2.20", amount: "10.0", price_r: { n: 11, d: 5 } },
      ],
      210_000_000n, // 21 USDC -> 5 @ 2.00 ($10) + 5 @ 2.20 ($11) = 10 base
    );
    expect(sim.expectedOut7d).toBe(100_000_000n);
    expect(sim.topPrice).toBe(2);
    expect(sim.effectivePrice).toBeCloseTo(2.1, 8);
    expect(sim.priceImpactBps).toBe(500);
    expect(sim.filledLevels).toBe(2);
    expect(sim.unfilledIn7d).toBe(0n);

    const partial = simulateOrderbookBuy([{ price: "2.0", amount: "5.0" }], 200_000_000n);
    expect(partial.unfilledIn7d).toBe(100_000_000n);
    expect(() => simulateOrderbookBuy([], 10_000_000n)).toThrow(/no ask liquidity/);
  });

  it("queries Horizon SDEX orderbook with base/counter params inverted correctly", async () => {
    let seenUrl = "";
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      seenUrl = String(input);
      return jsonResponse({
        asks: [{ price: "0.50", amount: "100.0", price_r: { n: 1, d: 2 } }],
      });
    });

    const quote = await fetchHorizonSdexQuote({
      horizonUrl: "https://horizon-testnet.stellar.org",
      buyingAsset: { code: "XLM" },
      sellingAsset: { code: "USDC", issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5" },
      amountIn7d: 100_000_000n, // 10 USDC -> 20 XLM
      assetDecimals: 7,
      fetchImpl,
      nowMs: 1_800_000_000_000,
    });

    expect(seenUrl).toContain("selling_asset_type=native");
    expect(seenUrl).toContain("buying_asset_code=USDC");
    expect(quote.venue).toBe("stellar-sdex");
    expect(quote.source).toBe("live-horizon-sdex");
    expect(quote.expectedOut7d).toBe(200_000_000n);
    expect(quote.expectedOutRaw).toBe(200_000_000n);
    expect(quote.priceImpactBps).toBe(0);
  });

  it("quotes live on-chain MockRwaSwapAdapter rateWad and rejects zero rates", async () => {
    const client: EvmQuoteClient = {
      readRateWad: vi.fn(async () => ({
        rateWad: 5_000_000_000_000_000_000_000_000_000n, // $200/bAAPL
        blockNumber: 123456n,
      })),
      quoteUniswapV3Single: vi.fn(),
    };

    const quote = await fetchEvmMockAdapterQuote({
      client,
      adapterAddress: ADAPTER,
      tokenIn: USDC,
      tokenOut: RWA,
      amountIn7d: 200_000_000n, // 20 USDC
      referencePrice7d: 2_000_000_000n, // $200
      assetDecimals: 18,
      destChain: "base-sepolia",
      nowMs: 1_800_000_000_000,
    });

    expect(quote.source).toBe("live-evm-adapter");
    expect(quote.expectedOutRaw).toBe(100_000_000_000_000_000n); // 0.1 bAAPL
    expect(quote.expectedOut7d).toBe(1_000_000n);
    expect(quote.blockNumber).toBe(123456n);
    expect(quote.priceImpactBps).toBe(0);

    const zeroClient: EvmQuoteClient = {
      readRateWad: vi.fn(async () => ({ rateWad: 0n })),
      quoteUniswapV3Single: vi.fn(),
    };
    await expect(
      fetchEvmMockAdapterQuote({
        client: zeroClient,
        adapterAddress: ADAPTER,
        tokenIn: USDC,
        tokenOut: RWA,
        amountIn7d: 200_000_000n,
        referencePrice7d: 2_000_000_000n,
        assetDecimals: 18,
        destChain: "base-sepolia",
      }),
    ).rejects.toThrow(/rateWad is zero/);
  });

  it("picks the best Uniswap V3 QuoterV2 fee tier and ignores reverting tiers", async () => {
    const client: EvmQuoteClient = {
      readRateWad: vi.fn(),
      quoteUniswapV3Single: vi.fn(async ({ fee }) => {
        if (fee === 100) throw new Error("pool not initialized");
        if (fee === 500) return { amountOut: 99_500_000_000_000_000n, blockNumber: 55n };
        if (fee === 3000) return { amountOut: 100_200_000_000_000_000n, blockNumber: 55n };
        return { amountOut: 0n, blockNumber: 55n };
      }),
    };

    const quote = await fetchUniswapV3Quote({
      client,
      quoterAddress: QUOTER,
      tokenIn: USDC,
      tokenOut: RWA,
      amountIn7d: 200_000_000n,
      referencePrice7d: 2_000_000_000n,
      assetDecimals: 18,
      destChain: "base-sepolia",
    });

    expect(quote.venue).toBe("uniswap-v3");
    expect(quote.source).toBe("live-uniswap-v3");
    expect(quote.feeTier).toBe(3000);
    expect(quote.expectedOutRaw).toBe(100_200_000_000_000_000n);
    expect(quote.feeUsd7d).toBe(600_000n); // 0.30% of 20 USDC
  });

  it("posts RFQ requests and parses live desk quotes", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        venue: "rfq-desk-a",
        expectedOutRaw: "101000000000000000",
        feeUsd7d: "200000",
        etaSec: 25,
      }),
    );

    const quote = await fetchHttpRfqQuote({
      url: "https://rfq.example/quote",
      req: {
        assetId: "bAAPL",
        destChain: "base-sepolia",
        amountIn7d: 200_000_000n,
        referencePrice7d: 2_000_000_000n,
        assetDecimals: 18,
        capitalRail: "CIRCLE_CCTP",
        messagingRail: "AXELAR_GMP",
      },
      fetchImpl,
    });

    expect(quote.venue).toBe("rfq-desk-a");
    expect(quote.source).toBe("live-rfq");
    expect(quote.expectedOut7d).toBe(1_010_000n);
    expect(quote.etaSec).toBe(25);
  });

  it("never mixes synthetic quotes with live quotes, and handles fallback vs strict mode", async () => {
    const client: EvmQuoteClient = {
      readRateWad: vi.fn(async () => ({
        rateWad: 5_000_000_000_000_000_000_000_000_000n,
        blockNumber: 42n,
      })),
      quoteUniswapV3Single: vi.fn(async () => {
        throw new Error("no pool");
      }),
    };

    const res = await scanVenueQuotesLive(
      {
        assetId: "bAAPL",
        destChain: "base-sepolia",
        amountIn7d: 200_000_000n,
        referencePrice7d: 2_000_000_000n,
      },
      {
        mode: "live",
        evmClient: client,
        usdcAddress: USDC,
        tokenOutAddress: RWA,
        mockSwapAdapterAddress: ADAPTER,
        uniswapQuoterV2Address: QUOTER,
      },
    );

    expect(res.live).toBe(true);
    expect(res.quotes).toHaveLength(1);
    expect(res.quotes[0]!.source).toBe("live-evm-adapter");
    expect(res.quotes[0]!.live).toBe(true);
    expect(res.warnings.some((w) => w.startsWith("uniswap-v3:"))).toBe(true);

    const failingClient: EvmQuoteClient = {
      readRateWad: vi.fn(async () => {
        throw new Error("rpc down");
      }),
      quoteUniswapV3Single: vi.fn(async () => {
        throw new Error("rpc down");
      }),
    };

    const fallback = await scanVenueQuotesLive(
      {
        assetId: "bAAPL",
        destChain: "base-sepolia",
        amountIn7d: 200_000_000n,
        referencePrice7d: 2_000_000_000n,
      },
      {
        mode: "live",
        allowFallback: true,
        evmClient: failingClient,
        usdcAddress: USDC,
        tokenOutAddress: RWA,
        mockSwapAdapterAddress: ADAPTER,
        uniswapQuoterV2Address: QUOTER,
      },
    );
    expect(fallback.live).toBe(false);
    expect(fallback.quotes.every((q) => q.source === "synthetic-fallback" && !q.live)).toBe(true);
    expect(fallback.warnings.length).toBeGreaterThan(0);

    await expect(
      scanVenueQuotesLive(
        {
          assetId: "bAAPL",
          destChain: "base-sepolia",
          amountIn7d: 200_000_000n,
          referencePrice7d: 2_000_000_000n,
        },
        {
          mode: "live",
          allowFallback: false,
          evmClient: failingClient,
          usdcAddress: USDC,
          tokenOutAddress: RWA,
          mockSwapAdapterAddress: ADAPTER,
          uniswapQuoterV2Address: QUOTER,
        },
      ),
    ).rejects.toThrow(/All live venue quoters failed/);
  });

  it("computeBenchmarkRouteLive ranks live quotes and preserves raw output precision", async () => {
    const client: EvmQuoteClient = {
      readRateWad: vi.fn(async () => ({
        rateWad: 5_000_000_000_000_000_000_000_000_000n,
      })),
      quoteUniswapV3Single: vi.fn(async ({ fee }) =>
        fee === 500
          ? { amountOut: 102_500_000_000_000_123n }
          : { amountOut: 0n },
      ),
    };

    const result = await computeBenchmarkRouteLive(
      {
        assetId: "bAAPL",
        destChain: "base-sepolia",
        amountIn7d: 200_000_000n,
        referencePrice7d: 2_000_000_000n,
        maxSlippageBps: 50,
      },
      {
        mode: "live",
        evmClient: client,
        usdcAddress: USDC,
        tokenOutAddress: RWA,
        mockSwapAdapterAddress: ADAPTER,
        uniswapQuoterV2Address: QUOTER,
      },
    );

    expect(result.live).toBe(true);
    expect(result.bestVenue).toBe("uniswap-v3");
    expect(result.route.source).toBe("live-uniswap-v3");
    expect(result.route.live).toBe(true);
    expect(result.route.expectedOutRaw).toBe("102500000000000123");
    expect(BigInt(result.route.minOutRaw)).toBe(
      (102_500_000_000_000_123n * 9950n) / 10_000n,
    );
  });
});
