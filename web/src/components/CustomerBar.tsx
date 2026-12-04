"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Lockup } from "./Brand";
import { Icon, type IconName } from "./Icon";

export interface CustomerBarProps {
  readonly switchHref: string;
  readonly switchLabel: string;
  readonly switchIcon: IconName;
}

/**
 * Top bar of the customer screens: the Bowl and Rondo on the left, the
 * order/board switch on the right. It is clear at the top and gains a glass
 * background once the page scrolls.
 */
export function CustomerBar({ switchHref, switchLabel, switchIcon }: CustomerBarProps) {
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
        <Link href="/" className="c-brand" aria-label="Rondo 首頁">
          <Lockup variant="bar" />
        </Link>
        <Link href={switchHref} className="c-navbtn">
          <Icon name={switchIcon} />
          {switchLabel}
        </Link>
      </div>
    </header>
  );
}
