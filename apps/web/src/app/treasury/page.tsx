"use client";

import { StrKeyBadge } from "@arbiter/ui";
import { useState } from "react";
import {
  ArbiterMark,
  IconArrowDownLeft,
  IconArrowUpRight,
  IconCheck,
  IconCopy,
  IconVault,
  IconWave,
} from "@/components/Icons";
import { DEMO_VAULT_W } from "@/lib/demo-data";

export default function TreasuryPage() {
  const [amount, setAmount] = useState("1000");
  const [status, setStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const liquid = 4250;
  const yieldParked = 18500;
  const escrow = 1000;
  const total = liquid + yieldParked + escrow;

  async function copyVault() {
    try {
      await navigator.clipboard.writeText(DEMO_VAULT_W);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <div className="grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Liquid USDC (Soroban Vault)</span>
          <div className="kpi-row">
            <div className="kpi">${liquid.toLocaleString("en-US", { minimumFractionDigits: 2 })}</div>
            <span className="delta-pill ok">Ready</span>
          </div>
          <span className="muted">Available for instant escrow lock</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Parked in Idle Yield (M1 Mock)</span>
          <div className="kpi-row">
            <div className="kpi">${yieldParked.toLocaleString("en-US", { minimumFractionDigits: 2 })}</div>
            <span className="delta-pill">4.6% APY</span>
          </div>
          <span className="muted">Auto-unwinds when trade exceeds liquid</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Active Escrow Locks</span>
          <div className="kpi-row">
            <div className="kpi">${escrow.toLocaleString("en-US", { minimumFractionDigits: 2 })}</div>
            <span className="delta-pill">1 Saga</span>
          </div>
          <span className="muted">In-flight Base Sepolia settlement</span>
        </div>
      </div>

      {/* Allocation Bar */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 style={{ marginBottom: 4 }}>Capital Allocation</h2>
            <span className="muted">
              Total managed balance: <strong className="mono" style={{ color: "#fff" }}>${total.toLocaleString("en-US", { minimumFractionDigits: 2 })}</strong>
            </span>
          </div>
          <span className="pill ok">
            <span className="pill-dot" />
            Auto-Unwind Enabled
          </span>
        </div>
        <div className="limit-segments">
          {Array.from({ length: 10 }).map((_, i) => (
            <div
              key={i}
              className={`limit-seg ${i < 2 ? "s1" : i < 9 ? "s4" : "s7"}`}
            />
          ))}
        </div>
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="swatch" style={{ background: "#e84e14" }} /> Liquid (17.9%)
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="swatch" style={{ background: "#ff9452" }} /> Idle Yield (77.9%)
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="swatch" style={{ background: "#f5f5f5" }} /> Escrow (4.2%)
          </span>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <IconVault size={16} style={{ color: "var(--ember)" }} />
              <h2>Vault Deposit / Withdraw</h2>
            </div>
            <span className="mono muted" style={{ fontSize: 10.5 }}>
              7d SAC USDC
            </span>
          </div>
          <div className="field">
            <label htmlFor="vault-amount">Amount (USDC)</label>
            <input
              id="vault-amount"
              className="input mono"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
            {["250", "500", "1000", "5000"].map((preset) => (
              <button
                key={preset}
                type="button"
                className={`btn sm ${amount === preset ? "primary" : "ghost"}`}
                onClick={() => setAmount(preset)}
              >
                ${Number(preset).toLocaleString()}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn primary"
              onClick={() =>
                setStatus(
                  `Prepared unsigned deposit XDR for $${amount} USDC (sign in Freighter once deployed).`,
                )
              }
            >
              <IconArrowDownLeft size={14} />
              <span>Deposit USDC</span>
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                setStatus(
                  `Prepared unsigned withdraw XDR for $${amount} USDC (auto-unwinds yield if liquid balance is short).`,
                )
              }
            >
              <IconArrowUpRight size={14} />
              <span>Withdraw USDC</span>
            </button>
          </div>
          {status && (
            <div
              className="card-subtle"
              style={{ marginTop: 14, fontSize: 12, color: "#fdba74", borderColor: "rgba(255,100,26,0.28)" }}
            >
              {status}
            </div>
          )}
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16 }}>
          <div>
            <h2>CAP-84 Muxed Contract Account (W…)</h2>
            <p className="muted" style={{ margin: "0 0 16px", lineHeight: 1.55 }}>
              Under Protocol 30 (CAP-84), Arbiter attributes virtual user sub-balances inside a
              single shared treasury contract using <span className="mono">W…</span> strkey addresses.
            </p>
            <div className="metallic-card" style={{ minHeight: 160 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <IconWave size={16} style={{ color: "rgba(255,255,255,0.65)" }} />
                <span className="mono" style={{ fontSize: 11, color: "rgba(255,255,255,0.6)" }}>
                  CAP-84 · SHARED VAULT
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
                <StrKeyBadge address={DEMO_VAULT_W} />
                <div
                  style={
                    {
                      color: "rgba(255,255,255,0.85)",
                      "--mark-cutout": "#1a1a1d",
                    } as React.CSSProperties
                  }
                >
                  <ArbiterMark size={22} />
                </div>
              </div>
            </div>
          </div>
          <button type="button" className="btn ghost sm" style={{ alignSelf: "flex-start" }} onClick={copyVault}>
            {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
            <span>{copied ? "Copied W-address" : "Copy W… Address"}</span>
          </button>
        </section>
      </div>
    </>
  );
}
