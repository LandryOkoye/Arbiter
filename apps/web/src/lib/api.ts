export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").replace(/\/$/, "");
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:4000/v1/stream";
export const STELLAR_NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "mainnet"
    ? "Public Global Stellar Network ; September 2015"
    : "Test SDF Network ; September 2015";

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => res.statusText);
    throw new Error(`API ${res.status}: ${body}`);
  }
  return (await res.json()) as T;
}

export interface TreasurySummaryResponse {
  address: string;
  liquidUsdc7d: string;
  parkedYieldUsdc7d: string;
  escrowedUsdc7d: string;
  openEscrowsCount: number;
  yieldSource: string;
  vaultContractId?: string;
}

export interface UnsignedTxResponse {
  unsignedXdr: string;
  simulated: boolean;
  networkPassphrase?: string;
  error?: string;
}
