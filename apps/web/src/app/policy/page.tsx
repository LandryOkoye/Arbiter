"use client";

import { useState } from "react";

export default function PolicyPage() {
  const [maxTrade, setMaxTrade] = useState("5000");
  const [maxExposure, setMaxExposure] = useState("25000");
  const [maxSlippage, setMaxSlippage] = useState("100");
  const [maxDrift, setMaxDrift] = useState("50");
  const [hitl, setHitl] = useState("2000");
  const [saved, setSaved] = useState(false);

  return (
    <>
      <div className="card">
        <h2>Reusable Policy & Risk Passport (Soroban Smart-Account Guardrails)</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Shared across Arbiter and any delegated external AI agents/bots. Enforced on-chain before USDC leaves escrow.
        </p>
        <div className="grid-3">
          <div className="field">
            <label>Max Trade Size (USDC)</label>
            <input className="input mono" value={maxTrade} onChange={(e) => setMaxTrade(e.target.value)} />
          </div>
          <div className="field">
            <label>Max Exposure / Asset (USDC)</label>
            <input className="input mono" value={maxExposure} onChange={(e) => setMaxExposure(e.target.value)} />
          </div>
          <div className="field">
            <label>HITL Approval Threshold (USDC)</label>
            <input className="input mono" value={hitl} onChange={(e) => setHitl(e.target.value)} />
          </div>
          <div className="field">
            <label>Max Slippage Cap (bps)</label>
            <input className="input mono" value={maxSlippage} onChange={(e) => setMaxSlippage(e.target.value)} />
          </div>
          <div className="field">
            <label>Peg-Drift Circuit Breaker (bps)</label>
            <input className="input mono" value={maxDrift} onChange={(e) => setMaxDrift(e.target.value)} />
          </div>
          <div className="field">
            <label>Compliance Mode</label>
            <select className="select" defaultValue="PERMISSIONLESS">
              <option value="PERMISSIONLESS">Permissionless RWAs (Phase 1 Active)</option>
              <option value="PERMISSIONED">Permissioned · AUTH_REQUIRED / SEP-8 (M4 Preview)</option>
            </select>
          </div>
        </div>
        <button className="btn primary" onClick={() => setSaved(true)}>
          Update Policy Passport (Demo)
        </button>
        {saved && <span className="pill ok" style={{ marginLeft: 12 }}>Saved locally</span>}
      </div>

      <div className="card">
        <h2>Delegated External AI Agents</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Agent</th>
              <th>Scope</th>
              <th>Expires</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="mono">GAGENT...REBAL1</td>
              <td>validate_intent + create_intent</td>
              <td>30 days</td>
              <td><button className="btn">Revoke</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}
