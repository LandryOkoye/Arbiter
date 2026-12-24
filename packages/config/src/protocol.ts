/**
 * Stellar Protocol 30 (CAP-84 / CAP-88) mainnet & guardrail limits.
 * Mirrors Soroban `arbiter-common` constants.
 */
export const PROTOCOL_30 = {
  protocolVersion: 30,
  minSorobanSdkVersion: "30.0.0",
  minStellarJsSdkVersion: "17.4.0",

  // Storage TTL (in ledgers; ~5s/ledger on Stellar mainnet)
  maxEntryTtlLedgers: 3_110_400, // ~180 days
  minPersistentTtlLedgers: 2_073_600, // ~120 days
  minInstanceTtlLedgers: 2_073_600, // ~120 days
  minTemporaryTtlLedgers: 17_280, // ~1 day

  // Per-transaction resource & size caps
  maxCpuInstructions: 400_000_000,
  maxMemoryBytes: 40 * 1024 * 1024, // 40 MiB
  maxFootprintEntries: 400,
  maxDiskReadWriteEntries: 200,
  maxKeyBytes: 250,
  maxEntryBytes: 64 * 1024, // 64 KiB
  maxWasmBytes: 128 * 1024, // 128 KiB
} as const;

export const CANONICAL_DECIMALS = {
  stellarSac: 7,
  evmStable: 6,
  evmRwaDefault: 18,
} as const;
