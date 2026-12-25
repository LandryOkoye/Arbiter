import { classifyStellarAddress } from "@arbiter/types";
import type { CSSProperties } from "react";

const KIND_STYLE: Record<string, { label: string; bg: string; color: string; border: string }> = {
  account: {
    label: "G·ACCT",
    bg: "rgba(255, 255, 255, 0.05)",
    color: "#e4e4e7",
    border: "rgba(255, 255, 255, 0.1)",
  },
  muxed_account: {
    label: "M·MUX",
    bg: "rgba(255, 100, 26, 0.1)",
    color: "#fdba74",
    border: "rgba(255, 100, 26, 0.28)",
  },
  contract: {
    label: "C·SC",
    bg: "rgba(34, 197, 94, 0.1)",
    color: "#86efac",
    border: "rgba(34, 197, 94, 0.24)",
  },
  muxed_contract: {
    label: "W·MUX",
    bg: "rgba(255, 100, 26, 0.14)",
    color: "#ff8547",
    border: "rgba(255, 100, 26, 0.34)",
  },
};

export function StrKeyBadge({ address }: { address: string }) {
  const kind = classifyStellarAddress(address);
  const meta = (kind && KIND_STYLE[kind]) || {
    label: "ADDR",
    bg: "rgba(255, 255, 255, 0.05)",
    color: "#d4d4d8",
    border: "rgba(255, 255, 255, 0.09)",
  };
  const short = address.length > 12 ? `${address.slice(0, 5)}…${address.slice(-5)}` : address;

  const badgeStyle: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    padding: "4px 9px",
    borderRadius: 999,
    fontSize: 11.5,
    fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
    backgroundColor: meta.bg,
    color: meta.color,
    border: `1px solid ${meta.border}`,
    whiteSpace: "nowrap",
  };

  return (
    <span style={badgeStyle} title={address}>
      <span
        style={{
          fontSize: 9.5,
          letterSpacing: "0.06em",
          opacity: 0.78,
          fontWeight: 600,
        }}
      >
        {meta.label}
      </span>
      <span style={{ color: "#f4f4f5" }}>{short}</span>
    </span>
  );
}
