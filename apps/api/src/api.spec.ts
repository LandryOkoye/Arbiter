import { Keypair } from "@stellar/stellar-sdk";
import { validate } from "class-validator";
import { createHash } from "node:crypto";
import { computeTermsHash, evmAddressToBytes32 } from "@arbiter/types";
import { describe, expect, it, vi } from "vitest";
import { verifyStellarMessageSignature } from "./auth/auth.module";
import { AuthService } from "./auth/auth.module";
import { PolicyService } from "./policy/policy.module";
import { CreateIntentDto, HitlApproveDto, IntentsService } from "./intents/intents.module";
import type { PrismaService } from "./prisma/prisma.module";
import type { SagaStreamGateway } from "./realtime/realtime.module";

describe("PolicyService.evaluateAgainstPolicy", () => {
  const policySvc = new PolicyService({} as PrismaService);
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

  it("blocks peg drift breach and permissioned RWA without compliance", () => {
  const res = policySvc.evaluateAgainstPolicy(
    { ...basePolicy, complianceMode: "PERMISSIONED" },
      {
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
      },
    );
    expect(res.allowed).toBe(false);
    expect(res.violations.length).toBe(2);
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

  it("computes benchmark route using Circle CCTP + Axelar GMP", () => {
    const q = service.computeBenchmarkQuote({
      owner: "GOWNER",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      amountIn7d: "2000000000",
      maxSlippageBps: 50,
    });
    expect(q.capitalRail).toBe("CIRCLE_CCTP");
    expect(q.messagingRail).toBe("AXELAR_GMP");
    expect(BigInt(q.minOutRaw) < BigInt(q.expectedOutRaw)).toBe(true);
    expect(q.routeHash.startsWith("0x")).toBe(true);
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

  function makeTxPrisma() {
    return {
      $transaction: vi.fn(async (fn: any) => {
        const tx = {
          intent: { create: vi.fn(async (data: any) => ({ ...data.data })) },
          intentEvent: { create: vi.fn(async (d: any) => d) },
          railJob: { create: vi.fn(async (d: any) => d) },
        };
        return fn(tx);
      }),
    } as unknown as PrismaService;
  }

  it("stores fill and refund deadlines with default 6-hour grace", async () => {
    const prisma = makeTxPrisma();
    const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
    const svc = new IntentsService(prisma, stream, makeAuth(), makePolicy());

    const intent = await svc.createIntent("token", { ...baseDto, ttlSec: 300, auctionDurationSec: 30 });

    expect(intent.fillDeadlineMs - intent.refundDeadlineMs).toBe(-21_600_000n);
    expect(intent.fillDeadlineMs).toBeGreaterThan(BigInt(Date.now() - 1_000));
  });

  it("uses overridden REFUND_GRACE_SEC when creating an intent", async () => {
    vi.stubEnv("REFUND_GRACE_SEC", "900");
    try {
      const prisma = makeTxPrisma();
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
      const prisma = makeTxPrisma();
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
    const prisma = makeTxPrisma();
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

  function hitlPrisma(updateCount: number) {
    return {
      $transaction: vi.fn(async (fn: any) => {
        const tx = {
          intent: { create: vi.fn(async (data: any) => ({ ...data.data })) },
          intentEvent: { create: vi.fn(async (d: any) => d) },
          railJob: { create: vi.fn(async (d: any) => d) },
          hitlTermsApproval: {
            updateMany: vi.fn(async () => ({ count: updateCount })),
          },
        };
        return fn(tx);
      }),
    } as unknown as PrismaService;
  }

  const hitlPolicy = { getPolicy: vi.fn(async () => ({ hitlThreshold7d: "2000000000" })) } as unknown as PolicyService;

  it("rejects HITL creation without a valid approval", async () => {
    const svc = new IntentsService(hitlPrisma(0), {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(svc.createIntent("token", baseDto)).rejects.toThrow(/Invalid or already used HITL approval/);
  });

  it("rejects HITL creation when the amount changes after approval", async () => {
    // The stored approval is for the original amount; a different amount hashes differently.
    const svc = new IntentsService(hitlPrisma(0), {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(
      svc.createIntent("token", { ...baseDto, amountIn7d: "3000000000" }),
    ).rejects.toThrow(/Invalid or already used HITL approval/);
  });

  it("rejects reused HITL approval", async () => {
    const svc = new IntentsService(hitlPrisma(0), {} as SagaStreamGateway, makeAuth(), hitlPolicy);
    await expect(svc.createIntent("token", baseDto)).rejects.toThrow(/Invalid or already used HITL approval/);
  });

  it("consumes a valid HITL approval atomically with intent creation", async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = {
      $transaction: vi.fn(async (fn: any) => {
        const tx = {
          intent: { create: vi.fn(async (data: any) => ({ ...data.data })) },
          intentEvent: { create: vi.fn(async (d: any) => d) },
          railJob: { create: vi.fn(async (d: any) => d) },
          hitlTermsApproval: { updateMany },
        };
        return fn(tx);
      }),
    } as unknown as PrismaService;
    const stream = { emitSagaUpdate: vi.fn() } as unknown as SagaStreamGateway;
    const svc = new IntentsService(prisma, stream, makeAuth(), hitlPolicy);

    const intent = await svc.createIntent("token", baseDto);
    expect(intent.state).toBe("INTENT_CREATED");
    expect(updateMany).toHaveBeenCalledTimes(1);
    const [arg] = updateMany.mock.calls[0];
    expect(arg.where.ownerAddress).toBe("GOWNER");
    expect(arg.where.used).toBe(false);
    expect(typeof arg.where.termsHash).toBe("string");
    expect(arg.where.termsHash.length).toBe(64);
    expect(arg.data.used).toBe(true);
  });


  it("rejects unauthenticated HITL approval", async () => {
    await expect(service.approveHitl("0xintent", undefined, {
      ownerAddress: "GOWNER",
      signature: "0x" + "00".repeat(64),
      termsHash: "0x" + "44".repeat(32),
    } as HitlApproveDto)).rejects.toThrow(/authorization/);
  });

  it("rejects wrong owner HITL approval", async () => {
    service.auth.verifyToken.mockResolvedValueOnce({ address: "GOWNER" });
    const owner = Keypair.random().publicKey();
    await expect(service.approveHitl("0xintent", "token", {
      ownerAddress: owner,
      signature: "0x" + "00".repeat(64),
      termsHash: "0x" + "44".repeat(32),
    } as HitlApproveDto)).rejects.toThrow(/Owners can only approve/);
  });

  it("rejects bad HITL signature", async () => {
    const owner = Keypair.random().publicKey();
    service.auth.verifyToken.mockImplementation(async () => ({ address: owner }));
    await expect(service.approveHitl("0xintent", "token", {
      ownerAddress: owner,
      signature: "0x" + "00".repeat(64),
      termsHash: "0x" + "44".repeat(32),
    } as HitlApproveDto)).rejects.toThrow(/Invalid HITL signature/);
    service.auth.verifyToken.mockImplementation(async () => ({ address: "GOWNER" }));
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
