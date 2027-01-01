import { getAssetConfig, type AssetConfig } from "@arbiter/config";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Global,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

const DEFAULT_FETCH_TIMEOUT_MS = 5_000;
const STELLAR_G_RE = /^G[A-Z2-7]{55}$/;

export interface IssuerFlagsReport {
  issuer: string;
  authRequired: boolean;
  authRevocable: boolean;
  authImmutable: boolean;
  authClawbackEnabled: boolean;
  horizonUrl: string;
  observedAtMs: number;
}

export interface HolderAuthReport {
  holder: string;
  assetCode: string;
  issuer: string;
  trustlineFound: boolean;
  authorized: boolean;
  authorizedToMaintainLiabilities: boolean;
  isClawbackEnabled: boolean;
  balance: string;
}

export type Sep8Response =
  | { status: "success"; tx: string; message?: string }
  | { status: "revised"; tx: string; message: string }
  | { status: "pending"; timeout: number; message?: string }
  | {
      status: "action_required";
      message: string;
      actionUrl: string;
      actionMethod?: string;
      actionFields?: string[];
    }
  | { status: "rejected"; error: string };

export interface PermissionedComplianceVerdict {
  allowed: boolean;
  violations: string[];
  issuerFlags?: IssuerFlagsReport;
  holderAuth?: HolderAuthReport;
  sep8?: Sep8Response;
  checkedAtMs: number;
}

export interface ComplianceOptions {
  horizonUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  nowMs?: () => number;
}

class Sep8ApproveDto {
  @ApiPropertyOptional({ example: "USDY" })
  @IsOptional()
  @IsString()
  assetId?: string;

  @ApiPropertyOptional({ example: "https://sep8.issuer.example/tx_approve" })
  @IsOptional()
  @IsString()
  approvalServerUrl?: string;

  @ApiProperty({ description: "Unsigned or partially signed Stellar transaction XDR (base64)" })
  @IsString()
  txXdr!: string;
}

export function isPermissionedRwasEnabled(): boolean {
  return process.env.ENABLE_PERMISSIONED_RWAS?.trim().toLowerCase() === "true";
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

export function parseIssuerFlags(
  issuer: string,
  accountJson: {
    flags?: {
      auth_required?: boolean;
      auth_revocable?: boolean;
      auth_immutable?: boolean;
      auth_clawback_enabled?: boolean;
    };
  },
  horizonUrl: string,
  observedAtMs: number,
): IssuerFlagsReport {
  const flags = accountJson.flags ?? {};
  return {
    issuer,
    authRequired: Boolean(flags.auth_required),
    authRevocable: Boolean(flags.auth_revocable),
    authImmutable: Boolean(flags.auth_immutable),
    authClawbackEnabled: Boolean(flags.auth_clawback_enabled),
    horizonUrl,
    observedAtMs,
  };
}

export function parseSep8Response(raw: Record<string, unknown>): Sep8Response {
  const status = typeof raw.status === "string" ? raw.status : "";
  if (status === "success" && typeof raw.tx === "string") {
    return {
      status: "success",
      tx: raw.tx,
      ...(typeof raw.message === "string" ? { message: raw.message } : {}),
    };
  }
  if (status === "revised" && typeof raw.tx === "string" && typeof raw.message === "string") {
    return { status: "revised", tx: raw.tx, message: raw.message };
  }
  if (status === "pending" && typeof raw.timeout === "number") {
    return {
      status: "pending",
      timeout: raw.timeout,
      ...(typeof raw.message === "string" ? { message: raw.message } : {}),
    };
  }
  if (
    status === "action_required" &&
    typeof raw.message === "string" &&
    typeof raw.action_url === "string"
  ) {
    return {
      status: "action_required",
      message: raw.message,
      actionUrl: raw.action_url,
      ...(typeof raw.action_method === "string" ? { actionMethod: raw.action_method } : {}),
      ...(Array.isArray(raw.action_fields)
        ? { actionFields: raw.action_fields.map((v) => String(v)) }
        : {}),
    };
  }
  if (status === "rejected" && typeof raw.error === "string") {
    return { status: "rejected", error: raw.error };
  }
  throw new Error(`Invalid SEP-8 response payload: status="${status}"`);
}

@Injectable()
export class ComplianceService {
  constructor(private readonly opts: ComplianceOptions = {}) {}

  private get horizonUrl(): string {
    return (
      this.opts.horizonUrl ??
      process.env.STELLAR_HORIZON_URL ??
      "https://horizon-testnet.stellar.org"
    ).replace(/\/+$/, "");
  }

  private get fetchImpl(): typeof fetch {
    return this.opts.fetchImpl ?? fetch;
  }

  private get timeoutMs(): number {
    return this.opts.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  }

  private now(): number {
    return (this.opts.nowMs ?? Date.now)();
  }

  async inspectIssuerFlags(issuerAddress: string): Promise<IssuerFlagsReport> {
    if (!STELLAR_G_RE.test(issuerAddress)) {
      throw new BadRequestException(`Invalid Stellar issuer address: ${issuerAddress}`);
    }
    const url = `${this.horizonUrl}/accounts/${issuerAddress}`;
    const { status, body } = await fetchJsonWithTimeout(
      url,
      { headers: { Accept: "application/json", "User-Agent": "ArbiterCompliance/0.1" } },
      this.fetchImpl,
      this.timeoutMs,
    );
    if (status < 200 || status >= 300) {
      throw new Error(`Horizon returned HTTP ${status} for issuer ${issuerAddress}`);
    }
    return parseIssuerFlags(issuerAddress, body as Record<string, unknown>, this.horizonUrl, this.now());
  }

  async checkHolderAuthorized(
    holderAddress: string,
    assetCode: string,
    issuerAddress: string,
  ): Promise<HolderAuthReport> {
    if (!STELLAR_G_RE.test(holderAddress)) {
      throw new BadRequestException(`Invalid Stellar holder address: ${holderAddress}`);
    }
    if (!STELLAR_G_RE.test(issuerAddress)) {
      throw new BadRequestException(`Invalid Stellar issuer address: ${issuerAddress}`);
    }
    const url = `${this.horizonUrl}/accounts/${holderAddress}`;
    const { status, body } = await fetchJsonWithTimeout(
      url,
      { headers: { Accept: "application/json", "User-Agent": "ArbiterCompliance/0.1" } },
      this.fetchImpl,
      this.timeoutMs,
    );
    if (status < 200 || status >= 300) {
      throw new Error(`Horizon returned HTTP ${status} for holder ${holderAddress}`);
    }
    const balances = (
      (body as {
        balances?: Array<{
          asset_code?: string;
          asset_issuer?: string;
          balance?: string;
          is_authorized?: boolean;
          is_authorized_to_maintain_liabilities?: boolean;
          is_clawback_enabled?: boolean;
        }>;
      }).balances ?? []
    );
    const match = balances.find(
      (b) => b.asset_code === assetCode && b.asset_issuer === issuerAddress,
    );
    if (!match) {
      return {
        holder: holderAddress,
        assetCode,
        issuer: issuerAddress,
        trustlineFound: false,
        authorized: false,
        authorizedToMaintainLiabilities: false,
        isClawbackEnabled: false,
        balance: "0",
      };
    }
    return {
      holder: holderAddress,
      assetCode,
      issuer: issuerAddress,
      trustlineFound: true,
      authorized: Boolean(match.is_authorized),
      authorizedToMaintainLiabilities: Boolean(match.is_authorized_to_maintain_liabilities),
      isClawbackEnabled: Boolean(match.is_clawback_enabled),
      balance: match.balance ?? "0",
    };
  }

  async requestSep8Approval(params: {
    approvalServerUrl: string;
    txXdr: string;
  }): Promise<Sep8Response> {
    if (!/^https?:\/\//.test(params.approvalServerUrl)) {
      throw new BadRequestException("SEP-8 approvalServerUrl must be http(s)");
    }
    const { status, body } = await fetchJsonWithTimeout(
      params.approvalServerUrl,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": "ArbiterCompliance/0.1",
        },
        body: JSON.stringify({ tx: params.txXdr }),
      },
      this.fetchImpl,
      this.timeoutMs,
    );
    if (status < 200 || status >= 500 || (status >= 400 && !(body as { status?: string }).status)) {
      throw new Error(`SEP-8 approval server returned HTTP ${status}`);
    }
    return parseSep8Response((body ?? {}) as Record<string, unknown>);
  }

  async evaluatePermissionedAsset(params: {
    asset: AssetConfig;
    holderAddress: string;
    txXdr?: string;
    approvalServerUrl?: string;
  }): Promise<PermissionedComplianceVerdict> {
    const checkedAtMs = this.now();
    const violations: string[] = [];
    const cfg = params.asset.stellarCompliance;

    if (!cfg) {
      return {
        allowed: false,
        violations: [
          `Permissioned asset "${params.asset.assetId}" is missing stellarCompliance issuer configuration`,
        ],
        checkedAtMs,
      };
    }

    let issuerFlags: IssuerFlagsReport | undefined;
    let holderAuth: HolderAuthReport | undefined;
    let sep8: Sep8Response | undefined;

    try {
      issuerFlags = await this.inspectIssuerFlags(cfg.issuer);
    } catch (err) {
      return {
        allowed: false,
        violations: [`Failed to verify issuer flags: ${(err as Error).message}`],
        checkedAtMs,
      };
    }

    if (issuerFlags.authRequired) {
      try {
        holderAuth = await this.checkHolderAuthorized(
          params.holderAddress,
          cfg.code,
          cfg.issuer,
        );
        if (!holderAuth.trustlineFound) {
          violations.push(
            `Holder lacks trustline for AUTH_REQUIRED asset ${cfg.code}:${cfg.issuer.slice(0, 6)}`,
          );
        } else if (!holderAuth.authorized) {
          violations.push(
            `Holder trustline is not authorized for AUTH_REQUIRED asset ${cfg.code}`,
          );
        }
      } catch (err) {
        violations.push(`Failed to verify holder trustline auth: ${(err as Error).message}`);
      }
    }

    const sep8Url =
      params.approvalServerUrl ??
      cfg.sep8ApprovalServer ??
      process.env.SEP8_DEFAULT_APPROVAL_SERVER?.trim();
    if (sep8Url) {
      if (!params.txXdr) {
        violations.push("SEP-8 approval requires a transaction XDR");
      } else {
        try {
          sep8 = await this.requestSep8Approval({
            approvalServerUrl: sep8Url,
            txXdr: params.txXdr,
          });
          if (sep8.status !== "success" && sep8.status !== "revised") {
            const detail =
              sep8.status === "rejected"
                ? sep8.error
                : sep8.message ?? `status=${sep8.status}`;
            violations.push(`SEP-8 approval not granted (${sep8.status}): ${detail}`);
          }
        } catch (err) {
          violations.push(`SEP-8 approval server error: ${(err as Error).message}`);
        }
      }
    }

    return {
      allowed: violations.length === 0,
      violations,
      issuerFlags,
      ...(holderAuth ? { holderAuth } : {}),
      ...(sep8 ? { sep8 } : {}),
      checkedAtMs,
    };
  }
}

@ApiTags("compliance")
@Controller("v1/compliance")
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get("issuer/:address")
  inspectIssuer(@Param("address") address: string) {
    return this.compliance.inspectIssuerFlags(address);
  }

  @Get("holder/:holderAddress")
  checkHolder(
    @Param("holderAddress") holderAddress: string,
    @Query("assetId") assetId?: string,
    @Query("code") code?: string,
    @Query("issuer") issuer?: string,
  ) {
    if (assetId) {
      const asset = getAssetConfig(assetId);
      if (!asset?.stellarCompliance) {
        throw new NotFoundException(`No Stellar compliance config for asset ${assetId}`);
      }
      return this.compliance.checkHolderAuthorized(
        holderAddress,
        asset.stellarCompliance.code,
        asset.stellarCompliance.issuer,
      );
    }
    if (!code || !issuer) {
      throw new BadRequestException("Provide either assetId or both code and issuer");
    }
    return this.compliance.checkHolderAuthorized(holderAddress, code, issuer);
  }

  @Post("sep8/approve")
  approve(@Body() dto: Sep8ApproveDto) {
    if (!isPermissionedRwasEnabled()) {
      throw new ForbiddenException(
        "Permissioned RWAs are disabled (set ENABLE_PERMISSIONED_RWAS=true to enable SEP-8)",
      );
    }
    const asset = dto.assetId ? getAssetConfig(dto.assetId) : null;
    const approvalServerUrl =
      dto.approvalServerUrl ??
      asset?.stellarCompliance?.sep8ApprovalServer ??
      process.env.SEP8_DEFAULT_APPROVAL_SERVER?.trim();
    if (!approvalServerUrl) {
      throw new BadRequestException("No SEP-8 approval server URL provided or configured");
    }
    return this.compliance.requestSep8Approval({
      approvalServerUrl,
      txXdr: dto.txXdr,
    });
  }
}

@Global()
@Module({
  controllers: [ComplianceController],
  providers: [{ provide: ComplianceService, useFactory: () => new ComplianceService() }],
  exports: [ComplianceService],
})
export class ComplianceModule {}
