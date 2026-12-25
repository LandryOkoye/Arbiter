import { createBaseSepoliaClient, readRouterParity, type EvmParityState } from "@arbiter/sdk";

/**
 * Watches Base Sepolia router parity state (pause flags, per-tx caps, rolling rate limits).
 */
export async function fetchEvmParitySnapshot(params: {
  rpcUrl: string;
  routerAddress: `0x${string}`;
  kind?: "dest" | "solver";
}): Promise<EvmParityState & { observedAtMs: number }> {
  const client = createBaseSepoliaClient(params.rpcUrl);
  const parity = await readRouterParity(client, params.routerAddress, params.kind ?? "dest");
  return { ...parity, observedAtMs: Date.now() };
}
