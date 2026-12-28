import { PrismaClient } from "@prisma/client";
import { findTtlBumpCandidates } from "./keeper/ttl.js";
import { fetchSorobanEvents, submitSorobanTtlBump } from "./watchers/live-sync.js";
import { pollAxelarGmpStatus } from "./watchers/rails.js";

export interface IndexerConfig {
  axelarApiUrl: string;
  stellarRpcUrl: string;
  stellarNetworkPassphrase: string;
  contractIds: string[];
  escrowContractId?: string;
  keeperSecret?: string;
}

/**
 * Periodic reconciliation loop syncing rail attestations, persisting Soroban ledger
 * cursors, checking dual-side parity, and submitting live Soroban TTL bump txs.
 */
export class IndexerService {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly cfgOrAxelarUrl: string | IndexerConfig,
    private readonly pollMs = 10_000,
  ) {}

  private get cfg(): IndexerConfig {
    if (typeof this.cfgOrAxelarUrl === "string") {
      return {
        axelarApiUrl: this.cfgOrAxelarUrl,
        stellarRpcUrl: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
        stellarNetworkPassphrase:
          process.env.STELLAR_NETWORK_PASSPHRASE ?? "Test SDF Network ; September 2015",
        contractIds: [],
      };
    }
    return this.cfgOrAxelarUrl;
  }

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
    const cfg = this.cfg;

    // 1. Poll Axelar GMP status for in-flight intents.
    const inflight = await this.prisma.intent.findMany({
      where: { state: "LEG_DISPATCHED", axelarMessageId: { not: null } },
      take: 25,
    });

    for (const intent of inflight) {
      if (!intent.axelarMessageId) continue;
      const update = await pollAxelarGmpStatus({
        apiUrl: cfg.axelarApiUrl,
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

    // 2. Persist Soroban Protocol 30 event cursor & fetch new events.
    let activeLedger = currentLedger;
    if (cfg.contractIds.length > 0) {
      const cursorKey = "stellar:testnet";
      const existing = await this.prisma.indexerCursor.findUnique({ where: { source: cursorKey } });
      const startLedger = existing ? Number(existing.lastLedger) + 1 : 0;
      if (startLedger > 0) {
        try {
          const evRes = await fetchSorobanEvents({
            rpcUrl: cfg.stellarRpcUrl,
            contractIds: cfg.contractIds,
            startLedger,
          });
          activeLedger = evRes.latestLedger;
          await this.prisma.indexerCursor.upsert({
            where: { source: cursorKey },
            update: { lastLedger: BigInt(evRes.latestLedger), updatedAtMs: BigInt(Date.now()) },
            create: {
              source: cursorKey,
              lastLedger: BigInt(evRes.latestLedger),
              updatedAtMs: BigInt(Date.now()),
            },
          });
          if (evRes.events.length > 0) {
            console.log(
              `[arbiter-indexer] Indexed ${evRes.events.length} Soroban events (ledger=${evRes.latestLedger})`,
            );
          }
        } catch (err) {
          console.warn("[arbiter-indexer] Soroban event poll skipped:", (err as Error).message);
        }
      }
    }

    // 3. TTL keeper: detect entries approaching ~120d threshold and auto-bump if keeper key set.
    if (activeLedger !== undefined) {
      const ttlRows = await this.prisma.ttlEntry.findMany({ take: 200 });
      const candidates = findTtlBumpCandidates(
        ttlRows.map((r) => ({
          contractName: r.contractName,
          contractId: r.contractId,
          keyLabel: r.keyLabel,
          storageType: r.storageType === "instance" ? "instance" : "persistent",
          liveUntilLedger: r.liveUntilLedger,
        })),
        activeLedger,
      );
      if (candidates.length > 0) {
        console.log(`[arbiter-indexer] ${candidates.length} Soroban entries need extend_ttl bump`);
        if (cfg.keeperSecret && cfg.escrowContractId) {
          for (const c of candidates) {
            if (c.storageType === "instance") {
              try {
                const hash = await submitSorobanTtlBump({
                  rpcUrl: cfg.stellarRpcUrl,
                  networkPassphrase: cfg.stellarNetworkPassphrase,
                  keeperSecret: cfg.keeperSecret,
                  contractId: c.contractId,
                  method: "bump_instance",
                });
                console.log(`[arbiter-indexer] Bumped instance TTL ${c.keyLabel} (tx=${hash})`);
              } catch (err) {
                console.warn(`[arbiter-indexer] TTL bump failed for ${c.keyLabel}:`, (err as Error).message);
              }
            }
          }
        }
      }
    }
  }
}
