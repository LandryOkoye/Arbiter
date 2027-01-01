import { BadRequestException } from "@nestjs/common";
import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { SorobanTxService } from "./soroban-tx.service";

const ADDRESS = Keypair.random().publicKey();

describe("SorobanTxService.loadAccountWithFallback", () => {
  it("recovers account sequence from Horizon when Soroban RPC returns transient Account not found", async () => {
    const svc = new SorobanTxService();
    const server = {
      getAccount: vi.fn(async () => {
        throw new Error(`Account not found: ${ADDRESS}`);
      }),
    };
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ sequence: "27751935478071298" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const account = await svc.loadAccountWithFallback(ADDRESS, server, fetchImpl);
    expect(server.getAccount).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(account.accountId()).toBe(ADDRESS);
    expect(account.sequenceNumber()).toBe("27751935478071298");
  });

  it("throws BadRequestException with Friendbot guidance when Horizon confirms 404", async () => {
    const svc = new SorobanTxService();
    const server = {
      getAccount: vi.fn(async () => {
        throw new Error(`Account not found: ${ADDRESS}`);
      }),
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("{}", { status: 404 }));

    await expect(svc.loadAccountWithFallback(ADDRESS, server, fetchImpl)).rejects.toThrow(
      BadRequestException,
    );
    await expect(svc.loadAccountWithFallback(ADDRESS, server, fetchImpl)).rejects.toThrow(
      /Friendbot/,
    );
  });
});
