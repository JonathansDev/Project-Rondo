import type { HTMLAttributes } from "react";
import { ORDER_STATUS_LABELS, type OrderStatus } from "../../../core/src/types.ts";

export type StatusTone =
  | "neutral"
  | "warning"
  | "info"
  | "success"
  | "danger"
  | "payment"
  | "pickup";

export interface StatusPillProps extends HTMLAttributes<HTMLSpanElement> {
  readonly status?: OrderStatus;
  readonly tone?: StatusTone;
  readonly label?: string;
}

const TONE_BY_ORDER_STATUS: Readonly<Record<OrderStatus, StatusTone>> = {
  waiting_payment: "payment",
  making: "info",
  waiting_counter: "warning",
  ready_pickup: "pickup",
  completed: "neutral",
  voided: "danger",
};

/**
 * Semantic status pill pairing an indicator dot with a text label
 * (never conveys status by colour alone).
 */
export function StatusPill({
  status,
  tone,
  label,
  className,
  ...rest
}: StatusPillProps) {
  const resolvedTone: StatusTone =
    tone ?? (status !== undefined ? TONE_BY_ORDER_STATUS[status] : "neutral");
  const resolvedLabel: string =
    label ?? (status !== undefined ? ORDER_STATUS_LABELS[status] : "");

  const classes = ["rondo-status-pill", `rondo-status-pill--${resolvedTone}`, className ?? ""]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} {...rest}>
      <span className="rondo-status-pill__dot" aria-hidden="true" />
      <span>{resolvedLabel}</span>
    </span>
  );
}
