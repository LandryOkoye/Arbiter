import { Contract, Keypair, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";

export interface RawSorobanEvent {
  ledger: number;
  txHash: string;
  contractId: string;
  type: string;
  topicCount: number;
  ledgerClosedAt: string;
}

/**
 * Fetches live Protocol 30 contract events from Soroban RPC starting after `startLedger`.
 */
export async function fetchSorobanEvents(params: {
  rpcUrl: string;
  contractIds: string[];
  startLedger: number;
  limit?: number;
}): Promise<{ latestLedger: number; events: RawSorobanEvent[] }> {
  const ids = params.contractIds.filter(Boolean);
  if (ids.length === 0) {
    return { latestLedger: params.startLedger, events: [] };
  }

  const server = new rpc.Server(params.rpcUrl, { allowHttp: params.rpcUrl.startsWith("http://") });
  const res = await server.getEvents({
    startLedger: params.startLedger,
    filters: [{ type: "contract", contractIds: ids }],
    limit: params.limit ?? 50,
  });

  const events: RawSorobanEvent[] = (res.events ?? []).map((ev) => ({
    ledger: ev.ledger,
    txHash: ev.txHash,
    contractId: ev.contractId?.contractId() ?? "",
    type: ev.type,
    topicCount: ev.topic.length,
    ledgerClosedAt: ev.ledgerClosedAt,
  }));

  return { latestLedger: res.latestLedger, events };
}

/**
 * Submits a real Soroban `bump_instance` or `bump_*_ttl` transaction using the keeper keypair.
 */
export async function submitSorobanTtlBump(params: {
  rpcUrl: string;
  networkPassphrase: string;
  keeperSecret: string;
  contractId: string;
  method: "bump_instance" | "bump_intent_ttl" | "bump_balance_ttl" | "bump_policy_ttl" | "bump_record_ttl";
  args?: xdr.ScVal[];
}): Promise<string> {
  const server = new rpc.Server(params.rpcUrl, { allowHttp: params.rpcUrl.startsWith("http://") });
  const signer = Keypair.fromSecret(params.keeperSecret);
  const account = await server.getAccount(signer.publicKey());

  const tx = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: params.networkPassphrase,
  })
    .addOperation(new Contract(params.contractId).call(params.method, ...(params.args ?? [])))
    .setTimeout(120)
    .build();

  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  return sent.hash;
}
