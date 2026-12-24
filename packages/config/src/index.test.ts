import { describe, expect, it } from "vitest";
import { AXELAR_TESTNET, CCTP_STELLAR, CHAIN_REGISTRY, PROTOCOL_30, loadCommonEnv } from "./index.js";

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

  it("parses valid common env with defaults", () => {
    const env = loadCommonEnv({
      DATABASE_URL: "postgresql://arbiter:pass@localhost:5432/arbiter",
    });
    expect(env.STELLAR_NETWORK).toBe("testnet");
    expect(env.AXELAR_EVM_CHAIN_NAME).toBe("base-sepolia");
  });
});
