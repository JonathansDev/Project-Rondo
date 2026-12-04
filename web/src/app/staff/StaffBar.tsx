"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Lockup } from "@/components";
import "./staff-ui.css";

export interface StaffBarProps {
  /** Short role label shown beside the brand, such as the counter or a kitchen. */
  readonly role: string;
  /** Controls placed at the right end of the bar. */
  readonly children?: ReactNode;
}

/**
 * Top bar of the staff screens: the Bowl and Rondo, a small role label and
 * optional right-hand controls. It is clear at the top and gains a glass
 * background once the page scrolls, like the customer bar.
 */
export function StaffBar({ role, children }: StaffBarProps) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const update = (): void => setScrolled(window.scrollY > 8);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return (
    <header className={`c-bar${scrolled ? " scrolled" : ""}`}>
      <div className="c-bar__in">
        <span className="s-brand">
          <Lockup variant="bar" />
          <span className="s-role">{role}</span>
        </span>
        {children !== undefined ? <div className="s-bar-actions">{children}</div> : null}
      </div>
    </header>
  );
}
