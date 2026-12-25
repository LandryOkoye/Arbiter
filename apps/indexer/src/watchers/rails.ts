export type RailSubStep =
  | "BURN_CONFIRMED"
  | "ATTESTATION_PENDING"
  | "ATTESTATION_READY"
  | "PROOF_IN_TRANSIT"
  | "PROOF_EXECUTED"
  | "UNKNOWN";

export interface RailStatusUpdate {
  rail: "CIRCLE_CCTP" | "AXELAR_GMP";
  refId: string;
  subStep: RailSubStep;
  observedAtMs: number;
}

export async function pollAxelarGmpStatus(params: {
  apiUrl: string;
  txHashOrMessageId: string;
  fetchImpl?: typeof fetch;
}): Promise<RailStatusUpdate> {
  const doFetch = params.fetchImpl ?? fetch;
  const url = `${params.apiUrl.replace(/\/$/, "")}/gmp/searchGMP?txHash=${encodeURIComponent(params.txHashOrMessageId)}`;
  const res = await doFetch(url);
  if (!res.ok) {
    return {
      rail: "AXELAR_GMP",
      refId: params.txHashOrMessageId,
      subStep: "UNKNOWN",
      observedAtMs: Date.now(),
    };
  }
  const data = (await res.json()) as { data?: Array<{ status?: string }> };
  const status = data.data?.[0]?.status;
  const subStep: RailSubStep =
    status === "executed"
      ? "PROOF_EXECUTED"
      : status
        ? "PROOF_IN_TRANSIT"
        : "UNKNOWN";

  return {
    rail: "AXELAR_GMP",
    refId: params.txHashOrMessageId,
    subStep,
    observedAtMs: Date.now(),
  };
}
