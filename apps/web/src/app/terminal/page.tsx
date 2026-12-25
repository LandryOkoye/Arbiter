"use client";

import type { SagaState } from "@arbiter/types";
import { ProvenanceBadge, RiskCheckCard, SagaStepper } from "@arbiter/ui";
import { useState } from "react";
import { DEMO_INTENTS } from "@/lib/demo-data";

export default function TerminalPage() {
  const [command, setCommand] = useState("Buy $500 of bAAPL on Base Sepolia under 50 bps slippage");
  const [asset, setAsset] = useState("bAAPL");
  const [amount, setAmount] = useState("500");
  const [slippage, setSlippage] = useState("50");
  const [gearMode, setGearMode] = useState<"HYBRID" | "DIRECT_ONLY">("HYBRID");
  const [sagaState, setSagaState] = useState<SagaState>("INTENT_CREATED");
  const [running, setRunning] = useState(false);

  const amountNum = Number(amount || "0");
  const requiresHitl = amountNum >= 2000;
  const slippageNum = Number(slippage || "0");
  const allowed = amountNum > 0 && amountNum <= 5000 && slippageNum <= 100;
  const refPrice = asset === "bCSPX" ? 580 : 200;
  const expectedShares = amountNum > 0 ? ((amountNum * 0.9975) / refPrice).toFixed(4) : "0";

  const violations: string[] = [];
  if (amountNum <= 0) violations.push("Enter a positive USDC amount");
  if (amountNum > 5000) violations.push("Exceeds Policy Passport max trade size ($5,000)");
  if (slippageNum > 100) violations.push("Slippage exceeds Policy Passport cap (100 bps)");

  function simulateSaga() {
    if (!allowed || running) return;
    setRunning(true);
    setSagaState("INTENT_CREATED");
    setTimeout(() => setSagaState("AUCTION_OPEN"), 700);
    setTimeout(() => setSagaState("LEG_DISPATCHED"), 1500);
    setTimeout(() => {
      setSagaState("SETTLED");
      setRunning(false);
    }, 2500);
  }

  return (
    <>
      <div className="card">
        <h2>Natural-Language Agent Composer</h2>
        <div style={{ display: "flex", gap: 10 }}>
          <input
            className="input"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="e.g. Buy $500 of bAAPL on Base Sepolia under 50 bps slippage"
          />
          <button
            className="btn"
            onClick={() => {
              const m = command.match(/\$?(\d+(?:\.\d+)?)/);
              if (m?.[1]) setAmount(m[1]);
              if (command.includes("bCSPX")) setAsset("bCSPX");
              if (command.includes("bAAPL")) setAsset("bAAPL");
              const s = command.match(/(\d+)\s*bps/i);
              if (s?.[1]) setSlippage(s[1]);
            }}
          >
            Parse Draft
          </button>
        </div>
        <div className="muted" style={{ marginTop: 8 }}>
          Drafts always pass through the Soroban Policy & Risk Passport and require wallet signature before funds move.
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>Order Ticket (Stellar USDC → Native Chain RWA)</h2>
          <div className="field">
            <label>Target Tokenized Asset (Permissionless Phase 1)</label>
            <select className="select" value={asset} onChange={(e) => setAsset(e.target.value)}>
              <option value="bAAPL">bAAPL — Backed Apple (Base Sepolia · Canonical)</option>
              <option value="bCSPX">bCSPX — Backed S&P 500 (Base Sepolia · Canonical)</option>
            </select>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Spend Amount (USDC · 7d canonical)</label>
              <input className="input mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="field">
              <label>Max Slippage (bps)</label>
              <input className="input mono" value={slippage} onChange={(e) => setSlippage(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Execution Gear</label>
            <select
              className="select"
              value={gearMode}
              onChange={(e) => setGearMode(e.target.value as "HYBRID" | "DIRECT_ONLY")}
            >
              <option value="HYBRID">Two-Gear Hybrid (Gear A Solver Auction → Gear B CCTP Fallback)</option>
              <option value="DIRECT_ONLY">Gear B Direct Route Only (Circle CCTP + Axelar GMP)</option>
            </select>
          </div>
          <div style={{ marginBottom: 14 }}>
            <RiskCheckCard result={{ allowed, requiresHitl, violations, checkedAtMs: Date.now() }} />
          </div>
          <button className="btn primary" style={{ width: "100%" }} onClick={simulateSaga} disabled={!allowed || running}>
            {running
              ? "Executing Async Saga..."
              : requiresHitl
                ? "Approve HITL & Dispatch Intent"
                : "Sign Intent & Start Saga (Demo)"}
          </button>
        </div>

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Benchmark Route & Provenance</h2>
            <ProvenanceBadge provenance="CANONICAL" pegDriftBps={11} />
          </div>
          <div className="grid-2" style={{ marginBottom: 14 }}>
            <div>
              <div className="muted">Expected Output</div>
              <div className="kpi">{expectedShares} {asset}</div>
            </div>
            <div>
              <div className="muted">Est. Rail Fee / ETA</div>
              <div className="kpi">25 bps · ~60s</div>
            </div>
          </div>
          <div className="muted" style={{ lineHeight: 1.8 }}>
            1. Soroban `intent-escrow`: Check Policy Passport & lock USDC<br />
            2. Capital Rail: <strong>Circle CCTP (Domain 27)</strong> burn → Iris attestation<br />
            3. Destination Swap: <strong>Base Sepolia</strong> `ArbiterDestRouter`<br />
            4. Messaging Rail: <strong>Axelar GMP</strong> canonical `FillProof` return
          </div>
          <div style={{ marginTop: 18 }}>
            <div className="muted" style={{ marginBottom: 8 }}>Live Async Saga State Machine</div>
            <SagaStepper state={sagaState} />
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Recent Cross-Chain Sagas</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Intent</th>
              <th>Asset</th>
              <th>Gear</th>
              <th>Solver / Route</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {DEMO_INTENTS.map((i) => (
              <tr key={i.intentId}>
                <td className="mono">{i.intentId}</td>
                <td>{i.assetId}</td>
                <td>{i.gear ?? "—"}</td>
                <td className="mono">{i.winningSolver ?? "—"}</td>
                <td><SagaStepper state={i.state} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
