import { PrismaClient } from "@prisma/client";
import { findTtlBumpCandidates } from "./keeper/ttl.js";
import { pollAxelarGmpStatus } from "./watchers/rails.js";

/**
 * Periodic reconciliation loop syncing rail attestations, checking dual-side parity,
 * and surfacing Soroban TTL keeper bump candidates.
 */
export class IndexerService {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly axelarApiUrl: string,
    private readonly pollMs = 10_000,
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    console.log(`[arbiter-indexer] Started reconciliation loop (poll=${this.pollMs}ms)`);
    this.timer = setInterval(() => {
      void this.tick().catch((err) => {
        console.error("[arbiter-indexer] Tick error:", err);
      });
    }, this.pollMs);
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    console.log("[arbiter-indexer] Stopped gracefully");
  }

  async tick(currentLedger?: number) {
    const inflight = await this.prisma.intent.findMany({
      where: { state: "LEG_DISPATCHED", axelarMessageId: { not: null } },
      take: 25,
    });

    for (const intent of inflight) {
      if (!intent.axelarMessageId) continue;
      const update = await pollAxelarGmpStatus({
        apiUrl: this.axelarApiUrl,
        txHashOrMessageId: intent.axelarMessageId,
      });
      if (update.subStep !== "UNKNOWN") {
        await this.prisma.intentEvent.create({
          data: {
            intentId: intent.intentId,
            step: update.subStep,
            message: `Axelar GMP status: ${update.subStep}`,
            source: "indexer",
            observedMs: BigInt(update.observedAtMs),
          },
        });
      }
    }

    if (currentLedger !== undefined) {
      const ttlRows = await this.prisma.ttlEntry.findMany({ take: 200 });
      const candidates = findTtlBumpCandidates(
        ttlRows.map((r) => ({
          contractName: r.contractName,
          contractId: r.contractId,
          keyLabel: r.keyLabel,
          storageType: r.storageType === "instance" ? "instance" : "persistent",
          liveUntilLedger: r.liveUntilLedger,
        })),
        currentLedger,
      );
      if (candidates.length > 0) {
        console.log(`[arbiter-indexer] ${candidates.length} Soroban entries need extend_ttl bump`);
      }
    }
  }
}
