import { CCTP_STELLAR } from "@arbiter/config";
import { normalize7To6, preflightClassicAccount } from "@arbiter/sdk";

export interface IrisAttestationResult {
  status: "pending" | "complete";
  attestation: string | null;
}

export interface IrisV2MessageResult {
  status: "pending" | "complete";
  message: string | null;
  attestation: string | null;
}

/**
 * Polls Circle Iris attestation API (V1) for a CCTP burn message hash.
 */
export async function pollCircleIrisAttestation(params: {
  irisApiUrl: string;
  messageHash: string;
  fetchImpl?: typeof fetch;
}): Promise<IrisAttestationResult> {
  const doFetch = params.fetchImpl ?? fetch;
  const url = `${params.irisApiUrl.replace(/\/$/, "")}/attestations/${params.messageHash}`;
  const res = await doFetch(url);
  if (res.status === 404) {
    return { status: "pending", attestation: null };
  }
  if (!res.ok) {
    throw new Error(`Circle Iris API failed (${res.status}) for ${params.messageHash}`);
  }
  const data = (await res.json()) as { status?: string; attestation?: string };
  if (data.status === "complete" && data.attestation) {
    return { status: "complete", attestation: data.attestation };
  }
  return { status: "pending", attestation: null };
}

/**
 * Polls Circle Iris V2 messages endpoint by source domain & burn transaction hash
 * (Stellar CCTP V2 domain 27 -> Base Sepolia domain 6).
 */
export async function pollCircleIrisV2Message(params: {
  irisApiUrl: string;
  sourceDomain: number;
  txHash: string;
  fetchImpl?: typeof fetch;
}): Promise<IrisV2MessageResult> {
  const doFetch = params.fetchImpl ?? fetch;
  const url = `${params.irisApiUrl.replace(/\/$/, "")}/v2/messages/${params.sourceDomain}?transactionHash=${encodeURIComponent(params.txHash)}`;
  const res = await doFetch(url);
  if (res.status === 404) {
    return { status: "pending", message: null, attestation: null };
  }
  if (!res.ok) {
    throw new Error(`Circle Iris V2 API failed (${res.status}) for tx ${params.txHash}`);
  }
  const data = (await res.json()) as {
    messages?: Array<{ status?: string; message?: string; attestation?: string }>;
  };
  const msg = data.messages?.[0];
  if (
    msg?.status === "complete" &&
    msg.message &&
    msg.attestation &&
    msg.attestation !== "PENDING"
  ) {
    return {
      status: "complete",
      message: msg.message,
      attestation: msg.attestation,
    };
  }
  return { status: "pending", message: null, attestation: null };
}

export interface DirectRoutePlan {
  cctpDomain: number;
  amountIn6d: string;
  dust7d: string;
  requiresRecipientPreflight: boolean;
  steps: string[];
}

/**
 * Builds an auditable Gear B execution plan (Circle CCTP domain 27 -> Iris -> Base Sepolia swap -> Axelar GMP proof).
 */
export function buildGearBPlan(amountIn7d: bigint, recipientAddr: string): DirectRoutePlan {
  const norm = normalize7To6(amountIn7d);
  return {
    cctpDomain: CCTP_STELLAR.domain,
    amountIn6d: norm.amount.toString(),
    dust7d: norm.dust.toString(),
    requiresRecipientPreflight: recipientAddr.startsWith("G"),
    steps: [
      "BURN_USDC_STELLAR_CCTP_DOMAIN_27",
      "WAIT_CIRCLE_IRIS_ATTESTATION",
      "MINT_USDC_BASE_SEPOLIA",
      "EXECUTE_DEST_ROUTER_SWAP_AND_PROVE",
      "RELAY_AXELAR_GMP_FILL_PROOF_TO_SOROBAN",
    ],
  };
}

export async function ensureClassicRecipientReady(
  horizonUrl: string,
  address: string,
  fetchImpl?: typeof fetch,
) {
  return preflightClassicAccount({ horizonUrl, address, fetchImpl });
}

export function shouldTriggerTimeoutRefund(deadlineMs: number, nowMs = Date.now()): boolean {
  return nowMs > deadlineMs;
}
