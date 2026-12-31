import { PROTOCOL_30 } from "@arbiter/config";
import type { PrismaClient } from "@prisma/client";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  IndexerService,
  compareParityConfigs,
  decodeSorobanContractEvent,
  detectSagaStateDrift,
  findTtlBumpCandidates,
  pollAxelarGmpStatus,
  resolveTtlBumpCall,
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
        liveUntilLedger: current + 500_000,
      },
      {
        contractName: "intent-escrow",
        contractId: "C1",
        keyLabel: "intent:2",
        storageType: "persistent" as const,
        liveUntilLedger: current + PROTOCOL_30.maxEntryTtlLedgers,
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

  it("decodes Soroban contractevent payloads for saga states and corporate actions", () => {
    const intentBytes = Buffer.alloc(32, 0x22);
    const settled = decodeSorobanContractEvent({
      ledger: 500,
      txHash: "tx-settled",
      contractId: "CESCROW",
      type: "contract",
      topicCount: 2,
      ledgerClosedAt: "2026-12-31T12:00:00Z",
      topics: ["intent_settled_saga_event", intentBytes],
      value: {
        realized_out_raw: 995_000_000_000_000_000n,
        normalized_out_7d: 9_950_000n,
        dust_7d: 0n,
      },
    });
    expect(settled).toEqual({
      kind: "SAGA_STATE",
      eventName: "intent_settled_saga_event",
      intentId: `0x${"22".repeat(32)}`,
      state: "SETTLED",
      txHash: "tx-settled",
      observedMs: Date.parse("2026-12-31T12:00:00Z"),
      realizedOutRaw: "995000000000000000",
      realizedOut7d: "9950000",
      dust7d: "0",
    });

    const corp = decodeSorobanContractEvent({
      ledger: 501,
      txHash: "tx-corp",
      contractId: "CLEDGER",
      type: "contract",
      topicCount: 2,
      ledgerClosedAt: "2026-12-31T12:01:00Z",
      topics: ["corporate_action_recorded_event", Buffer.alloc(32, 0xaa)],
      value: {
        asset_id: "bAAPL",
        kind: 1,
        ratio_numerator: 10025n,
        ratio_denominator: 10000n,
      },
    });
    expect(corp).toMatchObject({
      kind: "CORPORATE_ACTION",
      actionId: `0x${"aa".repeat(32)}`,
      assetId: "bAAPL",
      actionKind: "DIVIDEND",
      ratioNumerator: "10025",
      ratioDenominator: "10000",
    });
  });

  it("resolves instance and persistent TTL bump methods accurately", () => {
    const owner = Keypair.random().publicKey();
    const idHex = `0x${"ab".repeat(32)}`;
    expect(resolveTtlBumpCall("instance", "intent-escrow:instance")?.method).toBe("bump_instance");
    expect(resolveTtlBumpCall("persistent", `intent:${idHex}`)?.method).toBe("bump_intent_ttl");
    expect(resolveTtlBumpCall("persistent", `record:${idHex}`)?.method).toBe("bump_record_ttl");
    expect(resolveTtlBumpCall("persistent", `policy:${owner}`)?.method).toBe("bump_policy_ttl");
    expect(resolveTtlBumpCall("persistent", `balance:${owner}`)?.method).toBe("bump_balance_ttl");
    expect(resolveTtlBumpCall("persistent", "intent:bad-id")).toBeNull();
  });

  it("bootstraps cursor on empty DB, reconciles events, writes parity snapshots, and bumps persistent TTLs", async () => {
    const intentId = `0x${"33".repeat(32)}`;
    const intents = new Map<string, Record<string, unknown>>([
      [intentId, { intentId, state: "LEG_DISPATCHED", stellarTxHash: "tx-create", axelarMessageId: "0xax" }],
    ]);
    const events: Array<Record<string, unknown>> = [];
    const corpActions = new Map<string, Record<string, unknown>>();
    const cursors = new Map<string, { source: string; lastLedger: bigint }>();
    const paritySnapshots: Array<Record<string, unknown>> = [];
    const ttlEntries = new Map<string, { contractName: string; contractId: string; keyLabel: string; storageType: string; liveUntilLedger: number }>([
      [
        `intent:${intentId}`,
        {
          contractName: "intent-escrow",
          contractId: "CESCROW",
          keyLabel: `intent:${intentId}`,
          storageType: "persistent",
          liveUntilLedger: 1_500_000,
        },
      ],
    ]);

    const prisma = {
      intent: {
        findMany: vi.fn(async () => [...intents.values()].filter((i) => i.state === "LEG_DISPATCHED")),
        findUnique: vi.fn(async ({ where }: { where: { intentId: string } }) => intents.get(where.intentId) ?? null),
        update: vi.fn(async ({ where, data }: { where: { intentId: string }; data: Record<string, unknown> }) => {
          const cur = intents.get(where.intentId)!;
          Object.assign(cur, data);
          return cur;
        }),
      },
      intentEvent: {
        findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
          events.find(
            (ev) =>
              ev.intentId === where.intentId &&
              ev.step === where.step &&
              (where.txHash === undefined || ev.txHash === where.txHash) &&
              (where.source === undefined || ev.source === where.source),
          ) ?? null,
        ),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          events.push(data);
          return data;
        }),
      },
      corporateAction: {
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const existing = corpActions.get(where.actionId);
          corpActions.set(where.actionId, existing ? { ...existing, ...update } : create);
        }),
      },
      indexerCursor: {
        findUnique: vi.fn(async ({ where }: { where: { source: string } }) => cursors.get(where.source) ?? null),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const next = cursors.has(where.source)
            ? { ...cursors.get(where.source)!, ...update }
            : create;
          cursors.set(where.source, next);
          return next;
        }),
      },
      paritySnapshot: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          paritySnapshots.push(data);
          return data;
        }),
      },
      ttlEntry: {
        findMany: vi.fn(async () => [...ttlEntries.values()]),
        upsert: vi.fn(async ({ where, create }: any) => {
          if (!ttlEntries.has(where.keyLabel)) ttlEntries.set(where.keyLabel, create);
          return ttlEntries.get(where.keyLabel);
        }),
        update: vi.fn(async ({ where, data }: any) => {
          Object.assign(ttlEntries.get(where.keyLabel)!, data);
          return ttlEntries.get(where.keyLabel);
        }),
      },
    } as unknown as PrismaClient;

    const submitTtlBump = vi.fn(async () => "bump-tx");
    const fetchEvents = vi.fn(async () => ({
      latestLedger: 1_000_010,
      events: [
        {
          ledger: 1_000_005,
          txHash: "tx-settled-1",
          contractId: "CESCROW",
          type: "contract",
          topicCount: 2,
          ledgerClosedAt: "2026-12-31T12:00:00Z",
          topics: ["intent_settled_saga_event", Buffer.alloc(32, 0x33)],
          value: { realized_out_raw: 100n, normalized_out_7d: 10n, dust_7d: 0n },
        },
        {
          ledger: 1_000_006,
          txHash: "tx-corp-1",
          contractId: "CLEDGER",
          type: "contract",
          topicCount: 2,
          ledgerClosedAt: "2026-12-31T12:00:05Z",
          topics: ["corporate_action_recorded_event", Buffer.alloc(32, 0x44)],
          value: { asset_id: "bAAPL", kind: 0, ratio_numerator: 2n, ratio_denominator: 1n },
        },
      ],
    }));

    const svc = new IndexerService(
      prisma,
      {
        axelarApiUrl: "https://testnet.api.axelarscan.io",
        stellarRpcUrl: "https://soroban-testnet.stellar.org",
        stellarNetworkPassphrase: "Test SDF Network ; September 2015",
        contractIds: ["CESCROW", "CLEDGER"],
        escrowContractId: "CESCROW",
        ledgerContractId: "CLEDGER",
        keeperSecret: Keypair.random().secret(),
        evmRpcUrl: "https://sepolia.base.org",
        evmDestRouterAddress: "0x31D611C9A8369bB05E25a4ADcFc3D393BeD77884",
        parityIntervalMs: 0,
      },
      10_000,
      {
        pollAxelar: vi.fn(async () => ({
          rail: "AXELAR_GMP" as const,
          refId: "0xax",
          subStep: "PROOF_EXECUTED" as const,
          observedAtMs: Date.now(),
        })),
        fetchLatestLedger: vi.fn(async () => 1_000_000),
        fetchEvents,
        fetchSorobanParity: vi.fn(async () => ({
          paused: false,
          perTxCap7d: "50000000000",
          rollingWindowCap7d: "250000000000",
          rollingWindowSec: 86_400,
        })),
        fetchEvmParity: vi.fn(async () => ({
          paused: true,
          perTxCap7d: 50_000_000_000n,
          rollingWindowCap7d: 250_000_000_000n,
          rollingWindowSec: 86_400n,
          observedAtMs: Date.now(),
        })),
        submitTtlBump,
      },
    );

    await svc.tick();

    expect(fetchEvents).toHaveBeenCalledWith(expect.objectContaining({ startLedger: 999_950 }));
    expect(cursors.get("stellar:testnet")?.lastLedger).toBe(1_000_010n);
    expect(intents.get(intentId)?.state).toBe("SETTLED");
    expect(intents.get(intentId)?.realizedOut7d).toBe("10");
    expect(corpActions.has(`0x${"44".repeat(32)}`)).toBe(true);
    expect(paritySnapshots).toHaveLength(2);
    expect(paritySnapshots[0]?.inSync).toBe(false);
    expect((paritySnapshots[0]?.mismatches as string[])[0]).toContain("paused mismatch");
    expect(submitTtlBump).toHaveBeenCalledWith(expect.objectContaining({ method: "bump_intent_ttl" }));
    expect(submitTtlBump).toHaveBeenCalledWith(expect.objectContaining({ method: "bump_instance" }));
    expect(ttlEntries.get(`intent:${intentId}`)?.liveUntilLedger).toBe(
      1_000_010 + PROTOCOL_30.maxEntryTtlLedgers,
    );

    // Re-running tick should not duplicate the indexed event.
    await svc.tick();
    expect(events.filter((e) => e.step === "intent_settled_saga_event")).toHaveLength(1);
    expect(events.filter((e) => e.step === "PROOF_EXECUTED")).toHaveLength(1);
  });
});
