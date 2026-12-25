"use client";

import { DEMO_PARITY, DEMO_SOLVERS, DEMO_TTL_ENTRIES } from "@/lib/demo-data";

export default function SolversHealthPage() {
  return (
    <>
      <div className="card">
        <h2>Gear A Solver Leaderboard</h2>
        <table className="table">
          <thead>
            <tr>
              <th>Solver / Adapter</th>
              <th>Fills Won</th>
              <th>Failed</th>
              <th>Win Rate</th>
              <th>Avg Latency</th>
            </tr>
          </thead>
          <tbody>
            {DEMO_SOLVERS.map((s) => (
              <tr key={s.label}>
                <td className="mono">{s.label}</td>
                <td>{s.fillsWon}</td>
                <td>{s.fillsFailed}</td>
                <td><span className="pill ok">{s.winRate}</span></td>
                <td className="mono">{(s.avgLatencyMs / 1000).toFixed(1)}s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid-2">
        <div className="card">
          <h2>Dual-Side Parity Matrix (Soroban ↔ EVM)</h2>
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
                  <td>{p.side.toUpperCase()}</td>
                  <td>{p.chain}</td>
                  <td>{p.config.paused ? "YES" : "NO"}</td>
                  <td className="mono">${(Number(p.config.perTxCap7d) / 1e7).toLocaleString()}</td>
                  <td><span className="pill ok">IN SYNC</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h2>Protocol 30 Soroban TTL Monitor</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Key</th>
                <th>Type</th>
                <th>Remaining Ledgers</th>
                <th>Health</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_TTL_ENTRIES.map((e) => (
                <tr key={e.keyLabel}>
                  <td className="mono">{e.keyLabel}</td>
                  <td>{e.storageType}</td>
                  <td className="mono">{e.remainingLedgers.toLocaleString()}</td>
                  <td>
                    <span className={`pill ${e.status === "HEALTHY" ? "ok" : "warn"}`}>
                      {e.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
