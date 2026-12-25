import { ArbiterStellarRpc, parseStellarAddress } from "@arbiter/sdk";

export interface StellarCursorState {
  lastLedger: number;
  closeTimeMs: number;
  protocolVersion: number;
}

/**
 * Protocol 30 Stellar watcher tracking CAP-88 millisecond ledger close times
 * and safely classifying CAP-84 `W...` muxed contract addresses in events.
 */
export class StellarWatcher {
  private readonly rpc: ArbiterStellarRpc;

  constructor(rpcUrl: string, allowHttp = false) {
    this.rpc = new ArbiterStellarRpc(rpcUrl, allowHttp);
  }

  async pollCursor(): Promise<StellarCursorState> {
    const latest = await this.rpc.getLatestLedger();
    return {
      lastLedger: latest.sequence,
      closeTimeMs: latest.closeTimeMs,
      protocolVersion: latest.protocolVersion,
    };
  }

  classifyEventAddress(addr: string) {
    return parseStellarAddress(addr);
  }
}
