import { PROTOCOL_30 } from "@arbiter/config";
import { describe, expect, it, vi } from "vitest";
import {
  compareParityConfigs,
  detectSagaStateDrift,
  findTtlBumpCandidates,
  pollAxelarGmpStatus,
} from "./index.js";

describe("Arbiter Indexer & TTL Keeper", () => {
  it("detects dual-side parity mismatches between Soroban and EVM", () => {
    const base = {
      paused: false,
      perTxCap7d: "5000000000",
      rollingWindowCap7d: "25000000000",
      rollingWindowSec: 86400,
    };
    expect(compareParityConfigs(base, base).inSync).toBe(true);

    const diff = compareParityConfigs(base, { ...base, paused: true, perTxCap7d: "1000" });
    expect(diff.inSync).toBe(false);
    expect(diff.mismatches).toHaveLength(2);
  });

  it("flags saga state drift cleanly", () => {
    expect(detectSagaStateDrift("LEG_DISPATCHED", "SETTLED").drifted).toBe(true);
    expect(detectSagaStateDrift("SETTLED", "SETTLED").drifted).toBe(false);
  });

  it("selects Soroban entries approaching Protocol 30 TTL archival threshold", () => {
    const current = 1_000_000;
    const entries = [
      {
        contractName: "intent-escrow",
        contractId: "C1",
        keyLabel: "intent:1",
        storageType: "persistent" as const,
        liveUntilLedger: current + 500_000, // below ~120d threshold -> bump!
      },
      {
        contractName: "intent-escrow",
        contractId: "C1",
        keyLabel: "intent:2",
        storageType: "persistent" as const,
        liveUntilLedger: current + PROTOCOL_30.maxEntryTtlLedgers, // healthy
      },
    ];
    const candidates = findTtlBumpCandidates(entries, current);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.keyLabel).toBe("intent:1");
    expect(candidates[0]?.recommendedExtendTo).toBe(PROTOCOL_30.maxEntryTtlLedgers);
  });

  it("maps Axelar GMP executed status cleanly", async () => {
    const mockFetch = vi.fn(
      async () => new Response(JSON.stringify({ data: [{ status: "executed" }] }), { status: 200 }),
    );
    const res = await pollAxelarGmpStatus({
      apiUrl: "https://testnet.api.axelarscan.io",
      txHashOrMessageId: "0xabc",
      fetchImpl: mockFetch,
    });
    expect(res.subStep).toBe("PROOF_EXECUTED");
  });
});
