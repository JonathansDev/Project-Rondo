"use client";

import { useEffect, useId, type ReactNode } from "react";

export interface ModalProps {
  readonly open: boolean;
  readonly title: string;
  readonly onClose?: () => void;
  /** When false, hides the close button and blocks Escape / backdrop dismissal. */
  readonly dismissible?: boolean;
  readonly wide?: boolean;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
}

/**
 * Responsive modal: bottom sheet on mobile viewports, centered dialog on desktop.
 * Supports non-dismissible blocking mode for required setup or category assignment.
 */
export function Modal({
  open,
  title,
  onClose,
  dismissible = true,
  wide = false,
  footer,
  children,
}: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && dismissible && onClose) {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, dismissible, onClose]);

  if (!open) {
    return null;
  }

  const handleBackdropClick = (): void => {
    if (dismissible && onClose) {
      onClose();
    }
  };

  return (
    <div className="rondo-modal-backdrop" onClick={handleBackdropClick}>
      <div
        className={`rondo-modal-panel${wide ? " rondo-modal-panel--wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="rondo-modal-header">
          <h2 id={titleId} className="rondo-modal-title">
            {title}
          </h2>
          {dismissible && onClose ? (
            <button
              type="button"
              className="rondo-modal-close"
              onClick={onClose}
              aria-label="關閉"
            >
              ×
            </button>
          ) : null}
        </div>
        <div className="rondo-modal-body">{children}</div>
        {footer ? <div className="rondo-modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
