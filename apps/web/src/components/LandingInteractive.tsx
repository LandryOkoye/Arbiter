"use client";

import { useState } from "react";
import { IconArrowUpRight } from "@/components/Icons";

type StageKey = "saga" | "parity" | "solvers" | "policy";

const STAGES: Record<
  StageKey,
  {
    tab: string;
    eyebrow: string;
    title: string;
    desc: string;
    badge: string;
    rows: Array<{ left: string; mid: string; right: string; tone: "ok" | "warn" | "neutral" }>;
    metrics: Array<{ label: string; value: string }>;
  }
> = {
  saga: {
    tab: "Async Saga",
    eyebrow: "State Machine",
    title: "Explicit Cross-Chain Sagas",
    desc: "Every intent tracks deterministic transitions from Soroban escrow lock through Circle CCTP attestation and Axelar GMP fill proof — never assuming single-block atomicity.",
    badge: "PROTOCOL 30 · LIVE",
    metrics: [
      { label: "Active Escrow", value: "$1,000.00" },
      { label: "Median ETA", value: "28.4s" },
      { label: "Refund Guard", value: "Auto TTL" },
    ],
    rows: [
      { left: "0x9f21…c801 · bAAPL", mid: "SOLVER_AUCTION", right: "SETTLED", tone: "ok" },
      { left: "0x3c10…a4f2 · bCSPX", mid: "DIRECT_CCTP", right: "DISPATCHED", tone: "warn" },
      { left: "0x4e88…d310 · bCSPX", mid: "SOLVER_AUCTION", right: "SETTLED", tone: "ok" },
      { left: "0x7b04…99e8 · bAAPL", mid: "TIMEOUT_GUARD", right: "REFUNDED", tone: "neutral" },
    ],
  },
  parity: {
    tab: "Dual-Side Parity",
    eyebrow: "Security Mirror",
    title: "Soroban ↔ EVM Symmetry",
    desc: "Pause flags, per-tx caps, rolling 24h limits, and approved bridges stay continuously reconciled between Rust/Wasm escrow contracts and Solidity destination routers.",
    badge: "IN SYNC · 0 DRIFT",
    metrics: [
      { label: "Per-Tx Cap", value: "$5,000" },
      { label: "24h Window Cap", value: "$25,000" },
      { label: "Drift Alerts", value: "0 Open" },
    ],
    rows: [
      { left: "stellar-testnet (P30)", mid: "perTxCap: $5,000", right: "UNPAUSED", tone: "ok" },
      { left: "base-sepolia (84532)", mid: "perTxCap: $5,000", right: "UNPAUSED", tone: "ok" },
      { left: "Axelar GMP Rail", mid: "FillProof verifier", right: "VERIFIED", tone: "ok" },
      { left: "Circle CCTP Domain 27", mid: "Iris attestation", right: "ONLINE", tone: "ok" },
    ],
  },
  solvers: {
    tab: "Solver Auctions",
    eyebrow: "Gear A Fast Path",
    title: "Beat-the-Benchmark Fills",
    desc: "Independent solvers compete against the agent's computed baseline route using destination inventory. When no bid improves net output, Gear B executes direct via CCTP.",
    badge: "97.7% WIN RATE",
    metrics: [
      { label: "Fills Won", value: "72" },
      { label: "Avg Spread Saved", value: "6.5 bps" },
      { label: "Fallback Rate", value: "2.8%" },
    ],
    rows: [
      { left: "solver-alpha", mid: "42 fills · 28.4s", right: "97.7%", tone: "ok" },
      { left: "near-intents-adapter", mid: "19 fills · 31.2s", right: "100%", tone: "ok" },
      { left: "sodax-router", mid: "11 fills · 39.1s", right: "91.7%", tone: "warn" },
      { left: "arbiter-direct-cctp", mid: "Guaranteed fallback", right: "ACTIVE", tone: "neutral" },
    ],
  },
  policy: {
    tab: "Policy Guardrails",
    eyebrow: "Smart Account",
    title: "Reusable Risk Passport",
    desc: "Shared across Arbiter and delegated bots. Enforces slippage caps, peg-drift circuit breakers, asset exposure ceilings, and human-in-the-loop thresholds before capital moves.",
    badge: "ON-CHAIN ENFORCED",
    metrics: [
      { label: "Max Slippage", value: "100 bps" },
      { label: "Peg Drift Cap", value: "50 bps" },
      { label: "HITL Threshold", value: "$2,000" },
    ],
    rows: [
      { left: "bAAPL · Backed Apple", mid: "11 bps drift", right: "CANONICAL", tone: "ok" },
      { left: "bCSPX · Backed S&P 500", mid: "8 bps drift", right: "CANONICAL", tone: "ok" },
      { left: "GAGENT…REBAL1", mid: "validate + create", right: "SCOPED", tone: "warn" },
      { left: "SEP-8 / AUTH_REQUIRED", mid: "Phase 2 compliance", right: "READY", tone: "neutral" },
    ],
  },
};

const TABS: StageKey[] = ["saga", "parity", "solvers", "policy"];

export function ControlPlaneStage() {
  const [active, setActive] = useState<StageKey>("saga");
  const data = STAGES[active];

  return (
    <div className="lp-orange-stage">
      <div className="lp-orange-stage-top">
        <div
          className="lp-eyebrow-mono"
          style={{ color: "rgba(255,255,255,0.78)", marginBottom: 8 }}
        >
          {data.eyebrow}
        </div>
        <h3>{data.title}</h3>
        <p>{data.desc}</p>
      </div>

      <div className="lp-stage-mockup-wrap">
        <div className="lp-stage-mockup">
          {/* Mock window chrome */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              paddingBottom: 14,
              marginBottom: 14,
              borderBottom: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#3f3f46" }} />
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#3f3f46" }} />
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#ff641a" }} />
              <span
                className="mono"
                style={{ fontSize: 11, color: "rgba(255,255,255,0.55)", marginLeft: 8 }}
              >
                arbiter://terminal/{active}
              </span>
            </div>
            <span
              className="mono"
              style={{
                fontSize: 10,
                padding: "3px 8px",
                borderRadius: 999,
                background: "rgba(255,100,26,0.16)",
                border: "1px solid rgba(255,100,26,0.4)",
                color: "#ffb088",
              }}
            >
              {data.badge}
            </span>
          </div>

          {/* 3 mini metrics */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
              gap: 10,
              marginBottom: 14,
            }}
          >
            {data.metrics.map((m) => (
              <div
                key={m.label}
                style={{
                  background: "#151518",
                  border: "1px solid rgba(255,255,255,0.07)",
                  borderRadius: 10,
                  padding: "11px 13px",
                }}
              >
                <div style={{ fontSize: 10.5, color: "#71717a", marginBottom: 4 }}>{m.label}</div>
                <div
                  className="tabular"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 19,
                    fontWeight: 500,
                    color: "#fff",
                  }}
                >
                  {m.value}
                </div>
              </div>
            ))}
          </div>

          {/* Mini rows */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {data.rows.map((r) => {
              const toneStyle =
                r.tone === "ok"
                  ? { color: "#4ade80", bg: "rgba(34,197,94,0.12)", border: "rgba(34,197,94,0.3)" }
                  : r.tone === "warn"
                    ? { color: "#fb923c", bg: "rgba(255,100,26,0.14)", border: "rgba(255,100,26,0.36)" }
                    : { color: "#a1a1aa", bg: "rgba(255,255,255,0.05)", border: "rgba(255,255,255,0.1)" };

              return (
                <div
                  key={r.left}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1.3fr 1fr auto",
                    alignItems: "center",
                    gap: 12,
                    padding: "10px 12px",
                    borderRadius: 9,
                    background: "#141417",
                    border: "1px solid rgba(255,255,255,0.055)",
                    fontSize: 12,
                  }}
                >
                  <span className="mono" style={{ color: "#f4f4f5" }}>
                    {r.left}
                  </span>
                  <span className="mono" style={{ color: "#71717a", fontSize: 11 }}>
                    {r.mid}
                  </span>
                  <span
                    className="mono"
                    style={{
                      fontSize: 10,
                      fontWeight: 600,
                      padding: "3px 8px",
                      borderRadius: 999,
                      color: toneStyle.color,
                      background: toneStyle.bg,
                      border: `1px solid ${toneStyle.border}`,
                    }}
                  >
                    {r.right}
                  </span>
                </div>
              );
            })}
          </div>
          <div
            style={{
              marginTop: 12,
              display: "flex",
              justifyContent: "flex-end",
              color: "#ff8547",
              fontSize: 11,
              alignItems: "center",
              gap: 4,
            }}
          >
            <span>Inspect live in workspace</span>
            <IconArrowUpRight size={13} />
          </div>
        </div>
      </div>

      <div className="lp-stage-tabs" role="tablist" aria-label="Control plane modules">
        {TABS.map((key) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={active === key}
            className={`lp-stage-tab${active === key ? " active" : ""}`}
            onClick={() => setActive(key)}
          >
            {STAGES[key].tab}
          </button>
        ))}
      </div>
    </div>
  );
}
