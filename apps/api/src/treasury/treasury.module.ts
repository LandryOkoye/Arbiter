import { Body, Controller, Get, Injectable, Module, Param, Post } from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { PrismaService } from "../prisma/prisma.module";

class TreasuryTxDto {
  @ApiProperty()
  @IsString()
  address!: string;

  @ApiProperty({ description: "Amount in 7-decimal Stellar SAC units" })
  @IsString()
  amount7d!: string;
}

@Injectable()
export class TreasuryService {
  constructor(private readonly prisma: PrismaService) {}

  async getSummary(address: string) {
    const openEscrows = await this.prisma.intent.findMany({
      where: {
        ownerAddress: address,
        state: { in: ["INTENT_CREATED", "AUCTION_OPEN", "LEG_DISPATCHED", "TIMED_OUT"] },
      },
      select: { intentId: true, amountIn7d: true, state: true },
    });

    const escrowed7d = openEscrows.reduce((acc, i) => acc + BigInt(i.amountIn7d), 0n);
    return {
      address,
      liquidUsdc7d: "0",
      parkedYieldUsdc7d: "0",
      escrowedUsdc7d: escrowed7d.toString(),
      openEscrowsCount: openEscrows.length,
      yieldSource: "yield-adapter-mock (M1)",
      supportsMuxedW: true,
    };
  }

  buildUnsignedTx(kind: "deposit" | "withdraw", dto: TreasuryTxDto) {
    return {
      action: kind,
      contract: "treasury-vault",
      targetContractId: process.env.SOROBAN_TREASURY_VAULT_ID ?? "",
      address: dto.address,
      amount7d: dto.amount7d,
      unsignedXdr: null,
      note: "Populate SOROBAN_TREASURY_VAULT_ID after Phase 1 Testnet deploy to emit live XDR",
    };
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
}

@Module({
  controllers: [TreasuryController],
  providers: [TreasuryService],
})
export class TreasuryModule {}
