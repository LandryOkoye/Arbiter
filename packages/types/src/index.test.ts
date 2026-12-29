import { describe, expect, it } from "vitest";
import {
  canTransitionSaga,
  classifyStellarAddress,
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
