import { BadRequestException, Body, Controller, Get, Injectable, Module, Post } from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { PrismaService } from "../prisma/prisma.module";
import { SagaStreamGateway } from "../realtime/realtime.module";

class RegisterSolverDto {
  @ApiProperty() @IsString() label!: string;
  @ApiProperty() @IsString() payoutAddr!: string;
  @ApiProperty() @IsString() evmAddr!: string;
}

class SubmitBidDto {
  @ApiProperty() @IsString() intentId!: string;
  @ApiProperty() @IsString() solverLabel!: string;
  @ApiProperty() @IsString() destChain!: string;
  @ApiProperty() @IsString() promisedOutRaw!: string;
  @ApiProperty() @IsString() promisedOut7d!: string;
  @ApiProperty() @IsString() validUntilMs!: string;
  @ApiProperty() @IsString() signature!: string;
}

@Injectable()
export class SolversService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stream: SagaStreamGateway,
  ) {}

  register(dto: RegisterSolverDto) {
    return this.prisma.solver.upsert({
      where: { label: dto.label },
      update: { payoutAddr: dto.payoutAddr, evmAddr: dto.evmAddr, active: true },
      create: { label: dto.label, payoutAddr: dto.payoutAddr, evmAddr: dto.evmAddr },
    });
  }

  async submitBid(dto: SubmitBidDto) {
    const [solver, intent] = await Promise.all([
      this.prisma.solver.findUnique({ where: { label: dto.solverLabel } }),
      this.prisma.intent.findUnique({ where: { intentId: dto.intentId } }),
    ]);
    if (!solver || !solver.active) {
      throw new BadRequestException("Solver not registered or inactive");
    }
    if (!intent || intent.state !== "AUCTION_OPEN") {
      throw new BadRequestException("Intent auction is not open");
    }
    if (BigInt(dto.promisedOutRaw) < BigInt(intent.minOutRaw)) {
      throw new BadRequestException("Bid does not beat intent benchmark minOutRaw");
    }

    const bid = await this.prisma.solverBid.create({
      data: {
        intentId: dto.intentId,
        solverId: solver.id,
        destChain: dto.destChain,
        promisedOutRaw: dto.promisedOutRaw,
        promisedOut7d: dto.promisedOut7d,
        validUntilMs: BigInt(dto.validUntilMs),
        signature: dto.signature,
      },
    });
    this.stream.emitBid(dto.intentId, bid);
    return bid;
  }

  stats() {
    return this.prisma.solver.findMany({ orderBy: { fillsWon: "desc" } });
  }
}

@ApiTags("solvers")
@Controller("v1/solvers")
export class SolversController {
  constructor(private readonly solvers: SolversService) {}

  @Post("register")
  register(@Body() dto: RegisterSolverDto) {
    return this.solvers.register(dto);
  }

  @Post("bids")
  bid(@Body() dto: SubmitBidDto) {
    return this.solvers.submitBid(dto);
  }

  @Get("stats")
  stats() {
    return this.solvers.stats();
  }
}

@Module({
  controllers: [SolversController],
  providers: [SolversService],
})
export class SolversModule {}
