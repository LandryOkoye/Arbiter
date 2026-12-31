import { Keypair } from "@stellar/stellar-sdk";
import { getAssetConfig, type AssetConfig } from "@arbiter/config";
import type { NavSnapshot, SignedNavSnapshot } from "@arbiter/types";

const NAV_MAGIC = Buffer.from("ARBN", "ascii");

export function getNavOracleKeypair(): Keypair {
  const secret = process.env.NAV_ORACLE_SECRET?.trim();
  if (!secret) {
    throw new Error("NAV_ORACLE_SECRET is required");
  }
  try {
    return Keypair.fromSecret(secret);
  } catch {
    throw new Error("NAV_ORACLE_SECRET is not a valid Stellar secret seed");
  }
}

export function assertNavOracleConfigured(): void {
  getNavOracleKeypair();
}

export function getNavOraclePublicKey(): string {
  return getNavOracleKeypair().publicKey();
}

export function getNavOraclePublicKeyHex(): string {
  return Buffer.from(getNavOracleKeypair().rawPublicKey()).toString("hex");
}

function encodeBigIntBE(value: bigint, width: number): Buffer {
  if (value < 0n) throw new RangeError("NAV snapshot values must be non-negative");
  const limit = 1n << BigInt(width * 8);
  if (value >= limit) throw new RangeError("NAV snapshot value overflows field");
  const out = Buffer.alloc(width);
  let v = value;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export function encodeNavSnapshotPayload(
  snapshot: Pick<
    NavSnapshot,
    "assetId" | "referencePrice7d" | "spotPrice7d" | "pegDriftBps" | "observedAtMs"
  >,
): Buffer {
  const asset = Buffer.from(snapshot.assetId, "utf8");
  if (asset.length === 0 || asset.length > 64) {
    throw new RangeError("NAV snapshot assetId must be 1..64 UTF-8 bytes");
  }
  const reference = BigInt(snapshot.referencePrice7d);
  const spot = BigInt(snapshot.spotPrice7d);
  if (reference <= 0n || spot <= 0n) {
    throw new RangeError("NAV snapshot prices must be positive");
  }
  if (!Number.isInteger(snapshot.pegDriftBps) || snapshot.pegDriftBps < 0 || snapshot.pegDriftBps > 0xffffffff) {
    throw new RangeError("NAV snapshot pegDriftBps must be a u32");
  }
  const observedAtSec = Math.floor(snapshot.observedAtMs / 1000);
  if (!Number.isSafeInteger(observedAtSec) || observedAtSec < 0) {
    throw new RangeError("NAV snapshot observedAtMs is invalid");
  }
  return Buffer.concat([
    NAV_MAGIC,
    Buffer.from([asset.length]),
    asset,
    encodeBigIntBE(reference, 16),
    encodeBigIntBE(spot, 16),
    encodeBigIntBE(BigInt(snapshot.pegDriftBps), 4),
    encodeBigIntBE(BigInt(observedAtSec), 8),
  ]);
}

function encodeSignature(signature: Uint8Array): string {
  return `0x${Buffer.from(signature).toString("hex")}`;
}

export function decodeSignature(signature: string): Buffer | null {
  const trimmed = signature.trim();
  if (/^0x[0-9a-fA-F]{128}$/.test(trimmed)) return Buffer.from(trimmed.slice(2), "hex");
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) return Buffer.from(trimmed, "hex");
  try {
    const b64 = Buffer.from(trimmed, "base64");
    if (b64.length === 64 && /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return b64;
  } catch {
    // fall through
  }
  return null;
}

export function signNavSnapshot(
  snapshot: NavSnapshot,
  signer: Keypair = getNavOracleKeypair(),
): SignedNavSnapshot {
  const payload = encodeNavSnapshotPayload(snapshot);
  const signature = encodeSignature(signer.sign(payload));
  return {
    ...snapshot,
    signature,
    oraclePublicKey: signer.publicKey(),
    oraclePublicKeyHex: Buffer.from(signer.rawPublicKey()).toString("hex"),
  };
}

export function createSignedNavSnapshot(
  assetOrId: AssetConfig | string,
  opts: { nowMs?: number } = {},
): SignedNavSnapshot {
  const asset = typeof assetOrId === "string" ? getAssetConfig(assetOrId) : assetOrId;
  if (!asset) throw new RangeError("Unsupported asset for NAV snapshot");
  const observedAtMs = opts.nowMs ?? Date.now();
  return signNavSnapshot({
    assetId: asset.assetId,
    referencePrice7d: asset.referencePrice7d.toString(),
    spotPrice7d: asset.referencePrice7d.toString(),
    pegDriftBps: 0,
    observedAtMs,
    source: "arbiter-nav-oracle",
  });
}

export function verifySignedNavSnapshot(
  signed: SignedNavSnapshot,
  opts: {
    expectedOraclePublicKey?: string;
    expectedOraclePublicKeyHex?: string;
    nowMs?: number;
    maxAgeMs?: number;
  } = {},
): boolean {
  let payload: Buffer;
  try {
    payload = encodeNavSnapshotPayload(signed);
  } catch {
    return false;
  }
  const signature = decodeSignature(signed.signature);
  if (!signature) return false;

  let signer: Keypair;
  try {
    signer = Keypair.fromPublicKey(signed.oraclePublicKey);
  } catch {
    return false;
  }
  if (opts.expectedOraclePublicKey && signed.oraclePublicKey !== opts.expectedOraclePublicKey) {
    return false;
  }
  if (opts.expectedOraclePublicKeyHex) {
    const rawHex = Buffer.from(signer.rawPublicKey()).toString("hex");
    if (signed.oraclePublicKeyHex.toLowerCase() !== opts.expectedOraclePublicKeyHex.toLowerCase()) {
      return false;
    }
    if (rawHex !== opts.expectedOraclePublicKeyHex.toLowerCase()) return false;
  }
  try {
    if (!signer.verify(payload, signature)) return false;
  } catch {
    return false;
  }
  if (opts.maxAgeMs !== undefined) {
    const nowMs = opts.nowMs ?? Date.now();
    if (!Number.isFinite(signed.observedAtMs) || signed.observedAtMs > nowMs) return false;
    if (nowMs - signed.observedAtMs > opts.maxAgeMs) return false;
  }
  return true;
}
