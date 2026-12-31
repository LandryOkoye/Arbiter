"use client";

import type { SagaState } from "@arbiter/types";
import { ProvenanceBadge, RiskCheckCard, SagaStepper, StrKeyBadge } from "@arbiter/ui";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  ArbiterMark,
  IconArrowDownLeft,
  IconArrowUpRight,
  IconDownload,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSliders,
  IconVault,
  IconWave,
} from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import { apiFetch } from "@/lib/api";
import {
  DEMO_FLOW_SERIES,
  DEMO_INTENTS,
  DEMO_OWNER_G,
  DEMO_VAULT_W,
  formatUsdc7d,
  type FlowMetricKey,
  type FlowRangeKey,
} from "@/lib/demo-data";

interface ServerTermsResponse {
  intentId: string;
  terms: {
    intentId: string;
    ownerAddress: string;
    assetId: string;
    destChain: string;
    destRecipient: string;
    destRecipientAddress: string;
    amountIn7d: string;
    minOutRaw: string;
    ttlSec: number;
    auctionDurationSec: number;
  };
  termsHash: string;
  minOutRaw: string;
  requiresHitl: boolean;
  nonce: string | null;
  expiresAtMs: number | null;
  signingMessage: string | null;
}

const METRIC_LABELS: Record<FlowMetricKey, string> = {
  NOTIONAL: "Volume",
  SOLVER_A: "Gear A",
  DIRECT_B: "Gear B",
};

const FILTER_ORDER: Array<"ALL" | SagaState> = ["ALL", "SETTLED", "LEG_DISPATCHED", "REFUNDED"];

const FILTER_LABELS: Record<"ALL" | SagaState, string> = {
  ALL: "All",
  INTENT_CREATED: "Created",
  AUCTION_OPEN: "Auction",
  LEG_DISPATCHED: "Dispatched",
  SETTLED: "Settled",
  TIMED_OUT: "Timed out",
  REFUNDED: "Refunded",
};

const STATUS_BADGE: Record<SagaState, { label: string; cls: string }> = {
  INTENT_CREATED: { label: "Created", cls: "" },
  AUCTION_OPEN: { label: "Auction", cls: "warn" },
  LEG_DISPATCHED: { label: "Dispatched", cls: "warn" },
  SETTLED: { label: "Settled", cls: "ok" },
  TIMED_OUT: { label: "Timed out", cls: "bad" },
  REFUNDED: { label: "Refunded", cls: "bad" },
};

const EXPOSURE_CAP = 5_000;
const EXPOSURE_SLICES = [
  { key: "bAAPL", label: "bAAPL settled", amount: 500, color: "#ededed" },
  { key: "bCSPX", label: "bCSPX settled", amount: 700, color: "#85858b" },
  { key: "flight", label: "In flight", amount: 1_000, color: "#ff641a" },
] as const;

const EXPOSURE_USED = EXPOSURE_SLICES.reduce((sum, slice) => sum + slice.amount, 0);
const EXPOSURE_HEADROOM = Math.max(0, EXPOSURE_CAP - EXPOSURE_USED);

function formatUsd(value: number): string {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatAxisTick(value: number): string {
  if (value <= 0) return "$0";
  if (value >= 1000) return `$${Math.round(value / 1000)}k`;
  return `$${Math.round(value)}`;
}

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
  const wallet = useWallet();
  const [command, setCommand] = useState("Buy $500 of bAAPL on Base Sepolia under 50 bps slippage");
  const [asset, setAsset] = useState<"bAAPL" | "bCSPX">("bAAPL");
  const [amount, setAmount] = useState("500");
  const [slippage, setSlippage] = useState("50");
  const [gearMode, setGearMode] = useState<"HYBRID" | "DIRECT_ONLY">("HYBRID");
  const [sagaState, setSagaState] = useState<SagaState>("INTENT_CREATED");
  const [running, setRunning] = useState(false);
  const [submitNote, setSubmitNote] = useState<string | null>(null);
  const [destRecipient, setDestRecipient] = useState("");
  const [serverTerms, setServerTerms] = useState<ServerTermsResponse | null>(null);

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

  useEffect(() => {
    setServerTerms(null);
  }, [asset, amount, slippage, destRecipient, wallet.address]);

  const amountNum = Number(amount || "0");
  const slippageNum = Number(slippage || "0");
  const requiresHitl = amountNum >= 2000;
  const approvalRequired = serverTerms ? serverTerms.requiresHitl : requiresHitl;
  const allowed =
    amountNum > 0 &&
    amountNum <= 5000 &&
    slippageNum >= 0 &&
    slippageNum <= 100 &&
    /^0x[0-9a-fA-F]{40}$/.test(destRecipient);
  const refPrice = asset === "bCSPX" ? 580 : 200;
  const expectedShares = amountNum > 0 ? ((amountNum * 0.9975) / refPrice).toFixed(4) : "0.0000";

  const violations: string[] = [];
  if (amountNum <= 0) violations.push("Enter a positive USDC amount");
  if (amountNum > 5000) violations.push("Exceeds policy passport max trade size ($5,000.00)");
  if (slippageNum < 0) violations.push("Slippage bps cannot be negative");
  if (slippageNum > 100) violations.push("Slippage exceeds policy passport cap (100 bps)");
  if (destRecipient && !/^0x[0-9a-fA-F]{40}$/.test(destRecipient)) {
    violations.push("Destination recipient must be a valid EVM address");
  }

  const flowPoints = DEMO_FLOW_SERIES[flowRange][flowMetric];
  const rawMax = Math.max(...flowPoints.map((p) => p.value), 1);
  const chartCeiling = Math.ceil(rawMax / 5000) * 5000 || 5000;
  const yTicks = [chartCeiling, chartCeiling * 0.66, chartCeiling * 0.33, 0];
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

  const inFlightIntents = useMemo(
    () => DEMO_INTENTS.filter((i) => i.state === "LEG_DISPATCHED" || i.state === "AUCTION_OPEN"),
    [],
  );

  const allFilteredSelected =
    filteredIntents.length > 0 && filteredIntents.every((i) => Boolean(selectedIds[i.intentId]));

  function toggleAllFiltered() {
    if (allFilteredSelected) {
      setSelectedIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const intent of filteredIntents) next[intent.intentId] = true;
    setSelectedIds(next);
  }

  function cycleFilter() {
    const idx = FILTER_ORDER.indexOf(stateFilter);
    setStateFilter(FILTER_ORDER[(idx + 1) % FILTER_ORDER.length] ?? "ALL");
  }

  function parseDraft() {
    const m = command.match(/\$?(\d+(?:\.\d+)?)/);
    if (m?.[1]) setAmount(m[1]);
    if (/bcspx|s&p/i.test(command)) setAsset("bCSPX");
    if (/baapl|apple/i.test(command)) setAsset("bAAPL");
    const s = command.match(/(\d+)\s*bps/i);
    if (s?.[1]) setSlippage(s[1]);
  }

  useEffect(() => {
    if (wallet.lastSagaEvent?.state) {
      setSagaState(wallet.lastSagaEvent.state as SagaState);
      setSubmitNote(
        `Live stream: ${wallet.lastSagaEvent.intentId.slice(0, 10)}… → ${wallet.lastSagaEvent.state}`,
      );
    }
  }, [wallet.lastSagaEvent]);

  async function simulateSaga() {
    if (!allowed || running) return;
    setSubmitNote(null);

    const headers: Record<string, string> = {};
    if (wallet.accessToken) {
      headers["Authorization"] = `Bearer ${wallet.accessToken}`;
    }

    const trade = {
      ownerAddress: wallet.address ?? "",
      destChain: "base-sepolia",
      destRecipient,
      assetId: asset,
      amountIn7d: String(Math.round(amountNum * 1e7)),
      maxSlippageBps: slippageNum,
    };

    if (wallet.apiOnline && wallet.address) {
      setRunning(true);
      try {
        if (!serverTerms) {
          const terms = await apiFetch<ServerTermsResponse>("/v1/intents/terms", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify(trade),
          });
          setServerTerms(terms);
          setSubmitNote(
            `Server terms received. termsHash ${terms.termsHash.slice(0, 16)}… minOutRaw ${terms.minOutRaw}`,
          );
          setRunning(false);
          return;
        }

        if (serverTerms.requiresHitl) {
          if (!serverTerms.signingMessage || !serverTerms.nonce) {
            throw new Error("Server terms missing HITL signing challenge");
          }
          const signature = await wallet.signAuthMessage(serverTerms.signingMessage);
          await apiFetch<{ signature: string }>("/v1/intents/hitl-approve", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify({
              ownerAddress: wallet.address,
              intentId: serverTerms.intentId,
              signature,
              termsHash: serverTerms.termsHash,
              nonce: serverTerms.nonce,
            }),
          });
        }

        let created: { intentId: string; state: SagaState };
        try {
          created = await apiFetch<{ intentId: string; state: SagaState }>("/v1/intents", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...headers },
            body: JSON.stringify({
              ...trade,
              intentId: serverTerms.intentId,
              venue: "mock-rwa",
              issuer: "backed",
            }),
          });
        } catch (err) {
          setServerTerms(null);
          throw err;
        }
        setSagaState(created.state);
        setSubmitNote(`Queued intent ${created.intentId.slice(0, 14)}… in Postgres and WebSocket stream`);
        setServerTerms(null);
      } catch (err) {
        setSubmitNote(`Intent error: ${(err as Error).message}`);
      } finally {
        setRunning(false);
      }
      return;
    }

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

  const usedPct = Math.round((EXPOSURE_USED / EXPOSURE_CAP) * 100);

  return (
    <div className="t-cockpit">
      {/* Main settlement desk column */}
      <div className="t-cockpit-main">
        <div className="t-toolbar">
          <div className="t-toolbar-actions">
            <button type="button" className="btn primary" onClick={focusComposer}>
              <IconPlus size={16} />
              <span>New intent</span>
            </button>
            <Link href="/treasury" className="btn">
              <IconVault size={16} />
              <span>Manage vault</span>
            </Link>
            <button type="button" className="btn ghost" onClick={exportIntentsCsv}>
              <IconDownload size={16} />
              <span>Export CSV</span>
            </button>
          </div>
          <div className="t-toolbar-meta mono">
            <span className="t-status-dot warn" />
            <span>P30 · Two-gear router · Demo data</span>
          </div>
        </div>

        {/* Stat row — numbers, label, and grounded context only */}
        <div className="grid-3">
          <div className="kpi-card">
            <span className="kpi-label">Total vault liquidity</span>
            <div className="kpi">{formatUsd(23_750)}</div>
            <span className="kpi-meta">$4,250.00 liquid USDC</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Idle yield parked</span>
            <div className="kpi">{formatUsd(18_500)}</div>
            <span className="kpi-meta">4.6% APY target · 77.9% of vault</span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Active escrow locks</span>
            <div className="kpi">{formatUsd(1_000)}</div>
            <span className="kpi-meta">
              {inFlightIntents.length} {inFlightIntents.length === 1 ? "saga" : "sagas"} in flight
            </span>
          </div>
        </div>

        {/* Moment 1: Settlement flow chart */}
        <section className="card" aria-label="Settlement flow chart">
          <div
            className="card-head"
            style={{ alignItems: "flex-start", flexWrap: "wrap", marginBottom: 16 }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span className="kpi-label">
                Settlement flow · {flowRange === "WEEKLY" ? "Rolling 11 sessions" : "Rolling 11 months"}
              </span>
              <div className="kpi">{formatUsd(flowTotal)}</div>
            </div>
            <div className="seg-group" role="group" aria-label="Chart range">
              <button
                type="button"
                className={`seg-btn${flowRange === "WEEKLY" ? " active" : ""}`}
                onClick={() => setFlowRange("WEEKLY")}
              >
                Weekly
              </button>
              <button
                type="button"
                className={`seg-btn${flowRange === "MONTHLY" ? " active" : ""}`}
                onClick={() => setFlowRange("MONTHLY")}
              >
                Monthly
              </button>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div className="seg-group" role="tablist" aria-label="Execution gear metric">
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
              <span className="muted mono" style={{ fontVariantNumeric: "tabular-nums" }}>
                {activePoint.label} ·{" "}
                <span style={{ color: "var(--text)" }}>{formatUsd(activePoint.value)}</span> ·{" "}
                {activePoint.fills} fills
              </span>
            )}
          </div>

          <div className="chart-shell">
            <div className="chart-plot">
              <div className="chart-y-axis" aria-hidden="true">
                {yTicks.map((tick) => (
                  <span key={tick}>{formatAxisTick(tick)}</span>
                ))}
              </div>
              <div className="chart-stage">
                <div className="chart-grid-lines" aria-hidden="true">
                  {yTicks.map((tick) => (
                    <div key={tick} className="chart-grid-line" />
                  ))}
                </div>
                <div className="chart-bars">
                  {flowPoints.map((pt, idx) => {
                    const ratio = Math.max(0.06, Math.min(1, pt.value / chartCeiling));
                    const isActive = idx === selectedBarIdx;
                    return (
                      <button
                        key={pt.label}
                        type="button"
                        className={`chart-bar-slot${isActive ? " active" : ""}`}
                        onClick={() => setSelectedBarIdx(idx)}
                        aria-label={`${pt.label}: ${formatUsd(pt.value)}, ${pt.fills} fills`}
                        aria-pressed={isActive}
                      >
                        {isActive && (
                          <span className="chart-tooltip">{formatUsd(pt.value)}</span>
                        )}
                        <div className="chart-bar-wrap">
                          <div
                            className="chart-bar"
                            style={{ transform: `scaleY(${ratio})` }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="chart-axis-row">
              <span />
              <div className="chart-x-labels">
                {flowPoints.map((pt, idx) => (
                  <span
                    key={pt.label}
                    className={`chart-axis-label${idx === selectedBarIdx ? " active" : ""}`}
                  >
                    {pt.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Agent composer and order ticket */}
        <section ref={composerRef} className="card">
          <div className="card-head">
            <h2>Agent composer</h2>
            <ProvenanceBadge provenance="CANONICAL" pegDriftBps={asset === "bCSPX" ? 8 : 11} />
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
            <div className="search-wrap">
              <IconSearch size={16} />
              <input
                className="input"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Buy $500 of bAAPL under 50 bps"
                aria-label="Trade intent command"
              />
            </div>
            <button type="button" className="btn" onClick={parseDraft}>
              Parse
            </button>
          </div>

          <div className="grid-2" style={{ alignItems: "start" }}>
            <div>
              <div className="field">
                <label htmlFor="asset-select">Target asset</label>
                <select
                  id="asset-select"
                  className="select"
                  value={asset}
                  onChange={(e) => setAsset(e.target.value as "bAAPL" | "bCSPX")}
                >
                  <option value="bAAPL">bAAPL — Backed Apple (Base Sepolia)</option>
                  <option value="bCSPX">bCSPX — Backed S&amp;P 500 (Base Sepolia)</option>
                </select>
              </div>
                <div className="grid-2">
                  <div className="field">
                    <label htmlFor="amount-input">Spend (USDC)</label>
                    <input
                      id="amount-input"
                      className="input mono"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="slippage-input">Max slippage (bps)</label>
                    <input
                      id="slippage-input"
                      className="input mono"
                      value={slippage}
                      onChange={(e) => setSlippage(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="dest-recipient-input">Destination recipient</label>
                    <input
                      id="dest-recipient-input"
                      className="input mono"
                      value={destRecipient}
                      onChange={(e) => setDestRecipient(e.target.value)}
                      placeholder="0x..."
                    />
                  </div>
                </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="gear-select">Execution gear</label>
                <select
                  id="gear-select"
                  className="select"
                  value={gearMode}
                  onChange={(e) => setGearMode(e.target.value as "HYBRID" | "DIRECT_ONLY")}
                >
                  <option value="HYBRID">Hybrid (Gear A auction, Gear B fallback)</option>
                  <option value="DIRECT_ONLY">Gear B direct (CCTP and Axelar GMP)</option>
                </select>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="card-subtle">
                <div className="grid-2" style={{ marginBottom: 16 }}>
                  <div>
                    <div className="muted">Expected output</div>
                    <div
                      className="mono"
                      style={{
                        fontSize: 16,
                        lineHeight: "24px",
                        fontWeight: 500,
                        marginTop: 4,
                        color: "var(--text)",
                      }}
                    >
                      {expectedShares} {asset}
                    </div>
                  </div>
                  <div>
                    <div className="muted">Rail fee and ETA</div>
                    <div
                      className="mono"
                      style={{
                        fontSize: 16,
                        lineHeight: "24px",
                        fontWeight: 500,
                        marginTop: 4,
                        color: "var(--text)",
                      }}
                    >
                      25 bps · ~60s
                    </div>
                  </div>
                </div>
                <ol className="composer-steps">
                  <li>
                    <span className="composer-step-num">1</span>
                    <span>
                      Soroban <span className="mono">intent-escrow</span> validates and locks USDC
                    </span>
                  </li>
                  <li>
                    <span className="composer-step-num">2</span>
                    <span>
                      Capital rail: <strong>Circle CCTP (D27)</strong> with Iris attestation
                    </span>
                  </li>
                  <li>
                    <span className="composer-step-num">3</span>
                    <span>
                      Destination swap on <strong>Base Sepolia</strong>
                    </span>
                  </li>
                  <li>
                    <span className="composer-step-num">4</span>
                    <span>
                      <strong>Axelar GMP</strong> returns canonical fill proof
                    </span>
                  </li>
                </ol>
              </div>

              <RiskCheckCard
                result={{ allowed, requiresHitl: approvalRequired, violations, checkedAtMs: Date.now() }}
              />

              {serverTerms && (
                <div className="card-subtle" aria-label="Server terms" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div className="muted">Server terms</div>
                  <div className="mono" style={{ fontSize: 12, wordBreak: "break-all" }}>
                    <div>intentId: {serverTerms.intentId}</div>
                    <div>asset: {serverTerms.terms.assetId}</div>
                    <div>amount: {serverTerms.terms.amountIn7d} (7d)</div>
                    <div>chain: {serverTerms.terms.destChain}</div>
                    <div>recipient: {serverTerms.terms.destRecipientAddress}</div>
                    <div>minOutRaw: {serverTerms.minOutRaw}</div>
                    <div>termsHash: {serverTerms.termsHash}</div>
                    <div>ttlSec: {serverTerms.terms.ttlSec} · auction: {serverTerms.terms.auctionDurationSec}s</div>
                    <div>requiresHitl: {String(serverTerms.requiresHitl)}</div>
                    {serverTerms.nonce && <div>nonce: {serverTerms.nonce}</div>}
                    {serverTerms.expiresAtMs && (
                      <div>expires: {new Date(serverTerms.expiresAtMs).toISOString()}</div>
                    )}
                  </div>
                  {serverTerms.signingMessage && (
                    <pre
                      className="mono"
                      style={{
                        fontSize: 12,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        margin: 0,
                      }}
                    >
                      {serverTerms.signingMessage}
                    </pre>
                  )}
                </div>
              )}

              <button
                type="button"
                className="btn primary"
                style={{ width: "100%" }}
                onClick={() => void simulateSaga()}
                disabled={!allowed || running}
              >
                {running
                  ? "Executing async saga"
                  : wallet.apiOnline && wallet.address
                    ? !serverTerms
                      ? "Fetch server terms"
                      : serverTerms.requiresHitl
                        ? "Sign terms and submit"
                        : "Submit intent"
                    : approvalRequired
                      ? "Approve and simulate saga"
                      : "Simulate saga"}
              </button>
              {submitNote && (
                <div className="muted mono" style={{ color: "var(--text-secondary)" }}>
                  {submitNote}
                </div>
              )}
            </div>
          </div>

          <div
            style={{
              marginTop: 20,
              paddingTop: 16,
              borderTop: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <span className="muted">Saga state</span>
            <SagaStepper state={sagaState} />
          </div>
        </section>

        {/* Recent cross-chain sagas table */}
        <section className="card">
          <div className="card-head" style={{ flexWrap: "wrap" }}>
            <div className="search-wrap" style={{ maxWidth: 320 }}>
              <IconSearch size={16} />
              <input
                className="input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search intents, solvers, assets"
                aria-label="Search recent sagas"
              />
            </div>
            <button type="button" className="btn sm ghost" onClick={cycleFilter}>
              <IconSliders size={16} />
              <span>Filter: {FILTER_LABELS[stateFilter]}</span>
            </button>
          </div>

          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th style={{ width: 40 }}>
                    <input
                      type="checkbox"
                      className="t-checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleAllFiltered}
                      aria-label="Select all visible intents"
                    />
                  </th>
                  <th>Intent ID</th>
                  <th>Asset</th>
                  <th>Solver route</th>
                  <th className="num">Amount</th>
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
                          <span className="asset-avatar">
                            {intent.assetId === "bAAPL" ? "AP" : "SP"}
                          </span>
                          <div>
                            <div style={{ fontWeight: 500 }}>{intent.assetId}</div>
                            <div className="muted">{intent.destChain}</div>
                          </div>
                        </div>
                      </td>
                      <td
                        className="mono"
                        style={{ fontSize: 12, color: "var(--text-secondary)", whiteSpace: "nowrap" }}
                      >
                        {intent.winningSolver ?? "—"}
                      </td>
                      <td className="mono num" style={{ whiteSpace: "nowrap" }}>
                        {formatUsdc7d(intent.amountIn7d)}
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

      {/* Right inspector rail */}
      <aside className="t-cockpit-rail" aria-label="Passport and policy rail">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <div className="seg-group" role="tablist" aria-label="Account card view">
            <button
              type="button"
              role="tab"
              aria-selected={cardMode === "PASSPORT"}
              className={`seg-btn${cardMode === "PASSPORT" ? " active" : ""}`}
              onClick={() => setCardMode("PASSPORT")}
            >
              Passport
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={cardMode === "VAULT"}
              className={`seg-btn${cardMode === "VAULT" ? " active" : ""}`}
              onClick={() => setCardMode("VAULT")}
            >
              W-Vault
            </button>
          </div>
          <Link href="/policy" className="btn sm">
            Edit policy
          </Link>
        </div>

        {/* Moment 2: Anodized graphite account card */}
        <div className="metallic-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <IconWave size={16} style={{ color: "var(--text-secondary)" }} />
            <div style={{ textAlign: "right" }}>
              <div className="mono" style={{ fontSize: 12, lineHeight: "16px", color: "var(--text)" }}>
                {cardMode === "PASSPORT" ? "•••• •••• 000A" : "CAP-84 •••• 0001"}
              </div>
              <div className="mono muted" style={{ marginTop: 4 }}>
                P30 · 180d TTL
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div className="metallic-chip" aria-hidden="true" />
            <span className="mono" style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-secondary)" }}>
              {cardMode === "PASSPORT" ? "HITL ≥ $2,000.00 · 50 bps" : "Muxed sub-balance"}
            </span>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 8 }}>
            <div>
              <div className="muted" style={{ marginBottom: 4 }}>
                {cardMode === "PASSPORT" ? "Smart account owner" : "Treasury contract"}
              </div>
              <StrKeyBadge address={cardMode === "PASSPORT" ? DEMO_OWNER_G : DEMO_VAULT_W} />
            </div>
            <div
              style={
                {
                  color: "var(--text)",
                  "--mark-cutout": "#171719",
                } as CSSProperties
              }
            >
              <ArbiterMark size={20} />
            </div>
          </div>
        </div>

        {/* Quick actions */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="kpi-label">Quick actions</span>
          <div className="quick-actions-row">
            <Link href="/treasury" className="quick-pill">
              <IconPlus size={16} />
              <span>Deposit</span>
            </Link>
            <button type="button" className="quick-pill" onClick={focusComposer}>
              <IconArrowUpRight size={16} />
              <span>Route</span>
            </button>
            <Link href="/passport" className="quick-pill">
              <IconArrowDownLeft size={16} />
              <span>Check</span>
            </Link>
            <button
              type="button"
              className="t-icon-btn"
              aria-label="Reset saga simulator"
              onClick={() => setSagaState("INTENT_CREATED")}
              style={{ width: 36, height: 36 }}
            >
              <IconRefresh size={16} />
            </button>
          </div>
        </div>

        {/* Daily policy limit — mathematically exact proportional bar */}
        <section className="card">
          <div className="card-head" style={{ marginBottom: 8 }}>
            <h3>Daily policy limit</h3>
            <span className="pill ok">
              <span className="pill-dot" />
              Active
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span
              className="mono"
              style={{ fontSize: 20, lineHeight: "24px", fontWeight: 500, color: "var(--text)" }}
            >
              {formatUsd(EXPOSURE_USED)}
            </span>
            <span className="muted mono">
              {usedPct}% of {formatUsd(EXPOSURE_CAP)} daily cap
            </span>
          </div>

          <div
            className="exposure-bar"
            role="img"
            aria-label={`${usedPct}% of ${formatUsd(EXPOSURE_CAP)} daily policy limit used`}
          >
            {EXPOSURE_SLICES.map((slice) => (
              <div
                key={slice.key}
                className="exposure-seg"
                style={{
                  width: `${(slice.amount / EXPOSURE_CAP) * 100}%`,
                  background: slice.color,
                }}
              />
            ))}
          </div>

          <div className="exposure-legend">
            {EXPOSURE_SLICES.map((slice) => (
              <div key={slice.key} className="exposure-legend-row">
                <span className="exposure-legend-label">
                  <span className="swatch" style={{ background: slice.color }} />
                  <span>{slice.label}</span>
                </span>
                <span className="mono" style={{ color: "var(--text)" }}>
                  {formatUsd(slice.amount)} ({Math.round((slice.amount / EXPOSURE_CAP) * 100)}%)
                </span>
              </div>
            ))}
            <div className="exposure-legend-row">
              <span className="exposure-legend-label">
                <span className="swatch" style={{ background: "rgba(237, 237, 237, 0.14)" }} />
                <span>Headroom</span>
              </span>
              <span className="mono">
                {formatUsd(EXPOSURE_HEADROOM)} ({100 - usedPct}%)
              </span>
            </div>
          </div>
        </section>

        {/* Active attestations derived from in-flight intents */}
        <section className="card">
          <div className="card-head" style={{ marginBottom: 12 }}>
            <h3>Active attestations</h3>
            <Link
              href="/ledger"
              className="t-icon-btn"
              style={{ width: 28, height: 28 }}
              aria-label="Open clearing ledger"
            >
              <IconPlus size={16} />
            </Link>
          </div>
          {inFlightIntents.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {inFlightIntents.map((intent) => (
                <div
                  key={intent.intentId}
                  className="card-subtle"
                  style={{ display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="asset-avatar">
                      {intent.assetId === "bAAPL" ? "AP" : "SP"}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, lineHeight: "20px", fontWeight: 500 }}>
                        {intent.assetId} · {intent.destChain}
                      </div>
                      <div className="muted mono">
                        {intent.intentId} · CCTP Iris
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span className="mono" style={{ fontSize: 14, fontWeight: 500 }}>
                      {formatUsdc7d(intent.amountIn7d)}
                    </span>
                    <span className={`pill ${STATUS_BADGE[intent.state].cls}`}>
                      <span className="pill-dot" />
                      {STATUS_BADGE[intent.state].label}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              No cross-chain attestations in flight
            </p>
          )}
          <Link href="/ledger" className="btn ghost sm" style={{ width: "100%", marginTop: 12 }}>
            View all sagas
          </Link>
        </section>
      </aside>
    </div>
  );
}
