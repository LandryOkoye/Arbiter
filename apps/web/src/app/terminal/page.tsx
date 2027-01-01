"use client";

import { getAssetConfig } from "@arbiter/config";
import type { SagaState } from "@arbiter/types";
import { ProvenanceBadge, RiskCheckCard, SagaStepper, StrKeyBadge } from "@arbiter/ui";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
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
import {
  apiFetch,
  authHeaders,
  exportRowsToCsv,
  formatFriendlyError,
  formatUsd,
  formatUsdc7d,
  shortId,
  usdcTo7d,
  type ApiIntent,
  type ApiNavSnapshotEnvelope,
  type ApiPolicyMirror,
  type TreasurySummaryResponse,
  type UnsignedTxResponse,
} from "@/lib/api";

type FlowMetricKey = "NOTIONAL" | "SOLVER_A" | "DIRECT_B";
type FlowRangeKey = "WEEKLY" | "MONTHLY";

interface FlowPoint {
  label: string;
  value: number;
  fills: number;
}

interface ServerTermsResponse {
  intentId: string;
  terms: {
    intentId: string;
    ownerAddress: string;
    assetId: string;
    assetDecimals?: number;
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
  navSnapshot?: {
    referencePrice7d: string;
    spotPrice7d: string;
    pegDriftBps: number;
    observedAtMs: number;
    source: string;
  };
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

function formatAxisTick(value: number): string {
  if (value <= 0) return "$0";
  if (value >= 1000) return `$${Math.round(value / 1000)}k`;
  return `$${Math.round(value)}`;
}

function buildFlowBuckets(
  intents: ApiIntent[],
  range: FlowRangeKey,
  metric: FlowMetricKey,
): FlowPoint[] {
  const now = new Date();
  const buckets: Array<{ key: string; label: string; value: number; fills: number }> = [];

  if (range === "WEEKLY") {
    for (let i = 10; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
      buckets.push({ key, label, value: 0, fills: 0 });
    }
  } else {
    for (let i = 10; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      const label = d.toLocaleDateString("en-US", { month: "short" });
      buckets.push({ key, label, value: 0, fills: 0 });
    }
  }

  const index = new Map(buckets.map((b, idx) => [b.key, idx]));
  for (const intent of intents) {
    if (metric === "SOLVER_A" && intent.gear !== "SOLVER_AUCTION") continue;
    if (metric === "DIRECT_B" && intent.gear !== "DIRECT_ROUTE") continue;
    const ms = Number(intent.createdAtMs);
    if (!Number.isFinite(ms)) continue;
    const d = new Date(ms);
    const key =
      range === "WEEKLY"
        ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
        : `${d.getFullYear()}-${d.getMonth()}`;
    const idx = index.get(key);
    if (idx === undefined) continue;
    const bucket = buckets[idx];
    if (!bucket) continue;
    bucket.value += Number(intent.amountIn7d) / 1e7;
    bucket.fills += 1;
  }

  return buckets.map(({ label, value, fills }) => ({ label, value, fills }));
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

  const [intents, setIntents] = useState<ApiIntent[]>([]);
  const [treasury, setTreasury] = useState<TreasurySummaryResponse | null>(null);
  const [policy, setPolicy] = useState<ApiPolicyMirror | null>(null);
  const [navFeeds, setNavFeeds] = useState<Record<string, ApiNavSnapshotEnvelope>>({});
  const [loadingData, setLoadingData] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [flowMetric, setFlowMetric] = useState<FlowMetricKey>("NOTIONAL");
  const [flowRange, setFlowRange] = useState<FlowRangeKey>("WEEKLY");
  const [selectedBarIdx, setSelectedBarIdx] = useState(10);
  const [searchQuery, setSearchQuery] = useState("");
  const [stateFilter, setStateFilter] = useState<"ALL" | SagaState>("ALL");
  const [cardMode, setCardMode] = useState<"PASSPORT" | "VAULT">("PASSPORT");
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const composerRef = useRef<HTMLDivElement | null>(null);

  const loadWorkspaceData = useCallback(async () => {
    if (!wallet.apiOnline) {
      setIntents([]);
      setTreasury(null);
      setPolicy(null);
      setNavFeeds({});
      setLoadError(null);
      return;
    }
    setLoadingData(true);
    setLoadError(null);
    try {
      const intentPath = wallet.address
        ? `/v1/intents?owner=${encodeURIComponent(wallet.address)}`
        : "/v1/intents";
      const [intentRows, treasuryRes, policyRes, navRows] = await Promise.all([
        apiFetch<ApiIntent[]>(intentPath),
        wallet.address
          ? apiFetch<TreasurySummaryResponse>(`/v1/treasury/${wallet.address}`).catch(() => null)
          : Promise.resolve(null),
        wallet.address
          ? apiFetch<ApiPolicyMirror | null>(`/v1/policy/${wallet.address}`).catch(() => null)
          : Promise.resolve(null),
        apiFetch<ApiNavSnapshotEnvelope[]>("/v1/oracle/nav").catch(() => []),
      ]);
      setIntents(intentRows);
      setTreasury(treasuryRes);
      setPolicy(policyRes);
      const navMap: Record<string, ApiNavSnapshotEnvelope> = {};
      for (const env of navRows) navMap[env.snapshot.assetId] = env;
      setNavFeeds(navMap);
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoadingData(false);
    }
  }, [wallet.address, wallet.apiOnline]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (wallet.lastSagaEvent?.state) {
      const nextState = wallet.lastSagaEvent.state as SagaState;
      setSagaState(nextState);
      setSubmitNote(
        `Order ${shortId(wallet.lastSagaEvent.intentId)} updated: ${STATUS_BADGE[nextState]?.label ?? nextState}`,
      );
      void loadWorkspaceData();
    }
  }, [wallet.lastSagaEvent, loadWorkspaceData]);

  useEffect(() => {
    setServerTerms(null);
  }, [asset, amount, slippage, destRecipient, wallet.address]);

  const assetCfg = getAssetConfig(asset);
  const liveNav = navFeeds[asset] ?? null;
  const activeRefPrice7d =
    serverTerms?.navSnapshot?.referencePrice7d ??
    liveNav?.snapshot.referencePrice7d ??
    (assetCfg ? assetCfg.referencePrice7d.toString() : "2000000000");
  const refPrice = Number(activeRefPrice7d) / 1e7;
  const activePegDriftBps =
    serverTerms?.navSnapshot?.pegDriftBps ?? liveNav?.snapshot.pegDriftBps ?? 0;

  let amountIn7d = "0";
  let amountParseError: string | null = null;
  try {
    amountIn7d = usdcTo7d(amount || "0");
  } catch (err) {
    amountParseError = (err as Error).message;
  }

  const amountNum = Number(amount || "0");
  const slippageNum = Number(slippage || "0");
  const maxTradeLimit = policy ? Number(policy.maxTradeSize7d) / 1e7 : null;
  const maxSlippageCap = policy ? policy.maxSlippageBps : 100;
  const hitlThreshold = policy ? Number(policy.hitlThreshold7d) / 1e7 : null;

  const requiresHitl = hitlThreshold !== null && hitlThreshold > 0 && amountNum >= hitlThreshold;
  const approvalRequired = serverTerms ? serverTerms.requiresHitl : requiresHitl;

  const violations: string[] = [];
  if (amountParseError) {
    violations.push(amountParseError);
  } else if (BigInt(amountIn7d) <= 0n) {
    violations.push("Enter a positive USDC amount");
  } else if (BigInt(amountIn7d) % 10n !== 0n) {
    violations.push("Use up to 6 decimal places for cross-chain transfers.");
  }
  if (maxTradeLimit !== null && maxTradeLimit > 0 && amountNum > maxTradeLimit) {
    violations.push(`Amount is above your max trade limit (${formatUsd(maxTradeLimit)}).`);
  }
  if (!Number.isInteger(slippageNum) || slippageNum < 0) {
    violations.push("Enter a whole number (0 or higher) for max slippage.");
  } else if (slippageNum > maxSlippageCap) {
    violations.push(`Max slippage is above your limit (${maxSlippageCap} bps).`);
  }
  if (!/^0x[0-9a-fA-F]{40}$/.test(destRecipient)) {
    violations.push("Enter a valid 0x destination wallet address.");
  }
  const allowed = violations.length === 0;
  const expectedShares =
    amountNum > 0 && refPrice > 0 ? ((amountNum * 0.9975) / refPrice).toFixed(4) : "0.0000";

  const flowPoints = useMemo(
    () => buildFlowBuckets(intents, flowRange, flowMetric),
    [intents, flowRange, flowMetric],
  );
  const rawMax = Math.max(...flowPoints.map((p) => p.value), 1);
  const chartCeiling = Math.ceil(rawMax / 5000) * 5000 || 5000;
  const yTicks = [chartCeiling, chartCeiling * 0.66, chartCeiling * 0.33, 0];
  const flowTotal = flowPoints.reduce((acc, p) => acc + p.value, 0);
  const activePoint = flowPoints[Math.min(selectedBarIdx, flowPoints.length - 1)] ?? flowPoints[0];

  const filteredIntents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return intents.filter((i) => {
      if (stateFilter !== "ALL" && i.state !== stateFilter) return false;
      if (!q) return true;
      return (
        i.intentId.toLowerCase().includes(q) ||
        i.assetId.toLowerCase().includes(q) ||
        (i.winningSolver ?? "").toLowerCase().includes(q) ||
        i.state.toLowerCase().includes(q)
      );
    });
  }, [intents, searchQuery, stateFilter]);

  const inFlightIntents = useMemo(
    () =>
      intents.filter(
        (i) =>
          i.state === "INTENT_CREATED" ||
          i.state === "AUCTION_OPEN" ||
          i.state === "LEG_DISPATCHED",
      ),
    [intents],
  );

  // Daily policy limit utilization computed from last-24h live intents.
  const exposureStats = useMemo(() => {
    const cutoff = Date.now() - 86_400_000;
    let bAapl = 0;
    let bCspx = 0;
    let inFlight = 0;
    for (const intent of intents) {
      if (Number(intent.createdAtMs) < cutoff) continue;
      if (intent.state === "REFUNDED" || intent.state === "TIMED_OUT") continue;
      const usd = Number(intent.amountIn7d) / 1e7;
      if (intent.state === "SETTLED") {
        if (intent.assetId === "bAAPL") bAapl += usd;
        else bCspx += usd;
      } else {
        inFlight += usd;
      }
    }
    const used = bAapl + bCspx + inFlight;
    const cap = policy ? Number(policy.dailyVolumeCap7d) / 1e7 : 0;
    return {
      cap,
      used,
      headroom: Math.max(0, cap - used),
      usedPct: cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0,
      slices: [
        { key: "bAAPL", label: "bAAPL settled", amount: bAapl, color: "#ededed" },
        { key: "bCSPX", label: "Other settled", amount: bCspx, color: "#85858b" },
        { key: "flight", label: "In flight", amount: inFlight, color: "#ff641a" },
      ],
    };
  }, [intents, policy]);

  const liquidUsd = treasury ? Number(treasury.liquidUsdc7d) / 1e7 : 0;
  const yieldUsd = treasury ? Number(treasury.parkedYieldUsdc7d) / 1e7 : 0;
  const escrowUsd = treasury ? Number(treasury.escrowedUsdc7d) / 1e7 : 0;
  const totalLiquidityUsd = liquidUsd + yieldUsd + escrowUsd;
  const hasTreasury = Boolean(treasury && wallet.address && wallet.apiOnline);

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

  function exportIntentsCsv() {
    const header = "intentId,assetId,destChain,amountIn7d,state,gear,winningSolver,fillProofHash";
    const lines = filteredIntents.map((i) =>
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
    exportRowsToCsv("arbiter-terminal-sagas.csv", header, lines);
  }

  async function submitIntent() {
    if (!allowed || running) return;
    setSubmitNote(null);

    if (!wallet.apiOnline) {
      setSubmitNote("Service is currently unavailable — please try again shortly.");
      return;
    }
    if (!wallet.address) {
      setSubmitNote("Connect Freighter first to place a trade.");
      return;
    }
    if (!wallet.accessToken) {
      setSubmitNote("Click Sign in in the top bar to continue.");
      return;
    }

    const headers = authHeaders(wallet.accessToken);
    const trade = {
      ownerAddress: wallet.address,
      destChain: "base-sepolia",
      destRecipient,
      assetId: asset,
      amountIn7d,
      maxSlippageBps: slippageNum,
    };

    setRunning(true);
    try {
      if (!serverTerms) {
        const terms = await apiFetch<ServerTermsResponse>("/v1/intents/terms", {
          method: "POST",
          headers,
          body: JSON.stringify(trade),
        });
        setServerTerms(terms);
        setSubmitNote("Quote ready — review the summary below and click to continue.");
        return;
      }

      if (serverTerms.requiresHitl) {
        if (!serverTerms.signingMessage || !serverTerms.nonce) {
          throw new Error("Couldn't load the approval prompt. Please try again.");
        }
        const signature = await wallet.signAuthMessage(serverTerms.signingMessage);
        await apiFetch<{ signature: string }>("/v1/intents/hitl-approve", {
          method: "POST",
          headers,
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
          headers,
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
      const hitlRequired = serverTerms.requiresHitl;
      setServerTerms(null);

      // Step 2: Sign on-chain HITL approval (if required) and intent-escrow::create_intent.
      if (hitlRequired) {
        const hitlTx = await apiFetch<UnsignedTxResponse>(
          `/v1/intents/${created.intentId}/tx/hitl-build`,
          {
            method: "POST",
            headers,
            body: JSON.stringify({ ownerAddress: wallet.address }),
          },
        );
        if (hitlTx.unsignedXdr) {
          setSubmitNote("Confirm the approval in Freighter…");
          await wallet.signAndSubmitXdr(hitlTx.unsignedXdr, hitlTx.networkPassphrase, {
            waitForConfirmation: true,
          });
        }
      }

      const createTx = await apiFetch<UnsignedTxResponse>(
        `/v1/intents/${created.intentId}/tx/build`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ ownerAddress: wallet.address }),
        },
      );

      if (createTx.unsignedXdr) {
        setSubmitNote("Confirm the trade in Freighter to lock your USDC…");
        const submitted = await wallet.signAndSubmitXdr(
          createTx.unsignedXdr,
          createTx.networkPassphrase,
        );
        setSubmitNote(`Waiting for network confirmation (tx=${submitted.hash})…`);
        const confirmed = await apiFetch<ApiIntent>(`/v1/intents/${created.intentId}/confirm`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ownerAddress: wallet.address, txHash: submitted.hash }),
        });
        setSagaState(confirmed.state);
        setSubmitNote(
          `Trade submitted and locked (tx=${submitted.hash}). Deadline: ${new Date(Number(confirmed.fillDeadlineMs)).toLocaleTimeString()}.`,
        );
      } else {
        setSubmitNote(
          `Trade saved (${shortId(created.intentId, 10, 6)}), waiting for network setup (${createTx.error ? formatFriendlyError(400, createTx.error) : "not ready yet"}).`,
        );
      }
      await loadWorkspaceData();
    } catch (err) {
      setSubmitNote(`Couldn't place trade: ${(err as Error).message}`);
    } finally {
      setRunning(false);
    }
  }

  function focusComposer() {
    composerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function toggleRow(intentId: string) {
    setSelectedIds((prev) => ({ ...prev, [intentId]: !prev[intentId] }));
  }

  const cardAddress =
    cardMode === "PASSPORT" ? wallet.address : treasury?.vaultContractId || null;

  return (
    <div className="t-cockpit">
      {/* Main settlement desk column */}
      <div className="t-cockpit-main">
        {loadError && (
          <div className="t-wallet-error" role="alert">
            Failed to load terminal data: {loadError}
          </div>
        )}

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
            <button
              type="button"
              className="btn ghost"
              disabled={filteredIntents.length === 0}
              onClick={exportIntentsCsv}
            >
              <IconDownload size={16} />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={loadingData || !wallet.apiOnline}
              onClick={() => void loadWorkspaceData()}
            >
              <IconRefresh size={16} />
              <span>{loadingData ? "Refreshing" : "Refresh"}</span>
            </button>
          </div>
          <div className="t-toolbar-meta mono">
            <span className={`t-status-dot ${wallet.apiOnline ? "ok" : "warn"}`} />
            <span>
              {wallet.apiOnline
                ? `P30 · Live API · ${intents.length} intents`
                : "P30 · API offline"}
            </span>
          </div>
        </div>

        {/* Stat row — live Soroban vault + Postgres escrow */}
        <div className="grid-3">
          <div className="kpi-card">
            <span className="kpi-label">Total vault liquidity</span>
            <div className="kpi">{hasTreasury ? formatUsd(totalLiquidityUsd) : "—"}</div>
            <span className="kpi-meta">
              {hasTreasury
                ? `${formatUsd(liquidUsd)} liquid USDC`
                : "Connect Freighter with API online"}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Idle yield parked</span>
            <div className="kpi">{hasTreasury ? formatUsd(yieldUsd) : "—"}</div>
            <span className="kpi-meta">
              {hasTreasury ? (treasury?.yieldSource ?? "M1 Mock") : "No wallet loaded"}
            </span>
          </div>
          <div className="kpi-card">
            <span className="kpi-label">Active escrow locks</span>
            <div className="kpi">{hasTreasury ? formatUsd(escrowUsd) : "—"}</div>
            <span className="kpi-meta">
              {wallet.apiOnline
                ? `${inFlightIntents.length} ${inFlightIntents.length === 1 ? "saga" : "sagas"} in flight`
                : "API offline"}
            </span>
          </div>
        </div>

        {/* Settlement flow chart — bucketed from live intents */}
        <section className="card" aria-label="Settlement flow chart">
          <div
            className="card-head"
            style={{ alignItems: "flex-start", flexWrap: "wrap", marginBottom: 16 }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span className="kpi-label">
                Intent volume · {flowRange === "WEEKLY" ? "Rolling 11 days" : "Rolling 11 months"}
              </span>
              <div className="kpi">{wallet.apiOnline ? formatUsd(flowTotal) : "—"}</div>
            </div>
            <div className="seg-group" role="group" aria-label="Chart range">
              <button
                type="button"
                className={`seg-btn${flowRange === "WEEKLY" ? " active" : ""}`}
                onClick={() => setFlowRange("WEEKLY")}
              >
                Daily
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
                {activePoint.fills} intents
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
                    const ratio = pt.value > 0 ? Math.max(0.06, Math.min(1, pt.value / chartCeiling)) : 0.02;
                    const isActive = idx === selectedBarIdx;
                    return (
                      <button
                        key={pt.label}
                        type="button"
                        className={`chart-bar-slot${isActive ? " active" : ""}`}
                        onClick={() => setSelectedBarIdx(idx)}
                        aria-label={`${pt.label}: ${formatUsd(pt.value)}, ${pt.fills} intents`}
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
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              {liveNav && (
                <span className="mono muted" style={{ fontSize: 11 }}>
                  NAV {formatUsd(refPrice)} · {liveNav.mode === "live" ? "Live" : "Registry"} ({liveNav.referenceSource})
                </span>
              )}
              <ProvenanceBadge
                provenance="CANONICAL"
                pegDriftBps={activePegDriftBps}
              />
            </div>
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
                <div
                  className="card-subtle"
                  aria-label="Quote summary"
                  style={{ display: "flex", flexDirection: "column", gap: 8 }}
                >
                  <div className="muted">Quote summary</div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span className="muted">Order</span>
                      <span className="mono">{shortId(serverTerms.intentId, 8, 6)}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span className="muted">Buy</span>
                      <span>{serverTerms.terms.assetId} on {serverTerms.terms.destChain}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span className="muted">Spend</span>
                      <span className="mono">{formatUsdc7d(serverTerms.terms.amountIn7d)} USDC</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span className="muted">Recipient</span>
                      <span className="mono" title={serverTerms.terms.destRecipientAddress}>
                        {shortId(serverTerms.terms.destRecipientAddress, 8, 6)}
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span className="muted">Extra approval</span>
                      <span>{serverTerms.requiresHitl ? "Required" : "Not required"}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span className="muted">Time limit</span>
                      <span>{Math.round(serverTerms.terms.ttlSec / 60)} min</span>
                    </div>
                    {serverTerms.expiresAtMs && (
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                        <span className="muted">Quote expires</span>
                        <span>{new Date(serverTerms.expiresAtMs).toLocaleTimeString()}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              <button
                type="button"
                className="btn primary"
                style={{ width: "100%" }}
                onClick={() => void submitIntent()}
                disabled={!allowed || running}
              >
                {running
                  ? "Submitting trade…"
                  : !wallet.apiOnline
                    ? "Service unavailable"
                    : !wallet.address
                      ? "Connect Freighter to trade"
                      : !wallet.accessToken
                        ? "Sign in to trade"
                        : !serverTerms
                          ? "Review quote"
                          : serverTerms.requiresHitl
                            ? "Approve & submit trade"
                            : "Confirm & submit"}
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
                      <td className="mono" style={{ fontSize: 12, whiteSpace: "nowrap" }} title={intent.intentId}>
                        <div>{shortId(intent.intentId)}</div>
                        <div className="muted" style={{ fontSize: 10 }}>
                          {intent.stellarTxHash ? `tx ${shortId(intent.stellarTxHash, 6, 4)}` : "Pending"}
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <span className="asset-avatar">
                            {intent.assetId.slice(1, 3).toUpperCase()}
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
                      {!wallet.apiOnline
                        ? "Service unavailable — please try again shortly."
                        : searchQuery
                          ? `No trades match "${searchQuery}"`
                          : "No trades submitted yet."}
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
              Vault
            </button>
          </div>
          <Link href="/policy" className="btn sm">
            Edit policy
          </Link>
        </div>

        {/* Anodized graphite account card */}
        <div className="metallic-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <IconWave size={16} style={{ color: "var(--text-secondary)" }} />
            <div style={{ textAlign: "right" }}>
              <div className="mono" style={{ fontSize: 12, lineHeight: "16px", color: "var(--text)" }}>
                {cardMode === "PASSPORT"
                  ? wallet.address
                    ? `•••• ${wallet.address.slice(-4)}`
                    : "Not connected"
                  : treasury?.vaultContractId
                    ? `CAP-84 •••• ${treasury.vaultContractId.slice(-4)}`
                    : "Unconfigured"}
              </div>
              <div className="mono muted" style={{ marginTop: 4 }}>
                P30 · 180d TTL
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div className="metallic-chip" aria-hidden="true" />
            <span className="mono" style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-secondary)" }}>
              {cardMode === "PASSPORT"
                ? policy
                  ? `HITL ≥ ${formatUsdc7d(policy.hitlThreshold7d)} · ${policy.maxSlippageBps} bps`
                  : "No policy loaded"
                : "Soroban treasury vault"}
            </span>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 8 }}>
            <div>
              <div className="muted" style={{ marginBottom: 4 }}>
                {cardMode === "PASSPORT" ? "Smart account owner" : "Treasury contract"}
              </div>
              {cardAddress ? (
                <StrKeyBadge address={cardAddress} />
              ) : (
                <span className="mono muted" style={{ fontSize: 11.5 }}>
                  —
                </span>
              )}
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
              aria-label="Refresh workspace data"
              onClick={() => void loadWorkspaceData()}
              style={{ width: 36, height: 36 }}
            >
              <IconRefresh size={16} />
            </button>
          </div>
        </div>

        {/* Daily policy limit — computed from live policy + last 24h intents */}
        <section className="card">
          <div className="card-head" style={{ marginBottom: 8 }}>
            <h3>Daily policy limit</h3>
            <span className={`pill ${policy && !policy.paused ? "ok" : policy?.paused ? "bad" : ""}`}>
              <span className="pill-dot" />
              {policy ? (policy.paused ? "Paused" : "Active") : "Unset"}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span
              className="mono"
              style={{ fontSize: 20, lineHeight: "24px", fontWeight: 500, color: "var(--text)" }}
            >
              {wallet.apiOnline ? formatUsd(exposureStats.used) : "—"}
            </span>
            <span className="muted mono">
              {exposureStats.cap > 0
                ? `${exposureStats.usedPct}% of ${formatUsd(exposureStats.cap)} daily cap`
                : "Set a Policy Passport to enforce a daily cap"}
            </span>
          </div>

          <div
            className="exposure-bar"
            role="img"
            aria-label={
              exposureStats.cap > 0
                ? `${exposureStats.usedPct}% of ${formatUsd(exposureStats.cap)} daily policy limit used`
                : "No daily policy cap configured"
            }
          >
            {exposureStats.cap > 0 ? (
              exposureStats.slices.map((slice) => (
                <div
                  key={slice.key}
                  className="exposure-seg"
                  style={{
                    width: `${Math.min(100, (slice.amount / exposureStats.cap) * 100)}%`,
                    background: slice.color,
                  }}
                />
              ))
            ) : (
              <div
                className="exposure-seg"
                style={{ width: "100%", background: "rgba(237, 237, 237, 0.08)" }}
              />
            )}
          </div>

          <div className="exposure-legend">
            {exposureStats.slices.map((slice) => (
              <div key={slice.key} className="exposure-legend-row">
                <span className="exposure-legend-label">
                  <span className="swatch" style={{ background: slice.color }} />
                  <span>{slice.label}</span>
                </span>
                <span className="mono" style={{ color: "var(--text)" }}>
                  {formatUsd(slice.amount)}
                </span>
              </div>
            ))}
            {exposureStats.cap > 0 && (
              <div className="exposure-legend-row">
                <span className="exposure-legend-label">
                  <span className="swatch" style={{ background: "rgba(237, 237, 237, 0.14)" }} />
                  <span>Headroom</span>
                </span>
                <span className="mono">{formatUsd(exposureStats.headroom)}</span>
              </div>
            )}
          </div>
        </section>

        {/* Active attestations derived from live in-flight intents */}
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
              {inFlightIntents.slice(0, 4).map((intent) => (
                <div
                  key={intent.intentId}
                  className="card-subtle"
                  style={{ display: "flex", flexDirection: "column", gap: 12 }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="asset-avatar">
                      {intent.assetId.slice(1, 3).toUpperCase()}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, lineHeight: "20px", fontWeight: 500 }}>
                        {intent.assetId} · {intent.destChain}
                      </div>
                      <div className="muted mono">
                        {shortId(intent.intentId)} · {intent.axelarMessageId ? "Axelar GMP" : "Pending dispatch"}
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
              {wallet.apiOnline ? "No cross-chain attestations in flight" : "API offline"}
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
