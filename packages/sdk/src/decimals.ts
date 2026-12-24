export interface NormResult {
  amount: bigint;
  /** Remainder left behind when rounding down (in source decimals). */
  dust: bigint;
}

export const SCALE_6_TO_7 = 10n;
export const SCALE_7_TO_18 = 100_000_000_000n; // 10^11

/**
 * Exact TypeScript bigint mirror of Soroban `arbiter-common::decimals`
 * and Solidity `DecimalNorm.sol`.
 */
export function normalize7To6(amount7d: bigint): NormResult {
  if (amount7d < 0n) throw new RangeError("amount7d must be non-negative");
  return {
    amount: amount7d / SCALE_6_TO_7,
    dust: amount7d % SCALE_6_TO_7,
  };
}

export function normalize6To7(amount6d: bigint): NormResult {
  if (amount6d < 0n) throw new RangeError("amount6d must be non-negative");
  return { amount: amount6d * SCALE_6_TO_7, dust: 0n };
}

export function normalize7To18(amount7d: bigint): NormResult {
  if (amount7d < 0n) throw new RangeError("amount7d must be non-negative");
  return { amount: amount7d * SCALE_7_TO_18, dust: 0n };
}

export function normalize18To7(amount18d: bigint): NormResult {
  if (amount18d < 0n) throw new RangeError("amount18d must be non-negative");
  return {
    amount: amount18d / SCALE_7_TO_18,
    dust: amount18d % SCALE_7_TO_18,
  };
}

export function normalizeDecimals(amount: bigint, fromDec: number, toDec: number): NormResult {
  if (amount < 0n) throw new RangeError("amount must be non-negative");
  if (fromDec === toDec) return { amount, dust: 0n };
  if (toDec > fromDec) {
    const factor = 10n ** BigInt(toDec - fromDec);
    return { amount: amount * factor, dust: 0n };
  }
  const divisor = 10n ** BigInt(fromDec - toDec);
  return { amount: amount / divisor, dust: amount % divisor };
}

export function formatUnits(amount: bigint, decimals: number, maxFractionDigits = 4): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  if (decimals === 0 || maxFractionDigits === 0) {
    return `${neg ? "-" : ""}${whole.toString()}`;
  }
  const fracStr = frac.toString().padStart(decimals, "0").slice(0, maxFractionDigits).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole.toString()}${fracStr ? `.${fracStr}` : ""}`;
}

export function parseUnits(input: string, decimals: number): bigint {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new RangeError(`Invalid decimal amount: "${input}"`);
  }
  const [whole = "0", frac = ""] = trimmed.split(".");
  if (frac.length > decimals) {
    throw new RangeError(`Too many decimal places for ${decimals}-decimal asset: "${input}"`);
  }
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0"));
}
