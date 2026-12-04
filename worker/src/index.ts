// The Worker's main module. The Workers runtime treats every export here as a
// handler or a Durable Object class and refuses to start on any other value,
// so this file exports only `default` and `OrderHub`; shared helpers live in
// `app.ts`. `tests/worker-entry.test.ts` checks the export list.
import { createWorkerApp } from "./app.ts";
import { OrderHub, type WorkerEnv } from "./order-hub.ts";

const ORDER_HUB_NAME = "rondo-main";

export { OrderHub };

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
