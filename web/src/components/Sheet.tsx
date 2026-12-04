"use client";

import { useEffect, useId, type ReactNode } from "react";
import { Icon } from "./Icon";

export interface SheetProps {
  readonly open: boolean;
  readonly title: string;
  readonly onClose: () => void;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}

/**
 * Bottom sheet with a dimmer, a grab handle, a close button and an optional
 * footer. It stays mounted so opening and closing animate; while closed it is
 * inert so focus and screen readers skip it.
 */
export function Sheet({ open, title, onClose, footer, children }: SheetProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  return (
    <>
      <div className={`c-dimmer${open ? " on" : ""}`} onClick={onClose} aria-hidden="true" />
      <section
        className={`c-sheet${open ? " on" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        inert={!open}
      >
        <div className="c-sheet__grab" />
        <div className="c-sheet__bar">
          <button type="button" className="c-navbtn" aria-label="關閉" onClick={onClose}>
            <Icon name="close" />
          </button>
          <span className="c-sheet__title" id={titleId}>
            {title}
          </span>
          <span className="c-sheet__bar-gap" />
        </div>
        <div className="c-sheet__body">{children}</div>
        {footer ? <div className="c-sheet__foot">{footer}</div> : null}
      </section>
    </>
  );
}
