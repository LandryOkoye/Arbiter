import type { AssetConfig } from "@arbiter/config";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PolicyService } from "../policy/policy.module";
import { ComplianceService, parseIssuerFlags, parseSep8Response } from "./sep8";

const ISSUER = Keypair.random().publicKey();
const HOLDER = Keypair.random().publicKey();
const TEST_NAV_SECRET = Keypair.random().secret();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const PERMISSIONED_ASSET: AssetConfig = {
  assetId: "USDY",
  issuer: "ondo",
  canonicalChains: ["ethereum", "base"],
  referencePrice7d: 10_700_000n,
  decimals: 18,
  isPermissioned: true,
  stellarCompliance: {
    code: "USDY",
    issuer: ISSUER,
    sep8ApprovalServer: "https://sep8.issuer.example/approve",
  },
};

describe("M4 Permissioned RWAs (Horizon issuer flags + SEP-8)", () => {
  const prevSecret = process.env.NAV_ORACLE_SECRET;

  beforeEach(() => {
    process.env.NAV_ORACLE_SECRET = TEST_NAV_SECRET;
  });

  afterEach(() => {
    if (prevSecret === undefined) {
      delete process.env.NAV_ORACLE_SECRET;
    } else {
      process.env.NAV_ORACLE_SECRET = prevSecret;
    }
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("parses Stellar issuer compliance flags from Horizon account JSON", () => {
    const flags = parseIssuerFlags(
      ISSUER,
      {
        flags: {
          auth_required: true,
          auth_revocable: true,
          auth_immutable: false,
          auth_clawback_enabled: true,
        },
      },
      "https://horizon-testnet.stellar.org",
      1_800_000_000_000,
    );
    expect(flags.authRequired).toBe(true);
    expect(flags.authRevocable).toBe(true);
    expect(flags.authImmutable).toBe(false);
    expect(flags.authClawbackEnabled).toBe(true);
  });

  it("parses all five SEP-8 response statuses and rejects malformed payloads", () => {
    expect(parseSep8Response({ status: "success", tx: "AAAA" })).toEqual({
      status: "success",
      tx: "AAAA",
    });
    expect(
      parseSep8Response({ status: "revised", tx: "BBBB", message: "Added compliance memo" }),
    ).toEqual({ status: "revised", tx: "BBBB", message: "Added compliance memo" });
    expect(parseSep8Response({ status: "pending", timeout: 5000 })).toEqual({
      status: "pending",
      timeout: 5000,
    });
    expect(
      parseSep8Response({
        status: "action_required",
        message: "Complete KYC",
        action_url: "https://kyc.example",
        action_method: "GET",
        action_fields: ["email_address"],
      }),
    ).toEqual({
      status: "action_required",
      message: "Complete KYC",
      actionUrl: "https://kyc.example",
      actionMethod: "GET",
      actionFields: ["email_address"],
    });
    expect(parseSep8Response({ status: "rejected", error: "Sanctioned wallet" })).toEqual({
      status: "rejected",
      error: "Sanctioned wallet",
    });
    expect(() => parseSep8Response({ status: "weird" })).toThrow(/Invalid SEP-8/);
  });

  it("allows authorized holder with SEP-8 success and blocks unauthorized or pending", async () => {
    let authorized = true;
    let sep8Payload: unknown = { status: "success", tx: "SIGNED_XDR" };

    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith(`/accounts/${ISSUER}`)) {
        return jsonResponse({
          flags: {
            auth_required: true,
            auth_revocable: true,
            auth_clawback_enabled: true,
          },
        });
      }
      if (url.endsWith(`/accounts/${HOLDER}`)) {
        return jsonResponse({
          balances: [
            {
              asset_code: "USDY",
              asset_issuer: ISSUER,
              balance: "100.0000000",
              is_authorized: authorized,
              is_authorized_to_maintain_liabilities: true,
              is_clawback_enabled: true,
            },
          ],
        });
      }
      if (url.includes("sep8.issuer.example")) {
        return jsonResponse(sep8Payload);
      }
      return jsonResponse({}, 404);
    });

    const svc = new ComplianceService({ fetchImpl, horizonUrl: "https://horizon-testnet.stellar.org" });

    const ok = await svc.evaluatePermissionedAsset({
      asset: PERMISSIONED_ASSET,
      holderAddress: HOLDER,
      txXdr: "RAW_XDR",
    });
    expect(ok.allowed).toBe(true);
    expect(ok.violations).toEqual([]);
    expect(ok.issuerFlags?.authRequired).toBe(true);
    expect(ok.holderAuth?.authorized).toBe(true);
    expect(ok.sep8?.status).toBe("success");

    authorized = false;
    sep8Payload = { status: "action_required", message: "Verify ID", action_url: "https://kyc.example" };
    const blocked = await svc.evaluatePermissionedAsset({
      asset: PERMISSIONED_ASSET,
      holderAddress: HOLDER,
      txXdr: "RAW_XDR",
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.violations.some((v) => v.includes("not authorized"))).toBe(true);
    expect(blocked.violations.some((v) => v.includes("SEP-8 approval not granted (action_required)"))).toBe(true);
  });

  it("fails closed when Horizon issuer lookup errors", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({}, 503));
    const svc = new ComplianceService({ fetchImpl });
    const verdict = await svc.evaluatePermissionedAsset({
      asset: PERMISSIONED_ASSET,
      holderAddress: HOLDER,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.violations[0]).toContain("Failed to verify issuer flags");
  });

  it("PolicyService keeps rejecting USDY when disabled and uses ComplianceService when enabled", async () => {
    const prisma = {
      policyMirror: {
        findUnique: vi.fn(async () => ({
          paused: false,
          maxTradeSize7d: "100000000000",
          maxSlippageBps: 100,
          maxPegDriftBps: 50,
          hitlThreshold7d: "10000000000",
          approvedVenues: ["mock-rwa"],
          approvedIssuers: ["ondo"],
          approvedChains: ["base"],
          approvedRecipients: [],
          complianceMode: "PERMISSIONED",
        })),
      },
    };
    const compliance = {
      evaluatePermissionedAsset: vi.fn(async () => ({
        allowed: true,
        violations: [],
        checkedAtMs: Date.now(),
      })),
    } as unknown as ComplianceService;

    const svc = new PolicyService(prisma as any, {} as any, {} as any, undefined, compliance);
    const dto = {
      ownerAddress: HOLDER,
      callerAddress: HOLDER,
      assetId: "USDY",
      destChain: "base",
      venue: "mock-rwa",
      issuer: "ondo",
      amountIn7d: "100000000",
      maxSlippageBps: 50,
      sep8TxXdr: "RAW_XDR",
    };

    vi.stubEnv("ENABLE_PERMISSIONED_RWAS", "false");
    const disabled = await svc.checkPolicy(dto);
    expect(disabled.allowed).toBe(false);
    expect(compliance.evaluatePermissionedAsset).not.toHaveBeenCalled();

    vi.stubEnv("ENABLE_PERMISSIONED_RWAS", "true");
    const enabled = await svc.checkPolicy(dto);
    expect(compliance.evaluatePermissionedAsset).toHaveBeenCalledTimes(1);
    expect(enabled.allowed).toBe(true);
    expect(enabled.compliance?.allowed).toBe(true);
  });
});
