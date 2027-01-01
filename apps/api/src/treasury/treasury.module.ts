import {
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiProperty, ApiPropertyOptional, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsOptional, IsString } from "class-validator";
import { PrismaService } from "../prisma/prisma.module";
import { SorobanTxModule, SorobanTxService } from "../stellar/soroban-tx.service";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.module";

class TreasuryTxDto {
  @ApiProperty()
  @IsString()
  address!: string;

  @ApiProperty({ description: "Amount in 7-decimal Stellar SAC units" })
  @IsString()
  amount7d!: string;
}

class SubmitSignedTxDto {
  @ApiProperty()
  @IsString()
  ownerAddress!: string;

  @ApiProperty({ description: "Signed Soroban transaction XDR (base64)" })
  @IsString()
  signedXdr!: string;

  @ApiPropertyOptional({ description: "Poll Soroban RPC until transaction succeeds" })
  @IsOptional()
  @IsBoolean()
  waitForConfirmation?: boolean;
}

@Injectable()
export class TreasuryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly soroban: SorobanTxService,
    private readonly auth: AuthService,
  ) {}

  private async authenticatedCaller(accessToken?: string): Promise<string> {
    if (!accessToken) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const caller = await this.auth.verifyToken(accessToken);
    return caller.address;
  }

  async getSummary(address: string) {
    const [openEscrows, balances] = await Promise.all([
      this.prisma.intent.findMany({
        where: {
          ownerAddress: address,
          state: { in: ["INTENT_CREATED", "AUCTION_OPEN", "LEG_DISPATCHED", "TIMED_OUT"] },
        },
        select: { intentId: true, amountIn7d: true, state: true },
      }),
      this.soroban.readVaultBalances(address),
    ]);

    const escrowed7d = openEscrows.reduce((acc, i) => acc + BigInt(i.amountIn7d), 0n);
    const yieldSource =
      process.env.SOROBAN_YIELD_ADAPTER_LABEL?.trim() ||
      (process.env.SOROBAN_BLEND_POOL_ID ? "blend-v2" : "yield-adapter-mock (M1)");
    return {
      address,
      liquidUsdc7d: balances.liquidUsdc7d,
      parkedYieldUsdc7d: balances.parkedYieldUsdc7d,
      escrowedUsdc7d: escrowed7d.toString(),
      openEscrowsCount: openEscrows.length,
      yieldSource,
      ...(balances.yieldExchangeRate12d ? { yieldExchangeRate12d: balances.yieldExchangeRate12d } : {}),
      supportsMuxedW: true,
      vaultContractId: process.env.SOROBAN_TREASURY_VAULT_ID ?? "",
      yieldAdapterContractId: process.env.SOROBAN_YIELD_ADAPTER_ID ?? "",
    };
  }

  async buildUnsignedTx(
    accessToken: string | undefined,
    kind: "deposit" | "withdraw" | "park",
    dto: TreasuryTxDto,
  ) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.address !== caller) {
      throw new UnauthorizedException("Owners can only transact for themselves");
    }
    if (kind === "park") {
      return this.soroban.buildParkYieldTx(dto.address, dto.amount7d);
    }
    return this.soroban.buildVaultTx(kind, dto.address, dto.amount7d);
  }

  async submitTx(accessToken: string | undefined, dto: SubmitSignedTxDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only submit transactions for themselves");
    }
    return this.soroban.submitSignedXdr(dto.signedXdr, dto.waitForConfirmation ?? false);
  }
}

@ApiTags("treasury")
@Controller("v1/treasury")
export class TreasuryController {
  constructor(private readonly treasury: TreasuryService) {}

  @Get(":address")
  getSummary(@Param("address") address: string) {
    return this.treasury.getSummary(address);
  }

  @Post("tx/deposit")
  deposit(@Body() dto: TreasuryTxDto, @Headers("authorization") accessToken?: string) {
    return this.treasury.buildUnsignedTx(accessToken, "deposit", dto);
  }

  @Post("tx/withdraw")
  withdraw(@Body() dto: TreasuryTxDto, @Headers("authorization") accessToken?: string) {
    return this.treasury.buildUnsignedTx(accessToken, "withdraw", dto);
  }

  @Post("tx/park")
  park(@Body() dto: TreasuryTxDto, @Headers("authorization") accessToken?: string) {
    return this.treasury.buildUnsignedTx(accessToken, "park", dto);
  }

  @Post("tx/submit")
  submit(@Body() dto: SubmitSignedTxDto, @Headers("authorization") accessToken?: string) {
    return this.treasury.submitTx(accessToken, dto);
  }
}

@Module({
  imports: [AuthModule, SorobanTxModule],
  controllers: [TreasuryController],
  providers: [TreasuryService],
})
export class TreasuryModule {}
