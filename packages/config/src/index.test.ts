import { describe, expect, it } from "vitest";
import {
  AXELAR_TESTNET,
  CCTP_STELLAR,
  CHAIN_REGISTRY,
  DEFAULT_REFUND_GRACE_SEC,
  MAX_REFUND_GRACE_SEC,
  PROTOCOL_30,
  loadCommonEnv,
  resolveRefundGraceSec,
} from "./index.js";

describe("protocol constants & registry", () => {
  it("matches Protocol 30 TTL and size caps", () => {
    expect(PROTOCOL_30.maxEntryTtlLedgers).toBe(3_110_400);
    expect(PROTOCOL_30.minPersistentTtlLedgers).toBe(2_073_600);
    expect(PROTOCOL_30.minTemporaryTtlLedgers).toBe(17_280);
    expect(PROTOCOL_30.maxWasmBytes).toBe(131_072);
    expect(CCTP_STELLAR.domain).toBe(27);
    expect(AXELAR_TESTNET.baseSepolia.chainName).toBe("base-sepolia");
    expect(CHAIN_REGISTRY["base-sepolia"].chainId).toBe(84532);
  });

  it("parses valid common env with defaults and treats blank refund grace as unset", () => {
    const env = loadCommonEnv({
      DATABASE_URL: "postgresql://arbiter:pass@localhost:5432/arbiter",
    });
    expect(env.STELLAR_NETWORK).toBe("testnet");
    expect(env.AXELAR_EVM_CHAIN_NAME).toBe("base-sepolia");
    expect(env.REFUND_GRACE_SEC).toBe(DEFAULT_REFUND_GRACE_SEC);

    const blankEnv = loadCommonEnv({
      DATABASE_URL: "postgresql://arbiter:pass@localhost:5432/arbiter",
      REFUND_GRACE_SEC: "",
    });
    expect(blankEnv.REFUND_GRACE_SEC).toBe(DEFAULT_REFUND_GRACE_SEC);
  });

  it("validates refund grace bounds and blank/whitespace as default", () => {
    expect(resolveRefundGraceSec(undefined)).toBe(DEFAULT_REFUND_GRACE_SEC);
    expect(resolveRefundGraceSec("")).toBe(DEFAULT_REFUND_GRACE_SEC);
    expect(resolveRefundGraceSec("   ")).toBe(DEFAULT_REFUND_GRACE_SEC);
    expect(resolveRefundGraceSec("21600")).toBe(21_600);
    expect(resolveRefundGraceSec("900")).toBe(900);
    expect(resolveRefundGraceSec(String(MAX_REFUND_GRACE_SEC))).toBe(MAX_REFUND_GRACE_SEC);
    expect(() => resolveRefundGraceSec("899")).toThrow();
    expect(() => resolveRefundGraceSec(String(MAX_REFUND_GRACE_SEC + 1))).toThrow();
    expect(() => resolveRefundGraceSec("not-a-number")).toThrow();
  });
});
