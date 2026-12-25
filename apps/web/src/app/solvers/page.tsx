"use client";

import { DEMO_PARITY, DEMO_SOLVERS, DEMO_TTL_ENTRIES } from "@/lib/demo-data";

export default function SolversHealthPage() {
  const totalFills = DEMO_SOLVERS.reduce((acc, s) => acc + s.fillsWon, 0);

  return (
    <>
      <div className="grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Gear A Total Fills</span>
          <div className="kpi-row">
            <div className="kpi">{totalFills}</div>
            <span className="delta-pill ok">3 Active Solvers</span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Dual-Side Parity</span>
          <div className="kpi-row">
            <div className="kpi">IN SYNC</div>
            <span className="delta-pill ok">0 Drift</span>
          </div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Protocol 30 TTL Status</span>
          <div className="kpi-row">
            <div className="kpi">2 / 3</div>
            <span className="delta-pill">1 Bump Soon</span>
          </div>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>Gear A Solver Leaderboard</h2>
          <span className="muted mono" style={{ fontSize: 11 }}>
            Benchmark Auction Window · 15s
          </span>
        </div>
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Solver / Adapter</th>
                <th>Fills Won</th>
                <th>Failed</th>
                <th>Spread Saved</th>
                <th>Win Rate</th>
                <th>Avg Latency</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_SOLVERS.map((s) => (
                <tr key={s.label}>
                  <td className="mono" style={{ fontWeight: 500 }}>
                    {s.label}
                  </td>
                  <td className="tabular">{s.fillsWon}</td>
                  <td className="tabular">{s.fillsFailed}</td>
                  <td className="mono" style={{ color: "#ff945c" }}>
                    +{s.spreadSavedBps} bps
                  </td>
                  <td style={{ minWidth: 150 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div className="meter-track" style={{ maxWidth: 84 }}>
                        <div
                          className={`meter-fill ${s.winRateNum >= 95 ? "ok" : ""}`}
                          style={{ width: `${s.winRateNum}%` }}
                        />
                      </div>
                      <span className={`pill ${s.winRateNum >= 95 ? "ok" : "warn"}`}>
                        {s.winRate}
                      </span>
                    </div>
                  </td>
                  <td className="mono">{(s.avgLatencyMs / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>Dual-Side Parity Matrix (Soroban ↔ EVM)</h2>
            <span className="pill ok">
              <span className="pill-dot" />
              Symmetric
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
                {DEMO_PARITY.map((p) => (
                  <tr key={p.side}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {p.side.toUpperCase()}
                    </td>
                    <td>{p.chain}</td>
                    <td>{p.config.paused ? "YES" : "NO"}</td>
                    <td className="mono">
                      ${(Number(p.config.perTxCap7d) / 1e7).toLocaleString()}
                    </td>
                    <td>
                      <span className="pill ok">
                        <span className="pill-dot" />
                        IN SYNC
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="card">
          <div className="card-head">
            <h2>Protocol 30 Soroban TTL Monitor</h2>
            <span className="muted mono" style={{ fontSize: 10.5 }}>
              Max 3,110,400 Ledgers
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {DEMO_TTL_ENTRIES.map((e) => {
              const pct = Math.min(100, Math.round((e.remainingLedgers / e.maxLedgers) * 100));
              const healthy = e.status === "HEALTHY";
              return (
                <div key={e.keyLabel} className="card-subtle">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      marginBottom: 8,
                    }}
                  >
                    <div>
                      <div className="mono" style={{ fontSize: 12 }}>
                        {e.keyLabel}
                      </div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {e.storageType} · {e.remainingLedgers.toLocaleString()} ledgers left
                      </div>
                    </div>
                    <span className={`pill ${healthy ? "ok" : "warn"}`}>
                      <span className="pill-dot" />
                      {e.status}
                    </span>
                  </div>
                  <div className="meter-track">
                    <div
                      className={`meter-fill ${healthy ? "ok" : ""}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </>
  );
}
