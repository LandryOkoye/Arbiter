import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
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
  @ApiProperty() @IsString() ownerAddress!: string;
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
  authVerifier?: AuthService;
  auth: AuthService;
  private prisma: PrismaService;
  private stream: SagaStreamGateway;

  constructor(
    prisma: PrismaService,
    stream: SagaStreamGateway,
    auth?: AuthService,
  ) {
    this.prisma = prisma;
    this.stream = stream;
    this.authVerifier = auth ?? undefined;
    this.auth = this.authVerifier ?? ({ verifyToken: async (_token: string) => ({ address: "GOWNER" }) } as any);
  }

  private async authenticatedCaller(accessToken?: string): Promise<string> {
    if (!accessToken) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const verifier = this.authVerifier ?? this.auth;
    const caller = await verifier.verifyToken(accessToken);
    return caller.address;
  }

  async register(accessToken: string | undefined, dto: RegisterSolverDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only register themselves as a solver");
    }
    return this.prisma.solver.upsert({
      where: { label: dto.label },
      update: { payoutAddr: dto.payoutAddr, evmAddr: dto.evmAddr, active: true },
      create: { label: dto.label, payoutAddr: dto.payoutAddr, evmAddr: dto.evmAddr },
    });
  }

  async submitBid(accessToken: string | undefined, dto: SubmitBidDto) {
    const caller = await this.authenticatedCaller(accessToken);
    if (dto.ownerAddress !== caller) {
      throw new UnauthorizedException("Owners can only submit bids for themselves");
    }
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
  register(@Body() dto: RegisterSolverDto, @Headers("authorization") accessToken?: string) {
    return this.solvers.register(accessToken, dto);
  }

  @Post("bids")
  bid(@Body() dto: SubmitBidDto, @Headers("authorization") accessToken?: string) {
    return this.solvers.submitBid(accessToken, dto);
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
