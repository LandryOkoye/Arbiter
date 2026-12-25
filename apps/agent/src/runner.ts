import { PrismaClient } from "@prisma/client";
import { shouldTriggerTimeoutRefund } from "./executor/gear-b.js";

/**
 * Idempotent outbox worker polling `RailJob` rows with retry backoff & timeout guardian.
 */
export class AgentRunner {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly pollMs = 3_000,
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    console.log(`[arbiter-agent] Started worker loop (poll=${this.pollMs}ms)`);
    this.timer = setInterval(() => {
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
    const now = new Date();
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

    // Timeout guardian: transition expired LEG_DISPATCHED intents to TIMED_OUT.
    const inflight = await this.prisma.intent.findMany({
      where: { state: "LEG_DISPATCHED" },
      take: 25,
    });
    const nowMs = Date.now();
    for (const intent of inflight) {
      if (shouldTriggerTimeoutRefund(Number(intent.deadlineMs), nowMs)) {
        await this.prisma.intent.update({
          where: { intentId: intent.intentId },
          data: { state: "TIMED_OUT", updatedAtMs: BigInt(nowMs) },
        });
        await this.prisma.intentEvent.create({
          data: {
            intentId: intent.intentId,
            state: "TIMED_OUT",
            step: "TIMEOUT_GUARDIAN",
            message: "Deadline exceeded without fill proof — ready for auto-refund",
            source: "agent",
            observedMs: BigInt(nowMs),
          },
        });
      }
    }
  }

  private async processJob(intentId: string, step: string) {
    const nowMs = BigInt(Date.now());
    if (step === "OPEN_AUCTION") {
      await this.prisma.intent.update({
        where: { intentId },
        data: { state: "AUCTION_OPEN", updatedAtMs: nowMs },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "AUCTION_OPEN",
          step: "OPEN_AUCTION",
          message: "Opened Gear A solver auction window",
          source: "agent",
          observedMs: nowMs,
        },
      });
    }
  }
}
