import type { HTMLAttributes } from "react";

export type CodeKind = "payment" | "pickup";
export type CodeBadgeSize = "sm" | "md" | "lg" | "hero";

export interface CodeBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  readonly kind: CodeKind;
  readonly code: string;
  readonly size?: CodeBadgeSize;
  readonly solid?: boolean;
  readonly showLabel?: boolean;
  readonly label?: string;
}

const DEFAULT_LABELS: Readonly<Record<CodeKind, string>> = {
  payment: "付款碼",
  pickup: "取餐碼",
};

/**
 * Displays a 3-digit orange payment code or 4-digit green pickup code (Rule 5).
 * Always uses tabular monospace numerals and includes an accessible role label.
 */
export function CodeBadge({
  kind,
  code,
  size = "md",
  solid = false,
  showLabel = false,
  label,
  className,
  ...rest
}: CodeBadgeProps) {
  const resolvedLabel = label ?? DEFAULT_LABELS[kind];
  const classes = [
    "rondo-code-badge",
    `rondo-code-badge--${kind}`,
    `rondo-code-badge--${size}`,
    solid ? "rondo-code-badge--solid" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes} aria-label={`${resolvedLabel} ${code}`} {...rest}>
      {showLabel ? (
        <span className="rondo-code-badge__label" aria-hidden="true">
          {resolvedLabel}
        </span>
      ) : null}
      <span>{code}</span>
    </span>
  );
}
