import type { SagaState } from "@arbiter/types";
import type { CSSProperties } from "react";

const HAPPY_STEPS: SagaState[] = ["INTENT_CREATED", "AUCTION_OPEN", "LEG_DISPATCHED", "SETTLED"];

const LABELS: Record<SagaState, string> = {
  INTENT_CREATED: "Created",
  AUCTION_OPEN: "Auction",
  LEG_DISPATCHED: "Dispatched",
  SETTLED: "Settled",
  TIMED_OUT: "Timed Out",
  REFUNDED: "Refunded",
};

export function SagaStepper({ state }: { state: SagaState }) {
  const isFailureBranch = state === "TIMED_OUT" || state === "REFUNDED";
  const steps: SagaState[] = isFailureBranch
    ? ["INTENT_CREATED", "AUCTION_OPEN", "LEG_DISPATCHED", "TIMED_OUT", "REFUNDED"]
    : HAPPY_STEPS;
  const activeIdx = steps.indexOf(state);

  const rowStyle: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  };

  return (
    <div style={rowStyle} aria-label={`Saga state: ${state}`}>
      {steps.map((step, i) => {
        const done = i < activeIdx || (i === activeIdx && step === "SETTLED");
        const active = i === activeIdx && step !== "SETTLED";
        const isWarn = step === "TIMED_OUT" || step === "REFUNDED";
        const bg = done
          ? "#065f46"
          : active
            ? isWarn
              ? "#7f1d1d"
              : "#1d4ed8"
            : "#111827";
        const border = done
          ? "#10b981"
          : active
            ? isWarn
              ? "#ef4444"
              : "#60a5fa"
            : "#374151";

        return (
          <div key={step} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                padding: "3px 10px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: 0.2,
                backgroundColor: bg,
                border: `1px solid ${border}`,
                color: "#f9fafb",
              }}
            >
              {LABELS[step]}
            </span>
            {i < steps.length - 1 && <span style={{ color: "#4b5563", fontSize: 12 }}>→</span>}
          </div>
        );
      })}
    </div>
  );
}
