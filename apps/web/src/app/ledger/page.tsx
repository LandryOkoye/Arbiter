"use client";

import { SagaStepper } from "@arbiter/ui";
import { DEMO_CORPORATE_ACTIONS, DEMO_INTENTS } from "@/lib/demo-data";

export default function LedgerPage() {
  function exportCsv() {
    const header = "intentId,assetId,destChain,amountIn7d,state,gear,winningSolver,fillProofHash";
    const lines = DEMO_INTENTS.map((i) =>
      [i.intentId, i.assetId, i.destChain, i.amountIn7d, i.state, i.gear ?? "", i.winningSolver ?? "", i.fillProofHash ?? ""].join(","),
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
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>Immutable Clearing Ledger</h2>
          <button className="btn" onClick={exportCsv}>Export CSV</button>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Intent ID</th>
              <th>Asset</th>
              <th>Input (USDC 7d)</th>
              <th>Winning Solver</th>
              <th>Fill Proof</th>
              <th>Dust</th>
              <th>State</th>
            </tr>
          </thead>
          <tbody>
            {DEMO_INTENTS.map((i) => (
              <tr key={i.intentId}>
                <td className="mono">{i.intentId}</td>
                <td>{i.assetId}</td>
                <td className="mono">{i.amountIn7d}</td>
                <td className="mono">{i.winningSolver ?? "—"}</td>
                <td className="mono">{i.fillProofHash ?? "—"}</td>
                <td className="mono">{i.dust7d ?? "0"}</td>
                <td><SagaStepper state={i.state} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Corporate Actions (Splits / Dividends / Rebasing)</h2>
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
                <td><span className="pill">{a.kind}</span></td>
                <td className="mono">{a.ratioNumerator} / {a.ratioDenominator}</td>
                <td className="mono">{a.sourceTxHash ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
