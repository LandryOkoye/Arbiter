"use client";

import { StrKeyBadge } from "@arbiter/ui";
import { useState } from "react";
import { DEMO_VAULT_W } from "@/lib/demo-data";

export default function TreasuryPage() {
  const [amount, setAmount] = useState("1000");
  const [status, setStatus] = useState<string | null>(null);

  return (
    <>
      <div className="grid-3">
        <div className="card">
          <div className="muted">Liquid USDC (Soroban Vault)</div>
          <div className="kpi">$4,250.00</div>
          <div className="muted">Ready for instant escrow lock</div>
        </div>
        <div className="card">
          <div className="muted">Parked in Idle Yield (M1 Mock)</div>
          <div className="kpi">$18,500.00</div>
          <div className="muted">Auto-unwinds when trade exceeds liquid</div>
        </div>
        <div className="card">
          <div className="muted">Active Escrow Locks</div>
          <div className="kpi">$1,000.00</div>
          <div className="muted">1 in-flight Base Sepolia saga</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>Vault Deposit / Withdraw</h2>
          <div className="field">
            <label>Amount (USDC)</label>
            <input className="input mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button
              className="btn primary"
              onClick={() => setStatus(`Prepared unsigned deposit XDR for $${amount} USDC (sign in Freighter once deployed).`)}
            >
              Deposit USDC
            </button>
            <button
              className="btn"
              onClick={() => setStatus(`Prepared unsigned withdraw XDR for $${amount} USDC (auto-unwinds yield if short).`)}
            >
              Withdraw USDC
            </button>
          </div>
          {status && <p className="muted" style={{ marginTop: 12 }}>{status}</p>}
        </div>

        <div className="card">
          <h2>CAP-84 Muxed Contract Account (W...)</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Under Protocol 30 (CAP-84), Arbiter attributes virtual user sub-balances inside a single shared treasury contract using `W...` strkey addresses.
          </p>
          <StrKeyBadge address={DEMO_VAULT_W} />
        </div>
      </div>
    </>
  );
}
