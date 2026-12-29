import { Account, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { LiveSorobanExecutor, waitForSorobanConfirmation } from "./executor/live-clients.js";
import { shouldTriggerTimeoutRefund } from "./executor/gear-b.js";
import { AgentRunner } from "./runner.js";

type IntentRow = {
  intentId: string;
  state: string;
  fillDeadlineMs: bigint;
  refundDeadlineMs: bigint;
  stellarTxHash: string | null;
  updatedAtMs?: bigint;
};

type JobRow = {
  id: string;
  intentId: string;
  step: string;
  status: string;
  attempts: number;
  runAfter: Date;
  createdAt: Date;
  lastError?: string | null;
};

type EventRow = { intentId: string; state?: string; step: string; txHash?: string | null };

function createFakePrisma(seed: { intents?: IntentRow[]; jobs?: JobRow[] } = {}) {
  const intents = new Map((seed.intents ?? []).map((intent) => [intent.intentId, { ...intent }]));
  const jobs = new Map((seed.jobs ?? []).map((job) => [job.id, { ...job }]));
  const events: EventRow[] = [];

  const prisma = {
    railJob: {
      findMany: vi.fn(async ({ where, take }: { where?: any; take?: number }) => {
        return [...jobs.values()]
          .filter((job) => !where?.status || job.status === where.status)
          .filter((job) => !where?.runAfter?.lte || job.runAfter <= where.runAfter.lte)
          .slice(0, take ?? 10);
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: any }) => {
        const job = jobs.get(where.id);
        if (!job) throw new Error(`Job not found: ${where.id}`);
        const { attempts, ...rest } = data;
        Object.assign(job, rest);
        if (attempts && typeof attempts === "object" && "increment" in attempts) {
          job.attempts += attempts.increment;
        }
        return { ...job };
      }),
    },
    intent: {
      findMany: vi.fn(async ({ where, take, orderBy }: { where?: any; take?: number; orderBy?: any }) => {
        const states = where?.state?.in;
        let rows = [...intents.values()].filter(
          (intent) => !states || states.includes(intent.state),
        );
        if (where?.stellarTxHash?.not === null) {
          rows = rows.filter((intent) => intent.stellarTxHash !== null);
        }
        if (where?.OR) {
          rows = rows.filter((row) =>
            (where.OR as any[]).some((clause) => {
              if (clause.state?.in && !clause.state.in.includes(row.state)) return false;
              if (
                clause.fillDeadlineMs?.lte !== undefined &&
                row.fillDeadlineMs > clause.fillDeadlineMs.lte
              ) {
                return false;
              }
              if (
                clause.refundDeadlineMs?.lte !== undefined &&
                row.refundDeadlineMs > clause.refundDeadlineMs.lte
              ) {
                return false;
              }
              return true;
            }),
          );
        } else if (where?.deadlineMs?.lte !== undefined) {
          rows = rows.filter((intent) => intent.deadlineMs <= where.deadlineMs.lte);
        }
        if (orderBy?.fillDeadlineMs) {
          rows.sort((a, b) =>
            a.fillDeadlineMs < b.fillDeadlineMs ? -1 : a.fillDeadlineMs > b.fillDeadlineMs ? 1 : 0,
          );
        } else if (orderBy?.deadlineMs) {
          rows.sort((a, b) =>
            a.fillDeadlineMs < b.fillDeadlineMs ? -1 : a.fillDeadlineMs > b.fillDeadlineMs ? 1 : 0,
          );
        }
        return rows.slice(0, take ?? 25);
      }),
      findUnique: vi.fn(async ({ where }: { where: { intentId: string } }) => {
        return intents.get(where.intentId) ?? null;
      }),
      update: vi.fn(async ({ where, data }: { where: { intentId: string }; data: any }) => {
        const intent = intents.get(where.intentId);
        if (!intent) throw new Error(`Intent not found: ${where.intentId}`);
        Object.assign(intent, data);
        return { ...intent };
      }),
      updateMany: vi.fn(
        async ({ where, data }: { where: { intentId: string; state?: string }; data: any }) => {
          const intent = intents.get(where.intentId);
          if (!intent || (where.state && intent.state !== where.state)) return { count: 0 };
          Object.assign(intent, data);
          return { count: 1 };
        },
      ),
    },
    intentEvent: {
      create: vi.fn(async ({ data }: { data: EventRow }) => {
        events.push(data);
        return data;
      }),
    },
  };

  return {
    prisma: prisma as unknown as PrismaClient,
    intents,
    jobs,
    events,
    spies: prisma,
  };
}

function createFakeExecutor() {
  return {
    openAuction: vi.fn(async () => "open-tx"),
    getIntent: vi.fn(async () => null),
    timeoutIntent: vi.fn(async () => "timeout-tx"),
    refundIntent: vi.fn(async () => "refund-tx"),
  } as unknown as LiveSorobanExecutor & {
    openAuction: ReturnType<typeof vi.fn>;
    getIntent: ReturnType<typeof vi.fn>;
    timeoutIntent: ReturnType<typeof vi.fn>;
    refundIntent: ReturnType<typeof vi.fn>;
  };
}

function expiredIntent(overrides: Partial<IntentRow> = {}): IntentRow {
  const now = Date.now();
  return {
    intentId: "0x" + "11".repeat(32),
    state: "AUCTION_OPEN",
    fillDeadlineMs: BigInt(now - 60_000),
    refundDeadlineMs: BigInt(now + 21_540_000),
    stellarTxHash: "stellar-tx",
    ...overrides,
  };
}

describe("AgentRunner timeout guardian", () => {
  it("does not write REFUNDED or TIMED_OUT when invocation is unconfirmed, and isolates other intents", async () => {
    const failed = expiredIntent({ intentId: "0x" + "01".repeat(32) });
    const healthy = expiredIntent({ intentId: "0x" + "02".repeat(32) });
    const { prisma, intents, events } = createFakePrisma({ intents: [failed, healthy] });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("AUCTION_OPEN");
    executor.refundIntent.mockImplementation(async (intentId: string) => {
      if (intentId === failed.intentId) throw new Error("Soroban refund_intent not confirmed");
      return "refund-ok";
    });

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(intents.get(failed.intentId)?.state).toBe("AUCTION_OPEN");
    expect(events.some((e) => e.intentId === failed.intentId)).toBe(false);
    expect(intents.get(healthy.intentId)?.state).toBe("REFUNDED");
    expect(events.find((e) => e.intentId === healthy.intentId)?.txHash).toBe("refund-ok");
  });

  it("does not persist TIMED_OUT when timeout is unconfirmed", async () => {
    const intent = expiredIntent({ state: "LEG_DISPATCHED" });
    const { prisma, intents, events } = createFakePrisma({ intents: [intent] });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("LEG_DISPATCHED");
    executor.timeoutIntent.mockRejectedValue(new Error("Soroban timeout_intent not confirmed"));

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(intents.get(intent.intentId)?.state).toBe("LEG_DISPATCHED");
    expect(events).toHaveLength(0);
    expect(executor.refundIntent).not.toHaveBeenCalled();
  });

  it("resumes directly at refund on the next tick after timeout succeeds but refund fails", async () => {
    const intent = expiredIntent({
      state: "LEG_DISPATCHED",
      refundDeadlineMs: BigInt(Date.now() - 10_000),
    });
    const { prisma, intents, events } = createFakePrisma({ intents: [intent] });
    const executor = createFakeExecutor();
    let chainState = "LEG_DISPATCHED";
    executor.getIntent.mockImplementation(async () => chainState);
    executor.timeoutIntent.mockImplementation(async () => {
      chainState = "TIMED_OUT";
      return "timeout-tx";
    });
    executor.refundIntent.mockRejectedValueOnce(new Error("refund failed"));

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(intents.get(intent.intentId)?.state).toBe("TIMED_OUT");
    expect(events.map((e) => e.state)).toEqual(["TIMED_OUT"]);
    expect(executor.timeoutIntent).toHaveBeenCalledTimes(1);
    expect(executor.refundIntent).toHaveBeenCalledTimes(1);

    await runner.tick();

    expect(intents.get(intent.intentId)?.state).toBe("REFUNDED");
    expect(events.map((e) => e.state)).toEqual(["TIMED_OUT", "REFUNDED"]);
    expect(executor.timeoutIntent).toHaveBeenCalledTimes(1);
    expect(executor.refundIntent).toHaveBeenCalledTimes(2);
  });

  it("does not record timeout or refund states without a live executor", async () => {
    const intent = expiredIntent();
    const { prisma, intents, events } = createFakePrisma({ intents: [intent] });

    const runner = new AgentRunner(prisma, 3_000);
    await runner.tick();

    expect(intents.get(intent.intentId)?.state).toBe("AUCTION_OPEN");
    expect(events).toHaveLength(0);
  });

  it("filters expired hash-backed intents and orders them by deadline in the query", async () => {
    const now = Date.now();
    const filler = Array.from({ length: 30 }, (_, index) =>
      expiredIntent({
        intentId: "0x" + (index + 100).toString(16).padStart(64, "0"),
        fillDeadlineMs: BigInt(now + 60_000),
      }),
    );
    const expiredLater = expiredIntent({
      intentId: "0x" + "31".repeat(32),
      fillDeadlineMs: BigInt(now - 1_000),
    });
    const expiredSooner = expiredIntent({
      intentId: "0x" + "32".repeat(32),
      fillDeadlineMs: BigInt(now - 10_000),
    });
    const noHash = expiredIntent({
      intentId: "0x" + "33".repeat(32),
      fillDeadlineMs: BigInt(now - 20_000),
      stellarTxHash: null,
    });
    const { prisma, intents, spies } = createFakePrisma({
      intents: [...filler, expiredLater, expiredSooner, noHash],
    });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("AUCTION_OPEN");

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    const call = spies.intent.findMany.mock.calls[0][0] as {
      where: {
        OR: Array<{
          state?: { in: string[] };
          fillDeadlineMs?: { lte: bigint };
          refundDeadlineMs?: { lte: bigint };
        }>;
        stellarTxHash: { not: null };
      };
      orderBy: { fillDeadlineMs: string };
    };
    const fillClause = call.where.OR.find((clause: any) => clause.fillDeadlineMs);
    const refundClause = call.where.OR.find((clause: any) => clause.refundDeadlineMs);
    expect(Array.isArray(call.where.OR)).toBe(true);
    expect(fillClause).toEqual({
      state: { in: ["INTENT_CREATED", "AUCTION_OPEN", "TIMED_OUT"] },
      fillDeadlineMs: { lte: expect.any(BigInt) },
    });
    expect(refundClause).toEqual({
      state: "LEG_DISPATCHED",
      refundDeadlineMs: { lte: expect.any(BigInt) },
    });
    expect(typeof fillClause.fillDeadlineMs.lte).toBe("bigint");
    expect(call.where.stellarTxHash).toEqual({ not: null });
    expect(call.orderBy).toEqual({ fillDeadlineMs: "asc" });
    expect(executor.getIntent.mock.calls.map(([intentId]) => intentId)).toEqual([
      expiredSooner.intentId,
      expiredLater.intentId,
    ]);
    expect(intents.get(noHash.intentId)?.state).toBe("AUCTION_OPEN");
    expect(intents.get(expiredSooner.intentId)?.state).toBe("REFUNDED");
  });

  it("syncs the database to REFUNDED written on-chain by someone else", async () => {
    const intent = expiredIntent({ state: "AUCTION_OPEN" });
    const { prisma, intents, events } = createFakePrisma({ intents: [intent] });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("REFUNDED");

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(executor.getIntent).toHaveBeenCalledWith(intent.intentId);
    expect(executor.timeoutIntent).not.toHaveBeenCalled();
    expect(executor.refundIntent).not.toHaveBeenCalled();
    expect(intents.get(intent.intentId)?.state).toBe("REFUNDED");
    expect(events).toContainEqual(
      expect.objectContaining({
        intentId: intent.intentId,
        state: "REFUNDED",
        txHash: null,
      }),
    );
  });

  it("syncs TIMED_OUT after a confirmation timeout and resumes at refund", async () => {
    const intent = expiredIntent({
      state: "LEG_DISPATCHED",
      refundDeadlineMs: BigInt(Date.now() - 10_000),
    });
    const { prisma, intents, events } = createFakePrisma({ intents: [intent] });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("TIMED_OUT");

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(executor.timeoutIntent).not.toHaveBeenCalled();
    expect(executor.refundIntent).toHaveBeenCalledTimes(1);
    expect(intents.get(intent.intentId)?.state).toBe("REFUNDED");
    expect(events.map((e) => e.state)).toEqual(["TIMED_OUT", "REFUNDED"]);
    expect(events[0]?.txHash).toBeNull();
  });

  it("does not allow a tick to overlap a tick that is still running", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { prisma, spies } = createFakePrisma();
    spies.railJob.findMany.mockImplementationOnce(async () => {
      await gate;
      return [];
    });
    const runner = new AgentRunner(prisma, 3_000);

    const first = runner.tick();
    await Promise.resolve();
    await runner.tick();

    expect(spies.railJob.findMany).toHaveBeenCalledTimes(1);

    release();
    await first;
    await runner.tick();

    expect(spies.railJob.findMany).toHaveBeenCalledTimes(2);
  });

  it("skips a pending OPEN_AUCTION job when the intent is already REFUNDED", async () => {
    const intent = expiredIntent({
      state: "REFUNDED",
      fillDeadlineMs: BigInt(Date.now() + 60_000),
      refundDeadlineMs: BigInt(Date.now() + 60_000),
    });
    const job: JobRow = {
      id: "job-1",
      intentId: intent.intentId,
      step: "OPEN_AUCTION",
      status: "PENDING",
      attempts: 0,
      runAfter: new Date(Date.now() - 1_000),
      createdAt: new Date(Date.now() - 2_000),
    };
    const { prisma, intents, jobs, events } = createFakePrisma({ intents: [intent], jobs: [job] });
    const executor = createFakeExecutor();

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(executor.openAuction).not.toHaveBeenCalled();
    expect(intents.get(intent.intentId)?.state).toBe("REFUNDED");
    expect(jobs.get(job.id)?.status).toBe("COMPLETED");
    expect(events).toHaveLength(0);
  });

  it("does not return LEG_DISPATCHED rows still inside refund grace", async () => {
    const now = Date.now();
    const inGrace = expiredIntent({
      intentId: "0x" + "aa".repeat(32),
      state: "LEG_DISPATCHED",
      fillDeadlineMs: BigInt(now - 60_000),
      refundDeadlineMs: BigInt(now + 21_600_000),
    });
    const expired = expiredIntent({
      intentId: "0x" + "bb".repeat(32),
      state: "AUCTION_OPEN",
      fillDeadlineMs: BigInt(now - 10_000),
      refundDeadlineMs: BigInt(now + 21_600_000),
    });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("AUCTION_OPEN");
    const { prisma, spies, intents } = createFakePrisma({ intents: [inGrace, expired] });

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    const call = spies.intent.findMany.mock.calls[0][0] as { where: any };
    expect(call.where.OR.some((clause: any) => clause.state === "LEG_DISPATCHED")).toBe(true);
    expect(executor.getIntent).toHaveBeenCalledWith(expired.intentId);
    expect(executor.getIntent).not.toHaveBeenCalledWith(inGrace.intentId);
    expect(intents.get(inGrace.intentId)?.state).toBe("LEG_DISPATCHED");
    expect(intents.get(expired.intentId)?.state).toBe("REFUNDED");
  });

  it("times out and refunds LEG_DISPATCHED after refund deadline but not during grace", async () => {
    const now = Date.now();
    const intent = expiredIntent({
      intentId: "0x" + "cc".repeat(32),
      state: "LEG_DISPATCHED",
      fillDeadlineMs: BigInt(now - 120_000),
      refundDeadlineMs: BigInt(now + 60_000),
    });
    const executor = createFakeExecutor();
    executor.getIntent.mockResolvedValue("LEG_DISPATCHED");
    const { prisma, intents } = createFakePrisma({ intents: [intent] });

    const runner = new AgentRunner(prisma, 3_000, executor);
    await runner.tick();

    expect(executor.timeoutIntent).not.toHaveBeenCalled();
    expect(executor.refundIntent).not.toHaveBeenCalled();
    expect(intents.get(intent.intentId)?.state).toBe("LEG_DISPATCHED");

    const pastRefund = expiredIntent({
      intentId: "0x" + "dd".repeat(32),
      state: "LEG_DISPATCHED",
      fillDeadlineMs: BigInt(now - 120_000),
      refundDeadlineMs: BigInt(now - 10_000),
    });
    const pastExecutor = createFakeExecutor();
    pastExecutor.getIntent.mockResolvedValue("LEG_DISPATCHED");
    const { prisma: pastPrisma, intents: pastIntents } = createFakePrisma({
      intents: [pastRefund],
    });

    const pastRunner = new AgentRunner(pastPrisma, 3_000, pastExecutor);
    await pastRunner.tick();

    expect(pastExecutor.timeoutIntent).toHaveBeenCalledTimes(1);
    expect(pastExecutor.refundIntent).toHaveBeenCalledTimes(1);
    expect(pastIntents.get(pastRefund.intentId)?.state).toBe("REFUNDED");
  });

  it("enforces exact deadline boundaries in shouldTriggerTimeoutRefund", () => {
    const deadline = Date.now();
    expect(shouldTriggerTimeoutRefund(deadline, deadline)).toBe(false);
    expect(shouldTriggerTimeoutRefund(deadline, deadline + 1)).toBe(true);
    expect(shouldTriggerTimeoutRefund(deadline, deadline - 1)).toBe(false);
  });
});

describe("Soroban transaction confirmation", () => {
  it("rejects when polling exhausts without a confirmed transaction", async () => {
    const server = {
      getTransaction: vi.fn(async () => ({ status: "NOT_FOUND" })),
    } as unknown as Pick<rpc.Server, "getTransaction">;

    await expect(
      waitForSorobanConfirmation(server, "abc", { attempts: 2, intervalMs: 0 }),
    ).rejects.toThrow(/not confirmed/);
  });

  it("invoke rejects and does not return a hash when confirmation times out", async () => {
    const signer = Keypair.random();
    const executor = new LiveSorobanExecutor({
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
      agentSecret: signer.secret(),
      escrowContractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      cctpTokenMessengerId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      usdcSacId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      confirmationAttempts: 2,
      confirmationPollMs: 0,
    });

    const fakeServer = {
      getAccount: vi.fn(async () => new Account(signer.publicKey(), "1")),
      prepareTransaction: vi.fn(async (tx) => tx),
      sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "pending-tx" })),
      getTransaction: vi.fn(async () => ({ status: "NOT_FOUND" })),
    };
    (executor as unknown as { server: typeof fakeServer }).server = fakeServer;

    await expect(executor.refundIntent("0x" + "11".repeat(32))).rejects.toThrow(/not confirmed/);
  });
});

describe("Soroban getIntent", () => {
  function executorWithSimulation(retval: xdr.ScVal) {
    const signer = Keypair.random();
    const executor = new LiveSorobanExecutor({
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
      agentSecret: signer.secret(),
      escrowContractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      cctpTokenMessengerId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      usdcSacId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    });
    const simulateTransaction = vi.fn(async () => ({
      transactionData: {},
      result: { retval, auth: [] },
    }));
    const fakeServer = {
      getAccount: vi.fn(async () => new Account(signer.publicKey(), "1")),
      simulateTransaction,
    };
    (executor as unknown as { server: typeof fakeServer }).server = fakeServer;
    return { executor, simulateTransaction };
  }

  it("decodes get_intent simulation state", async () => {
    const retval = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("state"),
        val: xdr.ScVal.scvU32(4),
      }),
    ]);
    const { executor, simulateTransaction } = executorWithSimulation(retval);

    await expect(executor.getIntent("0x" + "11".repeat(32))).resolves.toBe("TIMED_OUT");
    expect(simulateTransaction).toHaveBeenCalledTimes(1);
  });

  it("returns null when get_intent returns void", async () => {
    const { executor } = executorWithSimulation(xdr.ScVal.scvVoid());

    await expect(executor.getIntent("0x" + "11".repeat(32))).resolves.toBeNull();
  });
});
