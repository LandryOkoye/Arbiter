"use client";

import type { SagaState } from "@arbiter/types";
import { SagaStepper } from "@arbiter/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { IconDownload, IconRefresh, IconSearch } from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import {
  apiFetch,
  exportRowsToCsv,
  formatUnits7d,
  formatUsdc7d,
  shortId,
  type ApiCorporateAction,
  type ApiIntent,
} from "@/lib/api";

export default function LedgerPage() {
  const wallet = useWallet();
  const [intents, setIntents] = useState<ApiIntent[]>([]);
  const [actions, setActions] = useState<ApiCorporateAction[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | SagaState>("ALL");

  const loadData = useCallback(async () => {
    if (!wallet.apiOnline) {
      setIntents([]);
      setActions([]);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [ledgerRows, corpActions] = await Promise.all([
        apiFetch<ApiIntent[]>("/v1/ledger"),
        apiFetch<ApiCorporateAction[]>("/v1/corporate-actions"),
      ]);
      setIntents(ledgerRows);
      setActions(corpActions);
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [wallet.apiOnline]);

  useEffect(() => {
    void loadData();
  }, [loadData, wallet.lastSagaEvent]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return intents.filter((i) => {
      if (statusFilter !== "ALL" && i.state !== statusFilter) return false;
      if (!q) return true;
      return (
        i.intentId.toLowerCase().includes(q) ||
        i.assetId.toLowerCase().includes(q) ||
        (i.winningSolver ?? "").toLowerCase().includes(q) ||
        (i.fillProofHash ?? "").toLowerCase().includes(q)
      );
    });
  }, [intents, query, statusFilter]);

  const settledIntents = useMemo(
    () => intents.filter((i) => i.state === "SETTLED"),
    [intents],
  );
  const clearedVolume7d = useMemo(
    () => settledIntents.reduce((acc, i) => acc + BigInt(i.amountIn7d), 0n),
    [settledIntents],
  );
  const dustTotal7d = useMemo(
    () => settledIntents.reduce((acc, i) => acc + BigInt(i.dust7d ?? "0"), 0n),
    [settledIntents],
  );

  function exportCsv() {
    const header = "intentId,ownerAddress,destChain,assetId,amountIn7d,minOutRaw,realizedOutRaw,state,gear,winningSolver,feePaid7d,dust7d,fillProofHash";
    const lines = rows.map((i) =>
      [
        i.intentId,
        i.ownerAddress,
        i.destChain,
        i.assetId,
        i.amountIn7d,
        i.minOutRaw,
        i.realizedOutRaw ?? "",
        i.state,
        i.gear ?? "",
        i.winningSolver ?? "",
        i.feePaid7d ?? "",
        i.dust7d ?? "",
        i.fillProofHash ?? "",
      ].join(","),
    );
    exportRowsToCsv("arbiter-clearing-ledger.csv", header, lines);
  }

  return (
    <>
      {!wallet.apiOnline && (
        <div className="card-subtle" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
          API offline — start <span className="mono">@arbiter/api</span> to load the live clearing ledger and corporate actions.
        </div>
      )}
      {loadError && (
        <div className="t-wallet-error" role="alert">
          Failed to load clearing ledger: {loadError}
        </div>
      )}

      <div className="grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Cleared Volume (Settled)</span>
          <div className="kpi-row">
            <div className="kpi">{wallet.apiOnline ? formatUsdc7d(clearedVolume7d) : "—"}</div>
            <span className={`delta-pill ${settledIntents.length > 0 ? "ok" : ""}`}>
              {wallet.apiOnline ? `${intents.length} intents` : "Offline"}
            </span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Dust Reconciliation Delta</span>
          <div className="kpi-row">
            <div className="kpi">{wallet.apiOnline ? formatUnits7d(dustTotal7d) : "—"}</div>
            <span className={`delta-pill ${dustTotal7d === 0n && wallet.apiOnline ? "ok" : ""}`}>
              Exact 7d
            </span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Corporate Actions Logged</span>
          <div className="kpi-row">
            <div className="kpi">{wallet.apiOnline ? actions.length : "—"}</div>
            <span className="delta-pill">Live API</span>
          </div>
        </div>
      </div>

      <section className="card">
        <div className="card-head" style={{ flexWrap: "wrap" }}>
          <h2>Immutable Clearing Ledger</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="search-wrap" style={{ minWidth: 210 }}>
              <IconSearch size={14} />
              <input
                className="input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter intents or proofs..."
                aria-label="Filter clearing ledger"
              />
            </div>
            <div className="seg-group">
              {(["ALL", "SETTLED", "LEG_DISPATCHED", "REFUNDED"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`seg-btn${statusFilter === st ? " active" : ""}`}
                  onClick={() => setStatusFilter(st)}
                >
                  {st === "ALL" ? "All" : st === "LEG_DISPATCHED" ? "In Flight" : st.charAt(0) + st.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn ghost sm"
              disabled={loading || !wallet.apiOnline}
              onClick={() => void loadData()}
            >
              <IconRefresh size={13} />
              <span>{loading ? "Refreshing…" : "Refresh"}</span>
            </button>
            <button type="button" className="btn sm" disabled={rows.length === 0} onClick={exportCsv}>
              <IconDownload size={13} />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        <div className="table-scroll">
          <table className="table table-compact">
            <thead>
              <tr>
                <th>Intent ID</th>
                <th>Asset</th>
                <th>Amount</th>
                <th>Solver</th>
                <th>Fill Proof</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.intentId}>
                  <td className="mono" style={{ whiteSpace: "nowrap" }} title={i.intentId}>
                    {shortId(i.intentId)}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <span className={`asset-avatar ${i.assetId === "bAAPL" ? "aapl" : "cspx"}`}>
                        {i.assetId.slice(1, 3).toUpperCase()}
                      </span>
                      {i.assetId}
                    </span>
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div className="mono">{formatUsdc7d(i.amountIn7d)}</div>
                    <div className="mono muted" style={{ fontSize: 10 }}>
                      {i.amountIn7d} · dust {i.dust7d ?? "0"}
                    </div>
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>
                    {i.winningSolver ?? "—"}
                  </td>
                  <td
                    className="mono"
                    title={i.fillProofHash ?? undefined}
                    style={{
                      fontSize: 11.5,
                      color: i.fillProofHash ? "var(--ok)" : "var(--text-muted)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {i.fillProofHash ? shortId(i.fillProofHash) : "—"}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <SagaStepper state={i.state} />
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                    {!wallet.apiOnline
                      ? "API offline — no live ledger data loaded."
                      : loading
                        ? "Loading ledger entries…"
                        : "No intents recorded in the clearing ledger yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Corporate Actions (Splits / Dividends / Rebasing)</h2>
          <span className="pill">Auto-Indexed</span>
        </div>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Action ID</th>
                <th>Asset</th>
                <th>Kind</th>
                <th>Ratio</th>
                <th>Source Tx</th>
              </tr>
            </thead>
            <tbody>
              {actions.map((a) => (
                <tr key={a.actionId}>
                  <td className="mono" title={a.actionId}>{shortId(a.actionId)}</td>
                  <td>{a.assetId}</td>
                  <td>
                    <span className="pill warn">{a.kind}</span>
                  </td>
                  <td className="mono">
                    {a.ratioNumerator} / {a.ratioDenominator}
                  </td>
                  <td className="mono" style={{ color: "var(--text-secondary)" }}>
                    {a.sourceTxHash ? shortId(a.sourceTxHash) : "—"}
                  </td>
                </tr>
              ))}
              {actions.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                    {wallet.apiOnline ? "No corporate actions logged yet." : "API offline."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
