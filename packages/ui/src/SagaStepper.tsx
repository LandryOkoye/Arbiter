import type { SagaState } from "@arbiter/types";
import type { CSSProperties } from "react";

const HAPPY_STEPS: SagaState[] = ["INTENT_CREATED", "AUCTION_OPEN", "LEG_DISPATCHED", "SETTLED"];

const LABELS: Record<SagaState, string> = {
  INTENT_CREATED: "Created",
  AUCTION_OPEN: "Auction",
  LEG_DISPATCHED: "Dispatched",
  SETTLED: "Settled",
  TIMED_OUT: "Timed out",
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
    <div style={rowStyle} aria-label={`Saga state: ${LABELS[state]}`}>
      {steps.map((step, i) => {
        const done = i < activeIdx || (i === activeIdx && step === "SETTLED");
        const active = i === activeIdx && step !== "SETTLED";
        const isWarn = step === "TIMED_OUT" || step === "REFUNDED";

        const dotColor = done ? "#4cc38a" : active ? (isWarn ? "#e5484d" : "#ff641a") : undefined;
        const textColor = done || active ? "#ededed" : "#85858b";
        const borderColor = active
          ? isWarn
            ? "rgba(229, 72, 77, 0.36)"
            : "rgba(255, 100, 26, 0.36)"
          : "rgba(237, 237, 237, 0.08)";
        const bgColor = active ? "#232325" : "transparent";

        return (
          <div key={step} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 8px",
                borderRadius: 6,
                fontSize: 12,
                lineHeight: "16px",
                fontWeight: active ? 500 : 400,
                backgroundColor: bgColor,
                border: `1px solid ${borderColor}`,
                color: textColor,
                whiteSpace: "nowrap",
              }}
            >
              {dotColor && (
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    backgroundColor: dotColor,
                    flexShrink: 0,
                  }}
                />
              )}
              {LABELS[step]}
            </span>
            {i < steps.length - 1 && (
              <span aria-hidden="true" style={{ color: "rgba(237, 237, 237, 0.24)", fontSize: 12 }}>
                →
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
