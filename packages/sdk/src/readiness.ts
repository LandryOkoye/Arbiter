import { classifyStellarAddress } from "@arbiter/types";

export interface AccountReadinessResult {
  address: string;
  ready: boolean;
  exists: boolean;
  xlmBalance: string;
  minReserveXlm: string;
  hasReserve: boolean;
  hasTrustline: boolean;
  reasons: string[];
}

interface HorizonAccountResponse {
  subentry_count?: number;
  num_sponsoring?: number;
  num_sponsored?: number;
  balances?: Array<{
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
    balance: string;
    is_authorized?: boolean;
  }>;
}

/**
 * Preflight check required before dispatching any inbound transfer to a classic `G...` address:
 * verifies account existence, minimum XLM reserve, and required trustline/authorization.
 */
export async function preflightClassicAccount(params: {
  horizonUrl: string;
  address: string;
  requiredAssetCode?: string;
  requiredAssetIssuer?: string;
  extraSubentries?: number;
  fetchImpl?: typeof fetch;
}): Promise<AccountReadinessResult> {
  const kind = classifyStellarAddress(params.address);
  if (kind !== "account") {
    return {
      address: params.address,
      ready: kind !== null,
      exists: kind !== null,
      xlmBalance: "0",
      minReserveXlm: "0",
      hasReserve: true,
      hasTrustline: true,
      reasons: kind ? [] : ["Invalid Stellar address"],
    };
  }

  const doFetch = params.fetchImpl ?? fetch;
  const url = `${params.horizonUrl.replace(/\/$/, "")}/accounts/${params.address}`;
  const res = await doFetch(url);
  if (res.status === 404) {
    return {
      address: params.address,
      ready: false,
      exists: false,
      xlmBalance: "0",
      minReserveXlm: "1.0",
      hasReserve: false,
      hasTrustline: false,
      reasons: ["Classic G... account does not exist on ledger (fund with XLM reserve first)"],
    };
  }
  if (!res.ok) {
    throw new Error(`Horizon preflight failed (${res.status}) for ${params.address}`);
  }

  const data = (await res.json()) as HorizonAccountResponse;
  const balances = data.balances ?? [];
  const nativeBal = balances.find((b) => b.asset_type === "native")?.balance ?? "0";
  const subentries = (data.subentry_count ?? 0) + (data.num_sponsoring ?? 0) - (data.num_sponsored ?? 0);
  const minReserveNum = (2 + subentries + (params.extraSubentries ?? 0)) * 0.5;
  const hasReserve = Number(nativeBal) >= minReserveNum;

  const reasons: string[] = [];
  if (!hasReserve) {
    reasons.push(`Insufficient XLM reserve: ${nativeBal} XLM < required ${minReserveNum.toFixed(1)} XLM`);
  }

  let hasTrustline = true;
  if (params.requiredAssetCode && params.requiredAssetIssuer) {
    const match = balances.find(
      (b) => b.asset_code === params.requiredAssetCode && b.asset_issuer === params.requiredAssetIssuer,
    );
    if (!match) {
      hasTrustline = false;
      reasons.push(`Missing trustline for ${params.requiredAssetCode}:${params.requiredAssetIssuer.slice(0, 6)}…`);
    } else if (match.is_authorized === false) {
      hasTrustline = false;
      reasons.push(`Trustline for ${params.requiredAssetCode} exists but is not authorized`);
    }
  }

  return {
    address: params.address,
    ready: hasReserve && hasTrustline,
    exists: true,
    xlmBalance: nativeBal,
    minReserveXlm: minReserveNum.toFixed(1),
    hasReserve,
    hasTrustline,
    reasons,
  };
}
