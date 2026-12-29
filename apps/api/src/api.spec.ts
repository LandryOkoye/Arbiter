import { Keypair } from "@stellar/stellar-sdk";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { verifyStellarMessageSignature } from "./auth/auth.module";
import { PolicyService } from "./policy/policy.module";
import { IntentsService } from "./intents/intents.module";
import type { PrismaService } from "./prisma/prisma.module";
import type { SagaStreamGateway } from "./realtime/realtime.module";

describe("PolicyService.evaluateAgainstPolicy", () => {
  const svc = new PolicyService({} as PrismaService);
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
    const res = svc.evaluateAgainstPolicy(basePolicy, {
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
    const res = svc.evaluateAgainstPolicy(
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
  const svc = new IntentsService({} as PrismaService, {} as SagaStreamGateway);

  it("computes benchmark route using Circle CCTP + Axelar GMP", () => {
    const q = svc.computeBenchmarkQuote({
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
    const service = new IntentsService(prisma, {} as SagaStreamGateway);
    await expect(
      service.createIntent({
        ownerAddress: "GOWNER",
        destChain: "base-sepolia",
        destRecipient: "0x000000000000000000000000000000000000dEaD",
        assetId: "bAAPL",
        amountIn7d: "2000000001",
        maxSlippageBps: 50,
      }),
    ).rejects.toThrow("amountIn7d must be divisible by 10");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("enforces valid Saga transitions", () => {
    expect(svc.canTransition("INTENT_CREATED", "AUCTION_OPEN")).toBe(true);
    expect(svc.canTransition("INTENT_CREATED", "TIMED_OUT")).toBe(true);
    expect(svc.canTransition("INTENT_CREATED", "REFUNDED")).toBe(true);
    expect(svc.canTransition("AUCTION_OPEN", "TIMED_OUT")).toBe(true);
    expect(svc.canTransition("AUCTION_OPEN", "REFUNDED")).toBe(true);
    expect(svc.canTransition("LEG_DISPATCHED", "TIMED_OUT")).toBe(true);
    expect(svc.canTransition("TIMED_OUT", "REFUNDED")).toBe(true);
    expect(svc.canTransition("INTENT_CREATED", "SETTLED")).toBe(false);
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
