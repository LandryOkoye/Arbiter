import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthService } from "../auth/auth.module";
import type { PrismaService } from "../prisma/prisma.module";
import type { SorobanTxService } from "../stellar/soroban-tx.service";
import { TreasuryService } from "./treasury.module";

describe("TreasuryService yield wiring", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reports Blend v2 yield source and optional exchange rate when configured", async () => {
    vi.stubEnv("SOROBAN_BLEND_POOL_ID", "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF");
    vi.stubEnv("SOROBAN_YIELD_ADAPTER_ID", "CYIELD");
    vi.stubEnv("SOROBAN_TREASURY_VAULT_ID", "CVAULT");

    const owner = Keypair.random().publicKey();
    const prisma = {
      intent: { findMany: vi.fn(async () => [{ intentId: "0x1", amountIn7d: "50000000", state: "AUCTION_OPEN" }]) },
    } as unknown as PrismaService;
    const soroban = {
      readVaultBalances: vi.fn(async () => ({
        liquidUsdc7d: "100000000",
        parkedYieldUsdc7d: "250000000",
        yieldExchangeRate12d: "1050000000000",
      })),
    } as unknown as SorobanTxService;

    const svc = new TreasuryService(prisma, soroban, {} as AuthService);
    const summary = await svc.getSummary(owner);

    expect(summary.yieldSource).toBe("blend-v2");
    expect(summary.yieldExchangeRate12d).toBe("1050000000000");
    expect(summary.yieldAdapterContractId).toBe("CYIELD");
    expect(summary.escrowedUsdc7d).toBe("50000000");
  });

  it("enforces owner auth and builds park_idle_yield XDR for /v1/treasury/tx/park", async () => {
    const owner = Keypair.random().publicKey();
    const stranger = Keypair.random().publicKey();
    const buildParkYieldTx = vi.fn(async () => ({
      action: "park_idle_yield",
      contract: "treasury-vault",
      unsignedXdr: "AAAA",
      simulated: true,
    }));
    const soroban = { buildParkYieldTx } as unknown as SorobanTxService;

    const unauthorized = new TreasuryService(
      {} as PrismaService,
      soroban,
      { verifyToken: vi.fn(async () => ({ address: stranger })) } as unknown as AuthService,
    );
    await expect(
      unauthorized.buildUnsignedTx("token", "park", { address: owner, amount7d: "100000000" }),
    ).rejects.toThrow(/themselves/);

    const authorized = new TreasuryService(
      {} as PrismaService,
      soroban,
      { verifyToken: vi.fn(async () => ({ address: owner })) } as unknown as AuthService,
    );
    const tx = await authorized.buildUnsignedTx("token", "park", {
      address: owner,
      amount7d: "100000000",
    });
    expect(buildParkYieldTx).toHaveBeenCalledWith(owner, "100000000");
    expect(tx.action).toBe("park_idle_yield");
  });
});
