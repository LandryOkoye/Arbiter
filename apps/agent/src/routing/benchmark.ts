import { getAssetConfig, normalize7ToDecimals } from "@arbiter/config";
import type { BenchmarkRoute, DestChainKey } from "@arbiter/types";
import { createHash } from "node:crypto";
import { scanVenueQuotes } from "../venues/scanner.js";

/**
 * Selects the best net-execution benchmark route (factoring price impact, fees, and ETA)
 * and outputs a deterministically hashed `BenchmarkRoute`.
 */
export function computeBenchmarkRoute(params: {
  assetId: string;
  destChain: DestChainKey;
  amountIn7d: bigint;
  referencePrice7d: bigint;
  maxSlippageBps: number;
  assetDecimals?: number;
  nowMs?: number;
}): { bestVenue: string; route: BenchmarkRoute } {
  const asset = getAssetConfig(params.assetId);
  if (asset?.isPermissioned) {
    throw new Error(`Permissioned asset ${params.assetId} is not supported in M1`);
  }
  const assetDecimals = params.assetDecimals ?? asset?.decimals ?? 18;
  const quotes = scanVenueQuotes({
    assetId: params.assetId,
    destChain: params.destChain,
    amountIn7d: params.amountIn7d,
    referencePrice7d: params.referencePrice7d,
    assetDecimals,
  });

  // Net-execution score penalizes slow routes slightly (~0.05 bps per extra second).
  const ranked = [...quotes].sort((a, b) => {
    const scoreA = a.expectedOut7d - BigInt(Math.round(a.etaSec * 5));
    const scoreB = b.expectedOut7d - BigInt(Math.round(b.etaSec * 5));
    return scoreB > scoreA ? 1 : scoreB < scoreA ? -1 : 0;
  });

  const best = ranked[0];
  if (!best) {
    throw new Error(`No quotes available for ${params.assetId} on ${params.destChain}`);
  }

  const minOut7d = (best.expectedOut7d * BigInt(10_000 - params.maxSlippageBps)) / 10_000n;
  const expectedOutRaw = normalize7ToDecimals(best.expectedOut7d, assetDecimals);
  const minOutRaw = normalize7ToDecimals(minOut7d, assetDecimals);
  const computedAtMs = params.nowMs ?? Date.now();

  const routeHash =
    "0x" +
    createHash("sha256")
      .update(
        JSON.stringify({
          assetId: params.assetId,
          destChain: params.destChain,
          venue: best.venue,
          amountIn7d: params.amountIn7d.toString(),
          expectedOut7d: best.expectedOut7d.toString(),
          minOutRaw: minOutRaw.toString(),
        }),
      )
      .digest("hex");

  return {
    bestVenue: best.venue,
    route: {
      routeHash,
      capitalRail: best.capitalRail,
      messagingRail: best.messagingRail,
      legs: best.legs,
      benchmarkPrice7d: params.referencePrice7d.toString(),
      expectedOutRaw: expectedOutRaw.toString(),
      expectedOut7d: best.expectedOut7d.toString(),
      minOutRaw: minOutRaw.toString(),
      totalFee7d: best.feeUsd7d.toString(),
      totalEtaSec: best.etaSec,
      computedAtMs,
    },
  };
}
