import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Module,
  Param,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { PrismaService } from "../prisma/prisma.module";
import { SagaStreamGateway } from "../realtime/realtime.module";
import { AuthModule } from "../auth/auth.module";
import { AuthService } from "../auth/auth.module";

class RegisterSolverDto {
  @ApiProperty() @IsString() ownerAddress!: string;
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
    private readonly auth: AuthService,
  ) {}

  private async authenticatedCaller(accessToken?: string): Promise<string> {
    if (!accessToken) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const caller = await this.auth.verifyToken(accessToken);
    return caller.address;
  }

  private adminAddresses(): string[] {
    return (process.env.ADMIN_ADDRESSES ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
  }

  private assertAdmin(address: string) {
    if (!this.adminAddresses().includes(address)) {
      throw new ForbiddenException("Solver registration requires an admin address");
    }
  }

  async register(accessToken: string | undefined, dto: RegisterSolverDto) {
    const caller = await this.authenticatedCaller(accessToken);
    this.assertAdmin(caller);
    const [existingLabel, existingOwner] = await Promise.all([
      this.prisma.solver.findUnique({ where: { label: dto.label } }),
      this.prisma.solver.findUnique({ where: { ownerAddress: dto.ownerAddress } }),
    ]);
    if (existingLabel && existingLabel.ownerAddress !== dto.ownerAddress) {
      throw new BadRequestException("Solver label is already assigned to another owner");
    }
    if (existingOwner && existingOwner.label !== dto.label) {
      throw new BadRequestException("Solver owner is already registered under another label");
    }
    return this.prisma.solver.upsert({
      where: { label: dto.label },
      update: {
        ownerAddress: dto.ownerAddress,
        payoutAddr: dto.payoutAddr,
        evmAddr: dto.evmAddr,
        active: true,
      },
      create: {
        label: dto.label,
        ownerAddress: dto.ownerAddress,
        payoutAddr: dto.payoutAddr,
        evmAddr: dto.evmAddr,
      },
    });
  }

  async submitBid(accessToken: string | undefined, dto: SubmitBidDto) {
    const caller = await this.authenticatedCaller(accessToken);
    const [solver, intent] = await Promise.all([
      this.prisma.solver.findUnique({ where: { label: dto.solverLabel } }),
      this.prisma.intent.findUnique({ where: { intentId: dto.intentId } }),
    ]);
    if (!solver || !solver.active) {
      throw new BadRequestException("Solver not registered or inactive");
    }
    if (solver.ownerAddress !== caller) {
      throw new UnauthorizedException("Bid must be submitted by the registered solver address");
    }
    if (!intent || intent.state !== "AUCTION_OPEN") {
      throw new BadRequestException("Intent auction is not open");
    }
    if (BigInt(dto.promisedOutRaw) < BigInt(intent.minOutRaw)) {
      throw new BadRequestException("Bid does not beat intent benchmark minOutRaw");
    }
    if (BigInt(dto.validUntilMs) <= BigInt(Date.now())) {
      throw new BadRequestException("Bid validUntilMs must be in the future");
    }

    const bid = await this.prisma.$transaction(async (tx) => {
      const created = await tx.solverBid.create({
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
      if (tx.railJob?.upsert) {
        await tx.railJob.upsert({
          where: { idempotencyKey: `${dto.intentId}:close_auction` },
          update: {
            status: "PENDING",
            lastError: null,
            runAfter: new Date(),
            payload: { intentId: dto.intentId, trigger: "bid", bidId: created.id },
          },
          create: {
            idempotencyKey: `${dto.intentId}:close_auction`,
            intentId: dto.intentId,
            step: "CLOSE_AUCTION",
            payload: { intentId: dto.intentId, trigger: "bid", bidId: created.id },
          },
        });
      }
      return created;
    });
    this.stream.emitBid(dto.intentId, bid);
    return bid;
  }

  async closeAuction(accessToken: string | undefined, intentId: string) {
    const caller = await this.authenticatedCaller(accessToken);
    const intent = await this.prisma.intent.findUnique({ where: { intentId } });
    if (!intent) {
      throw new BadRequestException("Intent not found");
    }
    const isAdmin = this.adminAddresses().includes(caller);
    if (!isAdmin && intent.ownerAddress !== caller) {
      throw new ForbiddenException("Only an admin or the intent owner can close the auction");
    }
    if (intent.state !== "AUCTION_OPEN") {
      throw new BadRequestException(`Intent auction is not open (state=${intent.state})`);
    }
    return this.prisma.railJob.upsert({
      where: { idempotencyKey: `${intentId}:close_auction` },
      update: {
        status: "PENDING",
        lastError: null,
        runAfter: new Date(),
        payload: { intentId, trigger: "manual", requestedBy: caller },
      },
      create: {
        idempotencyKey: `${intentId}:close_auction`,
        intentId,
        step: "CLOSE_AUCTION",
        payload: { intentId, trigger: "manual", requestedBy: caller },
      },
    });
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
  register(@Body() dto: RegisterSolverDto, @Headers("authorization") accessToken?: string) {
    return this.solvers.register(accessToken, dto);
  }

  @Post("bids")
  bid(@Body() dto: SubmitBidDto, @Headers("authorization") accessToken?: string) {
    return this.solvers.submitBid(accessToken, dto);
  }

  @Post("intents/:id/close-auction")
  closeAuction(@Param("id") id: string, @Headers("authorization") accessToken?: string) {
    return this.solvers.closeAuction(accessToken, id);
  }

  @Get("stats")
  stats() {
    return this.solvers.stats();
  }
}

@Module({
  imports: [AuthModule],
  controllers: [SolversController],
  providers: [SolversService],
})
export class SolversModule {}
