"use client";

import type { SagaState } from "@arbiter/types";
import { ProvenanceBadge, RiskCheckCard, SagaStepper, StrKeyBadge } from "@arbiter/ui";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArbiterMark,
  IconArrowDownLeft,
  IconArrowUpRight,
  IconDownload,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSliders,
  IconSpark,
  IconVault,
  IconWave,
} from "@/components/Icons";
import {
  DEMO_FLOW_SERIES,
  DEMO_INTENTS,
  DEMO_OWNER_G,
  DEMO_VAULT_W,
  formatUsdc7d,
  type FlowMetricKey,
  type FlowRangeKey,
} from "@/lib/demo-data";

const METRIC_LABELS: Record<FlowMetricKey, string> = {
  NOTIONAL: "Volume",
  SOLVER_A: "Gear A",
  DIRECT_B: "Gear B",
};

const LIMIT_SEGMENTS = ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "", "", ""];

const STATUS_BADGE: Record<SagaState, { label: string; cls: string }> = {
  INTENT_CREATED: { label: "Created", cls: "" },
  AUCTION_OPEN: { label: "Auction", cls: "warn" },
  LEG_DISPATCHED: { label: "Dispatched", cls: "warn" },
  SETTLED: { label: "Settled", cls: "ok" },
  TIMED_OUT: { label: "Timed Out", cls: "bad" },
  REFUNDED: { label: "Refunded", cls: "bad" },
};

function exportIntentsCsv() {
  const header = "intentId,assetId,destChain,amountIn7d,state,gear,winningSolver,fillProofHash";
  const lines = DEMO_INTENTS.map((i) =>
    [
      i.intentId,
      i.assetId,
      i.destChain,
      i.amountIn7d,
      i.state,
      i.gear ?? "",
      i.winningSolver ?? "",
      i.fillProofHash ?? "",
    ].join(","),
  );
  const blob = new Blob([[header, ...lines].join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "arbiter-terminal-sagas.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export default function TerminalPage() {
  const [command, setCommand] = useState("Buy $500 of bAAPL on Base Sepolia under 50 bps slippage");
  const [asset, setAsset] = useState<"bAAPL" | "bCSPX">("bAAPL");
  const [amount, setAmount] = useState("500");
  const [slippage, setSlippage] = useState("50");
  const [gearMode, setGearMode] = useState<"HYBRID" | "DIRECT_ONLY">("HYBRID");
  const [sagaState, setSagaState] = useState<SagaState>("INTENT_CREATED");
  const [running, setRunning] = useState(false);

  // Dashboard visual state inspired by terminal_inspo.png
  const [flowMetric, setFlowMetric] = useState<FlowMetricKey>("NOTIONAL");
  const [flowRange, setFlowRange] = useState<FlowRangeKey>("WEEKLY");
  const [selectedBarIdx, setSelectedBarIdx] = useState(7);
  const [searchQuery, setSearchQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<"ALL" | SagaState>("ALL");
  const [cardMode, setCardMode] = useState<"PASSPORT" | "VAULT">("PASSPORT");
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const composerRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) window.clearTimeout(id);
    };
  }, []);

  const amountNum = Number(amount || "0");
  const slippageNum = Number(slippage || "0");
  const requiresHitl = amountNum >= 2000;
  const allowed = amountNum > 0 && amountNum <= 5000 && slippageNum >= 0 && slippageNum <= 100;
  const refPrice = asset === "bCSPX" ? 580 : 200;
  const expectedShares = amountNum > 0 ? ((amountNum * 0.9975) / refPrice).toFixed(4) : "0.0000";

  const violations: string[] = [];
  if (amountNum <= 0) violations.push("Enter a positive USDC amount");
  if (amountNum > 5000) violations.push("Exceeds Policy Passport max trade size ($5,000)");
  if (slippageNum < 0) violations.push("Slippage bps cannot be negative");
  if (slippageNum > 100) violations.push("Slippage exceeds Policy Passport cap (100 bps)");

  const flowPoints = DEMO_FLOW_SERIES[flowRange][flowMetric];
  const maxBar = Math.max(...flowPoints.map((p) => p.value), 1);
  const flowTotal = flowPoints.reduce((acc, p) => acc + p.value, 0);
  const activePoint = flowPoints[Math.min(selectedBarIdx, flowPoints.length - 1)] ?? flowPoints[0];

  const filteredIntents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return DEMO_INTENTS.filter((i) => {
      if (stateFilter !== "ALL" && i.state !== stateFilter) return false;
      if (!q) return true;
      return (
        i.intentId.toLowerCase().includes(q) ||
        i.assetId.toLowerCase().includes(q) ||
        (i.winningSolver ?? "").toLowerCase().includes(q) ||
        i.state.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, stateFilter]);

  function parseDraft() {
    const m = command.match(/\$?(\d+(?:\.\d+)?)/);
    if (m?.[1]) setAmount(m[1]);
    if (/bcspx|s&p/i.test(command)) setAsset("bCSPX");
    if (/baapl|apple/i.test(command)) setAsset("bAAPL");
    const s = command.match(/(\d+)\s*bps/i);
    if (s?.[1]) setSlippage(s[1]);
  }

  function simulateSaga() {
    if (!allowed || running) return;
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current = [];
    setRunning(true);
    setSagaState("INTENT_CREATED");
    timersRef.current.push(
      window.setTimeout(() => setSagaState("AUCTION_OPEN"), 650),
      window.setTimeout(() => setSagaState("LEG_DISPATCHED"), 1450),
      window.setTimeout(() => {
        setSagaState("SETTLED");
        setRunning(false);
      }, 2400),
    );
  }

  function focusComposer() {
    composerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function toggleRow(intentId: string) {
    setSelectedIds((prev) => ({ ...prev, [intentId]: !prev[intentId] }));
  }

  const exposureUsed = 1200;
  const exposureCap = 5000;

  return (
    <div className="t-cockpit">
      {/* LEFT MAIN COMMAND COLUMN */}
      <div className="t-cockpit-main">
        {/* Top Action Toolbar */}
        <div className="t-toolbar">
          <div className="t-toolbar-actions">
            <Link href="/treasury" className="btn ghost">
              <IconVault size={14} />
              <span>Manage Vault</span>
            </Link>
            <button type="button" className="btn ghost" onClick={exportIntentsCsv}>
              <IconDownload size={14} />
              <span>Export CSV</span>
            </button>
            <button type="button" className="btn primary" onClick={focusComposer}>
              <IconPlus size={14} />
              <span>New Intent</span>
            </button>
          </div>
          <div className="pill" style={{ fontSize: 11 }}>
            <span className="mono" style={{ color: "var(--ember)" }}>
              P30
            </span>
            <span>Two-Gear Router · Live</span>
          </div>
        </div>

        {/* 3 KPI Summary Cards */}
        <div className="grid-3">
          <div className="kpi-card">
            <span className="kpi-label">Total Vault Liquidity</span>
            <div className="kpi-row">
              <div className="kpi">$23,750.00</div>
              <span className="delta-pill ok">+8.4%</span>
            </div>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Idle Yield Parked</span>
            <div className="kpi-row">
              <div className="kpi">$18,500.00</div>
              <span className="delta-pill">+4.6% APY</span>
            </div>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Active Escrow Locks</span>
            <div className="kpi-row">
              <div className="kpi">$1,000.00</div>
              <span className="delta-pill">1 in flight</span>
            </div>
          </div>
        </div>

        {/* Signature Settlement Flow Bar Chart with Luminous Ember Peak */}
        <section className="card" aria-label="Settlement flow chart">
          <div className="card-head" style={{ marginBottom: 8 }}>
            <div>
              <div className="muted" style={{ marginBottom: 4 }}>
                Settlement Flow · {flowRange === "WEEKLY" ? "Rolling 11 Sessions" : "Year to Date"}
              </div>
              <div className="kpi" style={{ fontSize: 28 }}>
                {flowTotal.toLocaleString("en-US", {
                  style: "currency",
                  currency: "USD",
                  maximumFractionDigits: 0,
                })}
              </div>
            </div>
            <button
              type="button"
              className="btn sm ghost mono"
              onClick={() => setFlowRange((prev) => (prev === "WEEKLY" ? "MONTHLY" : "WEEKLY"))}
            >
              {flowRange === "WEEKLY" ? "Weekly" : "Monthly"}
            </button>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              marginBottom: 4,
            }}
          >
            <div className="seg-group" role="tablist" aria-label="Flow metric">
              {(Object.keys(METRIC_LABELS) as FlowMetricKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={flowMetric === key}
                  className={`seg-btn${flowMetric === key ? " active" : ""}`}
                  onClick={() => setFlowMetric(key)}
                >
                  {METRIC_LABELS[key]}
                </button>
              ))}
            </div>
            {activePoint && (
              <span className="muted mono" style={{ fontSize: 11 }}>
                {activePoint.label}:{" "}
                <strong style={{ color: "#f4f4f5" }}>
                  ${activePoint.value.toLocaleString()}
                </strong>{" "}
                ({activePoint.fills} fills)
              </span>
            )}
          </div>

          <div className="chart-bars">
            {flowPoints.map((pt, idx) => {
              const pct = Math.max(16, Math.round((pt.value / maxBar) * 100));
              const isActive = idx === selectedBarIdx;
              return (
                <button
                  key={pt.label}
                  type="button"
                  className={`chart-bar-slot${isActive ? " active" : ""}`}
                  onClick={() => setSelectedBarIdx(idx)}
                  aria-label={`${pt.label}: $${pt.value.toLocaleString()}, ${pt.fills} fills`}
                >
                  {isActive && (
                    <span className="chart-tooltip">${pt.value.toLocaleString()}</span>
                  )}
                  <div className="chart-bar" style={{ height: `${pct}%` }} />
                </button>
              );
            })}
          </div>
          <div className="chart-axis-row">
            {flowPoints.map((pt, idx) => (
              <span
                key={pt.label}
                className={`chart-axis-label${idx === selectedBarIdx ? " active" : ""}`}
              >
                {pt.label}
              </span>
            ))}
          </div>
        </section>

        {/* Natural-Language Agent Composer & Order Ticket */}
        <section ref={composerRef} className="card">
          <div className="card-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  background: "var(--ember-soft)",
                  border: "1px solid rgba(255,100,26,0.34)",
                  color: "var(--ember)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <IconSpark size={13} />
              </span>
              <h2>Natural-Language Agent Composer</h2>
            </div>
            <ProvenanceBadge provenance="CANONICAL" pegDriftBps={asset === "bCSPX" ? 8 : 11} />
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
            <div className="search-wrap">
              <IconSearch size={14} />
              <input
                className="input"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="e.g. Buy $500 of bAAPL on Base Sepolia under 50 bps slippage"
                aria-label="Natural language trade intent"
              />
            </div>
            <button type="button" className="btn" onClick={parseDraft}>
              Parse Draft
            </button>
          </div>

          <div className="grid-2" style={{ alignItems: "start" }}>
            <div>
              <div className="field">
                <label htmlFor="asset-select">Target Tokenized Asset (Phase 1 Permissionless)</label>
                <select
                  id="asset-select"
                  className="select"
                  value={asset}
                  onChange={(e) => setAsset(e.target.value as "bAAPL" | "bCSPX")}
                >
                  <option value="bAAPL">bAAPL — Backed Apple (Base Sepolia · Canonical)</option>
                  <option value="bCSPX">bCSPX — Backed S&amp;P 500 (Base Sepolia · Canonical)</option>
                </select>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="amount-input">Spend (USDC · 7d)</label>
                  <input
                    id="amount-input"
                    className="input mono"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="slippage-input">Max Slippage (bps)</label>
                  <input
                    id="slippage-input"
                    className="input mono"
                    value={slippage}
                    onChange={(e) => setSlippage(e.target.value)}
                  />
                </div>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="gear-select">Execution Gear</label>
                <select
                  id="gear-select"
                  className="select"
                  value={gearMode}
                  onChange={(e) => setGearMode(e.target.value as "HYBRID" | "DIRECT_ONLY")}
                >
                  <option value="HYBRID">Hybrid (Gear A Auction → Gear B CCTP Fallback)</option>
                  <option value="DIRECT_ONLY">Gear B Direct Only (CCTP + Axelar GMP)</option>
                </select>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="card-subtle">
                <div className="grid-2" style={{ marginBottom: 10 }}>
                  <div>
                    <div className="muted">Expected Output</div>
                    <div className="kpi" style={{ fontSize: 19, marginTop: 3 }}>
                      {expectedShares} {asset}
                    </div>
                  </div>
                  <div>
                    <div className="muted">Rail Fee / ETA</div>
                    <div className="kpi" style={{ fontSize: 19, marginTop: 3 }}>
                      25 bps · ~60s
                    </div>
                  </div>
                </div>
                <div className="muted" style={{ lineHeight: 1.65, fontSize: 11.5 }}>
                  1. Soroban <span className="mono">intent-escrow</span> validates &amp; locks USDC
                  <br />
                  2. Capital rail: <strong style={{ color: "#e4e4e7" }}>Circle CCTP (D27)</strong> → Iris proof
                  <br />
                  3. Destination swap on <strong style={{ color: "#e4e4e7" }}>Base Sepolia</strong>
                  <br />
                  4. <strong style={{ color: "#e4e4e7" }}>Axelar GMP</strong> returns canonical FillProof
                </div>
              </div>

              <RiskCheckCard
                result={{ allowed, requiresHitl, violations, checkedAtMs: Date.now() }}
              />

              <button
                type="button"
                className="btn primary"
                style={{ width: "100%", padding: "11px 16px" }}
                onClick={simulateSaga}
                disabled={!allowed || running}
              >
                {running
                  ? "Executing Async Saga..."
                  : requiresHitl
                    ? "Approve HITL & Dispatch Intent"
                    : "Sign Intent & Start Saga (Demo)"}
              </button>
            </div>
          </div>

          <div
            style={{
              marginTop: 14,
              paddingTop: 14,
              borderTop: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <span className="muted" style={{ fontSize: 11.5 }}>
              Live Async Saga State Machine
            </span>
            <SagaStepper state={sagaState} />
          </div>
        </section>

        {/* Searchable Recent Cross-Chain Sagas Table */}
        <section className="card">
          <div className="card-head" style={{ flexWrap: "wrap" }}>
            <div className="search-wrap" style={{ maxWidth: 320 }}>
              <IconSearch size={14} />
              <input
                className="input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search intents, solvers, assets..."
                aria-label="Search recent sagas"
              />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() =>
                  setStateFilter((prev) =>
                    prev === "ALL" ? "SETTLED" : prev === "SETTLED" ? "LEG_DISPATCHED" : "ALL",
                  )
                }
              >
                <IconSliders size={13} />
                <span>Filter: {stateFilter}</span>
              </button>
              <button type="button" className="btn sm ghost" onClick={exportIntentsCsv}>
                <IconDownload size={13} />
                <span>Export</span>
              </button>
            </div>
          </div>

          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 34 }} />
                  <th>Intent ID</th>
                  <th>Asset</th>
                  <th>Amount</th>
                  <th>Route / Solver</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredIntents.map((intent) => {
                  const checked = Boolean(selectedIds[intent.intentId]);
                  return (
                    <tr key={intent.intentId} className={checked ? "selected" : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          className="t-checkbox"
                          checked={checked}
                          onChange={() => toggleRow(intent.intentId)}
                          aria-label={`Select intent ${intent.intentId}`}
                        />
                      </td>
                      <td className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }}>
                        {intent.intentId}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span
                            className={`asset-avatar ${intent.assetId === "bAAPL" ? "aapl" : "cspx"}`}
                          >
                            {intent.assetId === "bAAPL" ? "AP" : "SP"}
                          </span>
                          <div>
                            <div style={{ fontWeight: 500, fontSize: 12.5 }}>{intent.assetId}</div>
                            <div className="muted" style={{ fontSize: 10.5 }}>
                              {intent.destChain}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>
                        {formatUsdc7d(intent.amountIn7d)}
                      </td>
                      <td className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                        {intent.winningSolver ?? "—"}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <span className={`pill ${STATUS_BADGE[intent.state].cls}`}>
                          <span className="pill-dot" />
                          {STATUS_BADGE[intent.state].label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {filteredIntents.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                      No sagas match &ldquo;{searchQuery}&rdquo;
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* RIGHT INSPECTOR RAIL (Matching terminal_inspo.png) */}
      <aside className="t-cockpit-rail" aria-label="Passport and limits sidebar">
        <div className="search-wrap">
          <IconSearch size={14} />
          <input
            className="input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search anything..."
            aria-label="Global terminal search"
          />
        </div>

        {/* Toggle + CTA row */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn${cardMode === "PASSPORT" ? " active" : ""}`}
              onClick={() => setCardMode("PASSPORT")}
              style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: cardMode === "PASSPORT" ? "var(--ok)" : "var(--text-muted)",
                }}
              />
              Passport
            </button>
            <button
              type="button"
              className={`seg-btn${cardMode === "VAULT" ? " active" : ""}`}
              onClick={() => setCardMode("VAULT")}
            >
              W-Vault
            </button>
          </div>
          <Link href="/policy" className="btn primary sm">
            <IconPlus size={13} />
            <span>Edit Policy</span>
          </Link>
        </div>

        {/* Signature Metallic Smart-Account Card */}
        <div className="metallic-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <IconWave size={16} style={{ color: "rgba(255,255,255,0.65)" }} />
            <div style={{ textAlign: "right" }}>
              <div className="mono" style={{ fontSize: 12, letterSpacing: "0.08em", color: "#f4f4f5" }}>
                {cardMode === "PASSPORT" ? "**** **** 000A" : "CAP-84 •••• 0001"}
              </div>
              <div className="mono" style={{ fontSize: 9.5, color: "rgba(255,255,255,0.48)" }}>
                P30 / 180d TTL
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="metallic-chip" />
            <span className="mono" style={{ fontSize: 10, color: "rgba(255,255,255,0.52)" }}>
              {cardMode === "PASSPORT" ? "HITL ≥ $2,000 · 50 bps DRIFT" : "VIRTUAL SUB-BALANCE"}
            </span>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 10 }}>
            <div>
              <div style={{ fontSize: 10, color: "rgba(255,255,255,0.48)", marginBottom: 3 }}>
                {cardMode === "PASSPORT" ? "Smart Account Owner" : "Muxed Treasury Contract"}
              </div>
              <StrKeyBadge address={cardMode === "PASSPORT" ? DEMO_OWNER_G : DEMO_VAULT_W} />
            </div>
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

        {/* Quick Actions */}
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 500, marginBottom: 9, color: "#e4e4e7" }}>
            Quick Action
          </div>
          <div className="quick-actions-row">
            <Link href="/treasury" className="quick-pill">
              <IconPlus size={12} /> Deposit
            </Link>
            <button type="button" className="quick-pill" onClick={focusComposer}>
              <IconArrowUpRight size={12} /> Route
            </button>
            <Link href="/passport" className="quick-pill">
              <IconArrowDownLeft size={12} /> Check
            </Link>
            <button
              type="button"
              className="t-icon-btn"
              aria-label="Reset saga simulator"
              onClick={() => setSagaState("INTENT_CREATED")}
              style={{ width: 34, height: 34 }}
            >
              <IconRefresh size={13} />
            </button>
          </div>
        </div>

        {/* Segmented Policy Exposure Meter (Smart Spending Limits inspired) */}
        <section className="card">
          <div className="card-head" style={{ marginBottom: 6 }}>
            <h3>Daily Policy Limit</h3>
            <span className="pill ok" style={{ fontSize: 10, padding: "2px 8px" }}>
              Active
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
            <span
              className="tabular"
              style={{ fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 500 }}
            >
              ${exposureUsed.toLocaleString()} used
            </span>
            <span className="muted">from ${exposureCap.toLocaleString()} cap</span>
          </div>

          <div style={{ marginTop: 14, fontSize: 11.5, color: "var(--text-secondary)" }}>
            Exposure Breakdown
          </div>
          <div className="limit-segments" aria-label="Policy cap utilization 70 percent">
            {LIMIT_SEGMENTS.map((cls, i) => (
              <div key={i} className={`limit-seg${cls ? ` ${cls}` : ""}`} />
            ))}
          </div>
          <div className="limit-legend">
            <div className="limit-legend-item">
              <span className="swatch" style={{ background: "#e84e14" }} />
              <span>bAAPL (27%)</span>
            </div>
            <div className="limit-legend-item">
              <span className="swatch" style={{ background: "#f5f5f5" }} />
              <span>bCSPX (35%)</span>
            </div>
            <div className="limit-legend-item">
              <span className="swatch" style={{ background: "#ff9452" }} />
              <span>In Flight (18%)</span>
            </div>
            <div className="limit-legend-item">
              <span className="swatch" style={{ background: "rgba(255,255,255,0.22)" }} />
              <span>Headroom (20%)</span>
            </div>
          </div>
        </section>

        {/* Scheduled / Pending Attestations */}
        <section className="card">
          <div className="card-head" style={{ marginBottom: 10 }}>
            <h3>Active Attestations</h3>
            <Link href="/ledger" className="t-icon-btn" style={{ width: 26, height: 26 }} aria-label="Open ledger">
              <IconPlus size={12} />
            </Link>
          </div>
          <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span className="asset-avatar cspx">SP</span>
                <div>
                  <div style={{ fontSize: 12.5, fontWeight: 500 }}>bCSPX · Base Sepolia</div>
                  <div className="muted mono" style={{ fontSize: 10.5 }}>
                    0x3c10…a4f2 · CCTP Iris
                  </div>
                </div>
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span className="mono" style={{ fontSize: 13.5, fontWeight: 500 }}>
                $1,000.00
              </span>
              <span className="pill warn">
                <span className="pill-dot" />
                Dispatched
              </span>
            </div>
          </div>
          <Link href="/ledger" className="btn ghost sm" style={{ width: "100%", marginTop: 10 }}>
            View All Sagas
          </Link>
        </section>
      </aside>
    </div>
  );
}
