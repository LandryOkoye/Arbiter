import type { CapitalRail, DestChainKey, MessagingRail, RouteLeg } from "@arbiter/types";
import { CHAIN_REGISTRY, getAssetConfig, normalize7ToDecimals } from "@arbiter/config";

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
}

export interface ScanRequest {
  assetId: string;
  destChain: DestChainKey;
  amountIn7d: bigint;
  referencePrice7d: bigint;
  assetDecimals?: number;
}

/**
 * Aggregates quotes across Stellar venues (SDEX/Soroban AMMs), capital rails
 * (Circle CCTP domain 27 primary, LayerZero USDT0 for non-CCTP chains),
 * and destination DEX/RFQ pools.
 */
export function scanVenueQuotes(req: ScanRequest): VenueQuote[] {
  const asset = getAssetConfig(req.assetId);
  if (asset?.isPermissioned) {
    throw new Error(`Permissioned asset ${req.assetId} is not supported in M1`);
  }
  const assetDecimals = req.assetDecimals ?? asset?.decimals ?? 18;
  const chain = CHAIN_REGISTRY[req.destChain];
  const supportsCctp = chain.cctpDomain !== null;
  const capitalRail: CapitalRail = supportsCctp ? "CIRCLE_CCTP" : "LAYERZERO_USDT0";
  const messagingRail: MessagingRail = chain.defaultMessagingRail;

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
