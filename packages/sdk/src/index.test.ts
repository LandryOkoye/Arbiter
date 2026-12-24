import { describe, expect, it, vi } from "vitest";
import {
  formatUnits,
  normalize18To7,
  normalize6To7,
  normalize7To18,
  normalize7To6,
  parseStellarAddress,
  parseUnits,
  preflightClassicAccount,
} from "./index.js";

describe("decimals (golden vectors matching Rust & Solidity)", () => {
  it("normalizes 7 <-> 6 with exact dust", () => {
    const res = normalize7To6(10_000_007n);
    expect(res.amount).toBe(1_000_000n);
    expect(res.dust).toBe(7n);
    expect(normalize6To7(res.amount).amount + res.dust).toBe(10_000_007n);
  });

  it("normalizes 18 <-> 7 with exact dust", () => {
    const raw = 12_345_678_901_234_567_890n;
    const res = normalize18To7(raw);
    expect(res.amount).toBe(123_456_789n);
    expect(res.dust).toBe(1_234_567_890n);
    expect(normalize7To18(res.amount).amount + res.dust).toBe(raw);
  });

  it("parses and formats human decimal strings safely", () => {
    expect(parseUnits("250.5", 7)).toBe(2_505_000_000n);
    expect(formatUnits(2_505_000_000n, 7)).toBe("250.5");
  });
});

describe("CAP-84 strkey parsing", () => {
  it("parses W... muxed contract addresses", () => {
    const parsed = parseStellarAddress(`W${"D".repeat(68)}`);
    expect(parsed.kind).toBe("muxed_contract");
    expect(parsed.isMuxed).toBe(true);
    expect(parsed.isContract).toBe(true);
  });
});

describe("preflightClassicAccount", () => {
  it("flags missing G... account cleanly", async () => {
    const mockFetch = vi.fn(async () => new Response(null, { status: 404 }));
    const res = await preflightClassicAccount({
      horizonUrl: "https://horizon-testnet.stellar.org",
      address: `G${"A".repeat(55)}`,
      fetchImpl: mockFetch,
    });
    expect(res.ready).toBe(false);
    expect(res.exists).toBe(false);
  });

  it("passes funded G... account with matching authorized trustline", async () => {
    const issuer = `G${"B".repeat(55)}`;
    const mockFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            subentry_count: 1,
            balances: [
              { asset_type: "native", balance: "25.0000000" },
              { asset_code: "USDC", asset_issuer: issuer, balance: "100.0", is_authorized: true },
            ],
          }),
          { status: 200 },
        ),
    );
    const res = await preflightClassicAccount({
      horizonUrl: "https://horizon-testnet.stellar.org",
      address: `G${"A".repeat(55)}`,
      requiredAssetCode: "USDC",
      requiredAssetIssuer: issuer,
      fetchImpl: mockFetch,
    });
    expect(res.ready).toBe(true);
    expect(res.hasReserve).toBe(true);
    expect(res.hasTrustline).toBe(true);
  });
});
