"use client";

import { StrKeyBadge } from "@arbiter/ui";
import { useCallback, useEffect, useState } from "react";
import {
  ArbiterMark,
  IconArrowDownLeft,
  IconArrowUpRight,
  IconCheck,
  IconCopy,
  IconRefresh,
  IconVault,
  IconWave,
} from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import {
  apiFetch,
  authHeaders,
  formatUsd,
  usdcTo7d,
  type TreasurySummaryResponse,
  type UnsignedTxResponse,
} from "@/lib/api";

export default function TreasuryPage() {
  const wallet = useWallet();
  const [amount, setAmount] = useState("100");
  const [status, setStatus] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [summary, setSummary] = useState<TreasurySummaryResponse | null>(null);

  const loadSummary = useCallback(async () => {
    if (!wallet.address || !wallet.apiOnline) {
      setSummary(null);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const next = await apiFetch<TreasurySummaryResponse>(`/v1/treasury/${wallet.address}`);
      setSummary(next);
    } catch (err) {
      setSummary(null);
      setLoadError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [wallet.address, wallet.apiOnline]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, wallet.lastSagaEvent]);

  const liquid = summary ? Number(summary.liquidUsdc7d) / 1e7 : 0;
  const yieldParked = summary ? Number(summary.parkedYieldUsdc7d) / 1e7 : 0;
  const escrow = summary ? Number(summary.escrowedUsdc7d) / 1e7 : 0;
  const total = liquid + yieldParked + escrow;
  const openEscrows = summary?.openEscrowsCount ?? 0;

  const pct = (value: number) => (total > 0 ? ((value / total) * 100).toFixed(1) : "0.0");
  const liquidWidth = total > 0 ? (liquid / total) * 100 : 0;
  const yieldWidth = total > 0 ? (yieldParked / total) * 100 : 0;
  const escrowWidth = total > 0 ? (escrow / total) * 100 : 0;

  const hasLiveSummary = Boolean(summary && wallet.address && wallet.apiOnline);
  const vaultContractId = summary?.vaultContractId ?? "";
  const exchangeRateLabel = (() => {
    if (!summary?.yieldExchangeRate12d) return null;
    try {
      const scaled = Number(summary.yieldExchangeRate12d) / 1e12;
      return Number.isFinite(scaled) ? `${scaled.toFixed(4)}x` : null;
    } catch {
      return null;
    }
  })();

  async function handleVaultAction(kind: "deposit" | "withdraw" | "park") {
    setBusy(true);
    setStatus(null);
    try {
      if (!wallet.apiOnline) {
        setStatus("API is offline — start @arbiter/api before building Soroban vault transactions.");
        return;
      }
      if (!wallet.address) {
        setStatus("Connect Freighter to sign a live Soroban vault transaction.");
        return;
      }
      if (!wallet.accessToken) {
        setStatus("Click Sign in in the top bar to authenticate with Freighter first.");
        return;
      }
      const amount7d = usdcTo7d(amount);
      if (BigInt(amount7d) <= 0n) {
        setStatus("Enter a positive USDC amount.");
        return;
      }
      const tx = await apiFetch<UnsignedTxResponse>(`/v1/treasury/tx/${kind}`, {
        method: "POST",
        headers: authHeaders(wallet.accessToken),
        body: JSON.stringify({ address: wallet.address, amount7d }),
      });
      if (!tx.unsignedXdr) {
        setStatus(tx.error ?? "Failed to build unsigned Soroban XDR");
        return;
      }
      const submitted = await wallet.signAndSubmitXdr(tx.unsignedXdr, tx.networkPassphrase);
      setStatus(`Submitted ${kind} on Stellar Testnet (tx=${submitted.hash}).`);
      await loadSummary();
    } catch (err) {
      setStatus(`Vault ${kind} error: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function copyVault() {
    if (!vaultContractId) return;
    try {
      await navigator.clipboard.writeText(vaultContractId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      {!wallet.apiOnline && (
        <div className="card-subtle" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
          API offline — start <span className="mono">@arbiter/api</span> and connect Freighter to view live Soroban vault balances.
        </div>
      )}
      {wallet.apiOnline && !wallet.address && (
        <div className="card-subtle" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
          Connect Freighter to load live Soroban vault balances and sign deposits or withdrawals.
        </div>
      )}
      {loadError && (
        <div className="t-wallet-error" role="alert">
          Failed to load treasury summary: {loadError}
        </div>
      )}

      <div className="grid-3">
        <div className="kpi-card">
          <span className="kpi-label">Liquid USDC (Soroban Vault)</span>
          <div className="kpi-row">
            <div className="kpi">{hasLiveSummary ? formatUsd(liquid) : "—"}</div>
            <span className={`delta-pill ${hasLiveSummary ? "ok" : ""}`}>
              {hasLiveSummary ? "Live" : "Offline"}
            </span>
          </div>
          <span className="muted">Available for instant escrow lock</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Parked in Idle Yield</span>
          <div className="kpi-row">
            <div className="kpi">{hasLiveSummary ? formatUsd(yieldParked) : "—"}</div>
            <span className="delta-pill">
              {summary?.yieldSource ?? "M1 Mock"}
              {exchangeRateLabel ? ` · ${exchangeRateLabel}` : ""}
            </span>
          </div>
          <span className="muted">Auto-unwinds when trade exceeds liquid</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Active Escrow Locks</span>
          <div className="kpi-row">
            <div className="kpi">{hasLiveSummary ? formatUsd(escrow) : "—"}</div>
            <span className="delta-pill">
              {hasLiveSummary ? `${openEscrows} ${openEscrows === 1 ? "Saga" : "Sagas"}` : "—"}
            </span>
          </div>
          <span className="muted">Open intents in Postgres control plane</span>
        </div>
      </div>

      {/* Allocation Bar */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 style={{ marginBottom: 4 }}>Capital Allocation</h2>
            <span className="muted">
              Total managed balance:{" "}
              <strong className="mono" style={{ color: "#fff" }}>
                {hasLiveSummary ? formatUsd(total) : "—"}
              </strong>
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn ghost sm"
              disabled={loading || !wallet.address || !wallet.apiOnline}
              onClick={() => void loadSummary()}
            >
              <IconRefresh size={13} />
              <span>{loading ? "Refreshing…" : "Refresh"}</span>
            </button>
            <span className={`pill ${hasLiveSummary ? "ok" : ""}`}>
              <span className="pill-dot" />
              {hasLiveSummary ? "Synced" : "No Wallet"}
            </span>
          </div>
        </div>
        <div
          className="exposure-bar"
          role="img"
          aria-label={
            hasLiveSummary && total > 0
              ? `Liquid ${pct(liquid)}%, Idle Yield ${pct(yieldParked)}%, Escrow ${pct(escrow)}%`
              : "No capital allocated"
          }
          style={{ marginTop: 12, marginBottom: 14 }}
        >
          {total > 0 ? (
            <>
              <div className="exposure-seg" style={{ width: `${liquidWidth}%`, background: "#e84e14" }} />
              <div className="exposure-seg" style={{ width: `${yieldWidth}%`, background: "#ff9452" }} />
              <div className="exposure-seg" style={{ width: `${escrowWidth}%`, background: "#f5f5f5" }} />
            </>
          ) : (
            <div className="exposure-seg" style={{ width: "100%", background: "rgba(237, 237, 237, 0.08)" }} />
          )}
        </div>
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap", fontSize: 12, color: "var(--text-secondary)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="swatch" style={{ background: "#e84e14" }} /> Liquid ({pct(liquid)}%)
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="swatch" style={{ background: "#ff9452" }} /> Idle Yield ({pct(yieldParked)}%)
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="swatch" style={{ background: "#f5f5f5" }} /> Escrow ({pct(escrow)}%)
          </span>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <IconVault size={16} style={{ color: "var(--ember)" }} />
              <h2>Vault Deposit / Withdraw</h2>
            </div>
            <span className="mono muted" style={{ fontSize: 10.5 }}>
              7d SAC USDC
            </span>
          </div>
          <div className="field">
            <label htmlFor="vault-amount">Amount (USDC)</label>
            <input
              id="vault-amount"
              className="input mono"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
            {["250", "500", "1000", "5000"].map((preset) => (
              <button
                key={preset}
                type="button"
                className={`btn sm ${amount === preset ? "primary" : "ghost"}`}
                onClick={() => setAmount(preset)}
              >
                ${Number(preset).toLocaleString()}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void handleVaultAction("deposit")}
            >
              <IconArrowDownLeft size={14} />
              <span>{busy ? "Signing…" : "Deposit USDC"}</span>
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void handleVaultAction("withdraw")}
            >
              <IconArrowUpRight size={14} />
              <span>{busy ? "Signing…" : "Withdraw USDC"}</span>
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => void handleVaultAction("park")}
            >
              <IconVault size={14} />
              <span>{busy ? "Signing…" : "Park in Yield"}</span>
            </button>
          </div>
          {status && (
            <div
              className="card-subtle"
              style={{ marginTop: 14, fontSize: 12, color: "#fdba74", borderColor: "rgba(255,100,26,0.28)" }}
            >
              {status}
            </div>
          )}
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16 }}>
          <div>
            <h2>Treasury Vault Contract (CAP-84 Ready)</h2>
            <p className="muted" style={{ margin: "0 0 16px", lineHeight: 1.55 }}>
              Under Protocol 30 (CAP-84), Arbiter attributes virtual user sub-balances inside a
              shared Soroban treasury vault contract (<span className="mono">C…</span> / muxed{" "}
              <span className="mono">W…</span> strkeys).
            </p>
            <div className="metallic-card" style={{ minHeight: 160 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <IconWave size={16} style={{ color: "rgba(255,255,255,0.65)" }} />
                <span className="mono" style={{ fontSize: 11, color: "rgba(255,255,255,0.6)" }}>
                  CAP-84 · SHARED VAULT
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
                {vaultContractId ? (
                  <StrKeyBadge address={vaultContractId} />
                ) : (
                  <span className="mono muted" style={{ fontSize: 12 }}>
                    SOROBAN_TREASURY_VAULT_ID not configured
                  </span>
                )}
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
          </div>
          <button
            type="button"
            className="btn ghost sm"
            style={{ alignSelf: "flex-start" }}
            disabled={!vaultContractId}
            onClick={() => void copyVault()}
          >
            {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
            <span>{copied ? "Copied contract ID" : "Copy Vault Contract ID"}</span>
          </button>
        </section>
      </div>
    </>
  );
}
