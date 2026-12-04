import { notFoundResponse } from "./http.ts";

export interface HubFetchLike {
  handleRequest(request: Request): Promise<Response>;
}

export interface AssetsFetchLike {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerApp {
  fetch(request: Request): Promise<Response>;
}

/**
 * Builds the Worker HTTP router around any `HubFetchLike` (either the
 * production `OrderHub` Durable Object stub or an in-process `RondoHub`).
 *
 * The Worker's main module (`index.ts`) may export only handlers and Durable
 * Object classes, or the Workers runtime refuses to start; everything tests
 * and other modules need from the worker is exported from here instead.
 */
export function createWorkerApp(hub: HubFetchLike, assets?: AssetsFetchLike): WorkerApp {
  return {
    async fetch(request: Request): Promise<Response> {
      const pathname = new URL(request.url).pathname;
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        return hub.handleRequest(request);
      }
      if (assets !== undefined) {
        return assets.fetch(request);
      }
      return notFoundResponse();
    },
  };
}

export type { WorkerEnv } from "./order-hub.ts";
export {
  DEVICE_COOKIE,
  RondoHub,
  SESSION_COOKIE,
  WS_CLOSE_SESSION_INVALIDATED,
  type RondoHubOptions,
  type RondoSecrets,
  type VersionedEvent,
  type WsAuthResult,
} from "./hub.ts";
export { MemorySocketRegistry, type SocketMeta, type SocketPeer, type SocketRegistry } from "./sockets.ts";
export {
  durableObjectSql,
  nodeSqlite,
  type DurableStorageLike,
  type NodeDatabaseLike,
  type SqlRow,
  type SqlStorageLike,
  type SqlValue,
} from "./storage.ts";
