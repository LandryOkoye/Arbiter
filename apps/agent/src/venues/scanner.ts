import type { CapitalRail, DestChainKey, MessagingRail, RouteLeg } from "@arbiter/types";
import { CHAIN_REGISTRY, getAssetConfig, normalize7ToDecimals } from "@arbiter/config";
import type { Address } from "viem";
import {
  createViemEvmQuoteClient,
  fetchEvmMockAdapterQuote,
  fetchHorizonSdexQuote,
  fetchHttpRfqQuote,
  fetchUniswapV3Quote,
  isEvmAddress,
  type EvmQuoteClient,
  type HorizonAssetSpec,
  type RawVenueQuoteResult,
} from "./live-quoters.js";

export interface VenueQuote {
  venue: string;
  chain: string;
  expectedOut7d: bigint;
  feeUsd7d: bigint;
  priceImpactBps: number;
  etaSec: number;
  capitalRail: CapitalRail;
  messagingRail: MessagingRail;
  legs: RouteLeg[];
  source: string;
  live: boolean;
  observedAtMs?: number;
  feeTier?: number;
  blockNumber?: bigint;
  meta?: Record<string, string | number | boolean>;
}

export interface ScanRequest {
  assetId: string;
  destChain: DestChainKey;
  amountIn7d: bigint;
  referencePrice7d: bigint;
  assetDecimals?: number;
}

export type QuoteMode = "live" | "synthetic";

export interface LiveScanOptions {
  mode?: QuoteMode;
  allowFallback?: boolean;
  horizonUrl?: string;
  stellarBuyingAsset?: HorizonAssetSpec;
  stellarSellingAsset?: HorizonAssetSpec;
  evmRpcUrl?: string;
  evmClient?: EvmQuoteClient;
  usdcAddress?: string;
  tokenOutAddress?: string;
  mockSwapAdapterAddress?: string;
  uniswapQuoterV2Address?: string;
  uniswapFeeTiers?: readonly number[];
  rfqQuoteUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: number;
}

export interface LiveScanResult {
  quotes: VenueQuote[];
  live: boolean;
  warnings: string[];
}

function resolveQuoteMode(mode?: QuoteMode): QuoteMode {
  if (mode) return mode;
  return process.env.AGENT_QUOTE_MODE?.trim().toLowerCase() === "synthetic"
    ? "synthetic"
    : "live";
}

function resolveAllowFallback(allowFallback?: boolean): boolean {
  if (allowFallback !== undefined) return allowFallback;
  return process.env.AGENT_QUOTE_ALLOW_FALLBACK?.trim().toLowerCase() !== "false";
}

function toVenueQuote(
  raw: RawVenueQuoteResult,
  req: ScanRequest,
  capitalRail: CapitalRail,
  messagingRail: MessagingRail,
  supportsCctp: boolean,
): VenueQuote {
  const netIn7d = req.amountIn7d > raw.feeUsd7d ? req.amountIn7d - raw.feeUsd7d : 0n;
  const bridgeOut6d = netIn7d / 10n;
  const legs: RouteLeg[] =
    raw.source === "live-horizon-sdex"
      ? [
          {
            venue: raw.venue,
            chain: "stellar-testnet",
            tokenIn: "USDC",
            tokenOut: req.assetId,
            amountIn: req.amountIn7d.toString(),
            expectedOut: raw.expectedOutRaw.toString(),
            feeUsd7d: raw.feeUsd7d.toString(),
            estimatedEtaSec: raw.etaSec,
          },
        ]
      : [
          {
            venue: supportsCctp ? "circle-cctp-domain-27" : "layerzero-usdt0",
            chain: "stellar-testnet",
            tokenIn: "USDC",
            tokenOut: supportsCctp ? "USDC" : "USDT0",
            amountIn: req.amountIn7d.toString(),
            expectedOut: bridgeOut6d.toString(),
            feeUsd7d: raw.feeUsd7d.toString(),
            estimatedEtaSec: Math.round(raw.etaSec * 0.75),
          },
          {
            venue: raw.venue,
            chain: req.destChain,
            tokenIn: supportsCctp ? "USDC" : "USDT0",
            tokenOut: req.assetId,
            amountIn: bridgeOut6d.toString(),
            expectedOut: raw.expectedOutRaw.toString(),
            feeUsd7d: "0",
            estimatedEtaSec: Math.round(raw.etaSec * 0.25),
          },
        ];

  return {
    venue: raw.venue,
    chain: raw.source === "live-horizon-sdex" ? "stellar-testnet" : req.destChain,
    expectedOut7d: raw.expectedOut7d,
    feeUsd7d: raw.feeUsd7d,
    priceImpactBps: raw.priceImpactBps,
    etaSec: raw.etaSec,
    capitalRail,
    messagingRail,
    legs,
    source: raw.source,
    live: true,
    observedAtMs: raw.observedAtMs,
    feeTier: raw.feeTier,
    blockNumber: raw.blockNumber,
    meta: raw.meta,
  };
}

/**
 * Deterministic synthetic quotes used in offline tests or when live venue quotes fail
 * and fallback is permitted.
 */
export function scanVenueQuotes(
  req: ScanRequest,
  source: "synthetic" | "synthetic-fallback" = "synthetic",
): VenueQuote[] {
  const asset = getAssetConfig(req.assetId);
  if (asset?.isPermissioned) {
    throw new Error(`Permissioned asset ${req.assetId} is not supported in M1`);
  }
  const assetDecimals = req.assetDecimals ?? asset?.decimals ?? 18;
  const chain = CHAIN_REGISTRY[req.destChain];
  const supportsCctp = chain.cctpDomain !== null;
  const capitalRail: CapitalRail = supportsCctp ? "CIRCLE_CCTP" : "LAYERZERO_USDT0";
  const messagingRail: MessagingRail = chain.defaultMessagingRail;
  const observedAtMs = Date.now();

  const candidates = [
    { venue: "mock-rwa", feeBps: 25n, impactBps: 12, etaSec: 60 },
    { venue: "uniswap-v3", feeBps: 18n, impactBps: 8, etaSec: 65 },
    { venue: "rfq-institutional", feeBps: 12n, impactBps: 4, etaSec: 40 },
  ];

  return candidates.map((c) => {
    const feeUsd7d = (req.amountIn7d * c.feeBps) / 10_000n;
    const impactLoss7d = (req.amountIn7d * BigInt(c.impactBps)) / 10_000n;
    const netIn7d = req.amountIn7d - feeUsd7d - impactLoss7d;
    const expectedOut7d = (netIn7d * 10_000_000n) / req.referencePrice7d;
    const bridgeOut6d = netIn7d / 10n;

    return {
      venue: c.venue,
      chain: req.destChain,
      expectedOut7d,
      feeUsd7d,
      priceImpactBps: c.impactBps,
      etaSec: c.etaSec,
      capitalRail,
      messagingRail,
      source,
      live: false,
      observedAtMs,
      legs: [
        {
          venue: supportsCctp ? "circle-cctp-domain-27" : "layerzero-usdt0",
          chain: "stellar-testnet",
          tokenIn: "USDC",
          tokenOut: supportsCctp ? "USDC" : "USDT0",
          amountIn: req.amountIn7d.toString(),
          expectedOut: bridgeOut6d.toString(),
          feeUsd7d: feeUsd7d.toString(),
          estimatedEtaSec: Math.round(c.etaSec * 0.75),
        },
        {
          venue: c.venue,
          chain: req.destChain,
          tokenIn: supportsCctp ? "USDC" : "USDT0",
          tokenOut: req.assetId,
          amountIn: bridgeOut6d.toString(),
          expectedOut: normalize7ToDecimals(expectedOut7d, assetDecimals).toString(),
          feeUsd7d: "0",
          estimatedEtaSec: Math.round(c.etaSec * 0.25),
        },
      ],
    };
  });
}

/**
 * Aggregates live quotes across configured Stellar Horizon SDEX orderbooks,
 * EVM on-chain adapters (MockRwaSwapAdapter / Uniswap V3 QuoterV2), and HTTP RFQ desks.
 * Never mixes synthetic fallback quotes with live quotes when at least one live quote succeeds.
 */
export async function scanVenueQuotesLive(
  req: ScanRequest,
  opts: LiveScanOptions = {},
): Promise<LiveScanResult> {
  const asset = getAssetConfig(req.assetId);
  if (asset?.isPermissioned) {
    throw new Error(`Permissioned asset ${req.assetId} is not supported in M1`);
  }

  const mode = resolveQuoteMode(opts.mode);
  if (mode === "synthetic") {
    return {
      quotes: scanVenueQuotes(req, "synthetic"),
      live: false,
      warnings: [],
    };
  }

  const assetDecimals = req.assetDecimals ?? asset?.decimals ?? 18;
  const chain = CHAIN_REGISTRY[req.destChain];
  const supportsCctp = chain.cctpDomain !== null;
  const capitalRail: CapitalRail = supportsCctp ? "CIRCLE_CCTP" : "LAYERZERO_USDT0";
  const messagingRail: MessagingRail = chain.defaultMessagingRail;
  const allowFallback = resolveAllowFallback(opts.allowFallback);
  const nowMs = opts.nowMs ?? Date.now();

  const tasks: Array<{ name: string; run: () => Promise<RawVenueQuoteResult> }> = [];

  const horizonUrl = opts.horizonUrl ?? process.env.STELLAR_HORIZON_URL;
  if (horizonUrl && opts.stellarBuyingAsset && opts.stellarSellingAsset) {
    tasks.push({
      name: "stellar-sdex",
      run: () =>
        fetchHorizonSdexQuote({
          horizonUrl,
          buyingAsset: opts.stellarBuyingAsset!,
          sellingAsset: opts.stellarSellingAsset!,
          amountIn7d: req.amountIn7d,
          assetDecimals,
          fetchImpl: opts.fetchImpl,
          timeoutMs: opts.timeoutMs,
          nowMs,
        }),
    });
  }

  const usdcAddress =
    opts.usdcAddress ??
    (req.destChain === "base-sepolia" ? process.env.BASE_SEPOLIA_USDC_ADDRESS : undefined) ??
    chain.usdcAddress;
  const tokenOutAddress =
    opts.tokenOutAddress ??
    (req.destChain === "base-sepolia" ? process.env.EVM_MOCK_RWA_ADDRESS : undefined);
  const mockAdapterAddress =
    opts.mockSwapAdapterAddress ??
    (req.destChain === "base-sepolia" ? process.env.EVM_MOCK_SWAP_ADAPTER_ADDRESS : undefined);
  const uniswapQuoterAddress = opts.uniswapQuoterV2Address ?? chain.uniswapV3QuoterV2;
  const evmRpcUrl =
    opts.evmRpcUrl ??
    (req.destChain === "base-sepolia" ? process.env.BASE_SEPOLIA_RPC_URL : undefined) ??
    chain.defaultRpcUrl;

  const shouldCreateEvmClient =
    !opts.evmClient &&
    isEvmAddress(usdcAddress) &&
    isEvmAddress(tokenOutAddress) &&
    (isEvmAddress(mockAdapterAddress) || isEvmAddress(uniswapQuoterAddress));
  const evmClient =
    opts.evmClient ?? (shouldCreateEvmClient ? createViemEvmQuoteClient(evmRpcUrl) : undefined);

  if (evmClient && isEvmAddress(usdcAddress) && isEvmAddress(tokenOutAddress)) {
    if (isEvmAddress(mockAdapterAddress)) {
      tasks.push({
        name: "mock-rwa",
        run: () =>
          fetchEvmMockAdapterQuote({
            client: evmClient,
            adapterAddress: mockAdapterAddress as Address,
            tokenIn: usdcAddress as Address,
            tokenOut: tokenOutAddress as Address,
            amountIn7d: req.amountIn7d,
            referencePrice7d: req.referencePrice7d,
            assetDecimals,
            destChain: req.destChain,
            nowMs,
          }),
      });
    }
    if (isEvmAddress(uniswapQuoterAddress)) {
      tasks.push({
        name: "uniswap-v3",
        run: () =>
          fetchUniswapV3Quote({
            client: evmClient,
            quoterAddress: uniswapQuoterAddress as Address,
            tokenIn: usdcAddress as Address,
            tokenOut: tokenOutAddress as Address,
            amountIn7d: req.amountIn7d,
            referencePrice7d: req.referencePrice7d,
            assetDecimals,
            destChain: req.destChain,
            feeTiers: opts.uniswapFeeTiers,
            nowMs,
          }),
      });
    }
  }

  const rfqUrl = opts.rfqQuoteUrl ?? process.env.AGENT_RFQ_QUOTE_URL?.trim();
  if (rfqUrl) {
    tasks.push({
      name: "rfq-institutional",
      run: () =>
        fetchHttpRfqQuote({
          url: rfqUrl,
          req: {
            assetId: req.assetId,
            destChain: req.destChain,
            amountIn7d: req.amountIn7d,
            referencePrice7d: req.referencePrice7d,
            assetDecimals,
            capitalRail,
            messagingRail,
          },
          fetchImpl: opts.fetchImpl,
          timeoutMs: opts.timeoutMs,
          nowMs,
        }),
    });
  }

  const warnings: string[] = [];
  const liveQuotes: VenueQuote[] = [];

  if (tasks.length === 0) {
    warnings.push(`No live venue quoters configured for ${req.assetId} on ${req.destChain}`);
  } else {
    const settled = await Promise.allSettled(tasks.map((t) => t.run()));
    for (let i = 0; i < settled.length; i++) {
      const outcome = settled[i]!;
      const taskName = tasks[i]!.name;
      if (outcome.status === "fulfilled") {
        liveQuotes.push(
          toVenueQuote(outcome.value, req, capitalRail, messagingRail, supportsCctp),
        );
      } else {
        warnings.push(`${taskName}: ${(outcome.reason as Error).message}`);
      }
    }
  }

  if (liveQuotes.length > 0) {
    return { quotes: liveQuotes, live: true, warnings };
  }

  if (!allowFallback) {
    throw new Error(
      `All live venue quoters failed for ${req.assetId} on ${req.destChain}: ${warnings.join("; ")}`,
    );
  }

  return {
    quotes: scanVenueQuotes(req, "synthetic-fallback"),
    live: false,
    warnings,
  };
}
