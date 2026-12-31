import { describe, expect, it } from "vitest";
import {
  bytes32ToEvmAddress,
  canTransitionSaga,
  classifyStellarAddress,
  computeTermsHash,
  evmAddressToBytes32,
  isValidEvmAddress,
  isValidStellarAddress,
} from "./index.js";

describe("classifyStellarAddress", () => {
  it("recognizes classic G, contract C, muxed M, and CAP-84 W addresses", () => {
    const g = `G${"A".repeat(55)}`;
    const c = `C${"B".repeat(55)}`;
    const m = `M${"C".repeat(68)}`;
    const w = `W${"D".repeat(68)}`;

    expect(classifyStellarAddress(g)).toBe("account");
    expect(classifyStellarAddress(c)).toBe("contract");
    expect(classifyStellarAddress(m)).toBe("muxed_account");
    expect(classifyStellarAddress(w)).toBe("muxed_contract");
    expect(isValidStellarAddress(w)).toBe(true);
    expect(classifyStellarAddress("INVALID")).toBeNull();
  });

  it("validates EVM addresses", () => {
    expect(isValidEvmAddress("0x5A4fA5187BddD93097dE4F6062a2E96C82Ea2d61")).toBe(true);
    expect(isValidEvmAddress("0x1234")).toBe(false);
  });

  it("converts EVM addresses to canonical left-padded bytes32", () => {
    const bytes32 = evmAddressToBytes32("0x5A4fA5187BddD93097dE4F6062a2E96C82Ea2d61");
    expect(bytes32).toBe("0x0000000000000000000000005a4fa5187bddd93097de4f6062a2e96c82ea2d61");
    expect(bytes32ToEvmAddress(bytes32)).toBe("0x5a4fa5187bddd93097de4f6062a2e96c82ea2d61");
    expect(() => evmAddressToBytes32("0x1234")).toThrow(/Invalid EVM address/);
  });
});

describe("canTransitionSaga", () => {
  it("enforces mandatory Async Saga transitions", () => {
    expect(canTransitionSaga("INTENT_CREATED", "AUCTION_OPEN")).toBe(true);
    expect(canTransitionSaga("INTENT_CREATED", "TIMED_OUT")).toBe(true);
    expect(canTransitionSaga("INTENT_CREATED", "REFUNDED")).toBe(true);
    expect(canTransitionSaga("AUCTION_OPEN", "LEG_DISPATCHED")).toBe(true);
    expect(canTransitionSaga("AUCTION_OPEN", "TIMED_OUT")).toBe(true);
    expect(canTransitionSaga("AUCTION_OPEN", "REFUNDED")).toBe(true);
    expect(canTransitionSaga("LEG_DISPATCHED", "SETTLED")).toBe(true);
    expect(canTransitionSaga("LEG_DISPATCHED", "TIMED_OUT")).toBe(true);
    expect(canTransitionSaga("TIMED_OUT", "REFUNDED")).toBe(true);

    expect(canTransitionSaga("INTENT_CREATED", "SETTLED")).toBe(false);
    expect(canTransitionSaga("SETTLED", "REFUNDED")).toBe(false);
    expect(canTransitionSaga("REFUNDED", "LEG_DISPATCHED")).toBe(false);
  });
});

describe("computeTermsHash", () => {
  it("matches the Soroban contract shared vector", () => {
    const hash = computeTermsHash({
      owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      destRecipient: "0x0000000000000000000000003333333333333333333333333333333333333333",
      amountIn7d: "2000000000",
      minOutRaw: "1000000",
      ttlSec: 300,
      auctionDurationSec: 30,
    });
    expect(hash).toBe(
      "70834e5f4cf4cf114504e28400b189150dce2797ce9c1ea60c6d68e90e6a12f0",
    );
  });

  it("accepts mixed-case 64-hex recipients and rejects anything else", () => {
    const base = {
      owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: "2000000000",
      minOutRaw: "1000000",
      ttlSec: 300,
      auctionDurationSec: 30,
    };
    const lower = "0x0000000000000000000000003333333333333333333333333333333333333333";
    const mixed = "0x0000000000000000000000003333333333333333333333333333333333333333".replace(
      "3333333333333333",
      "333333333333333A",
    );
    expect(computeTermsHash({ ...base, destRecipient: mixed })).not.toBe(
      computeTermsHash({ ...base, destRecipient: lower }),
    );
    expect(computeTermsHash({ ...base, destRecipient: mixed })).toBe(
      computeTermsHash({ ...base, destRecipient: mixed.toLowerCase() }),
    );

    expect(() => computeTermsHash({ ...base, destRecipient: "0x1234" })).toThrow(/64 hex/);
    expect(() =>
      computeTermsHash({
        ...base,
        destRecipient: "0x" + "g".repeat(64),
      }),
    ).toThrow(/64 hex/);
    expect(() =>
      computeTermsHash({
        ...base,
        destRecipient: "0x" + "A".repeat(63),
      }),
    ).toThrow(/64 hex/);
  });

  it("produces a different hash when any term changes", () => {
    const base = {
      owner: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      destRecipient: "0x0000000000000000000000003333333333333333333333333333333333333333",
      amountIn7d: "2000000000",
      minOutRaw: "1000000",
      ttlSec: 300,
      auctionDurationSec: 30,
    };
    const h1 = computeTermsHash(base);
    const h2 = computeTermsHash({ ...base, amountIn7d: "3000000000" });
    const h3 = computeTermsHash({ ...base, destRecipient: "0x0000000000000000000000009999999999999999999999999999999999999999" });
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h2).not.toBe(h3);
  });
});
