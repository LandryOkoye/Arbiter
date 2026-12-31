"use client";

import { PROTOCOL_30 } from "@arbiter/config";
import { useCallback, useEffect, useState } from "react";
import { IconRefresh } from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import {
  apiFetch,
  formatUsdc7d,
  shortId,
  type ApiParitySnapshot,
  type ApiSolver,
  type ApiTtlEntry,
} from "@/lib/api";

export default function SolversHealthPage() {
  const wallet = useWallet();
  const [solvers, setSolvers] = useState<ApiSolver[]>([]);
  const [parity, setParity] = useState<ApiParitySnapshot[]>([]);
  const [ttlEntries, setTtlEntries] = useState<ApiTtlEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!wallet.apiOnline) {
      setSolvers([]);
      setParity([]);
      setTtlEntries([]);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [solverRows, parityRows, ttlRows] = await Promise.all([
        apiFetch<ApiSolver[]>("/v1/solvers/stats"),
        apiFetch<ApiParitySnapshot[]>("/v1/health/parity"),
        apiFetch<ApiTtlEntry[]>("/v1/health/ttl"),
      ]);
      setSolvers(solverRows);
      setParity(parityRows);
      setTtlEntries(ttlRows);
    } catch (err) {
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [wallet.apiOnline]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const totalFills = solvers.reduce((acc, s) => acc + s.fillsWon, 0);
  const activeSolvers = solvers.filter((s) => s.active).length;

  const latestParityBySide = Array.from(
    parity.reduce((map, row) => {
      if (!map.has(row.side)) map.set(row.side, row);
      return map;
    }, new Map<string, ApiParitySnapshot>()).values(),
  );
  const anyDrift = latestParityBySide.some((p) => !p.inSync || p.mismatches.length > 0);
  const parityLabel = !wallet.apiOnline
    ? "—"
    : latestParityBySide.length === 0
      ? "NO DATA"
      : anyDrift
        ? "DRIFT"
        : "IN SYNC";

  return (
    <>
      {!wallet.apiOnline && (
        <div className="card-subtle" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
          API offline — start <span className="mono">@arbiter/api</span> to load live solver stats, parity snapshots, and Soroban TTL entries.
        </div>
      )}
      {loadError && (
        <div className="t-wallet-error" role="alert">
          Failed to load solvers &amp; health telemetry: {loadError}
        </div>
      )}

      <div className="grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Gear A Total Fills</span>
          <div className="kpi-row">
            <div className="kpi">{wallet.apiOnline ? totalFills : "—"}</div>
            <span className={`delta-pill ${activeSolvers > 0 ? "ok" : ""}`}>
              {wallet.apiOnline ? `${activeSolvers} Active` : "Offline"}
            </span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Dual-Side Parity</span>
          <div className="kpi-row">
            <div className="kpi">{parityLabel}</div>
            <span className={`delta-pill ${parityLabel === "IN SYNC" ? "ok" : ""}`}>
              {latestParityBySide.length > 0
                ? anyDrift
                  ? `${latestParityBySide.reduce((n, p) => n + p.mismatches.length, 0)} Mismatches`
                  : "0 Drift"
                : "No snapshots"}
            </span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Tracked TTL Entries</span>
          <div className="kpi-row">
            <div className="kpi">{wallet.apiOnline ? ttlEntries.length : "—"}</div>
            <span className="delta-pill">P30 Keeper</span>
          </div>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Gear A Solver Leaderboard</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span className="muted mono" style={{ fontSize: 11 }}>
              Live /v1/solvers/stats
            </span>
            <button
              type="button"
              className="btn ghost sm"
              disabled={loading || !wallet.apiOnline}
              onClick={() => void loadData()}
            >
              <IconRefresh size={13} />
              <span>{loading ? "Refreshing…" : "Refresh"}</span>
            </button>
          </div>
        </div>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Solver</th>
                <th>Status</th>
                <th>Fills Won</th>
                <th>Failed</th>
                <th>Win Rate</th>
                <th>Avg Latency</th>
                <th>EVM Filler</th>
              </tr>
            </thead>
            <tbody>
              {solvers.map((s) => {
                const attempts = s.fillsWon + s.fillsFailed;
                const winRateNum = attempts > 0 ? (s.fillsWon / attempts) * 100 : 0;
                const winRate = attempts > 0 ? `${winRateNum.toFixed(1)}%` : "—";
                return (
                  <tr key={s.id}>
                    <td className="mono" style={{ fontWeight: 500 }}>
                      {s.label}
                    </td>
                    <td>
                      <span className={`pill ${s.active ? "ok" : "warn"}`}>
                        <span className="pill-dot" />
                        {s.active ? "ACTIVE" : "INACTIVE"}
                      </span>
                    </td>
                    <td className="tabular">{s.fillsWon}</td>
                    <td className="tabular">{s.fillsFailed}</td>
                    <td style={{ minWidth: 150 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <div className="meter-track" style={{ maxWidth: 84 }}>
                          <div
                            className={`meter-fill ${winRateNum >= 95 ? "ok" : ""}`}
                            style={{ width: `${winRateNum}%` }}
                          />
                        </div>
                        <span className={`pill ${attempts === 0 ? "" : winRateNum >= 95 ? "ok" : "warn"}`}>
                          {winRate}
                        </span>
                      </div>
                    </td>
                    <td className="mono">
                      {s.avgLatencyMs > 0 ? `${(s.avgLatencyMs / 1000).toFixed(1)}s` : "—"}
                    </td>
                    <td className="mono muted" title={s.evmAddr} style={{ fontSize: 11.5 }}>
                      {shortId(s.evmAddr)}
                    </td>
                  </tr>
                );
              })}
              {solvers.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                    {wallet.apiOnline ? "No solvers registered yet." : "API offline."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>Dual-Side Parity Matrix (Soroban ↔ EVM)</h2>
            <span className={`pill ${parityLabel === "IN SYNC" ? "ok" : anyDrift ? "bad" : ""}`}>
              <span className="pill-dot" />
              {parityLabel === "IN SYNC" ? "Symmetric" : parityLabel}
            </span>
          </div>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Side</th>
                  <th>Chain</th>
                  <th>Paused</th>
                  <th>Per-Tx Cap</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {latestParityBySide.map((p) => (
                  <tr key={p.id}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {p.side.toUpperCase()}
                    </td>
                    <td>{p.chain}</td>
                    <td>{p.config.paused ? "YES" : "NO"}</td>
                    <td className="mono">
                      {p.config.perTxCap7d ? formatUsdc7d(p.config.perTxCap7d) : "—"}
                    </td>
                    <td>
                      <span className={`pill ${p.inSync ? "ok" : "bad"}`}>
                        <span className="pill-dot" />
                        {p.inSync ? "IN SYNC" : "DRIFT"}
                      </span>
                    </td>
                  </tr>
                ))}
                {latestParityBySide.length === 0 && (
                  <tr>
                    <td colSpan={5} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                      {wallet.apiOnline ? "No parity snapshots recorded yet." : "API offline."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Protocol 30 Soroban TTL Monitor</h2>
            <span className="muted mono" style={{ fontSize: 10.5 }}>
              Max {PROTOCOL_30.maxEntryTtlLedgers.toLocaleString()} · Min {PROTOCOL_30.minPersistentTtlLedgers.toLocaleString()}
            </span>
          </div>
          {ttlEntries.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {ttlEntries.map((e) => (
                <div key={e.id} className="card-subtle">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <div>
                      <div className="mono" style={{ fontSize: 12 }}>
                        {e.keyLabel}
                      </div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {e.contractName} · {e.storageType} · Live until ledger #
                        {e.liveUntilLedger.toLocaleString()}
                      </div>
                    </div>
                    <span className="mono muted" style={{ fontSize: 11, whiteSpace: "nowrap" }}>
                      {new Date(e.lastBumpedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              {wallet.apiOnline
                ? "No TTL entries tracked yet — run @arbiter/indexer to populate live ledger lifetimes."
                : "API offline."}
            </p>
          )}
        </section>
      </div>
    </>
  );
}
