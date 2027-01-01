import { CHAIN_REGISTRY, CCTP_STELLAR } from "@arbiter/config";
import { normalize7To6 } from "@arbiter/sdk";
import type { DestChainKey, SagaState } from "@arbiter/types";
import { PrismaClient, type Prisma } from "@prisma/client";
import type { Hex } from "viem";
import { selectAuctionWinner } from "./auction/orchestrator.js";
import { pollCircleIrisV2Message, shouldTriggerTimeoutRefund } from "./executor/gear-b.js";
import {
  bytes32ToCanonicalEvmAddress,
  type LiveBaseSepoliaExecutor,
  type LiveSorobanExecutor,
  type OnChainIntent,
} from "./executor/live-clients.js";

export interface AgentRunnerConfig {
  irisApiUrl?: string;
  irisPollMs?: number;
  axelarPollMs?: number;
  fetchImpl?: typeof fetch;
}

interface JobOutcome {
  rescheduleMs?: number;
  payload?: Record<string, unknown>;
}

const DEFAULT_IRIS_API_URL = "https://iris-api-sandbox.circle.com";
const DEFAULT_IRIS_POLL_MS = 10_000;
const DEFAULT_AXELAR_POLL_MS = 15_000;

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

/**
 * Idempotent outbox worker polling `RailJob` rows with retry backoff,
 * full Gear B cross-chain orchestration (dispatch -> CCTP burn -> Iris V2 ->
 * Base Sepolia mint + swap + Axelar proof -> Soroban settle), and timeout guardian.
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
    private readonly cfg: AgentRunnerConfig = {},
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

  private async enqueueJob(
    intentId: string,
    step: string,
    payload: Record<string, unknown>,
    runAfter = new Date(),
  ) {
    const idempotencyKey = `${intentId}:${step.toLowerCase()}`;
    await this.prisma.railJob.upsert({
      where: { idempotencyKey },
      update: {},
      create: {
        idempotencyKey,
        intentId,
        step,
        payload: payload as Prisma.InputJsonValue,
        runAfter,
      },
    });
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
        data: { status: "RUNNING", lockedAt: now },
      });

      try {
        const outcome = await this.processJob(job.id, job.intentId, job.step, job.payload);
        if (outcome?.rescheduleMs !== undefined) {
          await this.prisma.railJob.update({
            where: { id: job.id },
            data: {
              status: "PENDING",
              lastError: null,
              runAfter: new Date(Date.now() + outcome.rescheduleMs),
              ...(outcome.payload ? { payload: outcome.payload as Prisma.InputJsonValue } : {}),
            },
          });
        } else {
          await this.prisma.railJob.update({
            where: { id: job.id },
            data: {
              status: "COMPLETED",
              lastError: null,
              ...(outcome?.payload ? { payload: outcome.payload as Prisma.InputJsonValue } : {}),
            },
          });
        }
      } catch (err) {
        const nextAttempts = job.attempts + 1;
        const backoffMs = Math.min(60_000, 2_000 * 2 ** job.attempts);
        await this.prisma.railJob.update({
          where: { id: job.id },
          data: {
            attempts: { increment: 1 },
            status: nextAttempts >= 5 ? "FAILED" : "PENDING",
            lastError: (err as Error).message,
            runAfter: new Date(Date.now() + backoffMs),
          },
        });
      }
    }

    // Timeout guardian: read on-chain state and only record confirmed transitions.
    // DB deadline columns are provisional API estimates used only to shortlist candidates;
    // the on-chain deadlines overwrite them before any timeout/refund action is taken.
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
    const updated = await this.prisma.intent.update({
      where: { intentId },
      data: { state: "REFUNDED", updatedAtMs: BigInt(nowMs) },
    });
    if (
      viaState === "LEG_DISPATCHED" &&
      updated?.gear === "SOLVER_AUCTION" &&
      updated.winningSolver &&
      this.prisma.solver?.updateMany
    ) {
      await this.prisma.solver.updateMany({
        where: { label: updated.winningSolver },
        data: { fillsFailed: { increment: 1 } },
      });
    }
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

  private async processJob(
    jobId: string,
    intentId: string,
    step: string,
    rawPayload: unknown,
  ): Promise<JobOutcome | void> {
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    const nowBig = BigInt(nowMs);
    const payload = asRecord(rawPayload);

    if (step === "OPEN_AUCTION") {
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "INTENT_CREATED") return;

      let txHash: string | null = null;
      let runAfterMs = Number(row.auctionDeadlineMs);
      if (this.sorobanExecutor && row.stellarTxHash) {
        txHash = await this.sorobanExecutor.openAuction(intentId);
        const onChain = await this.sorobanExecutor.getIntent(intentId);
        if (onChain) {
          await this.persistOnChainDeadlines(intentId, onChain, nowMs);
          if (onChain.auctionDeadlineSec !== undefined) {
            runAfterMs = onChain.auctionDeadlineSec * 1000;
          }
        }
      }

      const updated = await this.prisma.intent.updateMany({
        where: { intentId, state: "INTENT_CREATED" },
        data: { state: "AUCTION_OPEN", updatedAtMs: nowBig },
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
          observedMs: nowBig,
        },
      });

      if (this.sorobanExecutor && row.stellarTxHash) {
        await this.enqueueJob(
          intentId,
          "DISPATCH_DIRECT_ROUTE",
          { intentId },
          new Date(Math.max(nowMs, runAfterMs)),
        );
      }
      return;
    }

    if (step === "CLOSE_AUCTION") {
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "AUCTION_OPEN") return;

      let onChain: OnChainIntent | null = null;
      if (this.sorobanExecutor && row.stellarTxHash) {
        onChain = await this.sorobanExecutor.getIntent(intentId);
        if (!onChain) return;
        await this.persistOnChainDeadlines(intentId, onChain, nowMs);
        if (onChain.state !== "AUCTION_OPEN") {
          await this.syncIntentState(intentId, onChain.state, nowMs);
          return;
        }
        if (nowSec > onChain.fillDeadlineSec) return;
      }

      const auctionDeadlineSec =
        onChain?.auctionDeadlineSec ?? Math.floor(Number(row.auctionDeadlineMs) / 1000);
      if (nowSec > auctionDeadlineSec) {
        if (this.sorobanExecutor && row.stellarTxHash) {
          await this.enqueueJob(intentId, "DISPATCH_DIRECT_ROUTE", { intentId });
        }
        return;
      }

      const rawBids = this.prisma.solverBid?.findMany
        ? await this.prisma.solverBid.findMany({
            where: { intentId, accepted: false },
            include: { solver: true },
          })
        : [];
      const eligibleBids = rawBids.filter(
        (b) => b.solver?.active && /^0x[0-9a-fA-F]{40}$/.test(b.solver.evmAddr),
      );
      const decision = selectAuctionWinner({
        bids: eligibleBids.map((b) => ({
          bidId: b.id,
          intentId: b.intentId,
          solver: b.solver.label,
          destChain: b.destChain as DestChainKey,
          promisedOutRaw: b.promisedOutRaw,
          promisedOut7d: b.promisedOut7d,
          validUntilMs: Number(b.validUntilMs),
          signature: b.signature,
        })),
        benchmarkOutRaw: BigInt(row.minOutRaw),
        nowMs,
      });

      if (decision.gear !== "SOLVER_AUCTION" || !decision.winningBid) {
        if (this.sorobanExecutor && row.stellarTxHash) {
          await this.enqueueJob(
            intentId,
            "DISPATCH_DIRECT_ROUTE",
            { intentId },
            new Date(Math.max(nowMs, auctionDeadlineSec * 1000)),
          );
        }
        return;
      }

      const winningDbBid = eligibleBids.find((b) => b.id === decision.winningBid!.bidId);
      if (!winningDbBid) return;

      let txHash: string | null = null;
      if (this.sorobanExecutor && row.stellarTxHash) {
        txHash = await this.sorobanExecutor.selectSolverAndDispatch({
          intentIdHex: intentId,
          solverLabel: winningDbBid.solver.label,
          promisedOutRaw: BigInt(winningDbBid.promisedOutRaw),
          expectedFillerEvm: winningDbBid.solver.evmAddr,
        });
      }

      await this.prisma.solverBid.update({
        where: { id: winningDbBid.id },
        data: { accepted: true },
      });
      await this.prisma.intent.update({
        where: { intentId },
        data: {
          state: "LEG_DISPATCHED",
          gear: "SOLVER_AUCTION",
          winningSolver: winningDbBid.solver.label,
          updatedAtMs: nowBig,
        },
      });
      if (this.prisma.solver?.updateMany) {
        await this.prisma.solver.updateMany({
          where: { label: winningDbBid.solver.label },
          data: { fillsWon: { increment: 1 } },
        });
      }
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "SELECT_SOLVER_DISPATCH",
          txHash,
          message: txHash
            ? `Selected Gear A solver ${winningDbBid.solver.label} on Soroban (tx=${txHash})`
            : `Selected Gear A solver ${winningDbBid.solver.label}`,
          source: "agent",
          observedMs: nowBig,
        },
      });

      if (
        this.evmExecutor?.solverRouter &&
        winningDbBid.solver.evmAddr.toLowerCase() === this.evmExecutor.address.toLowerCase()
      ) {
        await this.enqueueJob(intentId, "SOLVER_FILL", {
          intentId,
          amountOutRaw: winningDbBid.promisedOutRaw,
        });
      }
      return;
    }

    if (step === "SOLVER_FILL") {
      if (!this.sorobanExecutor || !this.evmExecutor?.solverRouter) return;
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "LEG_DISPATCHED" || row.gear !== "SOLVER_AUCTION") return;

      const onChain = await this.sorobanExecutor.getIntent(intentId);
      if (!onChain) return;
      await this.persistOnChainDeadlines(intentId, onChain, nowMs);
      if (onChain.state !== "LEG_DISPATCHED") {
        await this.syncIntentState(intentId, onChain.state, nowMs);
        return;
      }
      if (nowSec > onChain.fillDeadlineSec) return;
      if (!onChain.destToken || !onChain.destRecipient || !onChain.amountIn7d || !onChain.minOutRaw) {
        throw new Error(`On-chain intent ${intentId} missing required solver fill fields`);
      }

      const tokenOut = bytes32ToCanonicalEvmAddress(onChain.destToken, "dest_token");
      const recipient = bytes32ToCanonicalEvmAddress(onChain.destRecipient, "dest_recipient");
      const amountIn6d = normalize7To6(BigInt(onChain.amountIn7d)).amount;
      const minOutRaw = BigInt(onChain.minOutRaw);
      const amountOutRaw = BigInt((payload.amountOutRaw as string | undefined) ?? onChain.minOutRaw);

      const fill = await this.evmExecutor.fillIntentAsSolver({
        intentId: intentId as Hex,
        recipient,
        tokenOut,
        amountIn6d,
        amountOutRaw: amountOutRaw >= minOutRaw ? amountOutRaw : minOutRaw,
        minOutRaw,
        deadlineSec: BigInt(onChain.fillDeadlineSec),
      });

      await this.prisma.intent.update({
        where: { intentId },
        data: {
          destTxHash: fill.txHash,
          axelarMessageId: fill.messageId ?? fill.txHash,
          fillProofHash: fill.fillProofHash,
          realizedOutRaw: fill.realizedOutRaw,
          realizedOut7d: fill.realizedOut7d,
          dust7d: fill.dustRaw,
          updatedAtMs: nowBig,
        },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "SOLVER_FILL",
          txHash: fill.txHash,
          message: `Filled Gear A intent via SolverSettlementRouter and emitted FillProof (tx=${fill.txHash})`,
          source: "agent",
          observedMs: nowBig,
        },
      });

      if (fill.fillProofPayloadHex) {
        await this.enqueueJob(intentId, "SETTLE_INTENT", {
          intentId,
          fillProofPayloadHex: fill.fillProofPayloadHex,
          fillProofHash: fill.fillProofHash,
        });
      }
      return;
    }

    if (step === "DISPATCH_DIRECT_ROUTE") {
      if (!this.sorobanExecutor) return;
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || !row.stellarTxHash) return;

      const onChain = await this.sorobanExecutor.getIntent(intentId);
      if (!onChain) return;
      await this.persistOnChainDeadlines(intentId, onChain, nowMs);

      if (onChain.state === "LEG_DISPATCHED") {
        await this.prisma.intent.update({
          where: { intentId },
          data: { state: "LEG_DISPATCHED", gear: "DIRECT_ROUTE", updatedAtMs: nowBig },
        });
        if (this.evmExecutor) {
          await this.enqueueJob(intentId, "CCTP_BURN", { intentId });
        }
        return;
      }

      if (onChain.state !== "AUCTION_OPEN") {
        if (onChain.state !== row.state) {
          await this.syncIntentState(intentId, onChain.state, nowMs);
        }
        return;
      }

      if (onChain.auctionDeadlineSec !== undefined && nowSec < onChain.auctionDeadlineSec) {
        return { rescheduleMs: Math.max(1_000, (onChain.auctionDeadlineSec - nowSec) * 1000) };
      }
      if (nowSec > onChain.fillDeadlineSec) {
        return;
      }

      const txHash = await this.sorobanExecutor.dispatchDirectRoute(intentId);
      await this.prisma.intent.update({
        where: { intentId },
        data: {
          state: "LEG_DISPATCHED",
          gear: "DIRECT_ROUTE",
          winningSolver: "arbiter-direct-cctp",
          updatedAtMs: nowBig,
        },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "DISPATCH_DIRECT_ROUTE",
          txHash,
          message: `Dispatched Gear B direct route on Soroban (tx=${txHash})`,
          source: "agent",
          observedMs: nowBig,
        },
      });

      if (this.evmExecutor) {
        await this.enqueueJob(intentId, "CCTP_BURN", { intentId });
      }
      return;
    }

    if (step === "CCTP_BURN") {
      if (!this.sorobanExecutor || !this.evmExecutor) return;
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || !row.stellarTxHash) return;

      if (row.cctpBurnTxHash) {
        await this.enqueueJob(intentId, "CCTP_ATTEST", {
          intentId,
          burnTxHash: row.cctpBurnTxHash,
        });
        return;
      }

      const onChain = await this.sorobanExecutor.getIntent(intentId);
      if (!onChain || onChain.state !== "LEG_DISPATCHED") return;
      if (nowSec > onChain.fillDeadlineSec) return;

      const destChainKey = (onChain.destChain ?? row.destChain) as DestChainKey;
      const chainCfg = CHAIN_REGISTRY[destChainKey];
      if (!chainCfg || chainCfg.cctpDomain === null) {
        throw new Error(`Destination chain "${destChainKey}" does not support Circle CCTP`);
      }

      const amount7d = BigInt(onChain.amountIn7d ?? row.amountIn7d);
      const burnTxHash = await this.sorobanExecutor.depositForBurnCctp({
        amount7d,
        destinationDomain: chainCfg.cctpDomain,
        mintRecipientEvm: this.evmExecutor.address,
      });

      await this.prisma.intent.update({
        where: { intentId },
        data: { cctpBurnTxHash: burnTxHash, updatedAtMs: nowBig },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "CCTP_BURN",
          txHash: burnTxHash,
          message: `Burned USDC via Circle CCTP domain ${CCTP_STELLAR.domain} (tx=${burnTxHash})`,
          source: "agent",
          observedMs: nowBig,
        },
      });
      await this.enqueueJob(intentId, "CCTP_ATTEST", { intentId, burnTxHash });
      return;
    }

    if (step === "CCTP_ATTEST") {
      if (!this.evmExecutor) return;
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "LEG_DISPATCHED") return;

      const burnTxHash = (payload.burnTxHash as string | undefined) ?? row.cctpBurnTxHash;
      if (!burnTxHash) {
        throw new Error(`Missing cctpBurnTxHash for intent ${intentId}`);
      }

      const att = await pollCircleIrisV2Message({
        irisApiUrl: this.cfg.irisApiUrl ?? DEFAULT_IRIS_API_URL,
        sourceDomain: CCTP_STELLAR.domain,
        txHash: burnTxHash,
        fetchImpl: this.cfg.fetchImpl,
      });
      if (att.status !== "complete" || !att.message || !att.attestation) {
        return { rescheduleMs: this.cfg.irisPollMs ?? DEFAULT_IRIS_POLL_MS };
      }

      await this.prisma.intent.update({
        where: { intentId },
        data: { cctpAttestation: att.attestation, updatedAtMs: nowBig },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "CCTP_ATTEST",
          txHash: burnTxHash,
          message: "Circle Iris V2 CCTP attestation received",
          source: "agent",
          observedMs: nowBig,
        },
      });
      await this.enqueueJob(intentId, "EVM_MINT_AND_SWAP", {
        intentId,
        message: att.message,
        attestation: att.attestation,
      });
      return;
    }

    if (step === "EVM_MINT_AND_SWAP") {
      if (!this.sorobanExecutor || !this.evmExecutor) return;
      const row = await this.prisma.intent.findUnique({ where: { intentId } });
      if (!row || row.state !== "LEG_DISPATCHED") return;

      const onChain = await this.sorobanExecutor.getIntent(intentId);
      if (!onChain) return;
      await this.persistOnChainDeadlines(intentId, onChain, nowMs);
      if (onChain.state !== "LEG_DISPATCHED") {
        await this.syncIntentState(intentId, onChain.state, nowMs);
        return;
      }

      if (!onChain.destToken || !onChain.destRecipient || !onChain.amountIn7d || !onChain.minOutRaw) {
        throw new Error(`On-chain intent ${intentId} missing required execution fields`);
      }

      const tokenOut = bytes32ToCanonicalEvmAddress(onChain.destToken, "dest_token");
      const recipient = bytes32ToCanonicalEvmAddress(onChain.destRecipient, "dest_recipient");
      const amountIn6d = normalize7To6(BigInt(onChain.amountIn7d)).amount;
      const minOutRaw = BigInt(onChain.minOutRaw);

      let workingPayload = payload;
      let mintTxHash = workingPayload.mintTxHash as Hex | undefined;
      if (!mintTxHash) {
        const message = workingPayload.message as Hex | undefined;
        const attestation = workingPayload.attestation as Hex | undefined;
        if (!message || !attestation) {
          throw new Error(`Missing CCTP message/attestation payload for intent ${intentId}`);
        }
        mintTxHash = await this.evmExecutor.receiveCctpMessage(message, attestation);
        workingPayload = { ...workingPayload, mintTxHash };
        await this.prisma.railJob.update({
          where: { id: jobId },
          data: { payload: workingPayload as Prisma.InputJsonValue },
        });
        await this.prisma.intentEvent.create({
          data: {
            intentId,
            state: "LEG_DISPATCHED",
            step: "CCTP_MINT",
            txHash: mintTxHash,
            message: `Minted USDC on Base Sepolia (tx=${mintTxHash})`,
            source: "agent",
            observedMs: nowBig,
          },
        });
      }

      if (nowSec > onChain.fillDeadlineSec) {
        return { payload: workingPayload };
      }

      const tokenIn = this.evmExecutor.usdcAddress;
      const venueAdapter = this.evmExecutor.venueAdapter;
      if (!tokenIn || !venueAdapter) {
        throw new Error("EVM USDC address or swap venue adapter is not configured");
      }

      const swap = await this.evmExecutor.executeSwapAndProve({
        intentId: intentId as Hex,
        tokenIn,
        amountIn6d,
        tokenOut,
        minOutRaw,
        recipient,
        venueAdapter,
        deadlineSec: BigInt(onChain.fillDeadlineSec),
      });

      await this.prisma.intent.update({
        where: { intentId },
        data: {
          destTxHash: swap.txHash,
          axelarMessageId: swap.messageId ?? swap.txHash,
          fillProofHash: swap.fillProofHash,
          realizedOutRaw: swap.realizedOutRaw,
          realizedOut7d: swap.realizedOut7d,
          dust7d: swap.dustRaw,
          updatedAtMs: nowBig,
        },
      });
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "LEG_DISPATCHED",
          step: "EVM_SWAP_AND_PROVE",
          txHash: swap.txHash,
          message: `Swapped USDC -> ${row.assetId} and emitted FillProof (tx=${swap.txHash})`,
          source: "agent",
          observedMs: nowBig,
        },
      });

      if (swap.fillProofPayloadHex) {
        await this.enqueueJob(intentId, "SETTLE_INTENT", {
          intentId,
          fillProofPayloadHex: swap.fillProofPayloadHex,
          fillProofHash: swap.fillProofHash,
        });
      }
      return { payload: workingPayload };
    }

    if (step === "SETTLE_INTENT") {
      if (!this.sorobanExecutor) return;
      const onChain = await this.sorobanExecutor.getIntent(intentId);
      if (!onChain) return;
      await this.persistOnChainDeadlines(intentId, onChain, nowMs);

      if (onChain.state === "SETTLED") {
        await this.syncIntentState(intentId, "SETTLED", nowMs);
        return;
      }
      if (onChain.state !== "LEG_DISPATCHED") {
        await this.syncIntentState(intentId, onChain.state, nowMs);
        return;
      }

      const fillProofPayloadHex = payload.fillProofPayloadHex as string | undefined;
      const fillProofHash = payload.fillProofHash as string | undefined;
      if (!fillProofPayloadHex) {
        throw new Error(`Missing fillProofPayloadHex for intent ${intentId}`);
      }

      const mode = await this.sorobanExecutor.getMessagingMode();
      if (mode === "AXELAR_GMP" && fillProofHash) {
        const approved = await this.sorobanExecutor.isPayloadApproved(fillProofHash);
        if (!approved) {
          return { rescheduleMs: this.cfg.axelarPollMs ?? DEFAULT_AXELAR_POLL_MS };
        }
      }

      const settleTxHash = await this.sorobanExecutor.settleIntent(fillProofPayloadHex);
      const settledRow = await this.prisma.intent.update({
        where: { intentId },
        data: { state: "SETTLED", updatedAtMs: nowBig },
      });
      if (
        settledRow?.gear === "SOLVER_AUCTION" &&
        settledRow.winningSolver &&
        this.prisma.solver?.findUnique &&
        this.prisma.solver?.update
      ) {
        const solver = await this.prisma.solver.findUnique({
          where: { label: settledRow.winningSolver },
        });
        if (solver && settledRow.createdAtMs !== undefined) {
          const latencyMs = Math.max(0, nowMs - Number(settledRow.createdAtMs));
          const priorFills = Math.max(0, solver.fillsWon - 1);
          const avgLatencyMs = Math.round(
            (solver.avgLatencyMs * priorFills + latencyMs) / Math.max(1, solver.fillsWon),
          );
          await this.prisma.solver.update({
            where: { id: solver.id },
            data: { avgLatencyMs },
          });
        }
      }
      await this.prisma.intentEvent.create({
        data: {
          intentId,
          state: "SETTLED",
          step: "SETTLE_INTENT",
          txHash: settleTxHash,
          message: `Settled intent on Soroban with canonical FillProof (tx=${settleTxHash})`,
          source: "agent",
          observedMs: nowBig,
        },
      });
    }
  }
}
