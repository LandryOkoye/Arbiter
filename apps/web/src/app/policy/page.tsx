"use client";

import { useCallback, useEffect, useState } from "react";
import { IconCheck, IconRefresh, IconShield } from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import {
  apiFetch,
  authHeaders,
  usdcTo7d,
  type ApiIssuerFlagsReport,
  type ApiPolicyMirror,
  type UnsignedTxResponse,
} from "@/lib/api";

function usdcDisplayFrom7d(raw: string): string {
  try {
    const v = BigInt(raw);
    const whole = v / 10_000_000n;
    const frac = (v % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
    return frac ? `${whole.toString()}.${frac}` : whole.toString();
  } catch {
    return "0";
  }
}

export default function PolicyPage() {
  const wallet = useWallet();
  const [maxTrade, setMaxTrade] = useState("5000");
  const [maxExposure, setMaxExposure] = useState("25000");
  const [dailyCap, setDailyCap] = useState("25000");
  const [maxSlippage, setMaxSlippage] = useState("100");
  const [maxDrift, setMaxDrift] = useState("50");
  const [hitl, setHitl] = useState("2000");
  const [mode, setMode] = useState<"PERMISSIONLESS" | "PERMISSIONED">("PERMISSIONLESS");
  const [paused, setPaused] = useState(false);
  const [approvedVenues, setApprovedVenues] = useState<string[]>(["mock-rwa", "uniswap-v3"]);
  const [approvedIssuers, setApprovedIssuers] = useState<string[]>(["backed"]);
  const [approvedChains, setApprovedChains] = useState<string[]>(["base-sepolia"]);
  const [approvedRecipients, setApprovedRecipients] = useState<string[]>([]);
  const [delegatedAgents, setDelegatedAgents] = useState<
    Array<{ agent: string; scope?: string; expiresAtMs?: number }>
  >([]);
  const [loadedFromApi, setLoadedFromApi] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [issuerInput, setIssuerInput] = useState(
    "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  );
  const [issuerFlags, setIssuerFlags] = useState<ApiIssuerFlagsReport | null>(null);
  const [issuerError, setIssuerError] = useState<string | null>(null);
  const [checkingIssuer, setCheckingIssuer] = useState(false);

  async function inspectIssuer() {
    setCheckingIssuer(true);
    setIssuerError(null);
    setIssuerFlags(null);
    try {
      if (!wallet.apiOnline) {
        throw new Error("API is offline — start @arbiter/api to query Horizon issuer flags.");
      }
      const trimmed = issuerInput.trim();
      const report = await apiFetch<ApiIssuerFlagsReport>(
        `/v1/compliance/issuer/${encodeURIComponent(trimmed)}`,
      );
      setIssuerFlags(report);
    } catch (err) {
      setIssuerError((err as Error).message);
    } finally {
      setCheckingIssuer(false);
    }
  }

  const loadPolicy = useCallback(async () => {
    if (!wallet.address || !wallet.apiOnline) {
      setLoadedFromApi(false);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const mirror = await apiFetch<ApiPolicyMirror | null>(`/v1/policy/${wallet.address}`);
      if (mirror) {
        setMaxTrade(usdcDisplayFrom7d(mirror.maxTradeSize7d));
        setMaxExposure(usdcDisplayFrom7d(mirror.maxExposurePerAsset7d));
        setDailyCap(usdcDisplayFrom7d(mirror.dailyVolumeCap7d));
        setMaxSlippage(String(mirror.maxSlippageBps));
        setMaxDrift(String(mirror.maxPegDriftBps));
        setHitl(usdcDisplayFrom7d(mirror.hitlThreshold7d));
        setMode(mirror.complianceMode);
        setPaused(mirror.paused);
        setApprovedVenues(mirror.approvedVenues);
        setApprovedIssuers(mirror.approvedIssuers);
        setApprovedChains(mirror.approvedChains);
        setApprovedRecipients(mirror.approvedRecipients ?? []);
        setDelegatedAgents(mirror.delegatedAgents ?? []);
        setLoadedFromApi(true);
      } else {
        setLoadedFromApi(false);
        setDelegatedAgents([]);
        setStatusMsg("No policy passport saved yet for this address — review defaults and click Save.");
      }
    } catch (err) {
      setLoadError((err as Error).message);
      setLoadedFromApi(false);
    } finally {
      setLoading(false);
    }
  }, [wallet.address, wallet.apiOnline]);

  useEffect(() => {
    void loadPolicy();
  }, [loadPolicy]);

  async function savePolicy() {
    setSaving(true);
    setStatusMsg(null);
    try {
      if (!wallet.apiOnline) {
        setStatusMsg("API offline — start @arbiter/api to persist and sign your Policy Passport.");
        return;
      }
      if (!wallet.address) {
        setStatusMsg("Connect Freighter to sign and save your Policy Passport.");
        return;
      }
      if (!wallet.accessToken) {
        setStatusMsg("Click Sign in in the top bar to authenticate with Freighter first.");
        return;
      }

      const payload = {
        ownerAddress: wallet.address,
        maxExposurePerAsset7d: usdcTo7d(maxExposure),
        maxTradeSize7d: usdcTo7d(maxTrade),
        dailyVolumeCap7d: usdcTo7d(dailyCap),
        maxSlippageBps: Number(maxSlippage || "0"),
        maxPegDriftBps: Number(maxDrift || "0"),
        hitlThreshold7d: usdcTo7d(hitl),
        approvedVenues,
        approvedIssuers,
        approvedChains,
        approvedRecipients,
        complianceMode: mode,
        paused,
      };
      const headers = authHeaders(wallet.accessToken);

      const built = await apiFetch<UnsignedTxResponse>("/v1/policy/tx/build", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      if (built.unsignedXdr) {
        const res = await wallet.signAndSubmitXdr(built.unsignedXdr, built.networkPassphrase);
        await apiFetch("/v1/policy/tx/update", {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
        setStatusMsg(`Policy Passport submitted on Soroban and mirrored to API (tx=${res.hash}).`);
      } else {
        await apiFetch("/v1/policy/tx/update", {
          method: "POST",
          headers,
          body: JSON.stringify(payload),
        });
        setStatusMsg(`Policy mirror saved in Postgres (${built.error ?? "Soroban XDR skipped"}).`);
      }
      setLoadedFromApi(true);
      setSaved(true);
    } catch (err) {
      setStatusMsg(`Policy update error: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {loadError && (
        <div className="t-wallet-error" role="alert">
          Failed to load policy passport: {loadError}
        </div>
      )}

      <section className="card">
        <div className="card-head">
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <IconShield size={17} style={{ color: "var(--ember)" }} />
            <h2>Reusable Policy &amp; Risk Passport</h2>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="btn ghost sm"
              disabled={loading || !wallet.address || !wallet.apiOnline}
              onClick={() => void loadPolicy()}
            >
              <IconRefresh size={13} />
              <span>{loading ? "Loading…" : "Reload"}</span>
            </button>
            <span className={`pill ${loadedFromApi ? "ok" : ""}`}>
              <span className="pill-dot" />
              {loadedFromApi ? "Loaded from API" : wallet.apiOnline ? "Unsaved Draft" : "API Offline"}
            </span>
          </div>
        </div>
        <p className="muted" style={{ margin: "0 0 18px", lineHeight: 1.55 }}>
          Shared across Arbiter and any delegated external AI agents or bots. Enforced inside
          Soroban before USDC leaves escrow.
        </p>

        <div className="grid-3">
          <div className="field">
            <label htmlFor="p-max-trade">Max Trade Size (USDC)</label>
            <input
              id="p-max-trade"
              className="input mono"
              value={maxTrade}
              onChange={(e) => {
                setMaxTrade(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-max-exp">Max Exposure / Asset (USDC)</label>
            <input
              id="p-max-exp"
              className="input mono"
              value={maxExposure}
              onChange={(e) => {
                setMaxExposure(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-daily-cap">Daily Volume Cap (USDC)</label>
            <input
              id="p-daily-cap"
              className="input mono"
              value={dailyCap}
              onChange={(e) => {
                setDailyCap(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-hitl">HITL Approval Threshold (USDC)</label>
            <input
              id="p-hitl"
              className="input mono"
              value={hitl}
              onChange={(e) => {
                setHitl(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-slip">Max Slippage Cap (bps)</label>
            <input
              id="p-slip"
              className="input mono"
              value={maxSlippage}
              onChange={(e) => {
                setMaxSlippage(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-drift">Peg-Drift Circuit Breaker (bps)</label>
            <input
              id="p-drift"
              className="input mono"
              value={maxDrift}
              onChange={(e) => {
                setMaxDrift(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor="p-mode">Compliance Mode</label>
            <select
              id="p-mode"
              className="select"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as "PERMISSIONLESS" | "PERMISSIONED");
                setSaved(false);
              }}
            >
              <option value="PERMISSIONLESS">Permissionless RWAs (M1 Active)</option>
              <option value="PERMISSIONED">Permissioned · AUTH_REQUIRED / SEP-8 (M4 Opt-In)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="p-paused">Emergency Pause</label>
            <select
              id="p-paused"
              className="select"
              value={paused ? "PAUSED" : "ACTIVE"}
              onChange={(e) => {
                setPaused(e.target.value === "PAUSED");
                setSaved(false);
              }}
            >
              <option value="ACTIVE">Active (trades allowed)</option>
              <option value="PAUSED">Paused (block new intents)</option>
            </select>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6, flexWrap: "wrap" }}>
          <button type="button" className="btn primary" disabled={saving} onClick={() => void savePolicy()}>
            <IconCheck size={14} />
            <span>
              {saving
                ? "Saving…"
                : wallet.apiOnline && wallet.address && wallet.accessToken
                  ? "Sign & Save Policy Passport"
                  : "Sign in to Save Policy"}
            </span>
          </button>
          {saved && (
            <span className="pill ok">
              <span className="pill-dot" />
              Synced
            </span>
          )}
        </div>
        {statusMsg && (
          <p className="muted mono" style={{ marginTop: 10, fontSize: 11.5, color: "#fdba74" }}>
            {statusMsg}
          </p>
        )}
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>Delegated External AI Agents</h2>
            <span className="pill">{delegatedAgents.length} Active</span>
          </div>
          {delegatedAgents.length > 0 ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Scope</th>
                    <th>Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {delegatedAgents.map((item) => (
                    <tr key={item.agent}>
                      <td className="mono">{item.agent}</td>
                      <td className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                        {item.scope ?? "validate_intent + create_intent"}
                      </td>
                      <td>
                        {item.expiresAtMs ? new Date(item.expiresAtMs).toLocaleDateString() : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              No delegated agents recorded in the Policy Passport mirror.
            </p>
          )}
        </section>

        <section className="card">
          <h2>Active Guardrail Summary</h2>
          <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Per-trade ceiling</span>
              <span className="mono">${Number(maxTrade || 0).toLocaleString()}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Per-asset exposure</span>
              <span className="mono">${Number(maxExposure || 0).toLocaleString()}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Daily volume cap</span>
              <span className="mono">${Number(dailyCap || 0).toLocaleString()}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">HITL review trigger</span>
              <span className="mono" style={{ color: "var(--ember)" }}>
                ≥ ${Number(hitl || 0).toLocaleString()}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Circuit breaker</span>
              <span className="mono">
                {maxSlippage} bps slip / {maxDrift} bps drift
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, gap: 12 }}>
              <span className="muted">Allowlists</span>
              <span className="mono" style={{ fontSize: 11, textAlign: "right" }}>
                {approvedChains.join(", ") || "any"} · {approvedVenues.join(", ") || "any"} ·{" "}
                {approvedIssuers.join(", ") || "any"}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span className="muted">Mode</span>
              <span className={`pill ${paused ? "bad" : ""}`}>{paused ? "PAUSED" : mode}</span>
            </div>
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <IconShield size={16} style={{ color: "var(--ember)" }} />
            <h2>M4 Stellar Issuer Compliance Inspector</h2>
          </div>
          <span className="mono muted" style={{ fontSize: 11 }}>
            GET /v1/compliance/issuer
          </span>
        </div>
        <p className="muted" style={{ margin: "0 0 14px", lineHeight: 1.5 }}>
          Inspect live Horizon issuer authorization flags (<span className="mono">AUTH_REQUIRED</span>,{" "}
          <span className="mono">AUTH_REVOCABLE</span>, <span className="mono">AUTH_IMMUTABLE</span>,{" "}
          <span className="mono">AUTH_CLAWBACK_ENABLED</span>) before enabling permissioned RWA flows.
        </p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="input mono"
            style={{ flex: 1, minWidth: 280 }}
            value={issuerInput}
            onChange={(e) => setIssuerInput(e.target.value)}
            placeholder="G... Stellar issuer address"
            aria-label="Stellar issuer address"
          />
          <button
            type="button"
            className="btn"
            disabled={checkingIssuer || !issuerInput.trim()}
            onClick={() => void inspectIssuer()}
          >
            <IconRefresh size={13} />
            <span>{checkingIssuer ? "Inspecting…" : "Inspect Flags"}</span>
          </button>
        </div>
        {issuerError && (
          <div className="t-wallet-error" role="alert" style={{ marginTop: 12 }}>
            {issuerError}
          </div>
        )}
        {issuerFlags && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
            <span className={`pill ${issuerFlags.authRequired ? "warn" : "ok"}`}>
              <span className="pill-dot" />
              AUTH_REQUIRED: {issuerFlags.authRequired ? "ON" : "OFF"}
            </span>
            <span className={`pill ${issuerFlags.authRevocable ? "warn" : ""}`}>
              <span className="pill-dot" />
              AUTH_REVOCABLE: {issuerFlags.authRevocable ? "ON" : "OFF"}
            </span>
            <span className={`pill ${issuerFlags.authImmutable ? "ok" : ""}`}>
              <span className="pill-dot" />
              AUTH_IMMUTABLE: {issuerFlags.authImmutable ? "ON" : "OFF"}
            </span>
            <span className={`pill ${issuerFlags.authClawbackEnabled ? "bad" : ""}`}>
              <span className="pill-dot" />
              CLAWBACK: {issuerFlags.authClawbackEnabled ? "ON" : "OFF"}
            </span>
          </div>
        )}
      </section>
    </>
  );
}
