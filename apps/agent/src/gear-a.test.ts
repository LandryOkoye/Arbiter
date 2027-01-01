import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import {
  LiveSorobanExecutor,
  type LiveBaseSepoliaExecutor,
  type OnChainIntent,
} from "./executor/live-clients.js";
import { AgentRunner } from "./runner.js";

const INTENT_ID = "0x" + "aa".repeat(32);
const DEST_TOKEN = "0x" + "00".repeat(12) + "2bcf675a744d568107b1f67ac63f1640770e72ae";
const DEST_RECIPIENT = "0x" + "00".repeat(12) + "000000000000000000000000000000000000dead";
const SOLVER_EVM = "0xbDD5A7a963EcA056f5A416268B1C2AC833E3e432";
const FILL_PROOF_HASH = ("0x" + "99".repeat(32)) as `0x${string}`;
const FILL_PROOF_PAYLOAD = ("0x" + "ab".repeat(244)) as `0x${string}`;

function createGearAPrisma(opts: {
  nowMs: number;
  bids?: Array<{
    id: string;
    intentId: string;
    solverId: string;
    destChain: string;
    promisedOutRaw: string;
    promisedOut7d: string;
    validUntilMs: bigint;
    signature: string;
    accepted: boolean;
    solver: { id: string; label: string; evmAddr: string; active: boolean; fillsWon: number; fillsFailed: number; avgLatencyMs: number };
  }>;
  intentState?: string;
  jobStep?: string;
}) {
  const intent: Record<string, any> = {
    intentId: INTENT_ID,
    state: opts.intentState ?? "AUCTION_OPEN",
    gear: null,
    winningSolver: null,
    minOutRaw: "10000000000000000",
    amountIn7d: "20000000",
    destChain: "base-sepolia",
    stellarTxHash: "stellar-create-tx",
    auctionDeadlineMs: BigInt(opts.nowMs + 60_000),
    fillDeadlineMs: BigInt(opts.nowMs + 300_000),
    refundDeadlineMs: BigInt(opts.nowMs + 21_900_000),
    createdAtMs: BigInt(opts.nowMs - 5_000),
    updatedAtMs: BigInt(opts.nowMs),
  };
  const bids = (opts.bids ?? []).map((b) => ({ ...b, solver: { ...b.solver } }));
  const solvers = new Map(bids.map((b) => [b.solver.label, b.solver]));
  const jobs = new Map<string, any>([
    [
      "job-1",
      {
        id: "job-1",
        idempotencyKey: `${INTENT_ID}:${(opts.jobStep ?? "CLOSE_AUCTION").toLowerCase()}`,
        intentId: INTENT_ID,
        step: opts.jobStep ?? "CLOSE_AUCTION",
        status: "PENDING",
        attempts: 0,
        payload: { intentId: INTENT_ID },
        runAfter: new Date(opts.nowMs - 1_000),
        createdAt: new Date(opts.nowMs - 1_000),
      },
    ],
  ]);
  const events: any[] = [];

  const prisma = {
    railJob: {
      findMany: vi.fn(async ({ where }: any) =>
        [...jobs.values()].filter(
          (j) =>
            (!where?.status || j.status === where.status) &&
            (!where?.runAfter?.lte || j.runAfter <= where.runAfter.lte),
        ),
      ),
      update: vi.fn(async ({ where, data }: any) => {
        const j = jobs.get(where.id);
        Object.assign(j, data);
        return { ...j };
      }),
      upsert: vi.fn(async ({ where, create, update }: any) => {
        const existing = [...jobs.values()].find((j) => j.idempotencyKey === where.idempotencyKey);
        if (existing) {
          Object.assign(existing, update);
          return { ...existing };
        }
        const id = `job-${jobs.size + 1}`;
        const row = {
          id,
          status: "PENDING",
          attempts: 0,
          createdAt: new Date(),
          runAfter: create.runAfter ?? new Date(),
          ...create,
        };
        jobs.set(id, row);
        return { ...row };
      }),
    },
    intent: {
      findMany: vi.fn(async () => []),
      findUnique: vi.fn(async ({ where }: any) => (where.intentId === INTENT_ID ? { ...intent } : null)),
      update: vi.fn(async ({ data }: any) => {
        Object.assign(intent, data);
        return { ...intent };
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    solverBid: {
      findMany: vi.fn(async ({ where }: any) =>
        bids
          .filter((b) => b.intentId === where.intentId && b.accepted === where.accepted)
          .map((b) => ({ ...b, solver: { ...b.solver } })),
      ),
      update: vi.fn(async ({ where, data }: any) => {
        const b = bids.find((x) => x.id === where.id)!;
        Object.assign(b, data);
        return { ...b };
      }),
    },
    solver: {
      findUnique: vi.fn(async ({ where }: any) => {
        if (where.label) return solvers.get(where.label) ?? null;
        return null;
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const s = solvers.get(where.label);
        if (s) {
          if (data.fillsWon?.increment) s.fillsWon += data.fillsWon.increment;
          if (data.fillsFailed?.increment) s.fillsFailed += data.fillsFailed.increment;
        }
        return { count: s ? 1 : 0 };
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const s = [...solvers.values()].find((x) => x.id === where.id)!;
        Object.assign(s, data);
        return { ...s };
      }),
    },
    intentEvent: {
      create: vi.fn(async ({ data }: any) => {
        events.push(data);
        return data;
      }),
    },
  } as unknown as PrismaClient;

  return { prisma, intent, bids, solvers, jobs, events };
}

describe("Gear A solver auction loop", () => {
  it("selects highest beating bid, dispatches on Soroban, self-fills on SolverSettlementRouter, and settles with stats", async () => {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    let chainState: OnChainIntent = {
      state: "AUCTION_OPEN",
      auctionDeadlineSec: nowSec + 60,
      fillDeadlineSec: nowSec + 300,
      refundDeadlineSec: nowSec + 21_900,
      destChain: "base-sepolia",
      destToken: DEST_TOKEN,
      destRecipient: DEST_RECIPIENT,
      amountIn7d: "20000000",
      minOutRaw: "10000000000000000",
    };

    const soroban = {
      getIntent: vi.fn(async () => ({ ...chainState })),
      selectSolverAndDispatch: vi.fn(async () => {
        chainState = { ...chainState, state: "LEG_DISPATCHED" };
        return "soroban-select-tx";
      }),
      dispatchDirectRoute: vi.fn(),
      getMessagingMode: vi.fn(async () => "MOCK"),
      isPayloadApproved: vi.fn(async () => true),
      settleIntent: vi.fn(async () => {
        chainState = { ...chainState, state: "SETTLED" };
        return "soroban-settle-tx";
      }),
    } as unknown as LiveSorobanExecutor;

    const evm = {
      address: SOLVER_EVM as `0x${string}`,
      solverRouter: "0x800Db8b35B97Bb08a66164C9aDfD2F4850B6867c" as `0x${string}`,
      fillIntentAsSolver: vi.fn(async () => ({
        txHash: ("0x" + "55".repeat(32)) as `0x${string}`,
        messageId: ("0x" + "66".repeat(32)) as `0x${string}`,
        fillProofHash: FILL_PROOF_HASH,
        fillProofPayloadHex: FILL_PROOF_PAYLOAD,
        realizedOutRaw: "10500000000000000",
        realizedOut7d: "105000",
        dustRaw: "0",
      })),
    } as unknown as LiveBaseSepoliaExecutor;

    const { prisma, intent, bids, solvers, events } = createGearAPrisma({
      nowMs,
      bids: [
        {
          id: "bid-low",
          intentId: INTENT_ID,
          solverId: "s-low",
          destChain: "base-sepolia",
          promisedOutRaw: "10100000000000000",
          promisedOut7d: "101000",
          validUntilMs: BigInt(nowMs + 30_000),
          signature: "0xsig1",
          accepted: false,
          solver: { id: "s-low", label: "solver-low", evmAddr: "0x1111111111111111111111111111111111111111", active: true, fillsWon: 0, fillsFailed: 0, avgLatencyMs: 0 },
        },
        {
          id: "bid-win",
          intentId: INTENT_ID,
          solverId: "s-win",
          destChain: "base-sepolia",
          promisedOutRaw: "10500000000000000",
          promisedOut7d: "105000",
          validUntilMs: BigInt(nowMs + 30_000),
          signature: "0xsig2",
          accepted: false,
          solver: { id: "s-win", label: "solver-alpha", evmAddr: SOLVER_EVM, active: true, fillsWon: 0, fillsFailed: 0, avgLatencyMs: 0 },
        },
      ],
    });

    const runner = new AgentRunner(prisma, 3_000, soroban, evm);

    // Tick 1: CLOSE_AUCTION -> select_solver_and_dispatch -> enqueue SOLVER_FILL
    await runner.tick();
    expect(soroban.selectSolverAndDispatch).toHaveBeenCalledWith({
      intentIdHex: INTENT_ID,
      solverLabel: "solver-alpha",
      promisedOutRaw: 10500000000000000n,
      expectedFillerEvm: SOLVER_EVM,
    });
    expect(bids.find((b) => b.id === "bid-win")?.accepted).toBe(true);
    expect(bids.find((b) => b.id === "bid-low")?.accepted).toBe(false);
    expect(intent.gear).toBe("SOLVER_AUCTION");
    expect(intent.winningSolver).toBe("solver-alpha");
    expect(solvers.get("solver-alpha")?.fillsWon).toBe(1);

    // Tick 2: SOLVER_FILL -> fillIntentAsSolver -> enqueue SETTLE_INTENT
    await runner.tick();
    expect(evm.fillIntentAsSolver).toHaveBeenCalledWith({
      intentId: INTENT_ID,
      recipient: "0x000000000000000000000000000000000000dead",
      tokenOut: "0x2bcf675a744d568107b1f67ac63f1640770e72ae",
      amountIn6d: 2_000_000n,
      amountOutRaw: 10500000000000000n,
      minOutRaw: 10000000000000000n,
      deadlineSec: BigInt(nowSec + 300),
    });
    expect(intent.realizedOutRaw).toBe("10500000000000000");

    // Tick 3: SETTLE_INTENT -> settle_intent + update avgLatencyMs
    await runner.tick();
    expect(soroban.settleIntent).toHaveBeenCalledWith(FILL_PROOF_PAYLOAD);
    expect(intent.state).toBe("SETTLED");
    expect(solvers.get("solver-alpha")?.avgLatencyMs).toBeGreaterThan(0);
    expect(events.map((e) => e.step)).toEqual([
      "SELECT_SOLVER_DISPATCH",
      "SOLVER_FILL",
      "SETTLE_INTENT",
    ]);
  });

  it("falls back to Gear B DISPATCH_DIRECT_ROUTE when no valid bid beats benchmark", async () => {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const soroban = {
      getIntent: vi.fn(async () => ({
        state: "AUCTION_OPEN",
        auctionDeadlineSec: nowSec + 30,
        fillDeadlineSec: nowSec + 300,
        refundDeadlineSec: nowSec + 21_900,
      })),
      selectSolverAndDispatch: vi.fn(),
    } as unknown as LiveSorobanExecutor;

    const { prisma, jobs } = createGearAPrisma({
      nowMs,
      bids: [
        {
          id: "bid-expired",
          intentId: INTENT_ID,
          solverId: "s1",
          destChain: "base-sepolia",
          promisedOutRaw: "12000000000000000",
          promisedOut7d: "120000",
          validUntilMs: BigInt(nowMs - 5_000),
          signature: "0xsig",
          accepted: false,
          solver: { id: "s1", label: "solver-late", evmAddr: SOLVER_EVM, active: true, fillsWon: 0, fillsFailed: 0, avgLatencyMs: 0 },
        },
      ],
    });

    const runner = new AgentRunner(prisma, 3_000, soroban);
    await runner.tick();

    expect(soroban.selectSolverAndDispatch).not.toHaveBeenCalled();
    const queued = [...jobs.values()].find((j) => j.step === "DISPATCH_DIRECT_ROUTE");
    expect(queued).toBeDefined();
    expect(queued.runAfter.getTime()).toBe((nowSec + 30) * 1000);
  });

  it("encodes select_solver_and_dispatch arguments accurately in LiveSorobanExecutor", async () => {
    const signer = Keypair.random();
    const executor = new LiveSorobanExecutor({
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
      agentSecret: signer.secret(),
      escrowContractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      cctpTokenMessengerId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      usdcSacId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    });
    const invokeSpy = vi
      .spyOn(executor as unknown as { invoke: (...args: any[]) => Promise<string> }, "invoke")
      .mockResolvedValue("tx-hash-1");

    const hash = await executor.selectSolverAndDispatch({
      intentIdHex: INTENT_ID,
      solverLabel: "solver-alpha",
      promisedOutRaw: 10_500_000_000_000_000n,
      expectedFillerEvm: SOLVER_EVM,
    });

    expect(hash).toBe("tx-hash-1");
    expect(invokeSpy).toHaveBeenCalledTimes(1);
    const [contractId, method, args] = invokeSpy.mock.calls[0]!;
    expect(contractId).toBe("CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM");
    expect(method).toBe("select_solver_and_dispatch");
    expect(args).toHaveLength(4);
    expect(args[0]).toEqual(xdr.ScVal.scvBytes(Buffer.from("aa".repeat(32), "hex")));
    expect(args[1]).toEqual(nativeToScVal("solver-alpha", { type: "string" }));
    expect(args[2]).toEqual(nativeToScVal(10_500_000_000_000_000n, { type: "i128" }));
    expect(args[3]).toEqual(
      xdr.ScVal.scvBytes(
        Buffer.from("00".repeat(12) + SOLVER_EVM.slice(2).toLowerCase(), "hex"),
      ),
    );
  });
});
