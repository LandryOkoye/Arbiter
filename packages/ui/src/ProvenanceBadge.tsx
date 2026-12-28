import type { AssetProvenance } from "@arbiter/types";

const MAP: Record<AssetProvenance, { label: string; dot: string }> = {
  CANONICAL: { label: "Canonical", dot: "#4cc38a" },
  WRAPPED: { label: "Wrapped", dot: "#ff641a" },
  UNVERIFIED: { label: "Unverified", dot: "#e5484d" },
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
        gap: 8,
        padding: "4px 8px",
        borderRadius: 6,
        fontSize: 12,
        lineHeight: "16px",
        fontWeight: 400,
        backgroundColor: "rgba(237, 237, 237, 0.04)",
        color: "#a1a1a6",
        border: "1px solid rgba(237, 237, 237, 0.08)",
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: "50%",
          backgroundColor: m.dot,
          flexShrink: 0,
        }}
      />
      <span style={{ color: "#ededed" }}>{m.label}</span>
      {pegDriftBps !== undefined && (
        <span
          style={{
            fontFamily: "var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
            color: "#85858b",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {pegDriftBps} bps drift
        </span>
      )}
    </span>
  );
}
