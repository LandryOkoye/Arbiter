import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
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
import { createHash, createHmac, randomBytes } from "node:crypto";
import { evmAddressToBytes32 } from "@arbiter/types";
import { verifyStellarMessageSignature } from "../auth/auth.module";
import { PrismaService } from "../prisma/prisma.module";
import { SagaStreamGateway } from "../realtime/realtime.module";
import { MAX_TTL_SEC, resolveRefundGraceSec } from "@arbiter/config";
import { AuthService } from "../auth/auth.module";
import { PolicyService } from "../policy/policy.module";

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

  @ApiPropertyOptional({ example: "0x" + "00".repeat(32) })
  @IsOptional()
  @IsString()
  termsHash?: string;
}

class HitlApproveDto {
  @ApiProperty()
  @IsString()
  intentId?: string;

  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ description: "64-byte Ed25519 signature (hex or base64)" })
  @IsString()
  @MinLength(64)
  signature!: string;

  @ApiProperty({ example: "0x" + "00".repeat(32) })
  @IsString()
  termsHash!: string;
}

@Injectable()
export class IntentsService {
  authVerifier?: AuthService;
  auth: AuthService;
  private prisma: PrismaService;
  private stream: SagaStreamGateway;
  private policy: PolicyService;

  constructor(
    prisma: PrismaService,
    stream: SagaStreamGateway,
    auth: AuthService,
    policy: PolicyService,
  ) {
    this.prisma = prisma;
    this.stream = stream;
    this.auth = auth;
    this.authVerifier = auth;
    this.policy = policy;
  }

  private async authenticatedCaller(accessToken?: string): Promise<string> {
    if (!accessToken) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const verifier = this.authVerifier ?? this.auth;
    const caller = await verifier.verifyToken(accessToken);
    return caller.address;
  }

  computeBenchmarkQuote(dto: QuoteBenchmarkDto) {
    const amountIn7d = BigInt(dto.amountIn7d);
    if (amountIn7d <= 0n) {
      throw new BadRequestException("amountIn7d must be positive");
    }
    if (amountIn7d % 10n !== 0n) {
      throw new BadRequestException("amountIn7d must be divisible by 10");
    }
    // Indicative benchmark: $200/share reference price, 25 bps fee, CCTP + Axelar GMP ETA.
    const refPrice7d = 200_000_000n;
    const fee7d = (amountIn7d * 25n) / 10_000n;
    const netIn7d = amountIn7d - fee7d;
    const expectedOut7d = (netIn7d * 10_000_000n) / refPrice7d;
    const minOut7d = (expectedOut7d * BigInt(10_000 - dto.maxSlippageBps)) / 10_000n;
    const expectedOutRaw = expectedOut7d * 100_000_000_000n; // 18 decimals
    const minOutRaw = minOut7d * 100_000_000_000n;
    const now = Date.now();
    const routeHash =
      "0x" +
      createHash("sha256")
        .update(`${dto.assetId}:${dto.destChain}:${dto.amountIn7d}:${dto.maxSlippageBps}`)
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
      benchmarkPrice7d: refPrice7d.toString(),
      expectedOutRaw: expectedOutRaw.toString(),
      expectedOut7d: expectedOut7d.toString(),
      minOutRaw: minOutRaw.toString(),
      totalFee7d: fee7d.toString(),
      totalEtaSec: 60,
      computedAtMs: now,
    };
  }

  async createIntent(accessToken: string | undefined, dto: CreateIntentDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only create intents for themselves");
    }

    const ttlSec = dto.ttlSec ?? DEFAULT_TTL_SEC;
    const auctionDurationSec = dto.auctionDurationSec ?? DEFAULT_AUCTION_DURATION_SEC;

    const policy = await this.policy.getPolicy(dto.ownerAddress);
    const hitlThreshold = policy ? BigInt(policy.hitlThreshold7d) : 0n;
    const amount = BigInt(dto.amountIn7d);
    if (hitlThreshold > 0n && amount >= hitlThreshold) {
      if (!dto.termsHash) {
        throw new BadRequestException("HITL terms hash is required for this intent");
      }
      const approval = await this.prisma.hitlTermsApproval.findFirst({
        where: { termsHash: dto.termsHash, ownerAddress: dto.ownerAddress },
      });
      if (!approval || approval.used) {
        throw new BadRequestException("Invalid or already used HITL approval");
      }
      await this.prisma.hitlTermsApproval.update({
        where: {
          termsHash_ownerAddress: { termsHash: dto.termsHash, ownerAddress: dto.ownerAddress },
        },
        data: { used: true, usedAtMs: BigInt(Date.now()) },
      });
    }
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
    const quote = this.computeBenchmarkQuote({
      owner: dto.ownerAddress,
      assetId: dto.assetId,
      destChain: dto.destChain,
      amountIn7d: dto.amountIn7d,
      maxSlippageBps: dto.maxSlippageBps,
    });
    let destRecipientBytes32: string;
    try {
      destRecipientBytes32 = evmAddressToBytes32(dto.destRecipient);
    } catch {
      throw new BadRequestException("destRecipient must be a valid EVM address");
    }
    const now = Date.now();
    const intentId = "0x" + randomBytes(32).toString("hex");
    // Provisional off-chain estimates only. Confirming create_intent must overwrite both
    // deadlines from on-chain get_intent, which is the source of truth.
    const auctionDurationMs = auctionDurationSec * 1000;
    const ttlMs = ttlSec * 1000;
    const refundGraceMs = resolveRefundGraceSec(process.env.REFUND_GRACE_SEC) * 1000;
    const fillDeadlineMs = BigInt(now + ttlMs);
    const refundDeadlineMs = fillDeadlineMs + BigInt(refundGraceMs);

    const intent = await this.prisma.$transaction(async (tx) => {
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
          auctionDeadlineMs: BigInt(now + auctionDurationMs),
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
          message: "Intent created and queued for Gear A/B execution",
          source: "api",
          observedMs: BigInt(now),
        },
      });
      await tx.railJob.create({
        data: {
          idempotencyKey: `${intentId}:open_auction`,
          intentId,
          step: "OPEN_AUCTION",
          payload: { intentId, destChain: dto.destChain, routeHash: quote.routeHash },
        },
      });
      return created;
    });

    this.stream.emitSagaUpdate({
      intentId,
      ownerAddress: dto.ownerAddress,
      state: "INTENT_CREATED",
      step: "INTENT_CREATED",
      message: "Intent created",
      timestampMs: now,
    });

    return intent;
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

  async approveHitl(intentId: string, accessToken: string | undefined, dto: HitlApproveDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only approve HITL for their own intents");
    }
    const validSignature = verifyStellarMessageSignature(dto.ownerAddress, dto.termsHash, dto.signature);
    if (!validSignature) {
      throw new UnauthorizedException("Invalid HITL signature");
    }

    const existing = await this.prisma.hitlTermsApproval.findFirst({
      where: { termsHash: dto.termsHash, ownerAddress: dto.ownerAddress },
    });
    if (existing?.used) {
      throw new BadRequestException("HITL approval already used");
    }

    return this.prisma.hitlTermsApproval.upsert({
      where: { termsHash_ownerAddress: { termsHash: dto.termsHash, ownerAddress: dto.ownerAddress } },
      update: {
        ownerAddress: dto.ownerAddress,
        signature: dto.signature,
        approvedAtMs: BigInt(Date.now()),
        used: false,
      },
      create: {
        termsHash: dto.termsHash,
        ownerAddress: dto.ownerAddress,
        signature: dto.signature,
        approvedAtMs: BigInt(Date.now()),
      },
    });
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
    return this.intents.computeBenchmarkQuote(dto);
  }

  @Post("intents/preview")
  preview(@Body() dto: QuoteBenchmarkDto) {
    return this.intents.computeBenchmarkQuote(dto);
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

  @Post("intents/:id/hitl-approve")
  approve(
    @Param("id") id: string,
    @Body() dto: HitlApproveDto,
    @Headers("authorization") accessToken?: string,
  ) {
    return this.intents.approveHitl(id, accessToken, dto);
  }
}

@Module({
  controllers: [IntentsController],
  providers: [IntentsService],
  exports: [IntentsService],
})
export class IntentsModule {}
