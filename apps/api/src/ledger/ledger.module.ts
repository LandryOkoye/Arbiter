import { Controller, Get, Header, Injectable, Module, Query } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { PrismaService } from "../prisma/prisma.module";

@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  getLedger() {
    return this.prisma.intent.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async exportLedger(format: "csv" | "json") {
    const rows = await this.getLedger();
    if (format === "json") {
      return rows;
    }
    const header =
      "intentId,ownerAddress,destChain,assetId,amountIn7d,minOutRaw,realizedOutRaw,state,gear,winningSolver,feePaid7d,dust7d";
    const lines = rows.map((r) =>
      [
        r.intentId,
        r.ownerAddress,
        r.destChain,
        r.assetId,
        r.amountIn7d,
        r.minOutRaw,
        r.realizedOutRaw ?? "",
        r.state,
        r.gear ?? "",
        r.winningSolver ?? "",
        r.feePaid7d ?? "",
        r.dust7d ?? "",
      ].join(","),
    );
    return [header, ...lines].join("\n");
  }

  getCorporateActions() {
    return this.prisma.corporateAction.findMany({
      orderBy: { effectiveAtMs: "desc" },
      take: 100,
    });
  }
}

@ApiTags("ledger")
@Controller("v1")
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get("ledger")
  list() {
    return this.ledger.getLedger();
  }

  @Get("ledger/export")
  @Header("Content-Disposition", 'attachment; filename="arbiter-ledger.csv"')
  export(@Query("format") format: "csv" | "json" = "json") {
    return this.ledger.exportLedger(format);
  }

  @Get("corporate-actions")
  actions() {
    return this.ledger.getCorporateActions();
  }
}

@Module({
  controllers: [LedgerController],
  providers: [LedgerService],
})
export class LedgerModule {}
