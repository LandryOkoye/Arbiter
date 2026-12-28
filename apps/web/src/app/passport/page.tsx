"use client";

import type { PolicyCheckResult } from "@arbiter/types";
import { RiskCheckCard } from "@arbiter/ui";
import { useState } from "react";
import { IconCheck, IconCopy, IconSpark } from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import { apiFetch } from "@/lib/api";

const PRESETS = [
  { label: "Standard ($1.5k)", amt: "1500", drift: "18", slip: "45" },
  { label: "HITL Trigger ($2.5k)", amt: "2500", drift: "22", slip: "60" },
  { label: "Drift Breach (75 bps)", amt: "1000", drift: "75", slip: "40" },
  { label: "Cap Exceeded ($7k)", amt: "7000", drift: "12", slip: "35" },
];

export default function PassportPlaygroundPage() {
  const wallet = useWallet();
  const [amountUsd, setAmountUsd] = useState("1500");
  const [driftBps, setDriftBps] = useState("18");
  const [slippageBps, setSlippageBps] = useState("45");
  const [copied, setCopied] = useState(false);
  const [liveResult, setLiveResult] = useState<PolicyCheckResult | null>(null);
  const [checking, setChecking] = useState(false);

  const amt = Number(amountUsd || "0");
  const drift = Number(driftBps || "0");
  const slip = Number(slippageBps || "0");

  const violations: string[] = [];
  if (amt <= 0) violations.push("Proposed trade size must be positive");
  if (amt > 5000) violations.push("Exceeds maxTradeSize7d ($5,000)");
  if (drift > 50) violations.push(`Peg drift ${drift} bps breaches circuit breaker (50 bps)`);
  if (slip > 100) violations.push(`Slippage ${slip} bps exceeds maxSlippageBps (100 bps)`);

  const payload = JSON.stringify(
    {
      ownerAddress: "GD...000A",
      callerAddress: "GAGENT...REBAL1",
      assetId: "bAAPL",
      destChain: "base-sepolia",
      venue: "uniswap-v3",
      issuer: "backed",
      amountIn7d: String(Math.round(Math.max(0, amt) * 1e7)),
      maxSlippageBps: slip,
      pegDriftBps: drift,
    },
    null,
    2,
  );

  async function copyPayload() {
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <IconSpark size={16} style={{ color: "var(--ember)" }} />
            <h2>External Agent Policy Check Simulator</h2>
          </div>
          <span className="mono muted" style={{ fontSize: 10.5 }}>
            POST /v1/policy/check
          </span>
        </div>
        <p className="muted" style={{ margin: "0 0 14px", lineHeight: 1.55 }}>
          Any authorized bot or agent can query{" "}
          <span className="mono">POST /v1/policy/check</span> or Soroban{" "}
          <span className="mono">policy-passport::validate_intent</span> before routing capital.
        </p>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="btn sm ghost"
              onClick={() => {
                setAmountUsd(p.amt);
                setDriftBps(p.drift);
                setSlippageBps(p.slip);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="field">
          <label htmlFor="pg-amt">Proposed Trade Size (USDC)</label>
          <input
            id="pg-amt"
            className="input mono"
            value={amountUsd}
            onChange={(e) => setAmountUsd(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="pg-drift">Oracle/NAV Peg Drift (bps)</label>
          <input
            id="pg-drift"
            className="input mono"
            value={driftBps}
            onChange={(e) => setDriftBps(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="pg-slip">Requested Slippage (bps)</label>
          <input
            id="pg-slip"
            className="input mono"
            value={slippageBps}
            onChange={(e) => setSlippageBps(e.target.value)}
          />
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          <button
            type="button"
            className="btn primary sm"
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                const res = await apiFetch<PolicyCheckResult>("/v1/policy/check", {
                  method: "POST",
                  body: JSON.stringify({
                    ownerAddress: wallet.address ?? "GDARBITERDEMOOWNERADDRESSTESTNET00000000000000000000000A",
                    callerAddress: wallet.address ?? "GDARBITERDEMOOWNERADDRESSTESTNET00000000000000000000000A",
                    assetId: "bAAPL",
                    destChain: "base-sepolia",
                    venue: "uniswap-v3",
                    issuer: "backed",
                    amountIn7d: String(Math.round(Math.max(0, amt) * 1e7)),
                    maxSlippageBps: slip,
                    pegDriftBps: drift,
                  }),
                });
                setLiveResult(res);
              } catch {
                setLiveResult(null);
              } finally {
                setChecking(false);
              }
            }}
          >
            {checking ? "Querying API…" : "Run Live /v1/policy/check"}
          </button>
        </div>

        <RiskCheckCard
          result={
            liveResult ?? {
              allowed: violations.length === 0,
              requiresHitl: amt >= 2000,
              violations,
              checkedAtMs: Date.now(),
            }
          }
        />
      </section>

      <section className="card" style={{ display: "flex", flexDirection: "column" }}>
        <div className="card-head">
          <h2>Sample Request Payload</h2>
          <button type="button" className="btn sm ghost" onClick={copyPayload}>
            {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
            <span>{copied ? "Copied" : "Copy JSON"}</span>
          </button>
        </div>
        <pre
          className="mono"
          style={{
            margin: 0,
            padding: 16,
            borderRadius: 12,
            background: "#0d0d0f",
            border: "1px solid var(--border)",
            fontSize: 12,
            lineHeight: 1.7,
            color: "#fdba74",
            overflowX: "auto",
            flex: 1,
          }}
        >
          {payload}
        </pre>
      </section>
    </div>
  );
}
