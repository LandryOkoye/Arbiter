import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit, Logger } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  async onModuleInit() {
    if (!process.env.DATABASE_URL) {
      this.logger.warn("DATABASE_URL not set — skipping initial Prisma connect");
      return;
    }
    try {
      await this.$connect();
      this.logger.log("Connected to PostgreSQL via Prisma");
    } catch (err) {
      this.logger.warn(`PostgreSQL unavailable on startup: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy() {
    await this.$disconnect().catch(() => undefined);
  }
}

@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
