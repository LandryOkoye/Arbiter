import type { AssetProvenance } from "@arbiter/types";

const MAP: Record<AssetProvenance, { label: string; bg: string; color: string }> = {
  CANONICAL: { label: "Canonical", bg: "#052e16", color: "#4ade80" },
  WRAPPED: { label: "Wrapped", bg: "#422006", color: "#fbbf24" },
  UNVERIFIED: { label: "Unverified", bg: "#450a0a", color: "#f87171" },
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
        padding: "2px 8px",
        borderRadius: 6,
        fontSize: 11,
        fontWeight: 600,
        backgroundColor: m.bg,
        color: m.color,
        border: `1px solid ${m.color}44`,
      }}
    >
      <span>{m.label}</span>
      {pegDriftBps !== undefined && (
        <span style={{ opacity: 0.85 }}>{pegDriftBps} bps drift</span>
      )}
    </span>
  );
}
