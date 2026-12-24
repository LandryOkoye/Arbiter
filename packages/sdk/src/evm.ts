import { ArbiterDestRouterAbi, SolverSettlementRouterAbi } from "@arbiter/contracts-bindings";
import { createPublicClient, http, type PublicClient, type Transport } from "viem";
import { baseSepolia } from "viem/chains";

export interface EvmParityState {
  paused: boolean;
  perTxCap7d: bigint;
  rollingWindowCap7d: bigint;
  rollingWindowSec: bigint;
}

export type BaseSepoliaPublicClient = PublicClient<Transport, typeof baseSepolia>;

export function createBaseSepoliaClient(rpcUrl = "https://sepolia.base.org"): BaseSepoliaPublicClient {
  return createPublicClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
  });
}

export async function readRouterParity(
  client: Pick<BaseSepoliaPublicClient, "readContract">,
  routerAddress: `0x${string}`,
  kind: "dest" | "solver" = "dest",
): Promise<EvmParityState> {
  const abi = kind === "dest" ? ArbiterDestRouterAbi : SolverSettlementRouterAbi;
  const result = await client.readContract({
    address: routerAddress,
    abi,
    functionName: "parity",
  });
  const [paused, perTxCap7d, rollingWindowCap7d, rollingWindowSec] = result as readonly [
    boolean,
    bigint,
    bigint,
    bigint,
  ];
  return { paused, perTxCap7d, rollingWindowCap7d, rollingWindowSec };
}
