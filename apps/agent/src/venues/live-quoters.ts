import { CHAIN_REGISTRY } from "@arbiter/config";
import { normalize7To6 } from "@arbiter/sdk";
import type { CapitalRail, DestChainKey, MessagingRail } from "@arbiter/types";
import { createPublicClient, http, parseAbi, type Address, type Hex } from "viem";

const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
const DEFAULT_UNISWAP_FEE_TIERS = [100, 500, 3000, 10000] as const;

const MOCK_ADAPTER_RATE_ABI = parseAbi([
  "function rateWad(address tokenIn, address tokenOut) view returns (uint256)",
]);

const UNISWAP_QUOTER_V2_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export interface HorizonAssetSpec {
  code: string;
  issuer?: string;
}

export interface HorizonOrderbookLevel {
  price: string;
  amount: string;
  price_r?: { n: number; d: number };
}

export interface HorizonOrderbookResponse {
  bids?: HorizonOrderbookLevel[];
  asks?: HorizonOrderbookLevel[];
}

export interface RawVenueQuoteResult {
  venue: string;
  source: string;
  expectedOut7d: bigint;
  expectedOutRaw: bigint;
  feeUsd7d: bigint;
  priceImpactBps: number;
  etaSec: number;
  observedAtMs: number;
  feeTier?: number;
  blockNumber?: bigint;
  meta?: Record<string, string | number | boolean>;
}

export interface EvmQuoteClient {
  readRateWad(params: {
    adapterAddress: Address;
    tokenIn: Address;
    tokenOut: Address;
  }): Promise<{ rateWad: bigint; blockNumber?: bigint }>;
  quoteUniswapV3Single(params: {
    quoterAddress: Address;
    tokenIn: Address;
    tokenOut: Address;
    amountIn: bigint;
    fee: number;
  }): Promise<{ amountOut: bigint; blockNumber?: bigint }>;
}

export interface RfqQuoteRequest {
  assetId: string;
  destChain: DestChainKey;
  amountIn7d: bigint;
  referencePrice7d: bigint;
  assetDecimals: number;
  capitalRail: CapitalRail;
  messagingRail: MessagingRail;
}

export function scaleRawTo7d(amountRaw: bigint, decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new RangeError(`Unsupported token decimals: ${decimals}`);
  }
  if (decimals === 7) return amountRaw;
  if (decimals > 7) return amountRaw / 10n ** BigInt(decimals - 7);
  return amountRaw * 10n ** BigInt(7 - decimals);
}

/**
 * Computes conservative slippage/impact bps when comparing expected output
 * against the oracle reference price. Returns 0 when execution matches or beats NAV.
 */
export function computeImpactBpsVsReference(
  netIn7d: bigint,
  referencePrice7d: bigint,
  expectedOut7d: bigint,
): number {
  if (netIn7d <= 0n || referencePrice7d <= 0n) return 0;
  const fairOut7d = (netIn7d * 10_000_000n) / referencePrice7d;
  if (fairOut7d <= 0n || expectedOut7d >= fairOut7d) return 0;
  const bps = ((fairOut7d - expectedOut7d) * 10_000n) / fairOut7d;
  return bps > 10_000n ? 10_000 : Number(bps);
}

function parsePositiveNumber(value: string): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid positive decimal value: "${value}"`);
  }
  return n;
}

function levelPrice(level: HorizonOrderbookLevel): number {
  if (level.price_r && level.price_r.d > 0 && level.price_r.n > 0) {
    return level.price_r.n / level.price_r.d;
  }
  return parsePositiveNumber(level.price);
}

/**
 * Walks Stellar Horizon orderbook asks to simulate selling `amountIn7d` of counter asset
 * (e.g., USDC) to buy `base` asset (`selling_asset`), returning exact 7d output and depth impact.
 *
 * In Horizon `/order_book?selling=BASE&buying=COUNTER`, `ask.price` is COUNTER per 1 BASE
 * and `ask.amount` is BASE available at that ask level.
 */
export function simulateOrderbookBuy(
  asks: HorizonOrderbookLevel[],
  amountIn7d: bigint,
): {
  expectedOut7d: bigint;
  topPrice: number;
  effectivePrice: number;
  priceImpactBps: number;
  filledLevels: number;
  unfilledIn7d: bigint;
} {
  if (amountIn7d <= 0n) {
    throw new RangeError("amountIn7d must be positive");
  }
  if (!asks.length) {
    throw new Error("Horizon orderbook has no ask liquidity");
  }

  let remainingIn = Number(amountIn7d) / 1e7;
  let totalOutBase = 0;
  let topPrice = 0;
  let filledLevels = 0;

  for (const level of asks) {
    if (remainingIn <= 0) break;
    const price = levelPrice(level);
    const levelBase = parsePositiveNumber(level.amount);
    if (topPrice === 0) topPrice = price;

    const levelCost = levelBase * price;
    if (remainingIn >= levelCost) {
      totalOutBase += levelBase;
      remainingIn -= levelCost;
    } else {
      totalOutBase += remainingIn / price;
      remainingIn = 0;
    }
    filledLevels += 1;
  }

  if (totalOutBase <= 0 || topPrice <= 0) {
    throw new Error("Horizon orderbook yielded zero fillable output");
  }

  const spentIn = Number(amountIn7d) / 1e7 - remainingIn;
  const effectivePrice = spentIn / totalOutBase;
  const impactRaw = Math.max(0, ((effectivePrice - topPrice) / topPrice) * 10_000);
  const priceImpactBps = Math.min(10_000, Math.floor(impactRaw));
  const expectedOut7d = BigInt(Math.floor(totalOutBase * 1e7));
  const unfilledIn7d = BigInt(Math.ceil(Math.max(0, remainingIn) * 1e7));

  return {
    expectedOut7d,
    topPrice,
    effectivePrice,
    priceImpactBps,
    filledLevels,
    unfilledIn7d,
  };
}

function appendHorizonAssetParams(
  params: URLSearchParams,
  prefix: "selling" | "buying",
  asset: HorizonAssetSpec,
) {
  if (asset.code.toUpperCase() === "XLM" && !asset.issuer) {
    params.set(`${prefix}_asset_type`, "native");
    return;
  }
  if (!asset.issuer) {
    throw new Error(`Non-native Stellar asset ${asset.code} requires an issuer`);
  }
  params.set(
    `${prefix}_asset_type`,
    asset.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12",
  );
  params.set(`${prefix}_asset_code`, asset.code);
  params.set(`${prefix}_asset_issuer`, asset.issuer);
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHorizonSdexQuote(params: {
  horizonUrl: string;
  buyingAsset: HorizonAssetSpec;
  sellingAsset: HorizonAssetSpec;
  amountIn7d: bigint;
  assetDecimals: number;
  limit?: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<RawVenueQuoteResult> {
  const search = new URLSearchParams({ limit: String(params.limit ?? 20) });
  // Horizon interprets `selling` as the base asset being purchased off the ask book.
  appendHorizonAssetParams(search, "selling", params.buyingAsset);
  appendHorizonAssetParams(search, "buying", params.sellingAsset);

  const url = `${params.horizonUrl.replace(/\/+$/, "")}/order_book?${search.toString()}`;
  const data = (await fetchJsonWithTimeout(
    url,
    { headers: { Accept: "application/json", "User-Agent": "ArbiterQuoter/0.1" } },
    params.fetchImpl ?? fetch,
    params.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
  )) as HorizonOrderbookResponse;

  const sim = simulateOrderbookBuy(data.asks ?? [], params.amountIn7d);
  if (sim.unfilledIn7d > 0n) {
    throw new Error(
      `Insufficient Horizon SDEX depth for ${params.sellingAsset.code}/${params.buyingAsset.code} (unfilled=${sim.unfilledIn7d.toString()})`,
    );
  }

  const expectedOutRaw =
    params.assetDecimals === 7
      ? sim.expectedOut7d
      : params.assetDecimals > 7
        ? sim.expectedOut7d * 10n ** BigInt(params.assetDecimals - 7)
        : sim.expectedOut7d / 10n ** BigInt(7 - params.assetDecimals);

  return {
    venue: "stellar-sdex",
    source: "live-horizon-sdex",
    expectedOut7d: sim.expectedOut7d,
    expectedOutRaw,
    feeUsd7d: 0n,
    priceImpactBps: sim.priceImpactBps,
    etaSec: 6,
    observedAtMs: params.nowMs ?? Date.now(),
    meta: {
      filledLevels: sim.filledLevels,
      topPrice: sim.topPrice,
      effectivePrice: sim.effectivePrice,
    },
  };
}

export function createViemEvmQuoteClient(rpcUrl: string): EvmQuoteClient {
  const client = createPublicClient({ transport: http(rpcUrl) });
  return {
    async readRateWad({ adapterAddress, tokenIn, tokenOut }) {
      const [rateWad, blockNumber] = await Promise.all([
        client.readContract({
          address: adapterAddress,
          abi: MOCK_ADAPTER_RATE_ABI,
          functionName: "rateWad",
          args: [tokenIn, tokenOut],
        }),
        client.getBlockNumber(),
      ]);
      return { rateWad, blockNumber };
    },
    async quoteUniswapV3Single({ quoterAddress, tokenIn, tokenOut, amountIn, fee }) {
      const [sim, blockNumber] = await Promise.all([
        client.simulateContract({
          address: quoterAddress,
          abi: UNISWAP_QUOTER_V2_ABI,
          functionName: "quoteExactInputSingle",
          args: [
            {
              tokenIn,
              tokenOut,
              amountIn,
              fee,
              sqrtPriceLimitX96: 0n,
            },
          ],
        }),
        client.getBlockNumber(),
      ]);
      return { amountOut: sim.result[0], blockNumber };
    },
  };
}

export async function fetchEvmMockAdapterQuote(params: {
  client: EvmQuoteClient;
  adapterAddress: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountIn7d: bigint;
  referencePrice7d: bigint;
  assetDecimals: number;
  destChain: DestChainKey;
  nowMs?: number;
}): Promise<RawVenueQuoteResult> {
  const { amount: amountIn6d } = normalize7To6(params.amountIn7d);
  if (amountIn6d <= 0n) {
    throw new Error("Normalized 6-decimal input amount must be positive");
  }
  const { rateWad, blockNumber } = await params.client.readRateWad({
    adapterAddress: params.adapterAddress,
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
  });
  if (rateWad <= 0n) {
    throw new Error(`MockRwaSwapAdapter rateWad is zero for ${params.tokenIn} -> ${params.tokenOut}`);
  }
  const expectedOutRaw = (amountIn6d * rateWad) / 10n ** 18n;
  if (expectedOutRaw <= 0n) {
    throw new Error("MockRwaSwapAdapter returned zero output");
  }
  const expectedOut7d = scaleRawTo7d(expectedOutRaw, params.assetDecimals);
  const priceImpactBps = computeImpactBpsVsReference(
    params.amountIn7d,
    params.referencePrice7d,
    expectedOut7d,
  );

  return {
    venue: "mock-rwa",
    source: "live-evm-adapter",
    expectedOut7d,
    expectedOutRaw,
    feeUsd7d: 0n,
    priceImpactBps,
    etaSec: CHAIN_REGISTRY[params.destChain].cctpDomain !== null ? 60 : 90,
    observedAtMs: params.nowMs ?? Date.now(),
    blockNumber,
    meta: { rateWad: rateWad.toString() },
  };
}

export async function fetchUniswapV3Quote(params: {
  client: EvmQuoteClient;
  quoterAddress: Address;
  tokenIn: Address;
  tokenOut: Address;
  amountIn7d: bigint;
  referencePrice7d: bigint;
  assetDecimals: number;
  destChain: DestChainKey;
  feeTiers?: readonly number[];
  nowMs?: number;
}): Promise<RawVenueQuoteResult> {
  const { amount: amountIn6d } = normalize7To6(params.amountIn7d);
  if (amountIn6d <= 0n) {
    throw new Error("Normalized 6-decimal input amount must be positive");
  }
  const tiers = params.feeTiers ?? DEFAULT_UNISWAP_FEE_TIERS;
  const settled = await Promise.allSettled(
    tiers.map(async (fee) => {
      const res = await params.client.quoteUniswapV3Single({
        quoterAddress: params.quoterAddress,
        tokenIn: params.tokenIn,
        tokenOut: params.tokenOut,
        amountIn: amountIn6d,
        fee,
      });
      return { fee, ...res };
    }),
  );

  let best: { fee: number; amountOut: bigint; blockNumber?: bigint } | null = null;
  for (const entry of settled) {
    if (entry.status !== "fulfilled" || entry.value.amountOut <= 0n) continue;
    if (!best || entry.value.amountOut > best.amountOut) {
      best = entry.value;
    }
  }
  if (!best) {
    throw new Error(
      `No active Uniswap V3 pool quoted ${params.tokenIn} -> ${params.tokenOut} across tiers [${tiers.join(",")}]`,
    );
  }

  const expectedOut7d = scaleRawTo7d(best.amountOut, params.assetDecimals);
  const feeUsd7d = (params.amountIn7d * BigInt(best.fee)) / 1_000_000n;
  const netIn7d = params.amountIn7d > feeUsd7d ? params.amountIn7d - feeUsd7d : 0n;
  const priceImpactBps = computeImpactBpsVsReference(
    netIn7d,
    params.referencePrice7d,
    expectedOut7d,
  );

  return {
    venue: "uniswap-v3",
    source: "live-uniswap-v3",
    expectedOut7d,
    expectedOutRaw: best.amountOut,
    feeUsd7d,
    priceImpactBps,
    etaSec: CHAIN_REGISTRY[params.destChain].cctpDomain !== null ? 65 : 95,
    observedAtMs: params.nowMs ?? Date.now(),
    feeTier: best.fee,
    blockNumber: best.blockNumber,
  };
}

export async function fetchHttpRfqQuote(params: {
  url: string;
  req: RfqQuoteRequest;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}): Promise<RawVenueQuoteResult> {
  const data = (await fetchJsonWithTimeout(
    params.url,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": "ArbiterQuoter/0.1",
      },
      body: JSON.stringify({
        assetId: params.req.assetId,
        destChain: params.req.destChain,
        amountIn7d: params.req.amountIn7d.toString(),
        referencePrice7d: params.req.referencePrice7d.toString(),
        assetDecimals: params.req.assetDecimals,
      }),
    },
    params.fetchImpl ?? fetch,
    params.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
  )) as {
    venue?: string;
    expectedOutRaw?: string;
    expectedOut7d?: string;
    feeUsd7d?: string;
    etaSec?: number;
  };

  if (!data.expectedOutRaw) {
    throw new Error("RFQ endpoint returned no expectedOutRaw");
  }
  const expectedOutRaw = BigInt(data.expectedOutRaw);
  const expectedOut7d = data.expectedOut7d
    ? BigInt(data.expectedOut7d)
    : scaleRawTo7d(expectedOutRaw, params.req.assetDecimals);
  if (expectedOutRaw <= 0n || expectedOut7d <= 0n) {
    throw new Error("RFQ endpoint returned non-positive output");
  }
  const feeUsd7d = data.feeUsd7d ? BigInt(data.feeUsd7d) : 0n;
  const netIn7d = params.req.amountIn7d > feeUsd7d ? params.req.amountIn7d - feeUsd7d : 0n;

  return {
    venue: data.venue ?? "rfq-institutional",
    source: "live-rfq",
    expectedOut7d,
    expectedOutRaw,
    feeUsd7d,
    priceImpactBps: computeImpactBpsVsReference(netIn7d, params.req.referencePrice7d, expectedOut7d),
    etaSec: data.etaSec ?? 40,
    observedAtMs: params.nowMs ?? Date.now(),
  };
}

export function isEvmAddress(value: string | undefined): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}
