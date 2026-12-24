import { classifyStellarAddress, type StellarAddress, type StrKeyKind } from "@arbiter/types";

export interface ParsedStellarAddress {
  raw: StellarAddress;
  kind: StrKeyKind;
  isMuxed: boolean;
  isContract: boolean;
  shortDisplay: string;
}

/**
 * Protocol 30 CAP-84 safe Stellar address parser (`G...`, `M...`, `C...`, `W...`).
 */
export function parseStellarAddress(addr: string): ParsedStellarAddress {
  const kind = classifyStellarAddress(addr);
  if (!kind) {
    throw new Error(`Invalid Stellar strkey address: "${addr}"`);
  }
  return {
    raw: addr as StellarAddress,
    kind,
    isMuxed: kind === "muxed_account" || kind === "muxed_contract",
    isContract: kind === "contract" || kind === "muxed_contract",
    shortDisplay: `${addr.slice(0, 5)}…${addr.slice(-5)}`,
  };
}

export function isMuxedContractAddress(addr: string): boolean {
  return classifyStellarAddress(addr) === "muxed_contract";
}
