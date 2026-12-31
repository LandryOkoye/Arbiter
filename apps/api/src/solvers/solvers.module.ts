import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Module,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString } from "class-validator";
import { Keypair } from "@stellar/stellar-sdk";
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
    const configured = [process.env.ADMIN_ADDRESSES, process.env.ADMIN_ADDRESS]
      .flatMap((value) => (value ?? "").split(","))
      .map((value) => value.trim())
      .filter(Boolean);
    const secret = process.env.ADMIN_STELLAR_SECRET;
    if (secret) {
      try {
        configured.push(Keypair.fromSecret(secret).publicKey());
      } catch {
        // An unreadable admin secret grants no admin privilege.
      }
    }
    return configured;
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
