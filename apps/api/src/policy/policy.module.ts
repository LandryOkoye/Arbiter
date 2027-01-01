import {
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  Optional,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsArray, IsBoolean, IsEnum, IsInt, IsOptional, IsString, Min } from "class-validator";
import { PrismaService } from "../prisma/prisma.module";
import { SorobanTxModule, SorobanTxService } from "../stellar/soroban-tx.service";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.module";
import { getAssetConfig } from "@arbiter/config";
import {
  createSignedNavSnapshot,
  getNavOraclePublicKeyHex,
  verifySignedNavSnapshot,
} from "../oracle/nav-oracle";
import { NavFeedService } from "../oracle/nav-feed";
import {
  ComplianceService,
  isPermissionedRwasEnabled,
  type PermissionedComplianceVerdict,
} from "../compliance/sep8";
import type { SignedNavSnapshot } from "@arbiter/types";

enum ComplianceModeDto {
  PERMISSIONLESS = "PERMISSIONLESS",
  PERMISSIONED = "PERMISSIONED",
}

export class PolicyCheckDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty()
  @IsString()
  callerAddress!: string;

  @ApiProperty({ example: "bAAPL" })
  @IsString()
  assetId!: string;

  @ApiProperty({ example: "base-sepolia" })
  @IsString()
  destChain!: string;

  @ApiPropertyOptional({ example: "0x000000000000000000000000000000000000dEaD" })
  @IsOptional()
  @IsString()
  destRecipient?: string;

  @ApiProperty({ example: "uniswap-v3" })
  @IsString()
  venue!: string;

  @ApiProperty({ example: "backed" })
  @IsString()
  issuer!: string;

  @ApiProperty({ example: "2500000000" })
  @IsString()
  amountIn7d!: string;

  @ApiProperty({ example: 50 })
  @IsInt()
  @Min(0)
  maxSlippageBps!: number;

  @ApiPropertyOptional({ deprecated: true, description: "Ignored; derived from the signed NAV snapshot." })
  @IsOptional()
  @IsInt()
  @Min(0)
  pegDriftBps?: number;

  @ApiPropertyOptional({ deprecated: true, description: "Ignored; permissioned assets require server-side AUTH_REQUIRED/SEP-8 verification when ENABLE_PERMISSIONED_RWAS=true." })
  @IsOptional()
  @IsBoolean()
  complianceApproved?: boolean;

  @ApiPropertyOptional({ description: "Optional Stellar tx XDR submitted to SEP-8 approval server when ENABLE_PERMISSIONED_RWAS=true." })
  @IsOptional()
  @IsString()
  sep8TxXdr?: string;
}

export class UpsertPolicyDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ example: "100000000000" })
  @IsString()
  maxExposurePerAsset7d!: string;

  @ApiProperty({ example: "25000000000" })
  @IsString()
  maxTradeSize7d!: string;

  @ApiProperty({ example: "50000000000" })
  @IsString()
  dailyVolumeCap7d!: string;

  @ApiProperty({ example: 100 })
  @IsInt()
  maxSlippageBps!: number;

  @ApiProperty({ example: 50 })
  @IsInt()
  maxPegDriftBps!: number;

  @ApiProperty({ example: "10000000000" })
  @IsString()
  hitlThreshold7d!: string;

  @ApiProperty({ type: [String], example: ["uniswap-v3", "mock-rwa"] })
  @IsArray()
  approvedVenues!: string[];

  @ApiProperty({ type: [String], example: ["backed"] })
  @IsArray()
  approvedIssuers!: string[];

  @ApiProperty({ type: [String], example: ["base-sepolia"] })
  @IsArray()
  approvedChains!: string[];

  @ApiPropertyOptional({ type: [String], example: ["0x000000000000000000000000000000000000dEaD"] })
  @IsOptional()
  @IsArray()
  approvedRecipients?: string[];

  @ApiPropertyOptional({ enum: ComplianceModeDto })
  @IsOptional()
  @IsEnum(ComplianceModeDto)
  complianceMode?: ComplianceModeDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  paused?: boolean;
}

@Injectable()
export class PolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly soroban: SorobanTxService,
    private readonly auth: AuthService,
    @Optional() private readonly navFeed?: NavFeedService,
    @Optional() private readonly compliance?: ComplianceService,
  ) {}

  private async authenticatedCaller(accessToken?: string): Promise<string> {
    if (!accessToken) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const caller = await this.auth.verifyToken(accessToken);
    return caller.address;
  }

  getPolicy(ownerAddress: string) {
    return this.prisma.policyMirror.findUnique({ where: { ownerAddress } });
  }

  async upsertPolicy(accessToken: string | undefined, dto: UpsertPolicyDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only update their own policy passport");
    }
    const user = await this.prisma.user.upsert({
      where: { address: dto.ownerAddress },
      update: {},
      create: { address: dto.ownerAddress },
    });
    return this.prisma.policyMirror.upsert({
      where: { ownerAddress: dto.ownerAddress },
      update: {
        maxExposurePerAsset7d: dto.maxExposurePerAsset7d,
        maxTradeSize7d: dto.maxTradeSize7d,
        dailyVolumeCap7d: dto.dailyVolumeCap7d,
        maxSlippageBps: dto.maxSlippageBps,
        maxPegDriftBps: dto.maxPegDriftBps,
        hitlThreshold7d: dto.hitlThreshold7d,
        approvedVenues: dto.approvedVenues,
        approvedIssuers: dto.approvedIssuers,
        approvedChains: dto.approvedChains,
        approvedRecipients: dto.approvedRecipients ?? [],
        complianceMode: dto.complianceMode ?? "PERMISSIONLESS",
        paused: dto.paused ?? false,
        updatedAtMs: BigInt(Date.now()),
      },
      create: {
        userId: user.id,
        ownerAddress: dto.ownerAddress,
        maxExposurePerAsset7d: dto.maxExposurePerAsset7d,
        maxTradeSize7d: dto.maxTradeSize7d,
        dailyVolumeCap7d: dto.dailyVolumeCap7d,
        maxSlippageBps: dto.maxSlippageBps,
        maxPegDriftBps: dto.maxPegDriftBps,
        hitlThreshold7d: dto.hitlThreshold7d,
        approvedVenues: dto.approvedVenues,
        approvedIssuers: dto.approvedIssuers,
        approvedChains: dto.approvedChains,
        approvedRecipients: dto.approvedRecipients ?? [],
        complianceMode: dto.complianceMode ?? "PERMISSIONLESS",
        paused: dto.paused ?? false,
        updatedAtMs: BigInt(Date.now()),
      },
    });
  }

  /**
   * Reusable Policy & Risk Passport evaluator mirroring Soroban `policy-passport::validate_intent`.
   * Callable by both Arbiter and external AI agents/bots.
   */
  evaluateAgainstPolicy(
    policy: {
      paused: boolean;
      maxTradeSize7d: string;
      maxSlippageBps: number;
      maxPegDriftBps: number;
      hitlThreshold7d: string;
      approvedVenues: string[];
      approvedIssuers: string[];
      approvedChains: string[];
      approvedRecipients?: unknown;
      complianceMode: string;
    },
    dto: PolicyCheckDto,
    preFetchedNav?: SignedNavSnapshot,
    complianceVerdict?: PermissionedComplianceVerdict,
  ) {
    const permissionedEnabled = isPermissionedRwasEnabled();
    const violations: string[] = [];
    const amount = BigInt(dto.amountIn7d);
    const asset = getAssetConfig(dto.assetId);
    let signedNav: SignedNavSnapshot | null = null;
    if (!asset) {
      violations.push(`Unsupported asset "${dto.assetId}"`);
    } else if (asset.isPermissioned && !permissionedEnabled) {
      violations.push(`Asset "${dto.assetId}" is permissioned and unsupported in M1`);
    } else {
      if (asset.isPermissioned) {
        if (!complianceVerdict) {
          violations.push(`Asset "${dto.assetId}" requires AUTH_REQUIRED / SEP-8 compliance check`);
        } else if (!complianceVerdict.allowed) {
          violations.push(...complianceVerdict.violations);
        }
      }
      signedNav = preFetchedNav ?? createSignedNavSnapshot(asset);
      const validNav = verifySignedNavSnapshot(signedNav, {
        expectedOraclePublicKeyHex: getNavOraclePublicKeyHex(),
        maxAgeMs: 300_000,
      });
      if (!validNav) violations.push("NAV snapshot signature or freshness check failed");
    }

    if (policy.paused) violations.push("Policy passport is paused");
    if (amount <= 0n) violations.push("Trade amount must be positive");
    if (BigInt(policy.maxTradeSize7d) > 0n && amount > BigInt(policy.maxTradeSize7d)) {
      violations.push("Exceeds max trade size");
    }
    if (dto.maxSlippageBps > policy.maxSlippageBps) {
      violations.push(`Slippage ${dto.maxSlippageBps} bps exceeds cap ${policy.maxSlippageBps} bps`);
    }
    const pegDriftBps = signedNav?.pegDriftBps;
    if (pegDriftBps !== undefined && pegDriftBps > policy.maxPegDriftBps) {
      violations.push(`Peg drift ${pegDriftBps} bps breaches circuit breaker ${policy.maxPegDriftBps} bps`);
    }
    if (policy.approvedChains.length > 0 && !policy.approvedChains.includes(dto.destChain)) {
      violations.push(`Chain "${dto.destChain}" is not approved`);
    }
    if (policy.approvedVenues.length > 0 && !policy.approvedVenues.includes(dto.venue)) {
      violations.push(`Venue "${dto.venue}" is not approved`);
    }
    if (policy.approvedIssuers.length > 0 && !policy.approvedIssuers.includes(dto.issuer)) {
      violations.push(`Issuer "${dto.issuer}" is not approved`);
    }
    const approvedRecipients = (policy.approvedRecipients as string[] | undefined) ?? [];
    if (dto.callerAddress !== dto.ownerAddress && dto.destRecipient) {
      const lower = dto.destRecipient.toLowerCase();
      const allowed = approvedRecipients.some((r) => r.toLowerCase() === lower);
      if (!allowed) {
        violations.push(`Destination "${dto.destRecipient}" is not approved for delegated caller`);
      }
    }

    if (policy.complianceMode === "PERMISSIONED" && !permissionedEnabled) {
      violations.push("Permissioned compliance mode is not supported in M1");
    }

    const requiresHitl =
      BigInt(policy.hitlThreshold7d) > 0n && amount >= BigInt(policy.hitlThreshold7d);

    return {
      allowed: violations.length === 0,
      requiresHitl,
      violations,
      checkedAtMs: Date.now(),
      ...(signedNav ? { navSnapshot: signedNav } : {}),
      ...(complianceVerdict ? { compliance: complianceVerdict } : {}),
    };
  }

  async buildUnsignedPolicyTx(accessToken: string | undefined, dto: UpsertPolicyDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only build transactions for themselves");
    }
    return this.soroban.buildPolicyUpdateTx({
      ownerAddress: dto.ownerAddress,
      maxExposurePerAsset7d: dto.maxExposurePerAsset7d,
      maxTradeSize7d: dto.maxTradeSize7d,
      dailyVolumeCap7d: dto.dailyVolumeCap7d,
      maxSlippageBps: dto.maxSlippageBps,
      maxPegDriftBps: dto.maxPegDriftBps,
      maxOracleAgeSec: 300,
      hitlThreshold7d: dto.hitlThreshold7d,
      approvedVenues: dto.approvedVenues,
      approvedIssuers: dto.approvedIssuers,
      approvedChains: dto.approvedChains,
      approvedRecipients: dto.approvedRecipients ?? [],
      complianceMode: dto.complianceMode ?? "PERMISSIONLESS",
      paused: dto.paused ?? false,
    });
  }

  async checkPolicy(dto: PolicyCheckDto) {
    const policy = await this.getPolicy(dto.ownerAddress);
    if (!policy) {
      return {
        allowed: false,
        requiresHitl: false,
        violations: ["No Policy & Risk Passport configured for owner"],
        checkedAtMs: Date.now(),
      };
    }
    const asset = getAssetConfig(dto.assetId);
    const permissionedEnabled = isPermissionedRwasEnabled();
    const preFetchedNav =
      asset && (!asset.isPermissioned || permissionedEnabled) && this.navFeed
        ? await this.navFeed.getSignedSnapshot(asset)
        : undefined;
    const complianceVerdict =
      asset && asset.isPermissioned && permissionedEnabled && this.compliance
        ? await this.compliance.evaluatePermissionedAsset({
            asset,
            holderAddress: dto.ownerAddress,
            txXdr: dto.sep8TxXdr,
          })
        : undefined;
    return this.evaluateAgainstPolicy(policy, dto, preFetchedNav, complianceVerdict);
  }
}

@ApiTags("policy-passport")
@Controller("v1/policy")
export class PolicyController {
  constructor(private readonly policy: PolicyService) {}

  @Get(":address")
  get(@Param("address") address: string) {
    return this.policy.getPolicy(address);
  }

  @Post("check")
  check(@Body() dto: PolicyCheckDto) {
    return this.policy.checkPolicy(dto);
  }

  @Post("tx/update")
  update(@Body() dto: UpsertPolicyDto, @Headers("authorization") accessToken?: string) {
    return this.policy.upsertPolicy(accessToken, dto);
  }

  @Post("tx/build")
  buildTx(@Body() dto: UpsertPolicyDto, @Headers("authorization") accessToken?: string) {
    return this.policy.buildUnsignedPolicyTx(accessToken, dto);
  }
}

@Module({
  imports: [AuthModule, SorobanTxModule],
  controllers: [PolicyController],
  providers: [PolicyService],
  exports: [PolicyService],
})
export class PolicyModule {}
