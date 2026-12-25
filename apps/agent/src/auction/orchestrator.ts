import type { ExecutionGear, SolverBid } from "@arbiter/types";

/**
 * Pluggable interface for external solver networks & intent protocols
 * (e.g., NEAR Intents, SODAX, institutional market makers).
 */
export interface IntentProtocolAdapter {
  readonly name: string;
  requestQuote(params: {
    intentId: string;
    assetId: string;
    destChain: string;
    amountIn7d: string;
    minOutRaw: string;
  }): Promise<SolverBid | null>;
}

export interface AuctionDecision {
  gear: ExecutionGear;
  winningBid: SolverBid | null;
  reason: string;
}

/**
 * Gear A Solver Auction selector: picks the highest valid solver bid that beats
 * the agent's benchmark `minOutRaw`; otherwise falls back to Gear B direct routing.
 */
export function selectAuctionWinner(params: {
  bids: SolverBid[];
  benchmarkOutRaw: bigint;
  nowMs?: number;
}): AuctionDecision {
  const nowMs = params.nowMs ?? Date.now();
  const valid = params.bids
    .filter((b) => b.validUntilMs >= nowMs && BigInt(b.promisedOutRaw) >= params.benchmarkOutRaw)
    .sort((a, b) => {
      const diff = BigInt(b.promisedOutRaw) - BigInt(a.promisedOutRaw);
      return diff > 0n ? 1 : diff < 0n ? -1 : 0;
    });

  const winner = valid[0];
  if (!winner) {
    return {
      gear: "DIRECT_ROUTE",
      winningBid: null,
      reason: "No valid solver bid beat the benchmark before auction close — falling back to Gear B",
    };
  }
  return {
    gear: "SOLVER_AUCTION",
    winningBid: winner,
    reason: `Selected solver ${winner.solver} beating benchmark`,
  };
}
