import { Body, Controller, Get, Injectable, Module, Param, Post } from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { PrismaService } from "../prisma/prisma.module";
import { SorobanTxService } from "../stellar/soroban-tx.service";

class TreasuryTxDto {
  @ApiProperty()
  @IsString()
  address!: string;

  @ApiProperty({ description: "Amount in 7-decimal Stellar SAC units" })
  @IsString()
  amount7d!: string;
}

class SubmitSignedTxDto {
  @ApiProperty({ description: "Signed Soroban transaction XDR (base64)" })
  @IsString()
  signedXdr!: string;
}

@Injectable()
export class TreasuryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly soroban: SorobanTxService,
  ) {}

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
    return {
      address,
      liquidUsdc7d: balances.liquidUsdc7d,
      parkedYieldUsdc7d: balances.parkedYieldUsdc7d,
      escrowedUsdc7d: escrowed7d.toString(),
      openEscrowsCount: openEscrows.length,
      yieldSource: "yield-adapter-mock (M1)",
      supportsMuxedW: true,
      vaultContractId: process.env.SOROBAN_TREASURY_VAULT_ID ?? "",
    };
  }

  async buildUnsignedTx(kind: "deposit" | "withdraw", dto: TreasuryTxDto) {
    return this.soroban.buildVaultTx(kind, dto.address, dto.amount7d);
  }

  async submitTx(dto: SubmitSignedTxDto) {
    return this.soroban.submitSignedXdr(dto.signedXdr);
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
  deposit(@Body() dto: TreasuryTxDto) {
    return this.treasury.buildUnsignedTx("deposit", dto);
  }

  @Post("tx/withdraw")
  withdraw(@Body() dto: TreasuryTxDto) {
    return this.treasury.buildUnsignedTx("withdraw", dto);
  }

  @Post("tx/submit")
  submit(@Body() dto: SubmitSignedTxDto) {
    return this.treasury.submitTx(dto);
  }
}

@Module({
  controllers: [TreasuryController],
  providers: [TreasuryService],
})
export class TreasuryModule {}
