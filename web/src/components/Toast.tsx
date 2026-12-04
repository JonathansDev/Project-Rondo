"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type ToastTone = "neutral" | "success" | "danger" | "warning" | "info";

export interface ToastNotice {
  readonly id: string;
  readonly message: string;
  readonly tone: ToastTone;
}

export interface ShowToastInput {
  readonly message: string;
  readonly tone?: ToastTone;
}

export interface ToastContextValue {
  readonly showToast: (input: ShowToastInput) => string;
  readonly dismissToast: (id: string) => void;
  readonly clearToasts: () => void;
}

const MAX_VISIBLE_TOASTS = 2;

const ToastContext = createContext<ToastContextValue | null>(null);

function nextToastId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `toast-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface ToastItemProps {
  readonly notice: ToastNotice;
  readonly onDismiss: (id: string) => void;
}

export function ToastItem({ notice, onDismiss }: ToastItemProps) {
  const toneClass = notice.tone === "neutral" ? "" : ` rondo-toast--${notice.tone}`;
  const ariaRole = notice.tone === "danger" ? "alert" : "status";

  return (
    <div className={`rondo-toast${toneClass}`} role={ariaRole}>
      <span>{notice.message}</span>
      <button
        type="button"
        className="rondo-toast__dismiss"
        onClick={() => onDismiss(notice.id)}
        aria-label="關閉通知"
      >
        ×
      </button>
    </div>
  );
}

/**
 * App-wide toast provider. Notices remain visible until dismissed or replaced
 * by newer notices (per Apple HIG and Vega Tool-Interfaces accessibility rules).
 */
export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [notices, setNotices] = useState<readonly ToastNotice[]>([]);

  const dismissToast = useCallback((id: string) => {
    setNotices((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    setNotices([]);
  }, []);

  const showToast = useCallback((input: ShowToastInput): string => {
    const id = nextToastId();
    const next: ToastNotice = {
      id,
      message: input.message,
      tone: input.tone ?? "neutral",
    };
    setNotices((prev) => {
      const merged = [...prev, next];
      if (merged.length > MAX_VISIBLE_TOASTS) {
        return merged.slice(merged.length - MAX_VISIBLE_TOASTS);
      }
      return merged;
    });
    return id;
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast, clearToasts }),
    [showToast, dismissToast, clearToasts],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {notices.length > 0 ? (
        <div className="rondo-toast-region" aria-live="polite">
          {notices.map((notice) => (
            <ToastItem key={notice.id} notice={notice} onDismiss={dismissToast} />
          ))}
        </div>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (ctx === null) {
    throw new Error("useToast must be used inside ToastProvider");
  }
  return ctx;
}
