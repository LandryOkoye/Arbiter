import { PrismaClient } from "@prisma/client";
import type { SagaState } from "@arbiter/types";
import { shouldTriggerTimeoutRefund } from "./executor/gear-b.js";
import type {
  LiveBaseSepoliaExecutor,
  LiveSorobanExecutor,
  OnChainIntent,
} from "./executor/live-clients.js";

/**
 * Idempotent outbox worker polling `RailJob` rows with retry backoff,
 * optional live Soroban & Base Sepolia executors, and timeout/refund guardian.
 */
export class AgentRunner {
  private timer?: NodeJS.Timeout;
  private running = false;
  private tickInFlight = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly pollMs = 3_000,
    private readonly sorobanExecutor?: LiveSorobanExecutor,
    private readonly evmExecutor?: LiveBaseSepoliaExecutor,
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    const sorobanMode = this.sorobanExecutor ? "LIVE Soroban" : "DB-only";
    const evmMode = this.evmExecutor ? `LIVE EVM (${this.evmExecutor.address})` : "disabled";
    console.log(
      `[arbiter-agent] Started worker loop (mode=${sorobanMode}, evm=${evmMode}, poll=${this.pollMs}ms)`,
    );
    this.timer = setInterval(() => {
      if (this.tickInFlight) return;
      void this.tick().catch((err) => {
        console.error("[arbiter-agent] Tick error:", err);
      });
    }, this.pollMs);
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    console.log("[arbiter-agent] Stopped gracefully");
  }

  async tick() {
    if (this.tickInFlight) return;
    this.tickInFlight = true;
    try {
      await this.runTick();
    } finally {
      this.tickInFlight = false;
    }
  }

  private async runTick() {
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const jobs = await this.prisma.railJob.findMany({
      where: { status: "PENDING", runAfter: { lte: now } },
      orderBy: { createdAt: "asc" },
      take: 10,
    });

    for (const job of jobs) {
      await this.prisma.railJob.update({
        where: { id: job.id },
        data: { status: "RUNNING", lockedAt: now, attempts: { increment: 1 } },
      });

      try {
        await this.processJob(job.intentId, job.step);
        await this.prisma.railJob.update({
          where: { id: job.id },
          data: { status: "COMPLETED", lastError: null },
        });
      } catch (err) {
        const backoffMs = Math.min(60_000, 2_000 * 2 ** job.attempts);
        await this.prisma.railJob.update({
          where: { id: job.id },
          data: {
            status: job.attempts >= 5 ? "FAILED" : "PENDING",
            lastError: (err as Error).message,
            runAfter: new Date(Date.now() + backoffMs),
          },
        });
      }
    }

    // Timeout guardian: read on-chain state and only record confirmed transitions.
    // DB deadline columns are provisional API estimates used only to shortlist candidates;
    // the on-chain deadlines overwrite them before any timeout/refund action is taken.
    // The applicable deadline is chosen by state inside the query: pre-dispatch rows use
    // fillDeadlineMs, while LEG_DISPATCHED rows use refundDeadlineMs. Rows still inside a
    // refund grace period are excluded so they cannot fill the batch and starve pre-dispatch rows.
    const inflight = await this.prisma.intent.findMany({
      where: {
        state: { in: ["INTENT_CREATED", "AUCTION_OPEN", "LEG_DISPATCHED", "TIMED_OUT"] },
        stellarTxHash: { not: null },
        OR: [
          {
            state: { in: ["INTENT_CREATED", "AUCTION_OPEN", "TIMED_OUT"] },
            fillDeadlineMs: { lte: BigInt(nowMs) },
          },
          {
            state: "LEG_DISPATCHED",
            refundDeadlineMs: { lte: BigInt(nowMs) },
          },
        ],
      },
      orderBy: { fillDeadlineMs: "asc" },
      take: 25,
    });
    for (const intent of inflight) {
      const deadlineMs =
        intent.state === "LEG_DISPATCHED"
          ? Number(intent.refundDeadlineMs)
          : Number(intent.fillDeadlineMs);
      if (!shouldTriggerTimeoutRefund(deadlineMs, nowMs)) continue;
      try {
        await this.processTimeoutGuardian(intent, nowMs);
      } catch (err) {
        console.error(`[arbiter-agent] Timeout guardian failed for ${intent.intentId}:`, err);
      }
    }
  }

  private async processTimeoutGuardian(
    intent: { intentId: string; state: string; stellarTxHash?: string | null },
    nowMs: number,
  ) {
    if (!this.sorobanExecutor || !intent.stellarTxHash) return;

    const onChain = await this.sorobanExecutor.getIntent(intent.intentId);
    if (!onChain) return;
    await this.persistOnChainDeadlines(intent.intentId, onChain, nowMs);

    if (onChain.state !== intent.state) {
      await this.syncIntentState(intent.intentId, onChain.state, nowMs);
    }

    if (onChain.state === "SETTLED" || onChain.state === "REFUNDED") return;

    const onChainDeadlineMs =
      onChain.state === "LEG_DISPATCHED"
        ? BigInt(onChain.refundDeadlineSec) * 1000n
        : BigInt(onChain.fillDeadlineSec) * 1000n;
    if (!shouldTriggerTimeoutRefund(Number(onChainDeadlineMs), nowMs)) return;

    if (onChain.state === "TIMED_OUT") {
      await this.refundAndRecord(intent.intentId, nowMs, onChain.state);
      return;
    }

    if (onChain.state === "INTENT_CREATED" || onChain.state === "AUCTION_OPEN") {
      await this.refundAndRecord(intent.intentId, nowMs, onChain.state);
      return;
    }

    if (onChain.state === "LEG_DISPATCHED") {
      const timeoutTxHash = await this.sorobanExecutor.timeoutIntent(intent.intentId);
      await this.prisma.intent.update({
        where: { intentId: intent.intentId },
        data: { state: "TIMED_OUT", updatedAtMs: BigInt(nowMs) },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId: intent.intentId,
          state: "TIMED_OUT",
          step: "TIMEOUT_GUARDIAN",
          txHash: timeoutTxHash,
          message: `Deadline exceeded — timeout confirmed on-chain (tx=${timeoutTxHash})`,
          source: "agent",
          observedMs: BigInt(nowMs),
        },
      });

      await this.refundAndRecord(intent.intentId, nowMs, "LEG_DISPATCHED");
    }
  }

  private async persistOnChainDeadlines(intentId: string, onChain: OnChainIntent, nowMs: number) {
    await this.prisma.intent.update({
      where: { intentId },
      data: {
        fillDeadlineMs: BigInt(onChain.fillDeadlineSec) * 1000n,
        refundDeadlineMs: BigInt(onChain.refundDeadlineSec) * 1000n,
        updatedAtMs: BigInt(nowMs),
      },
    });
  }

  private async syncIntentState(intentId: string, state: SagaState, nowMs: number) {
    await this.prisma.intent.update({
      where: { intentId },
      data: { state, updatedAtMs: BigInt(nowMs) },
    });
    await this.prisma.intentEvent.create({
      data: {
        intentId,
        state,
        step: "TIMEOUT_GUARDIAN",
        txHash: null,
        message: `Synced database to on-chain state ${state}`,
        source: "agent",
        observedMs: BigInt(nowMs),
      },
    });
  }

  private async refundAndRecord(intentId: string, nowMs: number, viaState: string) {
    if (!this.sorobanExecutor) return;
    const txHash = await this.sorobanExecutor.refundIntent(intentId);
    await this.prisma.intent.update({
      where: { intentId },
      data: { state: "REFUNDED", updatedAtMs: BigInt(nowMs) },
    });
    await this.prisma.intentEvent.create({
      data: {
        intentId,
        state: "REFUNDED",
        step: "TIMEOUT_GUARDIAN",
        txHash,
        message:
          viaState === "LEG_DISPATCHED"
            ? `Deadline exceeded — timeout & refund confirmed on-chain (tx=${txHash})`
            : `Deadline exceeded — refund confirmed on-chain (tx=${txHash})`,
        source: "agent",
        observedMs: BigInt(nowMs),
      },
    });
  }

  private async processJob(intentId: string, step: string) {
    const nowMs = BigInt(Date.now());
    if (step === "OPEN_AUCTION") {
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "INTENT_CREATED") return;

      let txHash: string | null = null;
      if (this.sorobanExecutor && row.stellarTxHash) {
        txHash = await this.sorobanExecutor.openAuction(intentId);
      }
      const updated = await this.prisma.intent.updateMany({
        where: { intentId, state: "INTENT_CREATED" },
        data: { state: "AUCTION_OPEN", updatedAtMs: nowMs },
      });
      if (updated.count === 0) return;

      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "AUCTION_OPEN",
          step: "OPEN_AUCTION",
          txHash,
          message: txHash
            ? `Opened Gear A solver auction on Soroban (tx=${txHash})`
            : "Opened Gear A solver auction window",
          source: "agent",
          observedMs: nowMs,
        },
      });
    } else if (step === "DISPATCH_DIRECT_ROUTE" && this.sorobanExecutor) {
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "AUCTION_OPEN") return;
      if (Number(row.fillDeadlineMs) < nowMs) return;

      const txHash = await this.sorobanExecutor.dispatchDirectRoute(intentId);
      await this.prisma.intent.update({
        where: { intentId },
        data: { state: "LEG_DISPATCHED", gear: "DIRECT_ROUTE", updatedAtMs: nowMs },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "DISPATCH_DIRECT_ROUTE",
          txHash,
          message: `Dispatched Gear B direct route on Soroban (tx=${txHash})`,
          source: "agent",
          observedMs: nowMs,
        },
      });
    }
  }
}
