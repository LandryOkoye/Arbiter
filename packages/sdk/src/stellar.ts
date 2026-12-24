import { rpc } from "@stellar/stellar-sdk";

export interface LatestLedgerInfo {
  sequence: number;
  protocolVersion: number;
  /** CAP-88 millisecond close time normalized from ledger header metadata. */
  closeTimeMs: number;
}

/**
 * Thin Protocol 30 Soroban RPC client wrapper using `@stellar/stellar-sdk` >= 17.5.0.
 */
export class ArbiterStellarRpc {
  public readonly server: rpc.Server;

  constructor(
    public readonly rpcUrl: string,
    allowHttp = false,
  ) {
    this.server = new rpc.Server(rpcUrl, { allowHttp });
  }

  async getLatestLedger(): Promise<LatestLedgerInfo> {
    const res = await this.server.getLatestLedger();
    // Protocol 30 CAP-88 supports millisecond close times; fall back gracefully if seconds provided.
    const raw = res as unknown as {
      sequence: number;
      protocolVersion: number;
      closeTimeMs?: number | string;
      closeTime?: number | string;
    };
    const closeTimeMs = raw.closeTimeMs
      ? Number(raw.closeTimeMs)
      : raw.closeTime
        ? Number(raw.closeTime) * 1000
        : Date.now();
    return {
      sequence: raw.sequence,
      protocolVersion: raw.protocolVersion,
      closeTimeMs,
    };
  }
}
