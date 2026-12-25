import type { ParityConfig, SagaState } from "@arbiter/types";

export interface ParityDiffResult {
  inSync: boolean;
  mismatches: string[];
}

/**
 * Dual-side parity comparator between Soroban (`intent-escrow`/`treasury-vault`)
 * and EVM (`ArbiterDestRouter`/`SolverSettlementRouter`).
 */
export function compareParityConfigs(
  soroban: Pick<ParityConfig, "paused" | "perTxCap7d" | "rollingWindowCap7d" | "rollingWindowSec">,
  evm: Pick<ParityConfig, "paused" | "perTxCap7d" | "rollingWindowCap7d" | "rollingWindowSec">,
): ParityDiffResult {
  const mismatches: string[] = [];
  if (soroban.paused !== evm.paused) {
    mismatches.push(`paused mismatch (soroban=${soroban.paused}, evm=${evm.paused})`);
  }
  if (soroban.perTxCap7d !== evm.perTxCap7d) {
    mismatches.push(`perTxCap7d mismatch (soroban=${soroban.perTxCap7d}, evm=${evm.perTxCap7d})`);
  }
  if (soroban.rollingWindowCap7d !== evm.rollingWindowCap7d) {
    mismatches.push(
      `rollingWindowCap7d mismatch (soroban=${soroban.rollingWindowCap7d}, evm=${evm.rollingWindowCap7d})`,
    );
  }
  if (soroban.rollingWindowSec !== evm.rollingWindowSec) {
    mismatches.push(
      `rollingWindowSec mismatch (soroban=${soroban.rollingWindowSec}, evm=${evm.rollingWindowSec})`,
    );
  }
  return { inSync: mismatches.length === 0, mismatches };
}

export interface StateDriftResult {
  drifted: boolean;
  dbState: SagaState;
  chainState: SagaState;
}

export function detectSagaStateDrift(dbState: SagaState, chainState: SagaState): StateDriftResult {
  return {
    drifted: dbState !== chainState,
    dbState,
    chainState,
  };
}
