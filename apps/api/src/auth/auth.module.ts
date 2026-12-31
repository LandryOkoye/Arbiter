import {
  BadRequestException,
  Body,
  Controller,
  Injectable,
  Module,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiProperty, ApiTags } from "@nestjs/swagger";
import { Keypair } from "@stellar/stellar-sdk";
import { IsString, MinLength } from "class-validator";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.module";

const STELLAR_STRKEY_RE = /^(G[A-Z2-7]{55}|C[A-Z2-7]{55}|[MW][A-Z2-7]{68})$/;

function buildChallengeMessage(address: string, nonce: string): string {
  return `Arbiter Sign-In\nAddress: ${address}\nNonce: ${nonce}`;
}

function decodeSignature(sig: string): Buffer {
  const cleaned = sig.trim().replace(/^0x/, "");
  if (/^[0-9a-fA-F]{128}$/.test(cleaned)) {
    return Buffer.from(cleaned, "hex");
  }
  const b64 = Buffer.from(sig.trim(), "base64");
  if (b64.length === 64) {
    return b64;
  }
  throw new BadRequestException("Signature must be a 64-byte Ed25519 signature (hex or base64)");
}

/**
 * Verifies a Stellar classic `G...` Ed25519 signature against either:
 *  - Raw UTF-8 challenge message bytes, OR
 *  - SEP-53 digest (`SHA-256("Stellar Signed Message:\n" + message)`) used by Freighter `signMessage`.
 */
export function verifyStellarMessageSignature(
  address: string,
  message: string,
  signature: string,
): boolean {
  if (!address.startsWith("G")) {
    throw new BadRequestException(
      "Only classic G... Ed25519 signatures are supported on /v1/auth/verify right now",
    );
  }
  const sigBuf = decodeSignature(signature);
  const kp = Keypair.fromPublicKey(address);

  const rawMsg = Buffer.from(message, "utf8");
  if (kp.verify(rawMsg, sigBuf)) return true;

  // SEP-53 prefix digest (Freighter signMessage)
  const sep53 = createHash("sha256")
    .update(Buffer.concat([Buffer.from("Stellar Signed Message:\n", "utf8"), rawMsg]))
    .digest();
  return kp.verify(sep53, sigBuf);
}

function signJwt(payload: Record<string, unknown>, secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

class ChallengeDto {
  @ApiProperty({ example: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF" })
  @IsString()
  address!: string;
}

class VerifyDto {
  @ApiProperty()
  @IsString()
  address!: string;

  @ApiProperty({ description: "64-byte Ed25519 signature (hex or base64)" })
  @IsString()
  @MinLength(64)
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
      message: buildChallengeMessage(address, nonce),
      expiresInSec: 300,
    };
  }

  async verifySignature(dto: VerifyDto) {
    const user = await this.prisma.user.findUnique({ where: { address: dto.address } });
    if (!user || !user.nonce) {
      throw new BadRequestException("No active challenge for address");
    }

    const message = buildChallengeMessage(dto.address, user.nonce);
    const valid = verifyStellarMessageSignature(dto.address, message, dto.signature);
    if (!valid) {
      throw new UnauthorizedException("Invalid Ed25519 / SEP-53 signature for challenge");
    }

    await this.prisma.user.update({ where: { id: user.id }, data: { nonce: null } });

    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 16) {
      throw new Error("JWT_SECRET must be set (>= 16 chars) in environment");
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const token = signJwt(
      { sub: user.id, address: user.address, iat: nowSec, exp: nowSec + 86_400 },
      secret,
    );

    return {
      authenticated: true,
      userId: user.id,
      address: user.address,
      accessToken: token,
      expiresInSec: 86_400,
    };
  }

  async verifyToken(token: string): Promise<{ address: string }> {
    if (!token) {
      throw new UnauthorizedException("Missing authorization token");
    }
    const parts = token.trim().split(/\s+/);
    let raw = parts[0];
    if (parts.length === 2 && parts[0].toLowerCase() === "bearer") {
      raw = parts[1];
    }
    const jwtParts = raw.split(".");
    if (jwtParts.length !== 3) {
      throw new UnauthorizedException("Invalid token");
    }
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 16) {
      throw new Error("JWT_SECRET must be set (>= 16 chars) in environment");
    }
    const signature = createHmac("sha256", secret)
      .update(`${jwtParts[0]}.${jwtParts[1]}`)
      .digest("base64url");
    if (signature !== jwtParts[2]) {
      throw new UnauthorizedException("Invalid token signature");
    }
    let payload: { address?: string; exp?: number };
    try {
      payload = JSON.parse(Buffer.from(jwtParts[1], "base64").toString("utf8"));
    } catch {
      throw new UnauthorizedException("Invalid token payload");
    }
    if (payload.exp && Math.floor(Date.now() / 1000) >= payload.exp) {
      throw new UnauthorizedException("Token expired");
    }
    if (!payload.address) {
      throw new UnauthorizedException("Invalid token subject");
    }
    return { address: payload.address };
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
  exports: [AuthService],
})
export class AuthModule {}
