"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "clay";
export type ButtonSize = "sm" | "md" | "touch" | "lg" | "glove" | "glove-lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly fullWidth?: boolean;
  readonly loading?: boolean;
  readonly children: ReactNode;
}

export function Button({
  variant = "primary",
  size = "touch",
  fullWidth = false,
  loading = false,
  disabled = false,
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps) {
  const classes = [
    "rondo-btn",
    `rondo-btn--${variant}`,
    `rondo-btn--${size}`,
    fullWidth ? "rondo-btn--full" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <span className="rondo-btn-spinner" aria-hidden="true" /> : null}
      <span>{children}</span>
    </button>
  );
}
