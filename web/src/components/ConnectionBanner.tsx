"use client";

import type { ConnectionStatus } from "@/lib/ws";

export interface ConnectionBannerProps {
  readonly status: ConnectionStatus;
  readonly onRetry?: () => void;
}

/**
 * Sticky top banner shown whenever the realtime WebSocket is disconnected (Rule 14).
 */
export function ConnectionBanner({ status, onRetry }: ConnectionBannerProps) {
  if (status === "connected" || status === "connecting") {
    return null;
  }

  return (
    <div className="rondo-conn-banner" role="status" aria-live="polite">
      <span className="rondo-conn-banner__dot" aria-hidden="true" />
      <span>{"連線中斷，重新連線中"}</span>
      {onRetry ? (
        <button
          type="button"
          className="rondo-btn rondo-btn--ghost rondo-btn--sm"
          onClick={onRetry}
        >
          {"立即重試"}
        </button>
      ) : null}
    </div>
  );
}
