"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  API_ROUTES,
  type WsChannel,
  type WsClientMessage,
  type WsServerMessage,
  type WsSnapshotPayload,
} from "../../../core/src/api.ts";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected";

export type SnapshotForChannel<C extends WsChannel> = Extract<
  WsSnapshotPayload,
  { readonly channel: C }
>;

export interface UseRondoRealtimeOptions<C extends WsChannel> {
  readonly channel: C;
  readonly enabled?: boolean;
  readonly initialVersion?: number;
  readonly onSnapshot: (snapshot: SnapshotForChannel<C>, version: number) => void;
  /** Called when the server closes with 4001 (staff session revoked/expired). */
  readonly onSessionInvalidated?: () => void;
  /** Optional HTTP fallback triggered on visibility/focus/manual retry when socket is offline. */
  readonly onFallbackRefresh?: () => void | Promise<void>;
}

export interface UseRondoRealtimeResult {
  readonly status: ConnectionStatus;
  readonly version: number;
  readonly sessionInvalidated: boolean;
  readonly requestSync: () => void;
  readonly reconnect: () => void;
}

const SESSION_INVALIDATED_CLOSE_CODE = 4001;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 15_000;
const HEARTBEAT_INTERVAL_MS = 25_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;

function buildWsUrl(channel: WsChannel, sinceVersion: number): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const params = new URLSearchParams({ channel });
  if (sinceVersion >= 0) {
    params.set("sinceVersion", String(sinceVersion));
  }
  return `${protocol}//${window.location.host}${API_ROUTES.ws}?${params.toString()}`;
}

function sendClientMessage(ws: WebSocket | null, message: WsClientMessage): boolean {
  if (ws === null || ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  try {
    ws.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

/**
 * Connects to /api/ws for live updates with exponential-backoff reconnect,
 * session invalidation handling (4001), and immediate visibility/focus resync
 * (Rules 13 & 14).
 */
export function useRondoRealtime<C extends WsChannel>({
  channel,
  enabled = true,
  initialVersion = -1,
  onSnapshot,
  onSessionInvalidated,
  onFallbackRefresh,
}: UseRondoRealtimeOptions<C>): UseRondoRealtimeResult {
  const [status, setStatus] = useState<ConnectionStatus>(enabled ? "connecting" : "disconnected");
  const [version, setVersion] = useState<number>(initialVersion);
  const [sessionInvalidated, setSessionInvalidated] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const lastVersionRef = useRef<number>(initialVersion);
  const attemptRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatIntervalRef = useRef<number | null>(null);
  const heartbeatTimeoutRef = useRef<number | null>(null);
  const invalidatedRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const connectFnRef = useRef<(() => void) | null>(null);

  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;

  const onSessionInvalidatedRef = useRef(onSessionInvalidated);
  onSessionInvalidatedRef.current = onSessionInvalidated;

  const onFallbackRefreshRef = useRef(onFallbackRefresh);
  onFallbackRefreshRef.current = onFallbackRefresh;

  useEffect(() => {
    if (initialVersion > lastVersionRef.current) {
      lastVersionRef.current = initialVersion;
      setVersion(initialVersion);
    }
  }, [initialVersion]);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatIntervalRef.current !== null) {
      window.clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
    if (heartbeatTimeoutRef.current !== null) {
      window.clearTimeout(heartbeatTimeoutRef.current);
      heartbeatTimeoutRef.current = null;
    }
  }, []);

  const reconnect = useCallback(() => {
    if (!enabled || invalidatedRef.current) {
      return;
    }
    attemptRef.current = 0;
    clearTimers();
    if (wsRef.current !== null) {
      const existing = wsRef.current;
      wsRef.current = null;
      existing.onclose = null;
      existing.onerror = null;
      existing.onmessage = null;
      existing.onopen = null;
      try {
        existing.close();
      } catch {
        // Ignore close errors on stale socket.
      }
    }
    connectFnRef.current?.();
  }, [clearTimers, enabled]);

  const requestSync = useCallback(() => {
    if (!enabled || invalidatedRef.current) {
      return;
    }
    const sent = sendClientMessage(wsRef.current, {
      type: "sync",
      sinceVersion: lastVersionRef.current,
    });
    if (!sent) {
      void onFallbackRefreshRef.current?.();
      reconnect();
    }
  }, [enabled, reconnect]);

  useEffect(() => {
    unmountedRef.current = false;
    invalidatedRef.current = false;
    setSessionInvalidated(false);

    if (!enabled) {
      clearTimers();
      if (wsRef.current !== null) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setStatus("disconnected");
      return;
    }

    const scheduleReconnect = (): void => {
      if (unmountedRef.current || invalidatedRef.current) {
        return;
      }
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      const exponent = Math.min(attemptRef.current, 4);
      const jitter = Math.floor(Math.random() * 300);
      const delay = Math.min(BASE_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS) + jitter;
      attemptRef.current += 1;
      setStatus("reconnecting");
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, delay);
    };

    const startHeartbeat = (socket: WebSocket): void => {
      if (heartbeatIntervalRef.current !== null) {
        window.clearInterval(heartbeatIntervalRef.current);
      }
      heartbeatIntervalRef.current = window.setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) {
          return;
        }
        sendClientMessage(socket, { type: "ping" });
        if (heartbeatTimeoutRef.current !== null) {
          window.clearTimeout(heartbeatTimeoutRef.current);
        }
        heartbeatTimeoutRef.current = window.setTimeout(() => {
          heartbeatTimeoutRef.current = null;
          if (wsRef.current === socket && socket.readyState === WebSocket.OPEN) {
            socket.close();
          }
        }, HEARTBEAT_TIMEOUT_MS);
      }, HEARTBEAT_INTERVAL_MS);
    };

    const connect = (): void => {
      if (unmountedRef.current || invalidatedRef.current) {
        return;
      }
      clearTimers();
      setStatus((prev) => (prev === "connected" ? "connected" : attemptRef.current > 0 ? "reconnecting" : "connecting"));

      let socket: WebSocket;
      try {
        socket = new WebSocket(buildWsUrl(channel, lastVersionRef.current));
      } catch {
        scheduleReconnect();
        return;
      }
      wsRef.current = socket;

      socket.onopen = () => {
        if (unmountedRef.current || wsRef.current !== socket) {
          socket.close();
          return;
        }
        attemptRef.current = 0;
        setStatus("connected");
        startHeartbeat(socket);
      };

      socket.onmessage = (event) => {
        if (unmountedRef.current || wsRef.current !== socket) {
          return;
        }
        if (typeof event.data !== "string") {
          return;
        }
        let parsed: WsServerMessage;
        try {
          parsed = JSON.parse(event.data) as WsServerMessage;
        } catch {
          return;
        }

        if (parsed.type === "pong") {
          if (heartbeatTimeoutRef.current !== null) {
            window.clearTimeout(heartbeatTimeoutRef.current);
            heartbeatTimeoutRef.current = null;
          }
          return;
        }

        if (parsed.type === "snapshot" && parsed.payload.channel === channel) {
          if (parsed.version > lastVersionRef.current) {
            lastVersionRef.current = parsed.version;
            setVersion(parsed.version);
          }
          onSnapshotRef.current(parsed.payload as SnapshotForChannel<C>, parsed.version);
        }
      };

      socket.onerror = () => {
        // Close event follows and triggers reconnect or invalidation handling.
      };

      socket.onclose = (event) => {
        if (wsRef.current === socket) {
          wsRef.current = null;
        }
        clearTimers();
        if (unmountedRef.current) {
          return;
        }
        if (event.code === SESSION_INVALIDATED_CLOSE_CODE) {
          invalidatedRef.current = true;
          setSessionInvalidated(true);
          setStatus("disconnected");
          onSessionInvalidatedRef.current?.();
          return;
        }
        scheduleReconnect();
      };
    };

    connectFnRef.current = connect;
    connect();

    const handleResume = (): void => {
      if (unmountedRef.current || invalidatedRef.current) {
        return;
      }
      const sent = sendClientMessage(wsRef.current, {
        type: "sync",
        sinceVersion: lastVersionRef.current,
      });
      if (!sent) {
        attemptRef.current = 0;
        void onFallbackRefreshRef.current?.();
        connect();
      }
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === "visible") {
        handleResume();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleResume);
    window.addEventListener("online", handleResume);

    return () => {
      unmountedRef.current = true;
      connectFnRef.current = null;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleResume);
      window.removeEventListener("online", handleResume);
      clearTimers();
      if (wsRef.current !== null) {
        const current = wsRef.current;
        wsRef.current = null;
        current.onclose = null;
        current.onerror = null;
        current.onmessage = null;
        current.onopen = null;
        try {
          current.close();
        } catch {
          // Ignore close errors during unmount.
        }
      }
    };
  }, [channel, clearTimers, enabled]);

  return {
    status,
    version,
    sessionInvalidated,
    requestSync,
    reconnect,
  };
}
