"use client";

import type { SagaState } from "@arbiter/types";
import { SagaStepper } from "@arbiter/ui";
import { useMemo, useState } from "react";
import { IconDownload, IconSearch } from "@/components/Icons";
import { DEMO_CORPORATE_ACTIONS, DEMO_INTENTS, formatUsdc7d } from "@/lib/demo-data";

export default function LedgerPage() {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | SagaState>("ALL");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DEMO_INTENTS.filter((i) => {
      if (statusFilter !== "ALL" && i.state !== statusFilter) return false;
      if (!q) return true;
      return (
        i.intentId.toLowerCase().includes(q) ||
        i.assetId.toLowerCase().includes(q) ||
        (i.winningSolver ?? "").toLowerCase().includes(q) ||
        (i.fillProofHash ?? "").toLowerCase().includes(q)
      );
    });
  }, [query, statusFilter]);

  function exportCsv() {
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
    a.download = "arbiter-clearing-ledger.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <div className="grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Cleared Volume</span>
          <div className="kpi-row">
            <div className="kpi">$11,700.00</div>
            <span className="delta-pill ok">{DEMO_INTENTS.length} intents</span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Dust Reconciliation Delta</span>
          <div className="kpi-row">
            <div className="kpi">0.0000000</div>
            <span className="delta-pill ok">Exact 7d</span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Corporate Actions Logged</span>
          <div className="kpi-row">
            <div className="kpi">{DEMO_CORPORATE_ACTIONS.length}</div>
            <span className="delta-pill">bAAPL · bCSPX</span>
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
            <button type="button" className="btn sm" onClick={exportCsv}>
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
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>
                    {i.intentId}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                      <span className={`asset-avatar ${i.assetId === "bAAPL" ? "aapl" : "cspx"}`}>
                        {i.assetId === "bAAPL" ? "AP" : "SP"}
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
                    style={{
                      fontSize: 11.5,
                      color: i.fillProofHash ? "var(--ok)" : "var(--text-muted)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {i.fillProofHash ?? "—"}
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <SagaStepper state={i.state} />
                  </td>
                </tr>
              ))}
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
              {DEMO_CORPORATE_ACTIONS.map((a) => (
                <tr key={a.actionId}>
                  <td className="mono">{a.actionId}</td>
                  <td>{a.assetId}</td>
                  <td>
                    <span className="pill warn">{a.kind}</span>
                  </td>
                  <td className="mono">
                    {a.ratioNumerator} / {a.ratioDenominator}
                  </td>
                  <td className="mono" style={{ color: "var(--text-secondary)" }}>
                    {a.sourceTxHash ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
