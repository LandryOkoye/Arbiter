import { Keypair, scValToNative } from "@stellar/stellar-sdk";
import { validate } from "class-validator";
import { createHash } from "node:crypto";
import { getAssetConfig, normalize7ToDecimals } from "@arbiter/config";
import { computeTermsHash, evmAddressToBytes32 } from "@arbiter/types";
import { describe, expect, it, vi } from "vitest";
import { verifyStellarMessageSignature } from "./auth/auth.module";
import { AuthService } from "./auth/auth.module";
import { PolicyService } from "./policy/policy.module";
import {
  buildHitlSigningMessage,
  CreateIntentDto,
  HitlApproveDto,
  IntentsService,
} from "./intents/intents.module";
import {
  encodeNavSnapshotPayload,
  getNavOraclePublicKeyHex,
  signNavSnapshot,
  verifySignedNavSnapshot,
} from "./oracle/nav-oracle";
import { SolversService } from "./solvers/solvers.module";
import { SorobanTxService } from "./stellar/soroban-tx.service";
import type { PrismaService } from "./prisma/prisma.module";
import type { SagaStreamGateway } from "./realtime/realtime.module";

const TEST_NAV_ORACLE_SECRET = "SBBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEE5BQ";
const TEST_NAV_ORACLE_PUBLIC_KEY = "GAQVF6GRTN4R2JCFGJBOCXZOVNWLPT72PNVF5UYAS6LA4BUYQHNRET46";
const TEST_NAV_ORACLE_PUBLIC_KEY_HEX = "2152f8d19b791d24453242e15f2eab6cb7cffa7b6a5ed30097960e069881db12";
process.env.NAV_ORACLE_SECRET = TEST_NAV_ORACLE_SECRET;

describe("PolicyService.evaluateAgainstPolicy", () => {
  const policySvc = new PolicyService({} as PrismaService, {} as never, {} as AuthService);
  const basePolicy = {
    paused: false,
    maxTradeSize7d: "5000000000",
    maxSlippageBps: 100,
    maxPegDriftBps: 50,
    hitlThreshold7d: "2000000000",
    approvedVenues: ["uniswap-v3", "mock-rwa"],
    approvedIssuers: ["backed"],
    approvedChains: ["base-sepolia"],
    complianceMode: "PERMISSIONLESS",
  };

  it("allows valid trade and flags HITL above threshold", () => {
    const res = policySvc.evaluateAgainstPolicy(basePolicy, {
      ownerAddress: "GOWNER",
      callerAddress: "GAGENT",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      venue: "mock-rwa",
      issuer: "backed",
      amountIn7d: "3000000000",
      maxSlippageBps: 50,
      pegDriftBps: 10,
    });
    expect(res.allowed).toBe(true);
    expect(res.requiresHitl).toBe(true);
    expect(res.violations).toHaveLength(0);
  });

  it("ignores caller-supplied peg/compliance inputs and trusts the signed snapshot", () => {
    const ignored = policySvc.evaluateAgainstPolicy(basePolicy, {
      ownerAddress: "GOWNER",
      callerAddress: "GAGENT",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      venue: "mock-rwa",
      issuer: "backed",
      amountIn7d: "1000000000",
      maxSlippageBps: 50,
      pegDriftBps: 80,
      complianceApproved: false,
    });
    expect(ignored.allowed).toBe(true);
    expect(ignored.violations).toHaveLength(0);
  });

  it("blocks permissioned policy mode and permissioned assets in M1", () => {
    const dto = {
      ownerAddress: "GOWNER",
      callerAddress: "GAGENT",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      venue: "mock-rwa",
      issuer: "backed",
      amountIn7d: "1000000000",
      maxSlippageBps: 50,
      complianceApproved: true,
    };
    const mode = policySvc.evaluateAgainstPolicy(
      { ...basePolicy, complianceMode: "PERMISSIONED" },
      dto,
    );
    expect(mode.allowed).toBe(false);
    expect(mode.violations.some((v) => /compliance mode/i.test(v))).toBe(true);

    const permissionedAsset = policySvc.evaluateAgainstPolicy(basePolicy, {
      ...dto,
      assetId: "USDY",
    });
    expect(permissionedAsset.allowed).toBe(false);
    expect(permissionedAsset.violations.some((v) => /permissioned/i.test(v))).toBe(true);
  });
});

describe("Signed NAV oracle shared vector", () => {
  it("matches the Rust vector for payload, public key and signature", () => {
    const signer = Keypair.fromSecret(TEST_NAV_ORACLE_SECRET);
    expect(signer.publicKey()).toBe(TEST_NAV_ORACLE_PUBLIC_KEY);
    expect(Buffer.from(signer.rawPublicKey()).toString("hex")).toBe(TEST_NAV_ORACLE_PUBLIC_KEY_HEX);

    const snapshot = {
      assetId: "bAAPL",
      referencePrice7d: "2000000000",
      spotPrice7d: "2000200000",
      pegDriftBps: 10,
      observedAtMs: 1_700_000_000_000,
      source: "arbiter-nav-oracle",
    };
    const payload = encodeNavSnapshotPayload(snapshot);
    expect(payload.toString("hex")).toBe(
      "4152424e05624141504c000000000000000000000000773594000000000000000000000000007738a1400000000a000000006553f100",
    );
    const signed = signNavSnapshot(snapshot, signer);
    expect(signed.signature).toBe(
      "0xf6d6117d03695863962aa8da1f9a148072638f7e2ea986729b950691aa1580dd1625d0979f2a7ff852a8dcf5d8b2e321f0686c3db3b841806a451ac13cc4f802",
    );
    expect(signed.oraclePublicKeyHex).toBe(TEST_NAV_ORACLE_PUBLIC_KEY_HEX);
    expect(
      verifySignedNavSnapshot(signed, {
        expectedOraclePublicKey: TEST_NAV_ORACLE_PUBLIC_KEY,
        expectedOraclePublicKeyHex: TEST_NAV_ORACLE_PUBLIC_KEY_HEX,
      }),
    ).toBe(true);
  });
});

describe("IntentsService", () => {
  const makeAuth = () =>
    ({
      verifyToken: vi.fn(async () => ({ address: "GOWNER" })),
    } as unknown as AuthService);
  const makePolicy = () =>
    ({ getPolicy: vi.fn(async () => null) } as unknown as PolicyService);
  const makeService = () =>
    new IntentsService(
      {} as PrismaService,
      {} as SagaStreamGateway,
      makeAuth(),
      makePolicy(),
    );
  const service = makeService();

  const baseDto = {
    ownerAddress: "GOWNER",
    destChain: "base-sepolia",
    destRecipient: "0x000000000000000000000000000000000000dEaD",
    assetId: "bAAPL",
    amountIn7d: "2000000000",
    maxSlippageBps: 50,
  };

  it("computes benchmark route using Circle CCTP + Axelar GMP at the $200 reference price", () => {
    const q = service.computeBenchmarkQuote({
      owner: "GOWNER",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: "2000000000",
      maxSlippageBps: 50,
    });
    expect(q.capitalRail).toBe("CIRCLE_CCTP");
    expect(q.messagingRail).toBe("AXELAR_GMP");
    expect(q.benchmarkPrice7d).toBe("2000000000");
    expect(q.expectedOut7d).toBe("9975000");
    expect(q.expectedOutRaw).toBe("997500000000000000");
    expect(q.minOutRaw).toBe("992512500000000000");
    expect(q.assetDecimals).toBe(18);
    expect(BigInt(q.minOutRaw) < BigInt(q.expectedOutRaw)).toBe(true);
    expect(q.routeHash.startsWith("0x")).toBe(true);
  });

  it("quote minOutRaw satisfies the contract fee-allowance bound", () => {
    const q = service.computeBenchmarkQuote({
      owner: "GOWNER",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: "2000000000",
      maxSlippageBps: 50,
    });
    const asset = getAssetConfig("bAAPL")!;
    const expectedOut7d =
      (BigInt(baseDto.amountIn7d) * 10_000_000n) / BigInt(q.navSnapshot.referencePrice7d);
    const expectedOutRaw = normalize7ToDecimals(expectedOut7d, asset.decimals);
    const feeAllowanceBps = 25n;
    const contractBound =
      (expectedOutRaw * (10_000n - BigInt(baseDto.maxSlippageBps) - feeAllowanceBps)) / 10_000n;
    expect(BigInt(q.minOutRaw)).toBeGreaterThanOrEqual(contractBound);

    for (const amountIn7d of ["1000", "1000000", "2000000000"]) {
      const small = service.computeBenchmarkQuote({
        owner: "GOWNER",
        assetId: "bAAPL",
        destChain: "base-sepolia",
        amountIn7d,
        maxSlippageBps: 0,
      });
      const grossExpectedOut7d = (BigInt(amountIn7d) * 10_000_000n) / BigInt(small.navSnapshot.referencePrice7d);
      const grossExpectedOutRaw = normalize7ToDecimals(grossExpectedOut7d, asset.decimals);
      const smallBound = (grossExpectedOutRaw * (10_000n - feeAllowanceBps)) / 10_000n;
      expect(BigInt(small.minOutRaw)).toBeGreaterThanOrEqual(smallBound);
    }
  });

  it("returns a verifiable signed NAV snapshot and rejects tampering/staleness", () => {
    const q = service.computeBenchmarkQuote({
      owner: "GOWNER",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: "2000000000",
      maxSlippageBps: 50,
    });
    expect(q.navSnapshot.referencePrice7d).toBe("2000000000");
    expect(
      verifySignedNavSnapshot(q.navSnapshot, {
        expectedOraclePublicKeyHex: getNavOraclePublicKeyHex(),
        maxAgeMs: 300_000,
      }),
    ).toBe(true);

    const forged = { ...q.navSnapshot, referencePrice7d: "1" };
    expect(verifySignedNavSnapshot(forged)).toBe(false);

    const stale = { ...q.navSnapshot, observedAtMs: Date.now() - 10 * 60_000 };
    expect(verifySignedNavSnapshot(stale, { maxAgeMs: 300_000 })).toBe(false);
  });

  it("prevents a different oracle key from forging a snapshot", () => {
    const q = service.computeBenchmarkQuote({
      owner: "GOWNER",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: "2000000000",
      maxSlippageBps: 50,
    });
    const other = Keypair.random();
    const forged = signNavSnapshot(q.navSnapshot, other);
    expect(forged.oraclePublicKey).not.toBe(q.navSnapshot.oraclePublicKey);
    expect(
      verifySignedNavSnapshot(forged, {
        expectedOraclePublicKeyHex: getNavOraclePublicKeyHex(),
      }),
    ).toBe(false);
  });

  it("rejects unsupported and permissioned assets", () => {
    expect(() =>
      service.computeBenchmarkQuote({
        owner: "GOWNER",
        assetId: "USDY",
        destChain: "base-sepolia",
        amountIn7d: "2000000000",
        maxSlippageBps: 50,
      }),
    ).toThrow(/Permissioned asset/);
    expect(() =>
      service.computeBenchmarkQuote({
        owner: "GOWNER",
        assetId: "NOPE",
        destChain: "base-sepolia",
        amountIn7d: "2000000000",
        maxSlippageBps: 50,
      }),
    ).toThrow(/Unsupported asset/);
  });

  it("rejects amountIn7d not divisible by 10 before storing an intent", async () => {
    const prisma = { $transaction: vi.fn() } as unknown as PrismaService;
    const svc = new IntentsService(prisma, {} as SagaStreamGateway, makeAuth(), makePolicy());
    await expect(
      svc.createIntent("token", { ...baseDto, amountIn7d: "2000000001" }),
    ).rejects.toThrow("amountIn7d must be divisible by 10");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("enforces valid Saga transitions", () => {
    expect(service.canTransition("INTENT_CREATED", "AUCTION_OPEN")).toBe(true);
    expect(service.canTransition("INTENT_CREATED", "TIMED_OUT")).toBe(true);
    expect(service.canTransition("INTENT_CREATED", "REFUNDED")).toBe(true);
    expect(service.canTransition("AUCTION_OPEN", "TIMED_OUT")).toBe(true);
    expect(service.canTransition("AUCTION_OPEN", "REFUNDED")).toBe(true);
    expect(service.canTransition("LEG_DISPATCHED", "TIMED_OUT")).toBe(true);
    expect(service.canTransition("TIMED_OUT", "REFUNDED")).toBe(true);
    expect(service.canTransition("INTENT_CREATED", "SETTLED")).toBe(false);
  });

  function makeTxPrisma(opts: { issued?: Record<string, unknown> | null; issuedUpdateCount?: number } = {}) {
    const issuedFindFirst = vi.fn(async () => opts.issued ?? null);
    const issuedUpdateMany = vi.fn(async () => ({
      count: opts.issuedUpdateCount ?? (opts.issued ? 1 : 0),
    }));
    return {
      issuedFindFirst,
      issuedUpdateMany,
      prisma: {
        $transaction: vi.fn(async (fn: any) => {
          const tx = {
            intent: { create: vi.fn(async (data: any) => ({ ...data.data })) },
            intentEvent: { create: vi.fn(async (d: any) => d) },
            railJob: { create: vi.fn(async (d: any) => d) },
            issuedIntent: { findFirst: issuedFindFirst, updateMany: issuedUpdateMany },
          };
          return fn(tx);
        }),
      } as unknown as PrismaService,
    };
  }

  it("stores fill and refund deadlines with default 6-hour grace", async () => {
    const { prisma } = makeTxPrisma();
    const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
    const svc = new IntentsService(prisma, stream, makeAuth(), makePolicy());

    const intent = await svc.createIntent("token", { ...baseDto, ttlSec: 300, auctionDurationSec: 30 });

    expect(intent.fillDeadlineMs - intent.refundDeadlineMs).toBe(-21_600_000n);
    expect(intent.fillDeadlineMs).toBeGreaterThan(BigInt(Date.now() - 1_000));
  });

  it("uses overridden REFUND_GRACE_SEC when creating an intent", async () => {
    vi.stubEnv("REFUND_GRACE_SEC", "900");
    try {
      const { prisma } = makeTxPrisma();
      const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
      const svc = new IntentsService(prisma, stream, makeAuth(), makePolicy());

      const intent = await svc.createIntent("token", { ...baseDto, ttlSec: 300 });

      expect(intent.refundDeadlineMs - intent.fillDeadlineMs).toBe(900_000n);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("treats blank REFUND_GRACE_SEC as unset when creating an intent", async () => {
    vi.stubEnv("REFUND_GRACE_SEC", "");
    try {
      const { prisma } = makeTxPrisma();
      const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
      const svc = new IntentsService(prisma, stream, makeAuth(), makePolicy());

      const intent = await svc.createIntent("token", baseDto);

      expect(intent.refundDeadlineMs - intent.fillDeadlineMs).toBe(21_600_000n);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects ttlSec and auctionDurationSec outside contract bounds", async () => {
    const prisma = { $transaction: vi.fn() } as unknown as PrismaService;
    const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
    const svc = new IntentsService(prisma, stream, makeAuth(), makePolicy());

    await expect(svc.createIntent("token", { ...baseDto, ttlSec: 0 })).rejects.toThrow(/ttlSec/);
    await expect(svc.createIntent("token", { ...baseDto, ttlSec: -1 })).rejects.toThrow(/ttlSec/);
    await expect(svc.createIntent("token", { ...baseDto, ttlSec: 86_401 })).rejects.toThrow(/ttlSec/);
    await expect(
      svc.createIntent("token", { ...baseDto, ttlSec: 300, auctionDurationSec: -1 }),
    ).rejects.toThrow(/auctionDurationSec/);
    await expect(
      svc.createIntent("token", { ...baseDto, ttlSec: 300, auctionDurationSec: 301 }),
    ).rejects.toThrow(/auctionDurationSec/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("accepts ttlSec and auctionDurationSec at their boundaries", async () => {
    const { prisma } = makeTxPrisma();
    const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
    const svc = new IntentsService(prisma, stream, makeAuth(), makePolicy());

    const atMax = await svc.createIntent("token", {
      ...baseDto,
      ttlSec: 86_400,
      auctionDurationSec: 86_400,
    });
    expect(atMax.fillDeadlineMs - atMax.createdAtMs).toBe(86_400_000n);
    expect(atMax.auctionDeadlineMs - atMax.createdAtMs).toBe(86_400_000n);

    const zeroAuction = await svc.createIntent("token", {
      ...baseDto,
      ttlSec: 300,
      auctionDurationSec: 0,
    });
    expect(zeroAuction.auctionDeadlineMs).toBe(zeroAuction.createdAtMs);
  });

  it("validates ttlSec and auctionDurationSec bounds in CreateIntentDto", async () => {
    const makeDto = (overrides: Partial<CreateIntentDto> = {}) =>
      Object.assign(new CreateIntentDto(), {
        ownerAddress: "GOWNER",
        destChain: "base-sepolia",
        destRecipient: "0x000000000000000000000000000000000000dEaD",
        assetId: "bAAPL",
        amountIn7d: "2000000000",
        maxSlippageBps: 50,
        ...overrides,
      });

    await expect(validate(makeDto())).resolves.toHaveLength(0);
    await expect(
      validate(makeDto({ ttlSec: 86_400, auctionDurationSec: 86_400 })),
    ).resolves.toHaveLength(0);
    await expect(validate(makeDto({ ttlSec: 300, auctionDurationSec: 0 }))).resolves.toHaveLength(0);
    expect((await validate(makeDto({ ttlSec: 0 }))).length).toBeGreaterThan(0);
    expect((await validate(makeDto({ ttlSec: 86_401 }))).length).toBeGreaterThan(0);
    expect((await validate(makeDto({ ttlSec: 300, auctionDurationSec: -1 }))).length).toBeGreaterThan(
      0,
    );
    expect((await validate(makeDto({ ttlSec: 300, auctionDurationSec: 301 }))).length).toBeGreaterThan(
      0,
    );
  });

  it("rejects unauthenticated intent creation", async () => {
    await expect(service.createIntent(undefined, baseDto)).rejects.toThrow(/authorization/);
  });

  it("rejects wrong owner intent creation", async () => {
    service.auth.verifyToken.mockResolvedValueOnce({ address: "GOTHER" });
    await expect(service.createIntent("token", baseDto)).rejects.toThrow(/themselves/);
  });

  function hitlPrisma(
    opts: { approval?: Record<string, unknown> | null; updateCount?: number } = {},
  ) {
    const approval = opts.approval === undefined ? null : opts.approval;
    const findFirst = vi.fn(async () => approval);
    const updateMany = vi.fn(async () => ({
      count: opts.updateCount ?? (approval ? 1 : 0),
    }));
    const prisma = {
      $transaction: vi.fn(async (fn: any) => {
        const tx = {
          intent: { create: vi.fn(async (data: any) => ({ ...data.data })) },
          intentEvent: { create: vi.fn(async (d: any) => d) },
          railJob: { create: vi.fn(async (d: any) => d) },
          hitlTermsApproval: { findFirst, updateMany },
        };
        return fn(tx);
      }),
    } as unknown as PrismaService;
    return { prisma, findFirst, updateMany };
  }

  const hitlPolicy = { getPolicy: vi.fn(async () => ({ hitlThreshold7d: "2000000000" })) } as unknown as PolicyService;

  it("rejects HITL creation without a valid approval", async () => {
    const { prisma } = hitlPrisma();
    const svc = new IntentsService(prisma, {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(svc.createIntent("token", baseDto)).rejects.toThrow(/Invalid or already used HITL approval/);
  });

  it("rejects HITL creation when the amount changes after approval", async () => {
    const { prisma } = hitlPrisma();
    const svc = new IntentsService(prisma, {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(
      svc.createIntent("token", { ...baseDto, amountIn7d: "3000000000" }),
    ).rejects.toThrow(/Invalid or already used HITL approval/);
  });

  it("rejects reused HITL approval when another consume wins", async () => {
    const { prisma } = hitlPrisma({ approval: { id: "approval-1" }, updateCount: 0 });
    const svc = new IntentsService(prisma, {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(svc.createIntent("token", baseDto)).rejects.toThrow(/Invalid or already used HITL approval/);
  });

  it("consumes one valid HITL approval atomically with intent creation", async () => {
    const serverIntentId = `0x${"ab".repeat(32)}`;
    const { prisma, findFirst, updateMany } = hitlPrisma({
      approval: { id: "approval-1", intentId: serverIntentId },
    });
    const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
    const svc = new IntentsService(prisma, stream, makeAuth(), hitlPolicy);

    const intent = await svc.createIntent("token", { ...baseDto, intentId: serverIntentId });
    expect(intent.state).toBe("INTENT_CREATED");
    expect(intent.intentId).toBe(serverIntentId);
    expect(findFirst).toHaveBeenCalledTimes(1);
    const [findArg] = findFirst.mock.calls[0];
    expect(findArg.where.ownerAddress).toBe("GOWNER");
    expect(findArg.where.used).toBe(false);
    expect(findArg.where.signature).toEqual({ not: null });
    expect(findArg.where.intentId).toBe(serverIntentId);
    expect(typeof findArg.where.termsHash).toBe("string");
    expect(findArg.where.termsHash.length).toBe(64);
    expect(updateMany).toHaveBeenCalledTimes(1);
    const [arg] = updateMany.mock.calls[0];
    expect(arg.where.id).toBe("approval-1");
    expect(arg.where.used).toBe(false);
    expect(arg.data.used).toBe(true);
  });

  it("rejects an intent ID that does not match the approved server terms", async () => {
    const serverIntentId = `0x${"ab".repeat(32)}`;
    const otherIntentId = `0x${"cd".repeat(32)}`;
    const { prisma } = hitlPrisma({
      approval: { id: "approval-1", intentId: serverIntentId },
    });
    const svc = new IntentsService(prisma, {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(
      svc.createIntent("token", { ...baseDto, intentId: otherIntentId }),
    ).rejects.toThrow(/Intent ID does not match HITL approval/);
  });

  it("uses and consumes a terms-issued intentId for non-HITL creation", async () => {
    const { prisma, issuedFindFirst, issuedUpdateMany } = makeTxPrisma({
      issued: { id: "issued-1" },
    });
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      makeAuth(),
      makePolicy(),
    );
    const issued = `0x${"ef".repeat(32)}`;
    const intent = await svc.createIntent("token", { ...baseDto, intentId: issued });
    expect(intent.intentId).toBe(issued);
    const [findArg] = issuedFindFirst.mock.calls[0] as unknown as [any];
    expect(findArg.where.intentId).toBe(issued);
    expect(findArg.where.ownerAddress).toBe("GOWNER");
    expect(findArg.where.used).toBe(false);
    expect(typeof findArg.where.termsHash).toBe("string");
    expect(issuedUpdateMany).toHaveBeenCalledTimes(1);
  });

  it("rejects an unissued or expired non-HITL intentId", async () => {
    const { prisma, issuedUpdateMany } = makeTxPrisma();
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      makeAuth(),
      makePolicy(),
    );
    await expect(
      svc.createIntent("token", {
        ...baseDto,
        intentId: `0x${"ef".repeat(32)}`,
      }),
    ).rejects.toThrow(/not issued to this owner/);
    expect(issuedUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects a non-HITL intentId already consumed concurrently", async () => {
    const { prisma } = makeTxPrisma({ issued: { id: "issued-1" }, issuedUpdateCount: 0 });
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      makeAuth(),
      makePolicy(),
    );
    await expect(
      svc.createIntent("token", {
        ...baseDto,
        intentId: `0x${"ef".repeat(32)}`,
      }),
    ).rejects.toThrow(/already been used/);
  });

  it("persists a non-HITL issued intent and returns signed NAV terms", async () => {
    const createIssued = vi.fn(async (args: any) => args.data);
    const prisma = { issuedIntent: { create: createIssued } } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      makeAuth(),
      makePolicy(),
    );
    const res = await svc.buildTerms("token", baseDto);
    expect(res.requiresHitl).toBe(false);
    expect(res.expiresAtMs).toBeGreaterThan(Date.now());
    expect(res.navSnapshot.referencePrice7d).toBe("2000000000");
    expect(verifySignedNavSnapshot(res.navSnapshot)).toBe(true);
    expect(createIssued).toHaveBeenCalledTimes(1);
    const created = createIssued.mock.calls[0][0].data;
    expect(created.intentId).toBe(res.intentId);
    expect(created.minOutRaw).toBe("992512500000000000");
    expect(created.termsHash).toBe(res.termsHash);
  });

  it("rejects unauthenticated HITL approval", async () => {
    await expect(
      service.approveHitl(undefined, {
        ownerAddress: "GOWNER",
        intentId: `0x${"11".repeat(32)}`,
        signature: "0x" + "00".repeat(64),
        termsHash: "0x" + "44".repeat(32),
        nonce: "nonce-1",
      } as HitlApproveDto),
    ).rejects.toThrow(/authorization/);
  });

  it("rejects wrong owner HITL approval", async () => {
    service.auth.verifyToken.mockResolvedValueOnce({ address: "GOWNER" });
    const owner = Keypair.random().publicKey();
    await expect(
      service.approveHitl("token", {
        ownerAddress: owner,
        intentId: `0x${"11".repeat(32)}`,
        signature: "0x" + "00".repeat(64),
        termsHash: "0x" + "44".repeat(32),
        nonce: "nonce-1",
      } as HitlApproveDto),
    ).rejects.toThrow(/Owners can only approve/);
  });

  it("rejects bad HITL signature", async () => {
    const owner = Keypair.random().publicKey();
    const intentId = `0x${"12".repeat(32)}`;
    const nonce = "nonce-bad";
    const termsHash = "44".repeat(32);
    const expiresAtMs = Date.now() + 60_000;
    const prisma = {
      hitlTermsApproval: {
        findUnique: vi.fn(async () => ({
          id: "approval-1",
          intentId,
          ownerAddress: owner,
          termsHash,
          nonce,
          signature: null,
          used: false,
          expiresAtMs: BigInt(expiresAtMs),
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUniqueOrThrow: vi.fn(async () => ({ id: "approval-1" })),
      },
    } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
      hitlPolicy,
    );
    await expect(
      svc.approveHitl("token", {
        ownerAddress: owner,
        intentId,
        signature: "0x" + "00".repeat(64),
        termsHash,
        nonce,
      } as HitlApproveDto),
    ).rejects.toThrow(/Invalid HITL signature/);
  });

  it("rejects an old signature once its nonce/expiry terms request is gone", async () => {
    const owner = Keypair.random().publicKey();
    const intentId = `0x${"13".repeat(32)}`;
    const termsHash = "44".repeat(32);
    const nonce = "old-nonce";
    const expiresAtMs = Date.now() - 1_000;
    const prisma = {
      hitlTermsApproval: {
        findUnique: vi.fn(async () => ({
          id: "approval-old",
          intentId,
          ownerAddress: owner,
          termsHash,
          nonce,
          signature: null,
          used: false,
          expiresAtMs: BigInt(expiresAtMs),
        })),
      },
    } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
      hitlPolicy,
    );
    await expect(
      svc.approveHitl("token", {
        ownerAddress: owner,
        intentId,
        signature: "0x" + "00".repeat(64),
        termsHash,
        nonce,
      } as HitlApproveDto),
    ).rejects.toThrow(/expired/);
  });

  it("accepts a signature over the readable server-issued terms message", async () => {
    const ownerKp = Keypair.random();
    const owner = ownerKp.publicKey();
    const intentId = `0x${"14".repeat(32)}`;
    const termsHash = "44".repeat(32);
    const nonce = "fresh-nonce";
    const expiresAtMs = Date.now() + 60_000;
    const termsFields = {
      intentId,
      ownerAddress: owner,
      assetId: "bAAPL",
      amountIn7d: "2000000000",
      destRecipient: "0x000000000000000000000000000000000000dEaD",
      destChain: "base-sepolia",
      minOutRaw: "9925125000000000000",
      termsHash,
      nonce,
      expiresAtMs,
    };
    const signingMessage = buildHitlSigningMessage(termsFields);
    const signature = Buffer.from(
      ownerKp.sign(Buffer.from(signingMessage, "utf8")),
    ).toString("base64");
    const findUniqueOrThrow = vi.fn(async () => ({
      id: "approval-1",
      intentId,
      signature,
    }));
    const prisma = {
      hitlTermsApproval: {
        findUnique: vi.fn(async () => ({
          id: "approval-1",
          ...termsFields,
          signingMessage,
          signature: null,
          used: false,
          expiresAtMs: BigInt(expiresAtMs),
        })),
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUniqueOrThrow,
      },
    } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
      hitlPolicy,
    );
    const approved = await svc.approveHitl("token", {
      ownerAddress: owner,
      intentId,
      signature,
      termsHash,
      nonce,
    } as HitlApproveDto);
    expect(approved.signature).toBe(signature);
    expect(approved.intentId).toBe(intentId);
  });

  it("rejects an approval whose intentId differs from the terms request", async () => {
    const owner = Keypair.random().publicKey();
    const intentId = `0x${"15".repeat(32)}`;
    const termsHash = "44".repeat(32);
    const nonce = "fresh-nonce";
    const prisma = {
      hitlTermsApproval: {
        findUnique: vi.fn(async () => ({
          id: "approval-1",
          intentId,
          ownerAddress: owner,
          termsHash,
          nonce,
          signature: null,
          used: false,
          expiresAtMs: BigInt(Date.now() + 60_000),
        })),
      },
    } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
      hitlPolicy,
    );
    await expect(
      svc.approveHitl("token", {
        ownerAddress: owner,
        intentId: `0x${"16".repeat(32)}`,
        signature: "0x" + "00".repeat(64),
        termsHash,
        nonce,
      } as HitlApproveDto),
    ).rejects.toThrow(/Intent ID does not match/);
  });

  it("issues a server intentId, readable terms message, minOutRaw, nonce and expiry", async () => {
    const create = vi.fn(async (args: any) => args.data);
    const prisma = { hitlTermsApproval: { create } } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      makeAuth(),
      hitlPolicy,
    );
    const res = await svc.buildTerms("token", baseDto);
    expect(res.intentId).toMatch(/^0x[0-9a-f]{64}$/);
    expect(res.terms.intentId).toBe(res.intentId);
    expect(res.terms.destRecipientAddress).toBe(baseDto.destRecipient.toLowerCase());
    expect(res.requiresHitl).toBe(true);
    expect(res.minOutRaw).toMatch(/^\d+$/);
    expect(res.terms.minOutRaw).toBe(res.minOutRaw);
    expect(res.termsHash).toHaveLength(64);
    expect(res.nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(res.expiresAtMs).toBeGreaterThan(Date.now());
    expect(res.signingMessage).toContain(`Intent ID: ${res.intentId}`);
    expect(res.signingMessage).toContain("Asset: bAAPL");
    expect(res.signingMessage).toContain("Amount: 200 USDC (2000000000 base units");
    expect(res.signingMessage).toContain(`Recipient: ${baseDto.destRecipient}`);
    expect(res.signingMessage).toContain("Chain: base-sepolia");
    expect(res.signingMessage).toContain("Min Out:");
    expect(res.signingMessage).toContain(res.minOutRaw);
    expect(res.signingMessage).toContain(res.termsHash);
    expect(res.signingMessage).toContain(res.nonce);
    expect(res.signingMessage).toContain(String(res.expiresAtMs));
    expect(create).toHaveBeenCalledTimes(1);
    const created = create.mock.calls[0][0].data;
    expect(created.intentId).toBe(res.intentId);
    expect(created.nonce).toBe(res.nonce);
    expect(created.signingMessage).toBe(res.signingMessage);
    expect(created.assetId).toBe("bAAPL");
    expect(created.destChain).toBe("base-sepolia");
    expect(created.destRecipient).toBe(baseDto.destRecipient);
    expect(created.amountIn7d).toBe("2000000000");
    expect(created.minOutRaw).toBe(res.minOutRaw);
  });

  it("uses unique OPEN_AUCTION keys so two intents can be created in sequence", async () => {
    const keys: string[] = [];
    const prisma = {
      $transaction: vi.fn(async (fn: any) => {
        const tx = {
          intent: { create: vi.fn(async (data: any) => ({ ...data.data })) },
          intentEvent: { create: vi.fn(async (d: any) => d) },
          railJob: {
            create: vi.fn(async (d: any) => {
              keys.push(d.data.idempotencyKey);
              return d;
            }),
          },
        };
        return fn(tx);
      }),
    } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      makeAuth(),
      makePolicy(),
    );
    await svc.createIntent("token", baseDto);
    await svc.createIntent("token", baseDto);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    for (const key of keys) {
      expect(key).toMatch(/^0x[0-9a-f]{64}:open_auction$/);
    }
  });
});

describe("SolversService", () => {
  const adminKp = Keypair.random();
  const admin = adminKp.publicKey();
  const solverKp = Keypair.random();
  const solverOwner = solverKp.publicKey();

  function makeSvc(caller: string, prismaOverrides: Record<string, unknown> = {}) {
    const prisma = {
      solver: {
        findUnique: vi.fn(async () => null),
        upsert: vi.fn(async (args: any) => args.create),
      },
      ...prismaOverrides,
    } as unknown as PrismaService;
    const svc = new SolversService(
      prisma,
      {} as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: caller })) } as unknown as AuthService,
    );
    return { svc, prisma };
  }

  it("rejects solver registration by a non-admin", async () => {
    vi.stubEnv("ADMIN_ADDRESSES", admin);
    try {
      const { svc } = makeSvc(solverOwner);
      await expect(
        svc.register("token", {
          ownerAddress: solverOwner,
          label: "solver-1",
          payoutAddr: "G...",
          evmAddr: "0x1234",
        }),
      ).rejects.toThrow(/admin/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("does not accept ADMIN_STELLAR_SECRET as admin configuration", async () => {
    vi.stubEnv("ADMIN_ADDRESSES", "");
    vi.stubEnv("ADMIN_STELLAR_SECRET", adminKp.secret());
    try {
      const { svc } = makeSvc(admin);
      await expect(
        svc.register("token", {
          ownerAddress: solverOwner,
          label: "solver-1",
          payoutAddr: "G...",
          evmAddr: "0x1234",
        }),
      ).rejects.toThrow(/admin/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("allows admin registration and rejects bids from a different address", async () => {
    vi.stubEnv("ADMIN_ADDRESSES", admin);
    try {
      const { svc } = makeSvc(admin);
      const registered = await svc.register("token", {
        ownerAddress: solverOwner,
        label: "solver-1",
        payoutAddr: "G...",
        evmAddr: "0x1234",
      });
      expect(registered.ownerAddress).toBe(solverOwner);

      const prisma = {
        solver: {
          findUnique: vi.fn(async () => ({
            id: "solver-1",
            label: "solver-1",
            ownerAddress: solverOwner,
            active: true,
          })),
        },
        intent: {
          findUnique: vi.fn(async () => ({
            intentId: "0xintent",
            state: "AUCTION_OPEN",
            minOutRaw: "100",
          })),
        },
      };
      const bidder = new SolversService(
        prisma as unknown as PrismaService,
        { emitBid: vi.fn() } as unknown as SagaStreamGateway,
        { verifyToken: vi.fn(async () => ({ address: admin })) } as unknown as AuthService,
      );
      await expect(
        bidder.submitBid("token", {
          intentId: "0xintent",
          solverLabel: "solver-1",
          destChain: "base-sepolia",
          promisedOutRaw: "200",
          promisedOut7d: "200",
          validUntilMs: String(Date.now() + 60_000),
          signature: "sig",
        }),
      ).rejects.toThrow(/registered solver address/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects expired bids and queues CLOSE_AUCTION when a valid bid is accepted", async () => {
    const emitBid = vi.fn();
    const railJobUpsert = vi.fn(async ({ create }: any) => create);
    const prisma = {
      solver: {
        findUnique: vi.fn(async () => ({
          id: "solver-1",
          label: "solver-1",
          ownerAddress: solverOwner,
          active: true,
        })),
      },
      intent: {
        findUnique: vi.fn(async () => ({
          intentId: "0xintent",
          state: "AUCTION_OPEN",
          minOutRaw: "100",
        })),
      },
      $transaction: vi.fn(async (fn: any) =>
        fn({
          solverBid: {
            create: vi.fn(async ({ data }: any) => ({ id: "bid-1", ...data })),
          },
          railJob: { upsert: railJobUpsert },
        }),
      ),
    };
    const svc = new SolversService(
      prisma as unknown as PrismaService,
      { emitBid } as unknown as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: solverOwner })) } as unknown as AuthService,
    );

    await expect(
      svc.submitBid("token", {
        intentId: "0xintent",
        solverLabel: "solver-1",
        destChain: "base-sepolia",
        promisedOutRaw: "200",
        promisedOut7d: "200",
        validUntilMs: String(Date.now() - 1_000),
        signature: "sig",
      }),
    ).rejects.toThrow(/future/);

    const bid = await svc.submitBid("token", {
      intentId: "0xintent",
      solverLabel: "solver-1",
      destChain: "base-sepolia",
      promisedOutRaw: "200",
      promisedOut7d: "200",
      validUntilMs: String(Date.now() + 60_000),
      signature: "sig",
    });
    expect(bid.id).toBe("bid-1");
    expect(emitBid).toHaveBeenCalledWith("0xintent", bid);
    expect(railJobUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idempotencyKey: "0xintent:close_auction" },
        create: expect.objectContaining({ step: "CLOSE_AUCTION" }),
      }),
    );
  });

  it("enforces admin/owner auth on closeAuction and enqueues CLOSE_AUCTION", async () => {
    const owner = Keypair.random().publicKey();
    const stranger = Keypair.random().publicKey();
    vi.stubEnv("ADMIN_ADDRESSES", admin);
    try {
      const upsert = vi.fn(async ({ create }: any) => create);
      const prisma = {
        intent: {
          findUnique: vi.fn(async () => ({
            intentId: "0xintent",
            ownerAddress: owner,
            state: "AUCTION_OPEN",
          })),
        },
        railJob: { upsert },
      };
      const strangerSvc = new SolversService(
        prisma as unknown as PrismaService,
        {} as SagaStreamGateway,
        { verifyToken: vi.fn(async () => ({ address: stranger })) } as unknown as AuthService,
      );
      await expect(strangerSvc.closeAuction("token", "0xintent")).rejects.toThrow(/admin or the intent owner/);

      const ownerSvc = new SolversService(
        prisma as unknown as PrismaService,
        {} as SagaStreamGateway,
        { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
      );
      const job = await ownerSvc.closeAuction("token", "0xintent");
      expect(job.step).toBe("CLOSE_AUCTION");
      expect(upsert).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});


describe("verifyStellarMessageSignature (Ed25519 + SEP-53)", () => {
  it("accepts raw Ed25519 and SEP-53 Freighter signatures and rejects tampered ones", () => {
    const kp = Keypair.random();
    const message = "Arbiter Sign-In\nAddress: TEST\nNonce: 1234";

    // Raw Ed25519
    const rawSig = Buffer.from(kp.sign(Buffer.from(message, "utf8"))).toString("base64");
    expect(verifyStellarMessageSignature(kp.publicKey(), message, rawSig)).toBe(true);

    // SEP-53 prefix hash (Freighter signMessage)
    const digest = createHash("sha256")
      .update(Buffer.concat([Buffer.from("Stellar Signed Message:\n", "utf8"), Buffer.from(message, "utf8")]))
      .digest();
    const sep53Sig = Buffer.from(kp.sign(digest)).toString("hex");
    expect(verifyStellarMessageSignature(kp.publicKey(), message, sep53Sig)).toBe(true);

    // Wrong message fails
    expect(verifyStellarMessageSignature(kp.publicKey(), "tampered", rawSig)).toBe(false);
  });
});

describe("Step 2 on-chain create_intent XDR & confirmation", () => {
  it("encodes CreateIntentParams and SignedNavSnapshot ScMap keys in strict ASCII order", () => {
    const owner = Keypair.random().publicKey();
    const svc = new SorobanTxService();
    const nav = signNavSnapshot({
      assetId: "bAAPL",
      referencePrice7d: "2000000000",
      spotPrice7d: "2000000000",
      pegDriftBps: 0,
      observedAtMs: 1_700_000_000_000,
      source: "arbiter-nav-oracle",
    });

    const scVal = svc.buildCreateIntentArgs({
      intentId: `0x${"11".repeat(32)}`,
      ownerAddress: owner,
      callerAddress: owner,
      destChain: "base-sepolia",
      destRecipientBytes32: evmAddressToBytes32("0x000000000000000000000000000000000000dEaD"),
      assetId: "bAAPL",
      venue: "mock-rwa",
      issuer: "backed",
      assetProvenance: "CANONICAL",
      amountIn7d: "2000000000",
      minOutRaw: "992512500000000000",
      maxSlippageBps: 50,
      routeHash: `0x${"22".repeat(32)}`,
      auctionDurationSec: 30,
      ttlSec: 300,
      nav,
    });

    const entries = (scVal as unknown as { map: Array<{ key: { sym: { bytes: Uint8Array } }; val: unknown }> }).map;
    const keys = entries.map((e) => Buffer.from(e.key.sym.bytes).toString("utf8"));
    expect(keys).toEqual([...keys].sort());
    expect(keys).toHaveLength(16);

    const navEntry = entries.find((e) => Buffer.from(e.key.sym.bytes).toString("utf8") === "nav")!;
    const navEntries = (navEntry.val as { map: Array<{ key: { sym: { bytes: Uint8Array } }; val: unknown }> }).map;
    const navKeys = navEntries.map((e) => Buffer.from(e.key.sym.bytes).toString("utf8"));
    expect(navKeys).toEqual([...navKeys].sort());
    expect(navKeys).toEqual([
      "asset_id",
      "observed_at_sec",
      "peg_drift_bps",
      "reference_price_7d",
      "signature",
      "spot_price_7d",
    ]);

    const native = scValToNative(scVal) as {
      asset_provenance: number;
      nav: { signature: Uint8Array };
    };
    expect(native.nav.signature.length).toBe(64);
    expect(native.asset_provenance).toBe(0);
  });

  it("defers OPEN_AUCTION RailJob until confirmIntent when SOROBAN_INTENT_ESCROW_ID is set", async () => {
    vi.stubEnv("SOROBAN_INTENT_ESCROW_ID", "CCUF27HGEH6ALYAMZLDZQ3OLKY3T4TG5PNFAQCENCX3HBPYE542B2FKX");
    const railJobCreate = vi.fn(async (d: any) => d);
    const prisma = {
      $transaction: async (fn: any) =>
        fn({
          intent: { create: vi.fn(async (d: any) => d.data) },
          intentEvent: { create: vi.fn(async (d: any) => d) },
          railJob: { create: railJobCreate },
        }),
    } as unknown as PrismaService;
    const svc = new IntentsService(
      prisma,
      {} as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: "GOWNER" })) } as unknown as AuthService,
      { getPolicy: vi.fn(async () => null) } as unknown as PolicyService,
    );

    try {
      await svc.createIntent("token", {
        ownerAddress: "GOWNER",
        destChain: "base-sepolia",
        destRecipient: "0x000000000000000000000000000000000000dEaD",
        assetId: "bAAPL",
        amountIn7d: "2000000000",
        maxSlippageBps: 50,
      });
      expect(railJobCreate).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("confirms on-chain create_intent, overwrites provisional deadlines, and queues OPEN_AUCTION", async () => {
    const owner = "GOWNER";
    const intentId = `0x${"ab".repeat(32)}`;
    const txHash = "cd".repeat(32);
    const storedIntent = {
      intentId,
      ownerAddress: owner,
      destChain: "base-sepolia",
      destRecipient: evmAddressToBytes32("0x000000000000000000000000000000000000dEaD"),
      assetId: "bAAPL",
      venue: "mock-rwa",
      issuer: "backed",
      assetProvenance: "CANONICAL",
      amountIn7d: "2000000000",
      minOutRaw: "992512500000000000",
      maxSlippageBps: 50,
      benchmarkPrice7d: "2000000000",
      routeHash: `0x${"22".repeat(32)}`,
      state: "INTENT_CREATED",
      stellarTxHash: null,
      createdAtMs: 1_700_000_000_000n,
      auctionDeadlineMs: 1_700_000_030_000n,
      fillDeadlineMs: 1_700_000_300_000n,
      refundDeadlineMs: 1_700_021_900_000n,
    };

    const intentUpdate = vi.fn(async (args: any) => ({ ...storedIntent, ...args.data }));
    const intentEventCreate = vi.fn(async (args: any) => args.data);
    const railJobUpsert = vi.fn(async (args: any) => args.create);
    const emitSagaUpdate = vi.fn();

    const prisma = {
      intent: { findUnique: vi.fn(async () => storedIntent) },
      $transaction: async (fn: any) =>
        fn({
          intent: { update: intentUpdate },
          intentEvent: { create: intentEventCreate },
          railJob: { upsert: railJobUpsert },
        }),
    } as unknown as PrismaService;

    const soroban = {
      waitForTransactionSuccess: vi.fn(async () => undefined),
      readIntentState: vi.fn(async () => ({
        owner,
        state: "INTENT_CREATED",
        amountIn7d: "2000000000",
        minOutRaw: "992512500000000000",
        destToken: `0x${"00".repeat(12)}${"22".repeat(20)}`,
        destTokenDecimals: 18,
        auctionDeadlineSec: 1_700_000_100,
        fillDeadlineSec: 1_700_000_400,
        refundDeadlineSec: 1_700_022_000,
      })),
    } as unknown as SorobanTxService;

    const svc = new IntentsService(
      prisma,
      { emitSagaUpdate } as unknown as SagaStreamGateway,
      { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
      { getPolicy: vi.fn(async () => null) } as unknown as PolicyService,
      soroban,
    );

    const updated = await svc.confirmIntent("token", intentId, { ownerAddress: owner, txHash });
    expect(soroban.waitForTransactionSuccess).toHaveBeenCalledWith(txHash);
    expect(updated.stellarTxHash).toBe(txHash);
    expect(updated.auctionDeadlineMs).toBe(1_700_000_100_000n);
    expect(updated.fillDeadlineMs).toBe(1_700_000_400_000n);
    expect(updated.refundDeadlineMs).toBe(1_700_022_000_000n);
    expect(railJobUpsert).toHaveBeenCalledTimes(1);
    expect(emitSagaUpdate).toHaveBeenCalledTimes(1);

    // Rejects mismatched on-chain terms
    (soroban.readIntentState as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      owner,
      state: "INTENT_CREATED",
      amountIn7d: "9999999990",
      minOutRaw: "992512500000000000",
      destToken: `0x${"00".repeat(12)}${"22".repeat(20)}`,
      destTokenDecimals: 18,
      auctionDeadlineSec: 1_700_000_100,
      fillDeadlineSec: 1_700_000_400,
      refundDeadlineSec: 1_700_022_000,
    });
    await expect(
      svc.confirmIntent("token", intentId, { ownerAddress: owner, txHash }),
    ).rejects.toThrow(/does not match recorded intent terms/);
  });

  it("rejects buildCreateIntentTx when already confirmed or reference price drifted", async () => {
    const owner = "GOWNER";
    const intentId = `0x${"ef".repeat(32)}`;
    const baseIntent = {
      intentId,
      ownerAddress: owner,
      destChain: "base-sepolia",
      destRecipient: evmAddressToBytes32("0x000000000000000000000000000000000000dEaD"),
      assetId: "bAAPL",
      venue: "mock-rwa",
      issuer: "backed",
      assetProvenance: "CANONICAL",
      amountIn7d: "2000000000",
      minOutRaw: "992512500000000000",
      maxSlippageBps: 50,
      benchmarkPrice7d: "2000000000",
      routeHash: `0x${"22".repeat(32)}`,
      state: "INTENT_CREATED",
      stellarTxHash: "aa".repeat(32),
      createdAtMs: 1_700_000_000_000n,
      auctionDeadlineMs: 1_700_000_030_000n,
      fillDeadlineMs: 1_700_000_300_000n,
      refundDeadlineMs: 1_700_021_900_000n,
    };

    const makeSvc = (row: typeof baseIntent) =>
      new IntentsService(
        { intent: { findUnique: vi.fn(async () => row) } } as unknown as PrismaService,
        {} as SagaStreamGateway,
        { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
        { getPolicy: vi.fn(async () => null) } as unknown as PolicyService,
        { buildCreateIntentTx: vi.fn() } as unknown as SorobanTxService,
      );

    await expect(
      makeSvc(baseIntent).buildCreateIntentTx("token", intentId, { ownerAddress: owner }),
    ).rejects.toThrow(/already confirmed/);

    await expect(
      makeSvc({ ...baseIntent, stellarTxHash: null, benchmarkPrice7d: "1000000000" }).buildCreateIntentTx(
        "token",
        intentId,
        { ownerAddress: owner },
      ),
    ).rejects.toThrow(/reference price changed/);
  });
});
