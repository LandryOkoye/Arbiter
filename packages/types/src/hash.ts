import { keccak_256 } from "@noble/hashes/sha3";

export type HashInput = {
  owner: string;
  assetId: string;
  destChain: string;
  destRecipient: string; // canonical bytes32 EVM address, "0x" + 64 hex
  amountIn7d: string; // decimal string
  minOutRaw: string; // decimal string
  ttlSec: number;
  auctionDurationSec: number;
};

function toBytesBE(n: bigint, width: number): Uint8Array {
  const out = new Uint8Array(width);
  let v = n;
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function lengthPrefixed(str: string): Uint8Array {
  const bytes = new TextEncoder().encode(str);
  const out = new Uint8Array(1 + bytes.length);
  out[0] = bytes.length;
  out.set(bytes, 1);
  return out;
}

export function keccak256Hex(data: Uint8Array): string {
  const hash = keccak_256(data);
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Canonical intent-terms hash, mirroring Soroban `intent-escrow::compute_terms_hash`.
 * Encoding: length-prefixed UTF-8 owner, assetId, destChain, then 32-byte destRecipient,
 * then amountIn7d/minOutRaw as 16-byte two's-complement big-endian, then ttlSec and
 * auctionDurationSec as 8-byte big-endian, all hashed with keccak256.
 */
export function computeTermsHash(input: HashInput): string {
  const parts: Uint8Array[] = [
    lengthPrefixed(input.owner),
    lengthPrefixed(input.assetId),
    lengthPrefixed(input.destChain),
  ];
  const recipient = input.destRecipient.startsWith("0x")
    ? input.destRecipient.slice(2)
    : input.destRecipient;
  if (!/^[0-9a-fA-F]{64}$/.test(recipient)) {
    throw new Error("destRecipient must be exactly 64 hex characters (optional 0x prefix)");
  }
  const recipientBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    recipientBytes[i] = parseInt(recipient.slice(i * 2, i * 2 + 2), 16);
  }
  parts.push(recipientBytes);
  parts.push(toBytesBE(BigInt(input.amountIn7d), 16));
  parts.push(toBytesBE(BigInt(input.minOutRaw), 16));
  parts.push(toBytesBE(BigInt(input.ttlSec), 8));
  parts.push(toBytesBE(BigInt(input.auctionDurationSec), 8));

  const total = parts.reduce((a, b) => a + b.length, 0);
  const buf = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    buf.set(p, off);
    off += p.length;
  }
  return keccak256Hex(buf);
}
