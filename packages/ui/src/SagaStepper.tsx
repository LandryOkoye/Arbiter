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
    gap: 5,
    flexWrap: "nowrap",
  };

  return (
    <div style={rowStyle} aria-label={`Saga state: ${state}`}>
      {steps.map((step, i) => {
        const done = i < activeIdx || (i === activeIdx && step === "SETTLED");
        const active = i === activeIdx && step !== "SETTLED";
        const isWarn = step === "TIMED_OUT" || step === "REFUNDED";

        const bg = done
          ? "rgba(34, 197, 94, 0.14)"
          : active
            ? isWarn
              ? "rgba(239, 68, 68, 0.14)"
              : "rgba(255, 100, 26, 0.18)"
            : "rgba(255, 255, 255, 0.04)";
        const border = done
          ? "rgba(34, 197, 94, 0.38)"
          : active
            ? isWarn
              ? "rgba(239, 68, 68, 0.42)"
              : "rgba(255, 100, 26, 0.55)"
            : "rgba(255, 255, 255, 0.09)";
        const color = done
          ? "#4ade80"
          : active
            ? isWarn
              ? "#f87171"
              : "#ff8547"
            : "#71717a";

        return (
          <div key={step} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 8px",
                borderRadius: 999,
                fontSize: 10.5,
                fontWeight: 500,
                letterSpacing: 0.1,
                backgroundColor: bg,
                border: `1px solid ${border}`,
                color,
                boxShadow: active && !isWarn ? "0 0 12px rgba(255, 100, 26, 0.22)" : "none",
                whiteSpace: "nowrap",
              }}
            >
              {(done || active) && (
                <span
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: "50%",
                    backgroundColor: color,
                    flexShrink: 0,
                  }}
                />
              )}
              {LABELS[step]}
            </span>
            {i < steps.length - 1 && (
              <span style={{ color: "rgba(255,255,255,0.22)", fontSize: 10 }}>→</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
