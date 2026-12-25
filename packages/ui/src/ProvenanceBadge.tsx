import type { AssetProvenance } from "@arbiter/types";

const MAP: Record<AssetProvenance, { label: string; bg: string; color: string; border: string }> = {
  CANONICAL: {
    label: "Canonical",
    bg: "rgba(34, 197, 94, 0.12)",
    color: "#4ade80",
    border: "rgba(34, 197, 94, 0.28)",
  },
  WRAPPED: {
    label: "Wrapped",
    bg: "rgba(255, 100, 26, 0.14)",
    color: "#fb923c",
    border: "rgba(255, 100, 26, 0.34)",
  },
  UNVERIFIED: {
    label: "Unverified",
    bg: "rgba(239, 68, 68, 0.12)",
    color: "#f87171",
    border: "rgba(239, 68, 68, 0.3)",
  },
};

export function ProvenanceBadge({
  provenance,
  pegDriftBps,
}: {
  provenance: AssetProvenance;
  pegDriftBps?: number;
}) {
  const m = MAP[provenance];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "3px 9px",
        borderRadius: 999,
        fontSize: 11,
        fontWeight: 500,
        backgroundColor: m.bg,
        color: m.color,
        border: `1px solid ${m.border}`,
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 5,
          height: 5,
          borderRadius: "50%",
          backgroundColor: m.color,
        }}
      />
      <span>{m.label}</span>
      {pegDriftBps !== undefined && (
        <span style={{ opacity: 0.8, fontVariantNumeric: "tabular-nums" }}>
          · {pegDriftBps} bps
        </span>
      )}
    </span>
  );
}
