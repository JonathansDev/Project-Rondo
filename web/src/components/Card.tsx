import type { HTMLAttributes, ReactNode } from "react";

export type CardVariant = "default" | "elevated" | "subtle";
export type CardPadding = "none" | "sm" | "md" | "lg";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  readonly as?: "div" | "section" | "article";
  readonly variant?: CardVariant;
  readonly padding?: CardPadding;
  readonly interactive?: boolean;
  readonly children: ReactNode;
}

export function Card({
  as = "div",
  variant = "default",
  padding = "md",
  interactive = false,
  className,
  children,
  ...rest
}: CardProps) {
  const classes = [
    "rondo-card",
    variant === "default" ? "" : `rondo-card--${variant}`,
    `rondo-card--pad-${padding}`,
    interactive ? "rondo-card--interactive" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  if (as === "section") {
    return (
      <section className={classes} {...rest}>
        {children}
      </section>
    );
  }
  if (as === "article") {
    return (
      <article className={classes} {...rest}>
        {children}
      </article>
    );
  }
  return (
    <div className={classes} {...rest}>
      {children}
    </div>
  );
}
