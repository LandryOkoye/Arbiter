import { Module, type OnModuleInit } from "@nestjs/common";
import { assertNavOracleConfigured } from "./oracle/nav-oracle";
import { OracleModule } from "./oracle/nav-feed";
import { ComplianceModule } from "./compliance/sep8";
import { AuthModule } from "./auth/auth.module";
import { HealthModule } from "./health/health.module";
import { IntentsModule } from "./intents/intents.module";
import { LedgerModule } from "./ledger/ledger.module";
import { PolicyModule } from "./policy/policy.module";
import { PrismaModule } from "./prisma/prisma.module";
import { RealtimeModule } from "./realtime/realtime.module";
import { SolversModule } from "./solvers/solvers.module";
import { SorobanTxModule } from "./stellar/soroban-tx.service";
import { TreasuryModule } from "./treasury/treasury.module";

@Module({
  imports: [
    PrismaModule,
    RealtimeModule,
    OracleModule,
    ComplianceModule,
    SorobanTxModule,
    AuthModule,
    TreasuryModule,
    PolicyModule,
    IntentsModule,
    SolversModule,
    LedgerModule,
    HealthModule,
  ],
})
export class AppModule implements OnModuleInit {
  onModuleInit() {
    assertNavOracleConfigured();
  }
}
