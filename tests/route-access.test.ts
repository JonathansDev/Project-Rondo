import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { API_ROUTES } from "../core/src/index.ts";
import {
  completeFirstSetup,
  createTestEnv,
  loginStaff,
  TEST_SECRETS,
  type TestClient,
  type TestEnv,
} from "./helpers/harness.ts";

type Role = "counter" | "kitchen_a" | "kitchen_b" | "admin";
const ROLES: readonly Role[] = ["counter", "kitchen_a", "kitchen_b", "admin"];
const METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH"] as const;

interface StaffRoute {
  readonly method: "GET" | "POST" | "PUT";
  readonly path: string;
  readonly roles: readonly Role[];
}

async function setUp(): Promise<{
  env: TestEnv;
  clients: Record<Role, TestClient>;
  staffRoutes: StaffRoute[];
}> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const menu = await counter.json<{ item: { id: string } }>("POST", API_ROUTES.counterMenu, {
    actionId: "access-menu",
    name: "烤肉",
    price: 80,
    kitchen: "A",
  });
  assert.equal(menu.status, 201);
  const itemId = menu.body.item.id;
  const customer = env.createClient();
  await customer.json("GET", API_ROUTES.menu);
  const order = await customer.json<{ order: { id: string } }>("POST", API_ROUTES.orders, {
    actionId: "access-order",
    items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 80 }],
  });
  assert.equal(order.status, 201);
  const orderId = order.body.order.id;

  const clients: Record<Role, TestClient> = {
    counter,
    kitchen_a: await loginStaff(env, "kitchen_a"),
    kitchen_b: await loginStaff(env, "kitchen_b"),
    admin: await loginStaff(env, "admin"),
  };
  const counterOnly: readonly Role[] = ["counter"];
  const kitchens: readonly Role[] = ["kitchen_a", "kitchen_b"];
  const adminOnly: readonly Role[] = ["admin"];
  const staffRoutes: StaffRoute[] = [
    { method: "GET", path: API_ROUTES.counterOrders, roles: counterOnly },
    { method: "GET", path: API_ROUTES.counterOverdueCount, roles: counterOnly },
    { method: "POST", path: API_ROUTES.counterVoidOverdue, roles: counterOnly },
    { method: "GET", path: `${API_ROUTES.counterSearch}?q=001`, roles: counterOnly },
    { method: "POST", path: API_ROUTES.counterDirectOrder, roles: counterOnly },
    { method: "GET", path: API_ROUTES.counterMenu, roles: counterOnly },
    { method: "POST", path: API_ROUTES.counterMenu, roles: counterOnly },
    { method: "PUT", path: API_ROUTES.counterCategories, roles: counterOnly },
    { method: "PUT", path: `/api/counter/menu/${itemId}`, roles: counterOnly },
    { method: "POST", path: `/api/counter/orders/${orderId}/pay`, roles: counterOnly },
    { method: "POST", path: `/api/counter/orders/${orderId}/confirm`, roles: counterOnly },
    { method: "POST", path: `/api/counter/orders/${orderId}/complete`, roles: counterOnly },
    { method: "POST", path: `/api/counter/orders/${orderId}/undo`, roles: counterOnly },
    { method: "POST", path: API_ROUTES.counterPasscode, roles: counterOnly },
    { method: "POST", path: API_ROUTES.kitchenPasscode, roles: counterOnly },
    { method: "GET", path: API_ROUTES.kitchenOrders, roles: kitchens },
    { method: "POST", path: `/api/kitchen/orders/${orderId}/complete`, roles: kitchens },
    { method: "GET", path: API_ROUTES.adminMenu, roles: adminOnly },
    { method: "PUT", path: `/api/admin/menu/${itemId}/cost`, roles: adminOnly },
    { method: "PUT", path: API_ROUTES.adminOpeningCash, roles: adminOnly },
    { method: "PUT", path: API_ROUTES.adminActualCash, roles: adminOnly },
    { method: "GET", path: API_ROUTES.adminReport, roles: adminOnly },
    { method: "GET", path: API_ROUTES.adminReportCsv, roles: adminOnly },
    { method: "GET", path: API_ROUTES.adminEvents, roles: adminOnly },
    { method: "POST", path: API_ROUTES.adminClearRecords, roles: adminOnly },
    { method: "POST", path: API_ROUTES.adminAuth, roles: adminOnly },
  ];
  return { env, clients, staffRoutes };
}

async function errorCode(res: Response): Promise<string | undefined> {
  const body = (await res.json()) as { error?: { code?: string } };
  return body.error?.code;
}

describe("route access table (Rules 15, 20)", () => {
  it("answers every staff route without a sign-in with 401 UNAUTHORIZED", async () => {
    const { env, staffRoutes } = await setUp();
    const anon = env.createClient();
    for (const route of staffRoutes) {
      const res = await anon.rawRequest(route.method, route.path, route.method === "GET" ? undefined : "{}");
      assert.equal(res.status, 401, `${route.method} ${route.path}`);
      assert.equal(await errorCode(res), "UNAUTHORIZED", `${route.method} ${route.path}`);
    }
  });

  it("answers every staff route from a role it is not for with 403 FORBIDDEN, before reading the body", async () => {
    const { clients, staffRoutes } = await setUp();
    for (const route of staffRoutes) {
      for (const role of ROLES.filter((r) => !route.roles.includes(r))) {
        // A malformed body proves the role check comes first.
        const res = await clients[role].rawRequest(route.method, route.path, route.method === "GET" ? undefined : "{not json");
        assert.equal(res.status, 403, `${role} ${route.method} ${route.path}`);
        assert.equal(await errorCode(res), "FORBIDDEN", `${role} ${route.method} ${route.path}`);
      }
    }
  });

  it("answers a malformed body on every write route with 400 INVALID_INPUT for the right role", async () => {
    const { clients, staffRoutes } = await setUp();
    for (const route of staffRoutes.filter((r) => r.method !== "GET")) {
      for (const role of route.roles) {
        for (const body of ["{not json", "[]", "null", "42"]) {
          const res = await clients[role].rawRequest(route.method, route.path, body);
          assert.equal(res.status, 400, `${role} ${route.method} ${route.path} ${body}`);
          assert.equal(await errorCode(res), "INVALID_INPUT", `${role} ${route.method} ${route.path} ${body}`);
        }
      }
    }
  });

  it("serves every staff read route to its own role", async () => {
    const { clients, staffRoutes } = await setUp();
    for (const route of staffRoutes.filter((r) => r.method === "GET")) {
      for (const role of route.roles) {
        const res = await clients[role].rawRequest("GET", route.path);
        assert.equal(res.status, 200, `${role} GET ${route.path}`);
      }
    }
  });

  it("asks for first setup before any staff route while the counter still holds the initial passcode", async () => {
    const env = createTestEnv();
    const counter = env.createClient();
    const login = await counter.json("POST", API_ROUTES.login, {
      role: "counter",
      passcode: TEST_SECRETS.initialCounterPasscode,
    });
    assert.equal(login.status, 200);
    for (const path of [API_ROUTES.counterOrders, API_ROUTES.counterMenu, API_ROUTES.counterOverdueCount]) {
      const res = await counter.rawRequest("GET", path);
      assert.equal(res.status, 403, path);
      assert.equal(await errorCode(res), "SETUP_REQUIRED", path);
    }
  });
});

describe("route table: methods and unknown paths", () => {
  it("answers 404 NOT_FOUND for every method a route does not take, whoever asks", async () => {
    const { env, clients, staffRoutes } = await setUp();
    const publicRoutes: readonly { method: string; path: string }[] = [
      { method: "GET", path: API_ROUTES.menu },
      { method: "GET", path: API_ROUTES.myOrders },
      { method: "POST", path: API_ROUTES.orders },
      { method: "GET", path: API_ROUTES.ws },
      { method: "GET", path: API_ROUTES.board },
      { method: "GET", path: API_ROUTES.session },
      { method: "POST", path: API_ROUTES.login },
      { method: "POST", path: API_ROUTES.logout },
      { method: "POST", path: API_ROUTES.setup },
    ];
    const taken = new Map<string, Set<string>>();
    for (const route of [...publicRoutes, ...staffRoutes]) {
      const path = route.path.split("?")[0]!;
      taken.set(path, (taken.get(path) ?? new Set()).add(route.method));
    }
    const askers = [env.createClient(), clients.counter, clients.kitchen_a, clients.admin];
    for (const [path, methods] of taken) {
      for (const method of METHODS.filter((m) => !methods.has(m))) {
        for (const client of askers) {
          const res = await client.rawRequest(method, path, method === "GET" ? undefined : "{}");
          assert.equal(res.status, 404, `${method} ${path}`);
          assert.equal(await errorCode(res), "NOT_FOUND", `${method} ${path}`);
        }
      }
    }
  });

  it("answers 404 NOT_FOUND for paths near real ones", async () => {
    const { clients } = await setUp();
    const near = [
      "/api",
      "/api/",
      "/api/nope",
      "/api/menu/",
      "/api/counter/orders/ord_000001",
      "/api/counter/orders/ord_000001/pay/extra",
      "/api/counter/orders/ord_000001/bogus",
      "/api/counter/orders//pay",
      "/api/kitchen/orders/a/b/complete",
      "/api/counter/menu/a/b",
      "/api/admin/menu/a/b/cost",
      "/API/MENU",
    ];
    for (const path of near) {
      for (const method of ["GET", "POST", "PUT"] as const) {
        const res = await clients.counter.rawRequest(method, path, method === "GET" ? undefined : "{}");
        // An unknown action on a real order is refused by the counter routes, not the role check.
        assert.equal(res.status, 404, `${method} ${path}`);
      }
    }
  });

  it("answers a plain GET of the WebSocket path with 400 INVALID_INPUT", async () => {
    const { env } = await setUp();
    const res = await env.createClient().rawRequest("GET", API_ROUTES.ws);
    assert.equal(res.status, 400);
    assert.equal(await errorCode(res), "INVALID_INPUT");
  });

  it("refuses every write from another origin, or with no origin, before routing", async () => {
    const { env, clients, staffRoutes } = await setUp();
    const writes = [
      ...staffRoutes.filter((r) => r.method !== "GET"),
      { method: "POST" as const, path: API_ROUTES.orders, roles: [] },
      { method: "POST" as const, path: API_ROUTES.login, roles: [] },
      { method: "POST" as const, path: API_ROUTES.setup, roles: [] },
      { method: "POST" as const, path: "/api/nope", roles: [] },
    ];
    for (const route of writes) {
      const client = route.roles[0] !== undefined ? clients[route.roles[0]] : env.createClient();
      for (const opts of [{ origin: "https://evil.example" }, { omitOrigin: true }]) {
        const res = await client.rawRequest(route.method, route.path, "{}", opts);
        assert.equal(res.status, 403, `${route.method} ${route.path} ${JSON.stringify(opts)}`);
        assert.equal(await errorCode(res), "INVALID_ORIGIN", `${route.method} ${route.path}`);
      }
    }
  });
});
