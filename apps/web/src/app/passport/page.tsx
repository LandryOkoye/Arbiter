"use client";

import { RiskCheckCard } from "@arbiter/ui";
import { useState } from "react";

export default function PassportPlaygroundPage() {
  const [amountUsd, setAmountUsd] = useState("1500");
  const [driftBps, setDriftBps] = useState("18");
  const [slippageBps, setSlippageBps] = useState("45");

  const amt = Number(amountUsd || "0");
  const drift = Number(driftBps || "0");
  const slip = Number(slippageBps || "0");

  const violations: string[] = [];
  if (amt > 5000) violations.push("Exceeds maxTradeSize7d ($5,000)");
  if (drift > 50) violations.push(`Peg drift ${drift} bps breaches circuit breaker (50 bps)`);
  if (slip > 100) violations.push(`Slippage ${slip} bps exceeds maxSlippageBps (100 bps)`);

  return (
    <div className="grid-2">
      <div className="card">
        <h2>External Agent Policy Check Simulator</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Any authorized bot or agent can query <code>POST /v1/policy/check</code> or Soroban <code>policy-passport::validate_intent</code> before routing capital.
        </p>
        <div className="field">
          <label>Proposed Trade Size (USDC)</label>
          <input className="input mono" value={amountUsd} onChange={(e) => setAmountUsd(e.target.value)} />
        </div>
        <div className="field">
          <label>Oracle/NAV Peg Drift (bps)</label>
          <input className="input mono" value={driftBps} onChange={(e) => setDriftBps(e.target.value)} />
        </div>
        <div className="field">
          <label>Requested Slippage (bps)</label>
          <input className="input mono" value={slippageBps} onChange={(e) => setSlippageBps(e.target.value)} />
        </div>
        <RiskCheckCard
          result={{
            allowed: violations.length === 0,
            requiresHitl: amt >= 2000,
            violations,
            checkedAtMs: Date.now(),
          }}
        />
      </div>
      <div className="card">
        <h2>Sample Request Payload</h2>
        <pre className="mono" style={{ fontSize: 12, color: "#93c5fd", overflowX: "auto" }}>
{JSON.stringify(
  {
    ownerAddress: "GD...000A",
    callerAddress: "GAGENT...REBAL1",
    assetId: "bAAPL",
    destChain: "base-sepolia",
    venue: "uniswap-v3",
    issuer: "backed",
    amountIn7d: String(Math.round(amt * 1e7)),
    maxSlippageBps: slip,
    pegDriftBps: drift,
  },
  null,
  2,
)}
        </pre>
      </div>
    </div>
  );
}
