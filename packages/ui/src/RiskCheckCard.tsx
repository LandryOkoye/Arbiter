import type { PolicyCheckResult } from "@arbiter/types";

export function RiskCheckCard({ result }: { result: PolicyCheckResult }) {
  const ok = result.allowed;
  const hitl = ok && result.requiresHitl;

  const accent = !ok ? "#e5484d" : hitl ? "#ff641a" : "#4cc38a";
  const border = !ok
    ? "rgba(229, 72, 77, 0.28)"
    : hitl
      ? "rgba(255, 100, 26, 0.28)"
      : "rgba(76, 195, 138, 0.24)";
  const bg = !ok
    ? "rgba(229, 72, 77, 0.06)"
    : hitl
      ? "rgba(255, 100, 26, 0.06)"
      : "rgba(76, 195, 138, 0.06)";

  return (
    <div
      style={{
        padding: "12px 16px",
        borderRadius: 8,
        backgroundColor: bg,
        border: `1px solid ${border}`,
        fontSize: 13,
        lineHeight: "20px",
        color: "#ededed",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          fontWeight: 500,
          color: "#ededed",
          marginBottom: result.violations.length ? 8 : 0,
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            backgroundColor: accent,
            flexShrink: 0,
          }}
        />
        <span>
          {ok
            ? result.requiresHitl
              ? "Policy passed, human approval required"
              : "Policy passport passed"
            : "Blocked by policy passport"}
        </span>
      </div>
      {result.violations.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 20, color: "#e5484d", lineHeight: "20px", fontSize: 12 }}>
          {result.violations.map((v, idx) => (
            <li key={idx}>{v}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
