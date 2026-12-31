import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Optional,
  Param,
  Post,
  Query,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  MinLength,
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from "class-validator";
import { createHash, randomBytes } from "node:crypto";
import { bytes32ToEvmAddress, computeTermsHash, evmAddressToBytes32 } from "@arbiter/types";
import { PrismaService } from "../prisma/prisma.module";
import { SagaStreamGateway } from "../realtime/realtime.module";
import {
  getAssetConfig,
  MAX_TTL_SEC,
  normalize7ToDecimals,
  resolveRefundGraceSec,
} from "@arbiter/config";
import { createSignedNavSnapshot, getNavOraclePublicKeyHex, verifySignedNavSnapshot } from "../oracle/nav-oracle";
import { NavFeedService } from "../oracle/nav-feed";
import type { SignedNavSnapshot } from "@arbiter/types";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.module";
import { verifyStellarMessageSignature } from "../auth/auth.module";
import { PolicyModule, PolicyService } from "../policy/policy.module";
import { SorobanTxModule, SorobanTxService } from "../stellar/soroban-tx.service";

const VALID_TRANSITIONS: Record<string, string[]> = {
  INTENT_CREATED: ["AUCTION_OPEN", "TIMED_OUT", "REFUNDED"],
  AUCTION_OPEN: ["LEG_DISPATCHED", "TIMED_OUT", "REFUNDED"],
  LEG_DISPATCHED: ["SETTLED", "TIMED_OUT"],
  TIMED_OUT: ["REFUNDED"],
  SETTLED: [],
  REFUNDED: [],
};

class QuoteBenchmarkDto {
  @ApiProperty()
  @IsString()
  owner!: string;

  @ApiProperty({ example: "bAAPL" })
  @IsString()
  assetId!: string;

  @ApiProperty({ example: "base-sepolia" })
  @IsString()
  destChain!: string;

  @ApiProperty({ example: "2000000000" })
  @IsString()
  amountIn7d!: string;

  @ApiProperty({ example: 50 })
  @IsInt()
  @Min(0)
  maxSlippageBps!: number;
}

const DEFAULT_AUCTION_DURATION_SEC = 30;
const DEFAULT_TTL_SEC = 300;
const TERMS_NONCE_TTL_MS = 5 * 60 * 1000;
const INTENT_ID_RE = /^0x[0-9a-f]{64}$/;

export function newIntentId(): string {
  return `0x${randomBytes(32).toString("hex")}`;
}

function formatUnits(raw: string, decimals: number): string {
  if (decimals === 0) return raw;
  const digits = raw.padStart(decimals + 1, "0");
  const whole = digits.slice(0, -decimals);
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export function buildHitlSigningMessage(params: {
  intentId?: string;
  ownerAddress: string;
  assetId?: string;
  assetDecimals?: number;
  amountIn7d?: string;
  destRecipient?: string;
  destChain?: string;
  minOutRaw?: string;
  termsHash: string;
  nonce: string;
  expiresAtMs: number;
}): string {
  const assetDecimals = params.assetDecimals ?? 18;
  const amount = params.amountIn7d
    ? `${formatUnits(params.amountIn7d, 7)} USDC (${params.amountIn7d} base units, 7 decimals)`
    : "unspecified";
  const minOut = params.minOutRaw
    ? `${formatUnits(params.minOutRaw, assetDecimals)}${params.assetId ? ` ${params.assetId}` : ""} (${params.minOutRaw} raw units, ${assetDecimals} decimals)`
    : "unspecified";
  const expiresIso = Number.isFinite(params.expiresAtMs)
    ? new Date(params.expiresAtMs).toISOString()
    : "unspecified";
  return [
    "Arbiter HITL Approval",
    `Intent ID: ${params.intentId ?? "unspecified"}`,
    `Owner: ${params.ownerAddress}`,
    `Asset: ${params.assetId ?? "unspecified"}`,
    `Amount: ${amount}`,
    `Recipient: ${params.destRecipient ?? "unspecified"}`,
    `Chain: ${params.destChain ?? "unspecified"}`,
    `Min Out: ${minOut}`,
    `Terms Hash: ${params.termsHash}`,
    `Nonce: ${params.nonce}`,
    `Expires At: ${params.expiresAtMs} (${expiresIso})`,
  ].join("\n");
}

@ValidatorConstraint({ name: "auctionDurationWithinTtl", async: false })
class AuctionDurationWithinTtlConstraint implements ValidatorConstraintInterface {
  validate(value: number | undefined, args: ValidationArguments): boolean {
    if (value === undefined || value === null) return true;
    const ttlSec = (args.object as { ttlSec?: number }).ttlSec ?? DEFAULT_TTL_SEC;
    return value <= ttlSec;
  }

  defaultMessage(): string {
    return "auctionDurationSec must be less than or equal to ttlSec";
  }
}

export class CreateIntentDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ example: "base-sepolia" })
  @IsString()
  destChain!: string;

  @ApiProperty({ example: "0x000000000000000000000000000000000000dEaD" })
  @IsString()
  destRecipient!: string;

  @ApiProperty({ example: "bAAPL" })
  @IsString()
  assetId!: string;

  @ApiPropertyOptional({ example: "mock-rwa" })
  @IsOptional()
  @IsString()
  venue?: string;

  @ApiPropertyOptional({ example: "backed" })
  @IsOptional()
  @IsString()
  issuer?: string;

  @ApiProperty({ example: "2000000000" })
  @IsString()
  amountIn7d!: string;

  @ApiProperty({ example: 50 })
  @IsInt()
  maxSlippageBps!: number;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_TTL_SEC)
  @Validate(AuctionDurationWithinTtlConstraint)
  auctionDurationSec?: number;

  @ApiPropertyOptional({ example: 300 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TTL_SEC)
  ttlSec?: number;

  @ApiPropertyOptional({ description: "Intent ID issued by POST /v1/intents/terms" })
  @IsOptional()
  @IsString()
  intentId?: string;
}

export class IntentTermsDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ example: "base-sepolia" })
  @IsString()
  destChain!: string;

  @ApiProperty({ example: "0x000000000000000000000000000000000000dEaD" })
  @IsString()
  destRecipient!: string;

  @ApiProperty({ example: "bAAPL" })
  @IsString()
  assetId!: string;

  @ApiProperty({ example: "2000000000" })
  @IsString()
  amountIn7d!: string;

  @ApiProperty({ example: 50 })
  @IsInt()
  maxSlippageBps!: number;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_TTL_SEC)
  @Validate(AuctionDurationWithinTtlConstraint)
  auctionDurationSec?: number;

  @ApiPropertyOptional({ example: 300 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_TTL_SEC)
  ttlSec?: number;
}

class HitlApproveDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ description: "Intent ID issued by the terms endpoint" })
  @IsString()
  intentId!: string;

  @ApiProperty({ description: "64-byte Ed25519 signature (hex or base64)" })
  @IsString()
  @MinLength(64)
  signature!: string;

  @ApiProperty({ example: "0x" + "00".repeat(32) })
  @IsString()
  termsHash!: string;

  @ApiProperty({ description: "Server-issued nonce from the terms endpoint" })
  @IsString()
  nonce!: string;
}

class IntentTxBuildDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;
}

class ConfirmIntentDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ description: "64-hex-char Stellar Soroban transaction hash" })
  @IsString()
  txHash!: string;
}

@Injectable()
export class IntentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stream: SagaStreamGateway,
    readonly auth: AuthService,
    private readonly policy: PolicyService,
    @Optional() private readonly soroban?: SorobanTxService,
    @Optional() private readonly navFeed?: NavFeedService,
  ) {}

  private async authenticatedCaller(accessToken?: string): Promise<string> {
    if (!accessToken) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const caller = await this.auth.verifyToken(accessToken);
    return caller.address;
  }

  private validateTiming(ttlSec: number, auctionDurationSec: number) {
    if (!Number.isInteger(ttlSec) || ttlSec < 1 || ttlSec > MAX_TTL_SEC) {
      throw new BadRequestException(`ttlSec must be an integer between 1 and ${MAX_TTL_SEC}`);
    }
    if (
      !Number.isInteger(auctionDurationSec) ||
      auctionDurationSec < 0 ||
      auctionDurationSec > ttlSec
    ) {
      throw new BadRequestException(
        "auctionDurationSec must be an integer between 0 and ttlSec",
      );
    }
  }

  private resolveRequestedIntentId(intentId?: string): string | undefined {
    if (!intentId) return undefined;
    const normalized = intentId.trim().toLowerCase();
    if (!INTENT_ID_RE.test(normalized)) {
      throw new BadRequestException("intentId must be a 0x-prefixed 32-byte hex string");
    }
    return normalized;
  }

  private computeTerms(input: {
    ownerAddress: string;
    assetId: string;
    destChain: string;
    destRecipientBytes32: string;
    amountIn7d: string;
    minOutRaw: string;
    ttlSec: number;
    auctionDurationSec: number;
  }) {
    return computeTermsHash({
      owner: input.ownerAddress,
      assetId: input.assetId,
      destChain: input.destChain,
      destRecipient: input.destRecipientBytes32,
      amountIn7d: input.amountIn7d,
      minOutRaw: input.minOutRaw,
      ttlSec: input.ttlSec,
      auctionDurationSec: input.auctionDurationSec,
    });
  }

  async buildTerms(accessToken: string | undefined, dto: IntentTermsDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only request terms for themselves");
    }
    const ttlSec = dto.ttlSec ?? DEFAULT_TTL_SEC;
    const auctionDurationSec = dto.auctionDurationSec ?? DEFAULT_AUCTION_DURATION_SEC;
    this.validateTiming(ttlSec, auctionDurationSec);

    const navSnapshot = await this.resolveNavSnapshot(dto.assetId);
    const quote = this.computeBenchmarkQuote(
      {
        owner: dto.ownerAddress,
        assetId: dto.assetId,
        destChain: dto.destChain,
        amountIn7d: dto.amountIn7d,
        maxSlippageBps: dto.maxSlippageBps,
      },
      navSnapshot,
    );
    let destRecipientBytes32: string;
    try {
      destRecipientBytes32 = evmAddressToBytes32(dto.destRecipient);
    } catch {
      throw new BadRequestException("destRecipient must be a valid EVM address");
    }
    const termsHash = this.computeTerms({
      ownerAddress: dto.ownerAddress,
      assetId: dto.assetId,
      destChain: dto.destChain,
      destRecipientBytes32,
      amountIn7d: dto.amountIn7d,
      minOutRaw: quote.minOutRaw,
      ttlSec,
      auctionDurationSec,
    });
    const policy = await this.policy.getPolicy(dto.ownerAddress);
    const hitlThreshold = policy ? BigInt(policy.hitlThreshold7d) : 0n;
    const requiresHitl = hitlThreshold > 0n && BigInt(dto.amountIn7d) >= hitlThreshold;
    const intentId = newIntentId();

    const terms = {
      intentId,
      ownerAddress: dto.ownerAddress,
      assetId: dto.assetId,
      assetDecimals: quote.assetDecimals,
      destChain: dto.destChain,
      destRecipient: destRecipientBytes32,
      destRecipientAddress: bytes32ToEvmAddress(destRecipientBytes32) ?? dto.destRecipient,
      amountIn7d: dto.amountIn7d,
      minOutRaw: quote.minOutRaw,
      ttlSec,
      auctionDurationSec,
    };
    const expiresAtMs = Date.now() + TERMS_NONCE_TTL_MS;
    if (!requiresHitl) {
      await this.prisma.issuedIntent.create({
        data: {
          intentId,
          termsHash,
          ownerAddress: dto.ownerAddress,
          assetId: dto.assetId,
          destChain: dto.destChain,
          destRecipient: dto.destRecipient,
          amountIn7d: dto.amountIn7d,
          minOutRaw: quote.minOutRaw,
          expiresAtMs: BigInt(expiresAtMs),
        },
      });
      return {
        intentId,
        terms,
        termsHash,
        minOutRaw: quote.minOutRaw,
        requiresHitl,
        nonce: null,
        expiresAtMs,
        signingMessage: null,
        navSnapshot: quote.navSnapshot,
      };
    }

    const nonce = randomBytes(16).toString("hex");
    const signingMessage = buildHitlSigningMessage({
      intentId,
      ownerAddress: dto.ownerAddress,
      assetId: dto.assetId,
      assetDecimals: quote.assetDecimals,
      amountIn7d: dto.amountIn7d,
      destRecipient: dto.destRecipient,
      destChain: dto.destChain,
      minOutRaw: quote.minOutRaw,
      termsHash,
      nonce,
      expiresAtMs,
    });
    await this.prisma.hitlTermsApproval.create({
      data: {
        intentId,
        termsHash,
        ownerAddress: dto.ownerAddress,
        nonce,
        assetId: dto.assetId,
        destChain: dto.destChain,
        destRecipient: dto.destRecipient,
        amountIn7d: dto.amountIn7d,
        minOutRaw: quote.minOutRaw,
        signingMessage,
        expiresAtMs: BigInt(expiresAtMs),
      },
    });
    return {
      intentId,
      terms,
      termsHash,
      minOutRaw: quote.minOutRaw,
      requiresHitl,
      nonce,
      expiresAtMs,
      signingMessage,
      navSnapshot: quote.navSnapshot,
    };
  }

  private async resolveNavSnapshot(assetId: string): Promise<SignedNavSnapshot | undefined> {
    if (!this.navFeed) return undefined;
    const asset = getAssetConfig(assetId);
    if (!asset || asset.isPermissioned) return undefined;
    return this.navFeed.getSignedSnapshot(asset);
  }

  async computeBenchmarkQuoteAsync(dto: QuoteBenchmarkDto) {
    const navSnapshot = await this.resolveNavSnapshot(dto.assetId);
    return this.computeBenchmarkQuote(dto, navSnapshot);
  }

  computeBenchmarkQuote(dto: QuoteBenchmarkDto, preFetchedNav?: SignedNavSnapshot) {
    const amountIn7d = BigInt(dto.amountIn7d);
    if (amountIn7d <= 0n) {
      throw new BadRequestException("amountIn7d must be positive");
    }
    if (amountIn7d % 10n !== 0n) {
      throw new BadRequestException("amountIn7d must be divisible by 10");
    }
    const asset = getAssetConfig(dto.assetId);
    if (!asset) {
      throw new BadRequestException(`Unsupported asset: ${dto.assetId}`);
    }
    if (asset.isPermissioned) {
      throw new BadRequestException(
        `Permissioned asset ${dto.assetId} is not supported in M1`,
      );
    }
    const navSnapshot = preFetchedNav ?? createSignedNavSnapshot(asset);
    const refPrice7d = BigInt(navSnapshot.referencePrice7d);
    const feeAllowanceBps = 25n;
    const fee7d = (amountIn7d * feeAllowanceBps) / 10_000n;
    const netIn7d = amountIn7d - fee7d;
    const expectedOut7d = (netIn7d * 10_000_000n) / refPrice7d;
    const minOut7d = (expectedOut7d * BigInt(10_000 - dto.maxSlippageBps)) / 10_000n;
    const expectedOutRaw = normalize7ToDecimals(expectedOut7d, asset.decimals);
    const grossExpectedOut7d = (amountIn7d * 10_000_000n) / refPrice7d;
    const grossExpectedOutRaw = normalize7ToDecimals(grossExpectedOut7d, asset.decimals);
    const contractMinOutRaw =
      (grossExpectedOutRaw *
        (10_000n - BigInt(dto.maxSlippageBps) - feeAllowanceBps)) /
      10_000n;
    const legacyMinOutRaw = normalize7ToDecimals(minOut7d, asset.decimals);
    const minOutRaw =
      legacyMinOutRaw > contractMinOutRaw ? legacyMinOutRaw : contractMinOutRaw;
    const now = Date.now();
    const routeHash =
      "0x" +
      createHash("sha256")
        .update(
          `${dto.assetId}:${dto.destChain}:${dto.amountIn7d}:${dto.maxSlippageBps}:${refPrice7d}`,
        )
        .digest("hex");

    return {
      routeHash,
      capitalRail: "CIRCLE_CCTP" as const,
      messagingRail: "AXELAR_GMP" as const,
      legs: [
        {
          venue: "circle-cctp-domain-27",
          chain: "stellar-testnet",
          tokenIn: "USDC",
          tokenOut: "USDC",
          amountIn: dto.amountIn7d,
          expectedOut: (netIn7d / 10n).toString(),
          feeUsd7d: fee7d.toString(),
          estimatedEtaSec: 45,
        },
        {
          venue: "mock-rwa",
          chain: dto.destChain,
          tokenIn: "USDC",
          tokenOut: dto.assetId,
          amountIn: (netIn7d / 10n).toString(),
          expectedOut: expectedOutRaw.toString(),
          feeUsd7d: "0",
          estimatedEtaSec: 15,
        },
      ],
      assetDecimals: asset.decimals,
      benchmarkPrice7d: refPrice7d.toString(),
      expectedOutRaw: expectedOutRaw.toString(),
      expectedOut7d: expectedOut7d.toString(),
      minOutRaw: minOutRaw.toString(),
      totalFee7d: fee7d.toString(),
      totalEtaSec: 60,
      computedAtMs: now,
      navSnapshot,
    };
  }

  async createIntent(accessToken: string | undefined, dto: CreateIntentDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only create intents for themselves");
    }

    const ttlSec = dto.ttlSec ?? DEFAULT_TTL_SEC;
    const auctionDurationSec = dto.auctionDurationSec ?? DEFAULT_AUCTION_DURATION_SEC;
    this.validateTiming(ttlSec, auctionDurationSec);

    const policy = await this.policy.getPolicy(dto.ownerAddress);
    const hitlThreshold = policy ? BigInt(policy.hitlThreshold7d) : 0n;
    const amount = BigInt(dto.amountIn7d);

    const navSnapshot = await this.resolveNavSnapshot(dto.assetId);
    const quote = this.computeBenchmarkQuote(
      {
        owner: dto.ownerAddress,
        assetId: dto.assetId,
        destChain: dto.destChain,
        amountIn7d: dto.amountIn7d,
        maxSlippageBps: dto.maxSlippageBps,
      },
      navSnapshot,
    );
    let destRecipientBytes32: string;
    try {
      destRecipientBytes32 = evmAddressToBytes32(dto.destRecipient);
    } catch {
      throw new BadRequestException("destRecipient must be a valid EVM address");
    }
    const requestedIntentId = this.resolveRequestedIntentId(dto.intentId);
    const termsHash = this.computeTerms({
      ownerAddress: dto.ownerAddress,
      assetId: dto.assetId,
      destChain: dto.destChain,
      destRecipientBytes32,
      amountIn7d: dto.amountIn7d,
      minOutRaw: quote.minOutRaw,
      ttlSec,
      auctionDurationSec,
    });
    const now = Date.now();
    const refundGraceMs = resolveRefundGraceSec(process.env.REFUND_GRACE_SEC) * 1000;
    const fillDeadlineMs = BigInt(now + ttlSec * 1000);
    const refundDeadlineMs = fillDeadlineMs + BigInt(refundGraceMs);

    const createRecord = async (tx: any, intentId: string) => {
      const created = await tx.intent.create({
        data: {
          intentId,
          ownerAddress: dto.ownerAddress,
          destChain: dto.destChain,
          destRecipient: destRecipientBytes32,
          assetId: dto.assetId,
          assetProvenance: "CANONICAL",
          venue: dto.venue ?? "mock-rwa",
          issuer: dto.issuer ?? "backed",
          amountIn7d: dto.amountIn7d,
          minOutRaw: quote.minOutRaw,
          maxSlippageBps: dto.maxSlippageBps,
          benchmarkPrice7d: quote.benchmarkPrice7d,
          routeHash: quote.routeHash,
          benchmarkRoute: quote,
          state: "INTENT_CREATED",
          auctionDeadlineMs: BigInt(now + auctionDurationSec * 1000),
          fillDeadlineMs,
          refundDeadlineMs,
          createdAtMs: BigInt(now),
          updatedAtMs: BigInt(now),
        },
      });
      await tx.intentEvent.create({
        data: {
          intentId,
          state: "INTENT_CREATED",
          step: "INTENT_CREATED",
          message: process.env.SOROBAN_INTENT_ESCROW_ID
            ? "Intent recorded; awaiting signed Soroban create_intent confirmation"
            : "Intent created and queued for Gear A/B execution",
          source: "api",
          observedMs: BigInt(now),
        },
      });
      if (!process.env.SOROBAN_INTENT_ESCROW_ID) {
        await tx.railJob.create({
          data: {
            idempotencyKey: `${intentId}:open_auction`,
            intentId,
            step: "OPEN_AUCTION",
            payload: { intentId, destChain: dto.destChain, routeHash: quote.routeHash },
          },
        });
      }
      return created;
    };

    if (hitlThreshold > 0n && amount >= hitlThreshold) {
      return this.prisma.$transaction(async (tx) => {
        const nowMs = BigInt(Date.now());
        const approval = await tx.hitlTermsApproval.findFirst({
          where: {
            termsHash,
            ownerAddress: dto.ownerAddress,
            used: false,
            signature: { not: null },
            expiresAtMs: { gt: nowMs },
            ...(requestedIntentId ? { intentId: requestedIntentId } : {}),
          },
          orderBy: { approvedAtMs: "desc" },
        });
        if (!approval) {
          throw new BadRequestException("Invalid or already used HITL approval");
        }
        if (requestedIntentId && approval.intentId && approval.intentId !== requestedIntentId) {
          throw new BadRequestException("Intent ID does not match HITL approval");
        }
        const updated = await tx.hitlTermsApproval.updateMany({
          where: { id: approval.id, used: false },
          data: { used: true, usedAtMs: nowMs },
        });
        if (updated.count === 0) {
          throw new BadRequestException("Invalid or already used HITL approval");
        }
        return createRecord(tx, approval.intentId ?? requestedIntentId ?? newIntentId());
      });
    }

    const intentId = requestedIntentId ?? newIntentId();
    return this.prisma.$transaction(async (tx) => {
      if (requestedIntentId) {
        const nowMs = BigInt(now);
        const issued = await tx.issuedIntent.findFirst({
          where: {
            intentId: requestedIntentId,
            ownerAddress: dto.ownerAddress,
            termsHash,
            used: false,
            expiresAtMs: { gt: nowMs },
          },
        });
        if (!issued) {
          throw new BadRequestException(
            "Intent ID was not issued to this owner for these terms or has expired",
          );
        }
        const consumed = await tx.issuedIntent.updateMany({
          where: { id: issued.id, used: false },
          data: { used: true, usedAtMs: nowMs },
        });
        if (consumed.count === 0) {
          throw new BadRequestException("Intent ID has already been used");
        }
      }
      return createRecord(tx, intentId);
    });
  }


  listIntents(owner?: string) {
    return this.prisma.intent.findMany({
      where: owner ? { ownerAddress: owner } : undefined,
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }

  async getIntent(intentId: string) {
    const intent = await this.prisma.intent.findUnique({
      where: { intentId },
      include: { events: { orderBy: { createdAt: "asc" } }, bids: true, hitlApprovals: true },
    });
    if (!intent) throw new NotFoundException(`Intent ${intentId} not found`);
    return intent;
  }

  async approveHitl(accessToken: string | undefined, dto: HitlApproveDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only approve HITL for their own intents");
    }
    const now = Date.now();
    const approval = await this.prisma.hitlTermsApproval.findUnique({
      where: { nonce: dto.nonce },
    });
    if (
      !approval ||
      approval.ownerAddress !== dto.ownerAddress ||
      approval.termsHash !== dto.termsHash
    ) {
      throw new BadRequestException("Unknown HITL terms request");
    }
    if (
      dto.intentId &&
      approval.intentId &&
      dto.intentId.toLowerCase() !== approval.intentId.toLowerCase()
    ) {
      throw new BadRequestException("Intent ID does not match HITL terms request");
    }
    if (approval.used) {
      throw new BadRequestException("HITL approval already used");
    }
    if (approval.signature) {
      throw new BadRequestException("HITL terms request already approved");
    }
    if (Number(approval.expiresAtMs) <= now) {
      throw new BadRequestException("HITL terms request expired");
    }

    const message =
      approval.signingMessage ??
      buildHitlSigningMessage({
        intentId: approval.intentId,
        ownerAddress: approval.ownerAddress,
        assetId: approval.assetId,
        assetDecimals: getAssetConfig(approval.assetId)?.decimals ?? 18,
        amountIn7d: approval.amountIn7d,
        destRecipient: approval.destRecipient,
        destChain: approval.destChain,
        minOutRaw: approval.minOutRaw,
        termsHash: approval.termsHash,
        nonce: approval.nonce,
        expiresAtMs: Number(approval.expiresAtMs),
      });
    const validSignature = verifyStellarMessageSignature(
      dto.ownerAddress,
      message,
      dto.signature,
    );
    if (!validSignature) {
      throw new UnauthorizedException("Invalid HITL signature");
    }

    const updated = await this.prisma.hitlTermsApproval.updateMany({
      where: {
        id: approval.id,
        signature: null,
        used: false,
        expiresAtMs: { gt: BigInt(now) },
      },
      data: { signature: dto.signature, approvedAtMs: BigInt(now) },
    });
    if (updated.count === 0) {
      throw new BadRequestException("HITL terms request already approved or expired");
    }
    return this.prisma.hitlTermsApproval.findUniqueOrThrow({ where: { id: approval.id } });
  }

  private intentTimings(intent: {
    createdAtMs: bigint;
    auctionDeadlineMs: bigint;
    fillDeadlineMs: bigint;
  }) {
    const ttlSec = Math.round((Number(intent.fillDeadlineMs) - Number(intent.createdAtMs)) / 1000);
    const auctionDurationSec = Math.round(
      (Number(intent.auctionDeadlineMs) - Number(intent.createdAtMs)) / 1000,
    );
    return { ttlSec, auctionDurationSec };
  }

  async buildHitlApproveTx(accessToken: string | undefined, intentId: string, dto: IntentTxBuildDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only build transactions for themselves");
    }
    if (!this.soroban) {
      throw new Error("SorobanTxService is not available");
    }
    const intent = await this.prisma.intent.findUnique({ where: { intentId } });
    if (!intent) throw new NotFoundException(`Intent ${intentId} not found`);
    if (intent.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only build transactions for their own intents");
    }
    const { ttlSec, auctionDurationSec } = this.intentTimings(intent);
    const termsHash = this.computeTerms({
      ownerAddress: intent.ownerAddress,
      assetId: intent.assetId,
      destChain: intent.destChain,
      destRecipientBytes32: intent.destRecipient,
      amountIn7d: intent.amountIn7d,
      minOutRaw: intent.minOutRaw,
      ttlSec,
      auctionDurationSec,
    });
    return this.soroban.buildApproveHitlTx({
      ownerAddress: intent.ownerAddress,
      intentId: intent.intentId,
      termsHash,
    });
  }

  async buildCreateIntentTx(accessToken: string | undefined, intentId: string, dto: IntentTxBuildDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only build transactions for themselves");
    }
    if (!this.soroban) {
      throw new Error("SorobanTxService is not available");
    }
    const intent = await this.prisma.intent.findUnique({ where: { intentId } });
    if (!intent) throw new NotFoundException(`Intent ${intentId} not found`);
    if (intent.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only build transactions for their own intents");
    }
    if (intent.stellarTxHash) {
      throw new BadRequestException("Intent is already confirmed on-chain");
    }
    if (intent.state !== "INTENT_CREATED") {
      throw new BadRequestException(`Cannot build create_intent tx in state ${intent.state}`);
    }
    const asset = getAssetConfig(intent.assetId);
    if (!asset || asset.isPermissioned) {
      throw new BadRequestException(`Unsupported asset for M1 create_intent: ${intent.assetId}`);
    }
    const storedNav = (
      intent.benchmarkRoute as { navSnapshot?: SignedNavSnapshot } | null | undefined
    )?.navSnapshot;
    const reuseStoredNav =
      storedNav &&
      storedNav.referencePrice7d === intent.benchmarkPrice7d &&
      verifySignedNavSnapshot(storedNav, {
        expectedOraclePublicKeyHex: getNavOraclePublicKeyHex(),
        maxAgeMs: 240_000,
      });
    const navSnapshot = reuseStoredNav
      ? storedNav
      : (await this.resolveNavSnapshot(intent.assetId)) ?? createSignedNavSnapshot(asset);
    if (navSnapshot.referencePrice7d !== intent.benchmarkPrice7d) {
      throw new BadRequestException(
        "Asset reference price changed since intent creation; request fresh server terms",
      );
    }
    const { ttlSec, auctionDurationSec } = this.intentTimings(intent);
    return this.soroban.buildCreateIntentTx({
      intentId: intent.intentId,
      ownerAddress: intent.ownerAddress,
      callerAddress: caller,
      destChain: intent.destChain,
      destRecipientBytes32: intent.destRecipient,
      assetId: intent.assetId,
      venue: intent.venue,
      issuer: intent.issuer,
      assetProvenance: intent.assetProvenance,
      amountIn7d: intent.amountIn7d,
      minOutRaw: intent.minOutRaw,
      maxSlippageBps: intent.maxSlippageBps,
      routeHash: intent.routeHash,
      auctionDurationSec,
      ttlSec,
      nav: navSnapshot,
    });
  }

  async confirmIntent(accessToken: string | undefined, intentId: string, dto: ConfirmIntentDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only confirm their own intents");
    }
    if (!/^[0-9a-fA-F]{64}$/.test(dto.txHash.trim())) {
      throw new BadRequestException("txHash must be a 64-character hex string");
    }
    if (!this.soroban) {
      throw new Error("SorobanTxService is not available");
    }
    const txHash = dto.txHash.trim();
    const intent = await this.prisma.intent.findUnique({ where: { intentId } });
    if (!intent) throw new NotFoundException(`Intent ${intentId} not found`);
    if (intent.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only confirm their own intents");
    }
    if (intent.stellarTxHash && intent.stellarTxHash !== txHash) {
      throw new BadRequestException("Intent is already confirmed with a different transaction");
    }

    await this.soroban.waitForTransactionSuccess(txHash);
    const onChain = await this.soroban.readIntentState(caller, intent.intentId);
    if (!onChain) {
      throw new BadRequestException("Intent not found on Soroban after transaction confirmation");
    }
    if (
      onChain.owner !== intent.ownerAddress ||
      onChain.amountIn7d !== intent.amountIn7d ||
      onChain.minOutRaw !== intent.minOutRaw
    ) {
      throw new BadRequestException("On-chain intent does not match recorded intent terms");
    }

    const nowMs = BigInt(Date.now());
    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.intent.update({
        where: { intentId: intent.intentId },
        data: {
          stellarTxHash: txHash,
          state: onChain.state,
          auctionDeadlineMs: BigInt(onChain.auctionDeadlineSec) * 1000n,
          fillDeadlineMs: BigInt(onChain.fillDeadlineSec) * 1000n,
          refundDeadlineMs: BigInt(onChain.refundDeadlineSec) * 1000n,
          updatedAtMs: nowMs,
        },
      });
      await tx.intentEvent.create({
        data: {
          intentId: intent.intentId,
          state: onChain.state,
          step: "ONCHAIN_ESCROW_LOCKED",
          txHash,
          message: `Confirmed Soroban create_intent escrow lock (tx=${txHash}); deadlines synced from chain`,
          source: "api",
          observedMs: nowMs,
        },
      });
      if (onChain.state === "INTENT_CREATED") {
        await tx.railJob.upsert({
          where: { idempotencyKey: `${intent.intentId}:open_auction` },
          update: {
            status: "PENDING",
            lastError: null,
            runAfter: new Date(),
          },
          create: {
            idempotencyKey: `${intent.intentId}:open_auction`,
            intentId: intent.intentId,
            step: "OPEN_AUCTION",
            payload: {
              intentId: intent.intentId,
              destChain: intent.destChain,
              routeHash: intent.routeHash,
            },
          },
        });
      }
      return saved;
    });

    this.stream.emitSagaUpdate({
      intentId: updated.intentId,
      ownerAddress: updated.ownerAddress,
      state: updated.state,
      step: "ONCHAIN_ESCROW_LOCKED",
      message: `On-chain escrow confirmed (tx=${txHash})`,
      timestampMs: Number(nowMs),
    });

    return updated;
  }

  canTransition(from: string, to: string): boolean {
    return VALID_TRANSITIONS[from]?.includes(to) ?? false;
  }
}

@ApiTags("intents")
@Controller("v1")
export class IntentsController {
  constructor(private readonly intents: IntentsService) {}

  @Post("quotes/benchmark")
  quote(@Body() dto: QuoteBenchmarkDto) {
    return this.intents.computeBenchmarkQuoteAsync(dto);
  }

  @Post("intents/preview")
  preview(@Body() dto: QuoteBenchmarkDto) {
    return this.intents.computeBenchmarkQuoteAsync(dto);
  }

  @Post("intents/terms")
  terms(@Body() dto: IntentTermsDto, @Headers("authorization") accessToken?: string) {
    return this.intents.buildTerms(accessToken, dto);
  }

  @Post("intents")
  create(@Body() dto: CreateIntentDto, @Headers("authorization") accessToken?: string) {
    return this.intents.createIntent(accessToken, dto);
  }

  @Get("intents")
  list(@Query("owner") owner?: string) {
    return this.intents.listIntents(owner);
  }

  @Get("intents/:id")
  get(@Param("id") id: string) {
    return this.intents.getIntent(id);
  }

  @Post("intents/:id/tx/hitl-build")
  buildHitlTx(
    @Param("id") id: string,
    @Body() dto: IntentTxBuildDto,
    @Headers("authorization") accessToken?: string,
  ) {
    return this.intents.buildHitlApproveTx(accessToken, id, dto);
  }

  @Post("intents/:id/tx/build")
  buildCreateTx(
    @Param("id") id: string,
    @Body() dto: IntentTxBuildDto,
    @Headers("authorization") accessToken?: string,
  ) {
    return this.intents.buildCreateIntentTx(accessToken, id, dto);
  }

  @Post("intents/:id/confirm")
  confirm(
    @Param("id") id: string,
    @Body() dto: ConfirmIntentDto,
    @Headers("authorization") accessToken?: string,
  ) {
    return this.intents.confirmIntent(accessToken, id, dto);
  }

  @Post("intents/hitl-approve")
  approve(@Body() dto: HitlApproveDto, @Headers("authorization") accessToken?: string) {
    return this.intents.approveHitl(accessToken, dto);
  }

  @Post("intents/:id/hitl-approve")
  approveLegacy(
    @Param("id") _id: string,
    @Body() dto: HitlApproveDto,
    @Headers("authorization") accessToken?: string,
  ) {
    return this.intents.approveHitl(accessToken, dto);
  }
}

@Module({
  imports: [AuthModule, PolicyModule, SorobanTxModule],
  controllers: [IntentsController],
  providers: [IntentsService],
  exports: [IntentsService],
})
export class IntentsModule {}
