import { API_ERROR_CODES, API_ROUTES } from "../../core/src/index.ts";
import { RondoHub } from "./hub.ts";
import { errorResponse } from "./http.ts";
import type { SocketPeer, SocketRegistry } from "./sockets.ts";
import { durableObjectSql } from "./storage.ts";

export interface WorkerEnv {
  readonly ORDER_HUB: DurableObjectNamespace;
  readonly ASSETS?: Fetcher;
  readonly PASSCODE_KEY: string;
  readonly DEVICE_KEY: string;
  readonly INITIAL_COUNTER_PASSCODE: string;
}

function cfHibernationSockets(ctx: DurableObjectState): SocketRegistry {
  return {
    accept: (socket: SocketPeer, tags: readonly string[]) => {
      ctx.acceptWebSocket(socket as unknown as WebSocket, [...tags]);
    },
    getSockets: (tag?: string): readonly SocketPeer[] =>
      tag === undefined ? ctx.getWebSockets() : ctx.getWebSockets(tag),
    getTags: (socket: SocketPeer): readonly string[] =>
      ctx.getTags(socket as unknown as WebSocket),
    remove: () => {
      // Cloudflare's hibernation runtime tracks closed sockets automatically.
    },
  };
}

/**
 * Cloudflare Durable Object backed by SQLite and WebSocket Hibernation.
 * Delegates all API, persistence, and realtime logic to `RondoHub`.
 */
export class OrderHub {
  private readonly hub: RondoHub;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.hub = new RondoHub({
      storage: durableObjectSql(ctx.storage),
      secrets: {
        passcodeKey: env.PASSCODE_KEY,
        deviceKey: env.DEVICE_KEY,
        initialCounterPasscode: env.INITIAL_COUNTER_PASSCODE,
      },
      sockets: cfHibernationSockets(ctx),
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === API_ROUTES.ws) {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "此端點需要 WebSocket 連線");
      }
      const authResult = await this.hub.authorizeWebSocket(request);
      if (!authResult.ok) {
        return authResult.response;
      }
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      this.hub.attachWebSocket(server, authResult.meta, authResult.sinceVersion);
      return new Response(null, {
        status: 101,
        headers: authResult.headers,
        webSocket: client,
      } as ResponseInit);
    }
    return this.hub.handleRequest(request);
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    this.hub.handleWebSocketMessage(ws, message);
  }

  webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // Socket is already closed or closed with a non-sendable code.
    }
    this.hub.handleWebSocketClose(ws);
  }

  webSocketError(ws: WebSocket): void {
    this.hub.handleWebSocketClose(ws);
  }
}
