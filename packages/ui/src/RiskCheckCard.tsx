import type { PolicyCheckResult } from "@arbiter/types";

export function RiskCheckCard({ result }: { result: PolicyCheckResult }) {
  const ok = result.allowed;
  const hitl = ok && result.requiresHitl;

  const accent = !ok ? "#f87171" : hitl ? "#fb923c" : "#4ade80";
  const bg = !ok
    ? "rgba(239, 68, 68, 0.08)"
    : hitl
      ? "rgba(255, 100, 26, 0.1)"
      : "rgba(34, 197, 94, 0.08)";
  const border = !ok
    ? "rgba(239, 68, 68, 0.28)"
    : hitl
      ? "rgba(255, 100, 26, 0.34)"
      : "rgba(34, 197, 94, 0.26)";

  return (
    <div
      style={{
        padding: "11px 13px",
        borderRadius: 12,
        backgroundColor: bg,
        border: `1px solid ${border}`,
        fontSize: 12.5,
        color: "#f4f4f5",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontWeight: 600,
          color: accent,
          marginBottom: result.violations.length ? 6 : 0,
        }}
      >
        <span
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            backgroundColor: accent,
            boxShadow: `0 0 8px ${accent}`,
            flexShrink: 0,
          }}
        />
        <span>
          {ok
            ? result.requiresHitl
              ? "Policy Passed — Human Approval (HITL) Required"
              : "Policy Passport Passed"
            : "Blocked by Policy & Risk Passport"}
        </span>
      </div>
      {result.violations.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, color: "#fca5a5", lineHeight: 1.55, fontSize: 12 }}>
          {result.violations.map((v, idx) => (
            <li key={idx}>{v}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
