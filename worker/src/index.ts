import { notFoundResponse } from "./http.ts";
import { OrderHub, type WorkerEnv } from "./order-hub.ts";

const ORDER_HUB_NAME = "rondo-main";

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

export { OrderHub };
export type { WorkerEnv };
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

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const id = env.ORDER_HUB.idFromName(ORDER_HUB_NAME);
    const stub = env.ORDER_HUB.get(id);
    const app = createWorkerApp(
      { handleRequest: (req) => stub.fetch(req as unknown as Request) as unknown as Promise<Response> },
      env.ASSETS,
    );
    return app.fetch(request);
  },
};
