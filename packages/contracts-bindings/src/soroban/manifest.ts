/**
 * Canonical manifest of deployed Soroban & EVM contract IDs.
 * Updated by deployment scripts after Stellar Testnet & Base Sepolia deploys.
 */
export interface SorobanDeployments {
  treasuryVault: string;
  policyPassport: string;
  clearingLedger: string;
  intentEscrow: string;
  yieldAdapter: string;
  messagingAdapter: string;
}

export interface EvmDeployments {
  chain: string;
  chainId: number;
  destRouter: `0x${string}`;
  solverRouter: `0x${string}`;
  axelarBridge: `0x${string}`;
  mockSwapAdapter?: `0x${string}`;
}

export const SOROBAN_CONTRACT_NAMES = [
  "treasury_vault",
  "policy_passport",
  "clearing_ledger",
  "intent_escrow",
  "yield_adapter_mock",
  "messaging_adapter",
] as const;

export const TESTNET_SOROBAN_PLACEHOLDER: SorobanDeployments = {
  treasuryVault: process.env.SOROBAN_TREASURY_VAULT_ID ?? "",
  policyPassport: process.env.SOROBAN_POLICY_PASSPORT_ID ?? "",
  clearingLedger: process.env.SOROBAN_CLEARING_LEDGER_ID ?? "",
  intentEscrow: process.env.SOROBAN_INTENT_ESCROW_ID ?? "",
  yieldAdapter: process.env.SOROBAN_YIELD_ADAPTER_ID ?? "",
  messagingAdapter: process.env.SOROBAN_MESSAGING_ADAPTER_ID ?? "",
};
