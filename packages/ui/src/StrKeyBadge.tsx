import { classifyStellarAddress } from "@arbiter/types";
import type { CSSProperties } from "react";

const KIND_STYLE: Record<string, { label: string; bg: string; color: string }> = {
  account: { label: "G·ACCT", bg: "#1e293b", color: "#93c5fd" },
  muxed_account: { label: "M·MUX", bg: "#312e81", color: "#c4b5fd" },
  contract: { label: "C·SC", bg: "#064e3b", color: "#6ee7b7" },
  muxed_contract: { label: "W·MUX-SC", bg: "#4c1d95", color: "#ddd6fe" },
};

export function StrKeyBadge({ address }: { address: string }) {
  const kind = classifyStellarAddress(address);
  const meta = (kind && KIND_STYLE[kind]) || { label: "ADDR", bg: "#1f2937", color: "#d1d5db" };
  const short = address.length > 12 ? `${address.slice(0, 5)}…${address.slice(-5)}` : address;

  const badgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    padding: "2px 8px",
    borderRadius: 6,
    fontSize: 12,
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
    backgroundColor: meta.bg,
    color: meta.color,
    border: "1px solid rgba(255,255,255,0.08)",
  };

  return (
    <span style={badgeStyle} title={address}>
      <span style={{ opacity: 0.75, fontSize: 10 }}>{meta.label}</span>
      <span>{short}</span>
    </span>
  );
}
