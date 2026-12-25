"use client";

import { useState } from "react";
import { IconCheck, IconShield } from "@/components/Icons";

export default function PolicyPage() {
  const [maxTrade, setMaxTrade] = useState("5000");
  const [maxExposure, setMaxExposure] = useState("25000");
  const [maxSlippage, setMaxSlippage] = useState("100");
  const [maxDrift, setMaxDrift] = useState("50");
  const [hitl, setHitl] = useState("2000");
  const [mode, setMode] = useState("PERMISSIONLESS");
  const [saved, setSaved] = useState(false);
  const [revoked, setRevoked] = useState(false);

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <IconShield size={17} style={{ color: "var(--ember)" }} />
            <h2>Reusable Policy &amp; Risk Passport</h2>
          </div>
          <span className="pill ok">
            <span className="pill-dot" />
            On-Chain Guardrails
          </span>
        </div>
        <p className="muted" style={{ margin: "0 0 18px", lineHeight: 1.55 }}>
          Shared across Arbiter and any delegated external AI agents or bots. Enforced inside
          Soroban before USDC leaves escrow.
        </p>

        <div className="grid-3">
          <div className="field">
            <label htmlFor="p-max-trade">Max Trade Size (USDC)</label>
            <input
              id="p-max-trade"
              className="input mono"
              value={maxTrade}
              onChange={(e) => {
                setMaxTrade(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-max-exp">Max Exposure / Asset (USDC)</label>
            <input
              id="p-max-exp"
              className="input mono"
              value={maxExposure}
              onChange={(e) => {
                setMaxExposure(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-hitl">HITL Approval Threshold (USDC)</label>
            <input
              id="p-hitl"
              className="input mono"
              value={hitl}
              onChange={(e) => {
                setHitl(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-slip">Max Slippage Cap (bps)</label>
            <input
              id="p-slip"
              className="input mono"
              value={maxSlippage}
              onChange={(e) => {
                setMaxSlippage(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-drift">Peg-Drift Circuit Breaker (bps)</label>
            <input
              id="p-drift"
              className="input mono"
              value={maxDrift}
              onChange={(e) => {
                setMaxDrift(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-mode">Compliance Mode</label>
            <select
              id="p-mode"
              className="select"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                setSaved(false);
              }}
            >
              <option value="PERMISSIONLESS">Permissionless RWAs (Phase 1 Active)</option>
              <option value="PERMISSIONED">Permissioned · AUTH_REQUIRED / SEP-8 (M4 Preview)</option>
            </select>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6, flexWrap: "wrap" }}>
          <button type="button" className="btn primary" onClick={() => setSaved(true)}>
            <IconCheck size={14} />
            <span>Update Policy Passport (Demo)</span>
          </button>
          {saved && (
            <span className="pill ok">
              <span className="pill-dot" />
              Saved locally
            </span>
          )}
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>Delegated External AI Agents</h2>
            <span className="pill">{revoked ? "0 Active" : "1 Active"}</span>
          </div>
          <div className="table-scroll">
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
                  <td className="mono">GAGENT…REBAL1</td>
                  <td className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    validate_intent + create_intent
                  </td>
                  <td>{revoked ? "Revoked" : "30 days"}</td>
                  <td>
                    <button
                      type="button"
                      className={`btn sm ${revoked ? "ghost" : ""}`}
                      onClick={() => setRevoked((prev) => !prev)}
                    >
                      {revoked ? "Restore" : "Revoke"}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <h2>Active Guardrail Summary</h2>
          <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Per-trade ceiling</span>
              <span className="mono">${Number(maxTrade || 0).toLocaleString()}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Per-asset exposure</span>
              <span className="mono">${Number(maxExposure || 0).toLocaleString()}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">HITL review trigger</span>
              <span className="mono" style={{ color: "var(--ember)" }}>
                ≥ ${Number(hitl || 0).toLocaleString()}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Circuit breaker</span>
              <span className="mono">
                {maxSlippage} bps slip / {maxDrift} bps drift
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Mode</span>
              <span className="pill">{mode}</span>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
