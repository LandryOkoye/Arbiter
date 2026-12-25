import { PROTOCOL_30 } from "@arbiter/config";

export interface TrackedTtlKey {
  contractName: string;
  contractId: string;
  keyLabel: string;
  storageType: "instance" | "persistent";
  liveUntilLedger: number;
}

export interface TtlBumpCandidate extends TrackedTtlKey {
  remainingLedgers: number;
  recommendedExtendTo: number;
}

/**
 * Protocol 30 Soroban TTL Keeper selector.
 * Identifies instance & persistent entries whose remaining TTL drops to or below
 * `minPersistentTtlLedgers` (~120 days / 2,073,600 ledgers) so they can be extended
 * up to `maxEntryTtlLedgers` (~180 days / 3,110,400 ledgers) before archival.
 */
export function findTtlBumpCandidates(
  entries: TrackedTtlKey[],
  currentLedger: number,
  thresholdLedgers: number = PROTOCOL_30.minPersistentTtlLedgers,
): TtlBumpCandidate[] {
  const candidates: TtlBumpCandidate[] = [];
  for (const e of entries) {
    const remainingLedgers = e.liveUntilLedger - currentLedger;
    if (remainingLedgers <= thresholdLedgers) {
      candidates.push({
        ...e,
        remainingLedgers,
        recommendedExtendTo: PROTOCOL_30.maxEntryTtlLedgers,
      });
    }
  }
  return candidates.sort((a, b) => a.remainingLedgers - b.remainingLedgers);
}
