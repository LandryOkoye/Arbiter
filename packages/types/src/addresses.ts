/**
 * Stellar strkey prefixes supported under Protocol 30 (including CAP-84 muxed contracts).
 */
export type ClassicAccountAddress = `G${string}`;
export type MuxedAccountAddress = `M${string}`;
export type ContractAddress = `C${string}`;
export type MuxedContractAddress = `W${string}`;

export type StellarAddress =
  | ClassicAccountAddress
  | MuxedAccountAddress
  | ContractAddress
  | MuxedContractAddress;

export type EvmAddress = `0x${string}`;

export type StrKeyKind = "account" | "muxed_account" | "contract" | "muxed_contract";

export function classifyStellarAddress(addr: string): StrKeyKind | null {
  if (/^G[A-Z2-7]{55}$/.test(addr)) return "account";
  if (/^M[A-Z2-7]{68}$/.test(addr)) return "muxed_account";
  if (/^C[A-Z2-7]{55}$/.test(addr)) return "contract";
  // CAP-84 muxed contract strkey (32-byte contract ID + 8-byte mux ID + version/CRC)
  if (/^W[A-Z2-7]{68}$/.test(addr)) return "muxed_contract";
  return null;
}

export function isValidStellarAddress(addr: string): addr is StellarAddress {
  return classifyStellarAddress(addr) !== null;
}

export function isValidEvmAddress(addr: string): addr is EvmAddress {
  return /^0x[a-fA-F0-9]{40}$/.test(addr);
}

/**
 * Canonical left-zero-padded bytes32 representation of an EVM address,
 * matching Soroban intent/receipt fields and EVM FillProof fields.
 */
export function evmAddressToBytes32(addr: string): `0x${string}` {
  if (!isValidEvmAddress(addr)) {
    throw new Error(`Invalid EVM address: ${addr}`);
  }
  return `0x${addr.slice(2).toLowerCase().padStart(64, "0")}`;
}

export function bytes32ToEvmAddress(value: string): EvmAddress | null {
  if (!/^0x0{24}[0-9a-fA-F]{40}$/.test(value)) return null;
  return `0x${value.slice(26)}` as EvmAddress;
}
