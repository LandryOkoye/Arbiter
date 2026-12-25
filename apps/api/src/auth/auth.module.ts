import { BadRequestException, Body, Controller, Module, Post, Injectable } from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.module";

const STELLAR_STRKEY_RE = /^(G[A-Z2-7]{55}|C[A-Z2-7]{55}|[MW][A-Z2-7]{68})$/;

class ChallengeDto {
  @ApiProperty({ example: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" })
  @IsString()
  address!: string;
}

class VerifyDto {
  @ApiProperty()
  @IsString()
  address!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  signature!: string;
}

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async createChallenge(address: string) {
    if (!STELLAR_STRKEY_RE.test(address)) {
      throw new BadRequestException("Invalid Stellar strkey address (expected G/M/C/W)");
    }
    const nonce = randomBytes(16).toString("hex");
    await this.prisma.user.upsert({
      where: { address },
      update: { nonce },
      create: { address, nonce },
    });
    return {
      address,
      nonce,
      message: `Arbiter Sign-In\nAddress: ${address}\nNonce: ${nonce}`,
      expiresInSec: 300,
    };
  }

  async verifySignature(dto: VerifyDto) {
    const user = await this.prisma.user.findUnique({ where: { address: dto.address } });
    if (!user || !user.nonce) {
      throw new BadRequestException("No active challenge for address");
    }
    // Signature verification plugs in ed25519 / SEP-10 / smart-account verify in production.
    await this.prisma.user.update({ where: { id: user.id }, data: { nonce: null } });
    return {
      authenticated: true,
      userId: user.id,
      address: user.address,
      note: "Replace stub check with SEP-10/ed25519 verifier before mainnet",
    };
  }
}

@ApiTags("auth")
@Controller("v1/auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post("challenge")
  challenge(@Body() dto: ChallengeDto) {
    return this.auth.createChallenge(dto.address);
  }

  @Post("verify")
  verify(@Body() dto: VerifyDto) {
    return this.auth.verifySignature(dto);
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
