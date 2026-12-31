"use client";

import type { PolicyCheckResult } from "@arbiter/types";
import { RiskCheckCard } from "@arbiter/ui";
import { useState } from "react";
import { IconCheck, IconCopy, IconSpark } from "@/components/Icons";
import { useWallet } from "@/components/WalletContext";
import { apiFetch, usdcTo7d } from "@/lib/api";

const PRESETS = [
  { label: "Standard ($1.5k)", amt: "1500", slip: "45" },
  { label: "HITL Trigger ($2.5k)", amt: "2500", slip: "60" },
  { label: "Slippage Breach (150 bps)", amt: "1000", slip: "150" },
  { label: "Cap Exceeded ($7k)", amt: "7000", slip: "35" },
];

export default function PassportPlaygroundPage() {
  const wallet = useWallet();
  const [ownerInput, setOwnerInput] = useState("");
  const [amountUsd, setAmountUsd] = useState("1500");
  const [slippageBps, setSlippageBps] = useState("45");
  const [copied, setCopied] = useState(false);
  const [liveResult, setLiveResult] = useState<PolicyCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const effectiveOwner = wallet.address ?? ownerInput.trim();
  const amt = Number(amountUsd || "0");
  const slip = Number(slippageBps || "0");

  let amountIn7d = "0";
  let amountError: string | null = null;
  try {
    amountIn7d = usdcTo7d(amountUsd || "0");
  } catch (err) {
    amountError = (err as Error).message;
  }

  const requestBody = {
    ownerAddress: effectiveOwner || "<stellar-owner-address>",
    callerAddress: effectiveOwner || "<stellar-caller-address>",
    assetId: "bAAPL",
    destChain: "base-sepolia",
    venue: "uniswap-v3",
    issuer: "backed",
    amountIn7d,
    maxSlippageBps: slip,
  };
  const payload = JSON.stringify(requestBody, null, 2);

  async function runLiveCheck() {
    setChecking(true);
    setCheckError(null);
    setLiveResult(null);
    try {
      if (!wallet.apiOnline) {
        throw new Error("API is offline — start @arbiter/api to run a live policy check.");
      }
      if (!effectiveOwner) {
        throw new Error("Connect Freighter or enter a Stellar owner address first.");
      }
      if (amountError) {
        throw new Error(amountError);
      }
      const res = await apiFetch<PolicyCheckResult>("/v1/policy/check", {
        method: "POST",
        body: JSON.stringify(requestBody),
      });
      setLiveResult(res);
    } catch (err) {
      setCheckError((err as Error).message);
    } finally {
      setChecking(false);
    }
  }

  async function copyPayload() {
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="grid-2">
      <section className="card">
        <div className="card-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <IconSpark size={16} style={{ color: "var(--ember)" }} />
            <h2>External Agent Policy Check Playground</h2>
          </div>
          <span className="mono muted" style={{ fontSize: 10.5 }}>
            POST /v1/policy/check
          </span>
        </div>
        <p className="muted" style={{ margin: "0 0 14px", lineHeight: 1.55 }}>
          Any authorized bot or agent can query{" "}
          <span className="mono">POST /v1/policy/check</span> or Soroban{" "}
          <span className="mono">policy-passport::validate_intent</span> before routing capital.
          Peg drift is verified server-side from the signed NAV snapshot (caller-supplied{" "}
          <span className="mono">pegDriftBps</span> is ignored).
        </p>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 16 }}>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className="btn sm ghost"
              onClick={() => {
                setAmountUsd(p.amt);
                setSlippageBps(p.slip);
                setLiveResult(null);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        {!wallet.address && (
          <div className="field">
            <label htmlFor="pg-owner">Owner Address (G… / C… / W…)</label>
            <input
              id="pg-owner"
              className="input mono"
              placeholder="G..."
              value={ownerInput}
              onChange={(e) => setOwnerInput(e.target.value)}
            />
          </div>
        )}
        <div className="field">
          <label htmlFor="pg-amt">Proposed Trade Size (USDC)</label>
          <input
            id="pg-amt"
            className="input mono"
            value={amountUsd}
            onChange={(e) => {
              setAmountUsd(e.target.value);
              setLiveResult(null);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="pg-slip">Requested Slippage (bps)</label>
          <input
            id="pg-slip"
            className="input mono"
            value={slippageBps}
            onChange={(e) => {
              setSlippageBps(e.target.value);
              setLiveResult(null);
            }}
          />
        </div>

        <div style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn primary sm"
            disabled={checking || amt < 0}
            onClick={() => void runLiveCheck()}
          >
            {checking ? "Querying API…" : "Run Live /v1/policy/check"}
          </button>
          {liveResult && (
            <span className="pill ok">
              <span className="pill-dot" />
              Live API result
            </span>
          )}
        </div>

        {checkError && (
          <div className="t-wallet-error" role="alert" style={{ marginBottom: 12 }}>
            {checkError}
          </div>
        )}

        {liveResult ? (
          <RiskCheckCard result={liveResult} />
        ) : (
          <div className="card-subtle muted" style={{ fontSize: 12 }}>
            Run a live check against <span className="mono">POST /v1/policy/check</span> to evaluate the
            owner&apos;s saved Policy Passport and signed NAV snapshot.
          </div>
        )}
      </section>

      <section className="card" style={{ display: "flex", flexDirection: "column" }}>
        <div className="card-head">
          <h2>Sample Request Payload</h2>
          <button type="button" className="btn sm ghost" onClick={() => void copyPayload()}>
            {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
            <span>{copied ? "Copied" : "Copy JSON"}</span>
          </button>
        </div>
        <pre
          className="mono"
          style={{
            margin: 0,
            padding: 16,
            borderRadius: 12,
            background: "#0d0d0f",
            border: "1px solid var(--border)",
            fontSize: 12,
            lineHeight: 1.7,
            color: "#fdba74",
            overflowX: "auto",
            flex: 1,
          }}
        >
          {payload}
        </pre>
      </section>
    </div>
  );
}
