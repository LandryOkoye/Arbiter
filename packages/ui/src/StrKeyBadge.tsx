import { classifyStellarAddress } from "@arbiter/types";
import type { CSSProperties } from "react";

const KIND_STYLE: Record<string, { label: string; tagColor: string }> = {
  account: { label: "G·ACCT", tagColor: "#85858b" },
  muxed_account: { label: "M·MUX", tagColor: "#a1a1a6" },
  contract: { label: "C·SC", tagColor: "#4cc38a" },
  muxed_contract: { label: "W·MUX", tagColor: "#ff641a" },
};

export function StrKeyBadge({ address }: { address: string }) {
  const kind = classifyStellarAddress(address);
  const meta = (kind && KIND_STYLE[kind]) || { label: "ADDR", tagColor: "#85858b" };
  const short = address.length > 12 ? `${address.slice(0, 5)}…${address.slice(-5)}` : address;

  const badgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    padding: "4px 8px",
    borderRadius: 6,
    fontSize: 12,
    lineHeight: "16px",
    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    fontVariantNumeric: "tabular-nums",
    backgroundColor: "rgba(237, 237, 237, 0.04)",
    color: "#ededed",
    border: "1px solid rgba(237, 237, 237, 0.08)",
    whiteSpace: "nowrap",
  };

  return (
    <span style={badgeStyle} title={address}>
      <span style={{ color: meta.tagColor, fontWeight: 500 }}>{meta.label}</span>
      <span>{short}</span>
    </span>
  );
}
