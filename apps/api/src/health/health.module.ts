import { Controller, Get, Injectable, Module } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { PrismaService } from "../prisma/prisma.module";

@Injectable()
export class HealthService {
  constructor(private readonly prisma: PrismaService) {}

  status() {
    return {
      ok: true,
      service: "arbiter-api",
      framework: "nestjs",
      protocolTarget: 30,
      primaryChain: "base-sepolia",
      primaryMessagingRail: "AXELAR_GMP",
      timestampMs: Date.now(),
    };
  }

  parity() {
    return this.prisma.paritySnapshot.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
    });
  }

  ttl() {
    return this.prisma.ttlEntry.findMany({
      orderBy: { liveUntilLedger: "asc" },
      take: 100,
    });
  }

  rails() {
    return [
      { rail: "CIRCLE_CCTP", domain: 27, network: "stellar-testnet", status: "configured" },
      { rail: "AXELAR_GMP", chainName: "stellar-2026-q1-2", dest: "base-sepolia", status: "configured" },
    ];
  }
}

@ApiTags("health")
@Controller("v1/health")
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  root() {
    return this.health.status();
  }

  @Get("parity")
  parity() {
    return this.health.parity();
  }

  @Get("ttl")
  ttl() {
    return this.health.ttl();
  }

  @Get("rails")
  rails() {
    return this.health.rails();
  }
}

@Module({
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
