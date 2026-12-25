import { parseUnits } from "@arbiter/sdk";
import type { DestChainKey } from "@arbiter/types";

export interface DraftIntentCommand {
  side: "BUY";
  assetId: string;
  destChain: DestChainKey;
  amountIn7d: string;
  maxSlippageBps: number;
  rawInput: string;
  requiresPolicyCheck: true;
  requiresWalletSignature: true;
}

const CHAIN_ALIASES: Record<string, DestChainKey> = {
  "base sepolia": "base-sepolia",
  "base-sepolia": "base-sepolia",
  base: "base",
  "arbitrum sepolia": "arbitrum-sepolia",
  arbitrum: "arbitrum",
  ethereum: "ethereum",
  solana: "solana",
};

/**
 * Deterministic natural-language intent composer.
 * ALWAYS outputs a draft that must pass Policy & Risk Passport + wallet signing.
 * Example: "Buy $500 of bAAPL on Base Sepolia under 50 bps slippage"
 */
export function parseNaturalLanguageIntent(input: string): DraftIntentCommand | null {
  const lower = input.toLowerCase();
  const amtMatch = lower.match(/\$?\s*(\d+(?:\.\d+)?)\s*(?:usdc)?/);
  const assetMatch = input.match(/\b(bAAPL|bCSPX|USDY|[a-z][A-Z]{2,6})\b/);
  const slipMatch = lower.match(/(\d+)\s*bps/);

  if (!amtMatch || !amtMatch[1] || !assetMatch || !assetMatch[1]) {
    return null;
  }

  let destChain: DestChainKey = "base-sepolia";
  for (const [alias, key] of Object.entries(CHAIN_ALIASES)) {
    if (lower.includes(alias)) {
      destChain = key;
      break;
    }
  }

  return {
    side: "BUY",
    assetId: assetMatch[1],
    destChain,
    amountIn7d: parseUnits(amtMatch[1], 7).toString(),
    maxSlippageBps: slipMatch && slipMatch[1] ? Number(slipMatch[1]) : 50,
    rawInput: input,
    requiresPolicyCheck: true,
    requiresWalletSignature: true,
  };
}
