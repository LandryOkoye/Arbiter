import { describe, expect, it, vi } from "vitest";
import {
  LiveBaseSepoliaExecutor,
  buildGearBPlan,
  classifyAssetProvenance,
  computeBenchmarkRoute,
  evaluatePegHealth,
  normalizeEvmPrivateKey,
  parseNaturalLanguageIntent,
  pollCircleIrisAttestation,
  selectAuctionWinner,
  shouldTriggerTimeoutRefund,
} from "./index.js";

describe("Arbiter Agent & Router", () => {
  it("classifies canonical vs wrapped vs unverified provenance", () => {
    expect(classifyAssetProvenance("bAAPL", "base-sepolia")).toBe("CANONICAL");
    expect(classifyAssetProvenance("bAAPL", "solana")).toBe("WRAPPED");
    expect(classifyAssetProvenance("UNKNOWN", "base-sepolia")).toBe("UNVERIFIED");
  });

  it("detects peg drift circuit breaker breaches", () => {
    const ok = evaluatePegHealth({
      assetId: "bAAPL",
      referencePrice7d: 2_000_000_000n,
      spotPrice7d: 2_002_000_000n,
      maxPegDriftBps: 50,
    });
    expect(ok.healthy).toBe(true);
    expect(ok.snapshot.pegDriftBps).toBe(10);

    const breach = evaluatePegHealth({
      assetId: "bAAPL",
      referencePrice7d: 2_000_000_000n,
      spotPrice7d: 2_040_000_000n,
      maxPegDriftBps: 50,
    });
    expect(breach.healthy).toBe(false);
  });

  it("computes best net-execution benchmark route (CCTP on Base Sepolia, USDT0 on non-CCTP)", () => {
    const res = computeBenchmarkRoute({
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: 5_000_000_000n,
      referencePrice7d: 2_000_000_000n,
      maxSlippageBps: 50,
    });
    expect(res.route.capitalRail).toBe("CIRCLE_CCTP");
    expect(res.route.messagingRail).toBe("AXELAR_GMP");
    expect(BigInt(res.route.minOutRaw) < BigInt(res.route.expectedOutRaw)).toBe(true);
  });

  it("quotes 200 USDC at $200/share using registered token decimals", () => {
    const res = computeBenchmarkRoute({
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: 2_000_000_000n,
      referencePrice7d: 2_000_000_000n,
      maxSlippageBps: 50,
    });
    expect(res.route.benchmarkPrice7d).toBe("2000000000");
    expect(BigInt(res.route.expectedOut7d)).toBeGreaterThan(9_900_000n);
    expect(BigInt(res.route.expectedOut7d)).toBeLessThan(10_000_000n);
    expect(res.route.expectedOutRaw).toBe(
      (BigInt(res.route.expectedOut7d) * 10n ** 11n).toString(),
    );

    const sixDecimals = computeBenchmarkRoute({
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: 2_000_000_000n,
      referencePrice7d: 2_000_000_000n,
      maxSlippageBps: 50,
      assetDecimals: 6,
    });
    expect(sixDecimals.route.expectedOutRaw).toBe(
      (BigInt(sixDecimals.route.expectedOut7d) / 10n).toString(),
    );
    expect(sixDecimals.route.expectedOutRaw).not.toBe(
      (BigInt(sixDecimals.route.expectedOut7d) * 10n ** 11n).toString(),
    );
  });

  it("rejects permissioned assets in M1", () => {
    expect(() =>
      computeBenchmarkRoute({
        assetId: "USDY",
        destChain: "base-sepolia",
        amountIn7d: 1_000_000_000n,
        referencePrice7d: 10_700_000n,
        maxSlippageBps: 50,
      }),
    ).toThrow(/Permissioned asset/);
  });

  it("selects highest beating solver bid in Gear A or falls back to Gear B", () => {
    const now = Date.now();
    const fallback = selectAuctionWinner({
      benchmarkOutRaw: 1_000_000n,
      nowMs: now,
      bids: [
        {
          bidId: "b1",
          intentId: "0x1",
          solver: "slow",
          destChain: "base-sepolia",
          promisedOutRaw: "999999",
          promisedOut7d: "999",
          validUntilMs: now + 10_000,
          signature: "0xsig",
        },
      ],
    });
    expect(fallback.gear).toBe("DIRECT_ROUTE");

    const win = selectAuctionWinner({
      benchmarkOutRaw: 1_000_000n,
      nowMs: now,
      bids: [
        {
          bidId: "b2",
          intentId: "0x1",
          solver: "solver-alpha",
          destChain: "base-sepolia",
          promisedOutRaw: "1050000",
          promisedOut7d: "1050",
          validUntilMs: now + 10_000,
          signature: "0xsig",
        },
      ],
    });
    expect(win.gear).toBe("SOLVER_AUCTION");
    expect(win.winningBid?.solver).toBe("solver-alpha");
  });

  it("builds Gear B CCTP plan, polls Iris, and detects timeout", async () => {
    const plan = buildGearBPlan(10_000_007n, `G${"A".repeat(55)}`);
    expect(plan.cctpDomain).toBe(27);
    expect(plan.amountIn6d).toBe("1000000");
    expect(plan.dust7d).toBe("7");
    expect(plan.requiresRecipientPreflight).toBe(true);

    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ status: "complete", attestation: "0xabc" }), { status: 200 }),
    );
    const att = await pollCircleIrisAttestation({
      irisApiUrl: "https://iris-api-sandbox.circle.com",
      messageHash: "0x123",
      fetchImpl: mockFetch,
    });
    expect(att.status).toBe("complete");
    expect(shouldTriggerTimeoutRefund(1000, 2000)).toBe(true);
  });

  it("parses natural-language trade into a policy-checked draft", () => {
    const draft = parseNaturalLanguageIntent("Buy $500 of bAAPL on Base Sepolia under 40 bps slippage");
    expect(draft).not.toBeNull();
    expect(draft?.assetId).toBe("bAAPL");
    expect(draft?.destChain).toBe("base-sepolia");
    expect(draft?.amountIn7d).toBe("5000000000");
    expect(draft?.maxSlippageBps).toBe(40);
    expect(draft?.requiresPolicyCheck).toBe(true);
    expect(draft?.requiresWalletSignature).toBe(true);
  });

  it("normalizes EVM private keys with or without 0x prefix", () => {
    const raw = "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    expect(normalizeEvmPrivateKey(raw)).toBe(`0x${raw}`);
    expect(normalizeEvmPrivateKey(`0x${raw}`)).toBe(`0x${raw}`);
    expect(normalizeEvmPrivateKey(`  0X${raw}  `)).toBe(`0x${raw}`);
    expect(() => normalizeEvmPrivateKey("not-a-key")).toThrow(/Invalid EVM private key/);

    const exec = new LiveBaseSepoliaExecutor({
      rpcUrl: "https://sepolia.base.org",
      privateKey: raw,
      messageTransmitterV2: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    });
    expect(exec.address).toBe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
  });
});
