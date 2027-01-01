import { describe, expect, it } from "vitest";
import { describeSimulationError } from "./simulation-error";

describe("describeSimulationError", () => {
  it("explains SAC #10 balance errors plainly for deposits", () => {
    expect(describeSimulationError("deposit", "HostError: Error(Contract, #10)")).toBe(
      "Not enough USDC in your wallet for this deposit. Enter a smaller amount or add funds.",
    );
  });

  it("distinguishes #1009 across deposit, withdraw, and park_idle_yield", () => {
    expect(describeSimulationError("withdraw", "HostError: Error(Contract, #1009)")).toBe(
      "Not enough USDC in your vault for this withdrawal. Enter a smaller amount.",
    );
    expect(describeSimulationError("park_idle_yield", "HostError: Error(Contract, #1009)")).toBe(
      "Not enough available USDC in your vault to move to yield. Enter a smaller amount.",
    );
    expect(describeSimulationError("deposit", "HostError: Error(Contract, #1009)")).toBe(
      "Not enough USDC in your wallet for this deposit. Enter a smaller amount or add funds.",
    );
  });

  it("explains #1022 uninitialized yield adapter and compliance/oracle codes", () => {
    expect(describeSimulationError("park_idle_yield", "HostError: Error(Contract, #1022)")).toBe(
      "Yield isn't set up on this vault yet.",
    );
    expect(describeSimulationError("create_intent", "HostError: Error(Contract, #1016)")).toBe(
      "Additional compliance approval is required for this asset.",
    );
    expect(describeSimulationError("create_intent", "HostError: Error(Contract, #1019)")).toBe(
      "Price data expired. Refresh and try again.",
    );
  });

  it("hides unknown raw HostError jargon behind an actionable fallback", () => {
    expect(describeSimulationError("deposit", "HostError: Error(WasmVm, InvalidAction)")).toBe(
      "Couldn't prepare this transaction. Check the amount and try again.",
    );
  });
});
