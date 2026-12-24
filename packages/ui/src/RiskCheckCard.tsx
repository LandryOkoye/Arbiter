import type { PolicyCheckResult } from "@arbiter/types";

export function RiskCheckCard({ result }: { result: PolicyCheckResult }) {
  const ok = result.allowed;
  return (
    <div
      style={{
        padding: 12,
        borderRadius: 10,
        backgroundColor: ok ? "#052e16aa" : "#450a0aaa",
        border: `1px solid ${ok ? "#10b98166" : "#ef444466"}`,
        fontSize: 13,
        color: "#f3f4f6",
      }}
    >
      <div style={{ fontWeight: 600, marginBottom: result.violations.length ? 6 : 0 }}>
        {ok
          ? result.requiresHitl
            ? "Policy Passed — Human Approval (HITL) Required"
            : "Policy Passport Passed"
          : "Blocked by Policy & Risk Passport"}
      </div>
      {result.violations.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, color: "#fca5a5" }}>
          {result.violations.map((v, idx) => (
            <li key={idx}>{v}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
