import { PROTOCOL_30 } from "@arbiter/config";
import type { ParityConfig } from "@arbiter/types";
import { PrismaClient } from "@prisma/client";
import { findTtlBumpCandidates } from "./keeper/ttl.js";
import { compareParityConfigs } from "./reconciler.js";
import { fetchEvmParitySnapshot } from "./watchers/evm.js";
import {
  decodeSorobanContractEvent,
  fetchLatestSorobanLedger,
  fetchSorobanEvents,
  fetchSorobanParitySnapshot,
  resolveTtlBumpCall,
  submitSorobanTtlBump,
} from "./watchers/live-sync.js";
import { pollAxelarGmpStatus } from "./watchers/rails.js";

export interface IndexerConfig {
  axelarApiUrl: string;
  stellarRpcUrl: string;
  stellarNetworkPassphrase: string;
  contractIds: string[];
  escrowContractId?: string;
  ledgerContractId?: string;
  keeperSecret?: string;
  evmRpcUrl?: string;
  evmDestRouterAddress?: `0x${string}`;
  evmChainName?: string;
  cursorSource?: string;
  parityIntervalMs?: number;
}

export interface IndexerDeps {
  pollAxelar?: typeof pollAxelarGmpStatus;
  fetchLatestLedger?: typeof fetchLatestSorobanLedger;
  fetchEvents?: typeof fetchSorobanEvents;
  fetchSorobanParity?: typeof fetchSorobanParitySnapshot;
  fetchEvmParity?: typeof fetchEvmParitySnapshot;
  submitTtlBump?: typeof submitSorobanTtlBump;
}

type BasicParity = Pick<
  ParityConfig,
  "paused" | "perTxCap7d" | "rollingWindowCap7d" | "rollingWindowSec"
>;

const BOOTSTRAP_LOOKBACK_LEDGERS = 50;
const DEFAULT_PARITY_INTERVAL_MS = 60_000;

/**
 * Periodic reconciliation loop syncing Axelar GMP statuses, bootstrapping & advancing
 * Soroban Protocol 30 event cursors, writing decoded events to Postgres, checking
 * dual-side parity (Soroban <-> EVM), and bumping instance & persistent TTL entries.
 */
export class IndexerService {
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastParityCheckMs = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly cfgOrAxelarUrl: string | IndexerConfig,
    private readonly pollMs = 10_000,
    private readonly deps: IndexerDeps = {},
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
    const nowMs = Date.now();
    const pollAxelar = this.deps.pollAxelar ?? pollAxelarGmpStatus;
    const getLatestLedger = this.deps.fetchLatestLedger ?? fetchLatestSorobanLedger;
    const getEvents = this.deps.fetchEvents ?? fetchSorobanEvents;
    const getSorobanParity = this.deps.fetchSorobanParity ?? fetchSorobanParitySnapshot;
    const getEvmParity = this.deps.fetchEvmParity ?? fetchEvmParitySnapshot;
    const bumpTtl = this.deps.submitTtlBump ?? submitSorobanTtlBump;

    // 1. Poll Axelar GMP status for in-flight intents (deduplicated per subStep).
    const inflight = await this.prisma.intent.findMany({
      where: { state: "LEG_DISPATCHED", axelarMessageId: { not: null } },
      take: 25,
    });

    for (const intent of inflight) {
      if (!intent.axelarMessageId) continue;
      const update = await pollAxelar({
        apiUrl: cfg.axelarApiUrl,
        txHashOrMessageId: intent.axelarMessageId,
      });
      if (update.subStep === "UNKNOWN") continue;

      const existing = await this.prisma.intentEvent.findFirst({
        where: { intentId: intent.intentId, step: update.subStep, source: "indexer" },
        select: { id: true },
      });
      if (!existing) {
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

    // 2. Bootstrap & advance Soroban Protocol 30 event cursor, reconciling decoded events into Postgres.
    let activeLedger = currentLedger;
    if (cfg.contractIds.length > 0) {
      const cursorKey = cfg.cursorSource ?? "stellar:testnet";
      try {
        let existing = await this.prisma.indexerCursor.findUnique({ where: { source: cursorKey } });
        let startLedger: number;
        if (!existing) {
          const latest = await getLatestLedger(cfg.stellarRpcUrl);
          startLedger = Math.max(1, latest - BOOTSTRAP_LOOKBACK_LEDGERS);
          existing = await this.prisma.indexerCursor.upsert({
            where: { source: cursorKey },
            update: { lastLedger: BigInt(startLedger - 1), updatedAtMs: BigInt(nowMs) },
            create: {
              source: cursorKey,
              lastLedger: BigInt(startLedger - 1),
              updatedAtMs: BigInt(nowMs),
            },
          });
        } else {
          startLedger = Number(existing.lastLedger) + 1;
        }

        const evRes = await getEvents({
          rpcUrl: cfg.stellarRpcUrl,
          contractIds: cfg.contractIds,
          startLedger,
        });
        activeLedger = evRes.latestLedger;

        for (const rawEv of evRes.events) {
          const decoded = decodeSorobanContractEvent(rawEv);
          if (!decoded) continue;

          if (decoded.kind === "CORPORATE_ACTION") {
            await this.prisma.corporateAction.upsert({
              where: { actionId: decoded.actionId },
              update: {
                ratioNumerator: decoded.ratioNumerator,
                ratioDenominator: decoded.ratioDenominator,
                sourceTxHash: decoded.txHash,
              },
              create: {
                actionId: decoded.actionId,
                assetId: decoded.assetId,
                kind: decoded.actionKind,
                ratioNumerator: decoded.ratioNumerator,
                ratioDenominator: decoded.ratioDenominator,
                effectiveAtMs: BigInt(decoded.effectiveAtMs),
                sourceTxHash: decoded.txHash,
              },
            });
            continue;
          }

          const intentRow = await this.prisma.intent.findUnique({
            where: { intentId: decoded.intentId },
          });
          if (!intentRow) continue;

          await this.prisma.intent.update({
            where: { intentId: decoded.intentId },
            data: {
              state: decoded.state,
              stellarTxHash: intentRow.stellarTxHash ?? decoded.txHash,
              ...(decoded.gear ? { gear: decoded.gear } : {}),
              ...(decoded.winningSolver ? { winningSolver: decoded.winningSolver } : {}),
              ...(decoded.fillDeadlineSec !== undefined
                ? { fillDeadlineMs: BigInt(decoded.fillDeadlineSec) * 1000n }
                : {}),
              ...(decoded.refundDeadlineSec !== undefined
                ? { refundDeadlineMs: BigInt(decoded.refundDeadlineSec) * 1000n }
                : {}),
              ...(decoded.realizedOutRaw !== undefined
                ? { realizedOutRaw: decoded.realizedOutRaw }
                : {}),
              ...(decoded.realizedOut7d !== undefined
                ? { realizedOut7d: decoded.realizedOut7d }
                : {}),
              ...(decoded.dust7d !== undefined ? { dust7d: decoded.dust7d } : {}),
              updatedAtMs: BigInt(decoded.observedMs),
            },
          });

          const dup = await this.prisma.intentEvent.findFirst({
            where: {
              intentId: decoded.intentId,
              txHash: decoded.txHash,
              step: decoded.eventName,
            },
            select: { id: true },
          });
          if (!dup) {
            await this.prisma.intentEvent.create({
              data: {
                intentId: decoded.intentId,
                state: decoded.state,
                step: decoded.eventName,
                txHash: decoded.txHash,
                message: `Indexed Soroban ${decoded.eventName} -> ${decoded.state} (ledger=${rawEv.ledger})`,
                source: "indexer",
                observedMs: BigInt(decoded.observedMs),
              },
            });
          }

          // Auto-register tracked persistent TTL rows when intents are created on-chain.
          if (decoded.state === "INTENT_CREATED" && cfg.escrowContractId) {
            await this.prisma.ttlEntry.upsert({
              where: { keyLabel: `intent:${decoded.intentId}` },
              update: {},
              create: {
                contractName: "intent-escrow",
                contractId: cfg.escrowContractId,
                keyLabel: `intent:${decoded.intentId}`,
                storageType: "persistent",
                liveUntilLedger: rawEv.ledger + PROTOCOL_30.minPersistentTtlLedgers,
              },
            });
            if (cfg.ledgerContractId) {
              await this.prisma.ttlEntry.upsert({
                where: { keyLabel: `record:${decoded.intentId}` },
                update: {},
                create: {
                  contractName: "clearing-ledger",
                  contractId: cfg.ledgerContractId,
                  keyLabel: `record:${decoded.intentId}`,
                  storageType: "persistent",
                  liveUntilLedger: rawEv.ledger + PROTOCOL_30.minPersistentTtlLedgers,
                },
              });
            }
          }
        }

        await this.prisma.indexerCursor.upsert({
          where: { source: cursorKey },
          update: { lastLedger: BigInt(evRes.latestLedger), updatedAtMs: BigInt(nowMs) },
          create: {
            source: cursorKey,
            lastLedger: BigInt(evRes.latestLedger),
            updatedAtMs: BigInt(nowMs),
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

    // 3. Dual-side parity check (Soroban intent-escrow <-> EVM ArbiterDestRouter).
    const parityInterval = cfg.parityIntervalMs ?? DEFAULT_PARITY_INTERVAL_MS;
    if (
      cfg.escrowContractId &&
      cfg.keeperSecret &&
      cfg.evmRpcUrl &&
      cfg.evmDestRouterAddress &&
      nowMs - this.lastParityCheckMs >= parityInterval
    ) {
      this.lastParityCheckMs = nowMs;
      try {
        const [sorobanParity, evmRaw] = await Promise.all([
          getSorobanParity({
            rpcUrl: cfg.stellarRpcUrl,
            networkPassphrase: cfg.stellarNetworkPassphrase,
            escrowContractId: cfg.escrowContractId,
            sourceSecret: cfg.keeperSecret,
          }),
          getEvmParity({
            rpcUrl: cfg.evmRpcUrl,
            routerAddress: cfg.evmDestRouterAddress,
            kind: "dest",
          }),
        ]);
        const evmParity: BasicParity = {
          paused: evmRaw.paused,
          perTxCap7d: evmRaw.perTxCap7d.toString(),
          rollingWindowCap7d: evmRaw.rollingWindowCap7d.toString(),
          rollingWindowSec: Number(evmRaw.rollingWindowSec),
        };
        const diff = compareParityConfigs(sorobanParity, evmParity);
        const chainLabel = cfg.evmChainName ?? "base-sepolia";

        await Promise.all([
          this.prisma.paritySnapshot.create({
            data: {
              side: "soroban",
              chain: cfg.cursorSource ?? "stellar:testnet",
              config: sorobanParity,
              inSync: diff.inSync,
              mismatches: diff.mismatches,
              observedAtMs: BigInt(nowMs),
            },
          }),
          this.prisma.paritySnapshot.create({
            data: {
              side: "evm",
              chain: chainLabel,
              config: evmParity,
              inSync: diff.inSync,
              mismatches: diff.mismatches,
              observedAtMs: BigInt(nowMs),
            },
          }),
        ]);

        if (!diff.inSync) {
          console.warn(`[arbiter-indexer] PARITY_DRIFT (${chainLabel}): ${diff.mismatches.join("; ")}`);
        }
      } catch (err) {
        console.warn("[arbiter-indexer] Parity check skipped:", (err as Error).message);
      }
    }

    // 4. TTL keeper: detect instance & persistent entries approaching ~120d threshold and auto-bump.
    if (activeLedger !== undefined) {
      if (cfg.escrowContractId) {
        await this.prisma.ttlEntry.upsert({
          where: { keyLabel: "intent-escrow:instance" },
          update: {},
          create: {
            contractName: "intent-escrow",
            contractId: cfg.escrowContractId,
            keyLabel: "intent-escrow:instance",
            storageType: "instance",
            liveUntilLedger: activeLedger + PROTOCOL_30.minInstanceTtlLedgers,
          },
        });
      }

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
        if (cfg.keeperSecret) {
          for (const c of candidates) {
            const call = resolveTtlBumpCall(c.storageType, c.keyLabel);
            if (!call) continue;
            try {
              const hash = await bumpTtl({
                rpcUrl: cfg.stellarRpcUrl,
                networkPassphrase: cfg.stellarNetworkPassphrase,
                keeperSecret: cfg.keeperSecret,
                contractId: c.contractId,
                method: call.method,
                args: call.args,
              });
              await this.prisma.ttlEntry.update({
                where: { keyLabel: c.keyLabel },
                data: {
                  liveUntilLedger: activeLedger + c.recommendedExtendTo,
                  lastBumpedAt: new Date(nowMs),
                },
              });
              console.log(`[arbiter-indexer] Bumped TTL ${c.keyLabel} via ${call.method} (tx=${hash})`);
            } catch (err) {
              console.warn(`[arbiter-indexer] TTL bump failed for ${c.keyLabel}:`, (err as Error).message);
            }
          }
        }
      }
    }
  }
}
