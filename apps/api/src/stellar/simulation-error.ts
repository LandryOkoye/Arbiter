const ARBITER_SIMULATION_MESSAGES: Record<number, string> = {
  1001: "This action is temporarily paused.",
  1002: "Too many requests right now. Wait a moment and try again.",
  1003: "You aren't authorized for this action.",
  1005: "We couldn't find that trade.",
  1006: "This quote expired. Review a fresh quote and try again.",
  1008: "This approval was already used. Request a fresh quote and try again.",
  1010: "Price moved past your slippage limit. Adjust your limit or try again.",
  1011: "This trade exceeds your exposure limit. Enter a smaller amount or update your limits.",
  1012: "Price moved too far from the reference price. Try again in a moment.",
  1013: "This venue isn't approved in your safety limits.",
  1014: "This asset issuer isn't approved in your safety limits.",
  1015: "Extra approval is required before submitting this trade.",
  1016: "Additional compliance approval is required for this asset.",
  1019: "Price data expired. Refresh and try again.",
  1020: "That destination network isn't supported yet.",
  1023: "Enter a valid positive amount.",
  1031: "That recipient wallet isn't approved in your safety limits.",
  1032: "The quote changed after approval. Review and approve again.",
  1033: "This approval was already used. Request a fresh quote.",
  1034: "Approval hasn't been recorded yet. Try again.",
};

/**
 * Translates raw Soroban RPC simulation errors (SAC and ArbiterError codes)
 * into plain-English, actionable HTTP 400 messages.
 */
export function describeSimulationError(method: string, rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  const codeMatch = rawMessage.match(/error\(contract,\s*#(\d+)\)/i);
  const code = codeMatch ? Number(codeMatch[1]) : null;

  // Stellar Asset Contract (SAC) Error::BalanceError (#10).
  if (code === 10 || lower.includes("insufficient balance") || lower.includes("underfunded")) {
    if (method === "deposit") {
      return "Not enough USDC in your wallet for this deposit. Enter a smaller amount or add funds.";
    }
    return "Not enough balance in your wallet for this transaction.";
  }

  // ArbiterError::InsufficientBalance (#1009).
  if (code === 1009) {
    if (method === "deposit") {
      return "Not enough USDC in your wallet for this deposit. Enter a smaller amount or add funds.";
    }
    if (method === "withdraw") {
      return "Not enough USDC in your vault for this withdrawal. Enter a smaller amount.";
    }
    if (method === "park_idle_yield") {
      return "Not enough available USDC in your vault to move to yield. Enter a smaller amount.";
    }
    return "Not enough balance for this transaction.";
  }

  // ArbiterError::NotInitialized (#1022).
  if (code === 1022) {
    return method === "park_idle_yield"
      ? "Yield isn't set up on this vault yet."
      : "This feature isn't set up yet.";
  }

  if (code !== null && code in ARBITER_SIMULATION_MESSAGES) {
    return ARBITER_SIMULATION_MESSAGES[code]!;
  }

  if (lower.includes("trustline") || lower.includes("not within the allowed range")) {
    return "Your wallet needs a USDC trustline on Testnet before depositing.";
  }
  if (lower.includes("account not found") || lower.includes("was not found on")) {
    return "Wallet account wasn't found on Testnet. Switch Freighter to Testnet and fund it first.";
  }
  if (lower.includes("not configured")) {
    return "Network setup isn't finished yet. Please try again shortly.";
  }

  return "Couldn't prepare this transaction. Check the amount and try again.";
}
