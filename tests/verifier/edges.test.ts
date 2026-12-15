// Edge cases at the limits the spec names, concurrent requests through the API,
// and a resent request after the order hub restarts. A test marked `todo` records
// a finding for the builder: it runs and reports, but does not turn CI red.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  createInitialState,
  createMenuItem,
  createDirectOrder,
  createOrder,
  searchCounterOrders,
  type AdminReportResponse,
  type CounterMenuMutationResponse,
  type CounterOrdersResponse,
  type KitchenCompleteResponse,
  type KitchenOrdersResponse,
  type CreateOrderResponse,
  type DomainState,
  type MutationContext,
} from "../../core/src/index.ts";
import { MemorySocketRegistry, RondoHub, createWorkerApp, nodeSqlite } from "../../worker/src/app.ts";
import {
  TEST_SECRETS,
  TestClient,
  completeFirstSetup,
  createTestEnv,
  loginStaff,
  type TestEnv,
} from "../helpers/harness.ts";

const T0 = Date.UTC(2026, 11, 5, 1, 0, 0);

function at(now: number): MutationContext {
  return { now, actor: "customer" };
}

function menuState(): { state: DomainState; itemId: string } {
  const out = createMenuItem(
    createInitialState(),
    { actionId: "menu-1", name: "紅茶", price: 20, kitchen: "B" },
    { now: T0, actor: "counter" },
  );
  assert.ok(out.ok);
  return { state: out.state, itemId: out.result.item.id };
}

function line(itemId: string) {
  return [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 20 }];
}

describe("verifier: limits at their exact edges", () => {
  it("a failed action does not use up its action id", () => {
    const { state, itemId } = menuState();
    const bad = createOrder(state, { actionId: "same", deviceId: "dev-1", items: [{ menuItemId: itemId, qty: 0, expectedUnitPrice: 20 }] }, at(T0));
    assert.equal(bad.ok, false);
    const good = createOrder(state, { actionId: "same", deviceId: "dev-1", items: line(itemId) }, at(T0));
    assert.ok(good.ok, "the same action id with good input should go through");
  });

  it(
    "the counter can still find an order by pickup code once codes pass 9999",
    { todo: "finding: pickup codes grow to 5 digits after 9,000 paid orders, and counter search only reads 3 or 4 digits (the spec says 4 digits)" },
    () => {
      const { state: base, itemId } = menuState();
      const state: DomainState = { ...base, counters: { ...base.counters, nextPickupCode: 10_000 } };
      const out = createDirectOrder(state, { actionId: "big", items: line(itemId) }, { now: T0, actor: "counter" });
      assert.ok(out.ok);
      const code = out.result.order.pickupCode;
      assert.ok(code !== null);
      const found = searchCounterOrders(out.state, code, T0);
      assert.equal(found.matches.length, 1, `searching ${code} should find the order`);
    },
  );
});

type OrderResult = CreateOrderResponse & { error?: { code: string } };
type ErrorBody = { error?: { code: string } };

interface Api {
  readonly env: TestEnv;
  readonly counter: TestClient;
  /** A kitchen B item, $20. */
  readonly itemId: string;
  /** A kitchen A item, $40. */
  readonly meatId: string;
}

async function apiHarness(): Promise<Api> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const menu = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
    actionId: "menu-1",
    name: "紅茶",
    price: 20,
    kitchen: "B",
  });
  assert.equal(menu.status, 201);
  const meat = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
    actionId: "menu-2",
    name: "烤肉串",
    price: 40,
    kitchen: "A",
  });
  assert.equal(meat.status, 201);
  return { env, counter, itemId: menu.body.item.id, meatId: meat.body.item.id };
}

function order(client: TestClient, itemId: string, actionId: string, ip?: string) {
  return client.json<OrderResult>(
    "POST",
    API_ROUTES.orders,
    { actionId, items: line(itemId) },
    ip !== undefined ? { headers: { "cf-connecting-ip": ip } } : undefined,
  );
}

function noServerErrors(results: readonly { status: number }[]): void {
  assert.equal(results.filter((r) => r.status >= 500).length, 0, "no request should crash");
}

describe("verifier: concurrent requests through the API", () => {
  it("20 identical requests sent at once make exactly one order", async () => {
    const { env, itemId } = await apiHarness();
    const client = env.createClient();
    await order(client, itemId, "warm-up", "203.0.113.1"); // gets the device cookie
    const results = await Promise.all(Array.from({ length: 20 }, () => order(client, itemId, "twin", "203.0.113.1")));
    const ids = new Set(results.filter((r) => r.status < 300).map((r) => r.body.order.id));
    noServerErrors(results);
    assert.equal(ids.size, 1, "every successful answer should name the same order");
    const mine = await client.json<{ orders: unknown[] }>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders.length, 2, "the device should see the warm-up order and one more");
  });

  it("40 new devices from one address at once get exactly 30 orders", async () => {
    const { env, itemId } = await apiHarness();
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => order(env.createClient(), itemId, `burst-${i}`, "198.51.100.9")),
    );
    const ok = results.filter((r) => r.status < 300).length;
    const limited = results.filter((r) => r.body.error?.code === API_ERROR_CODES.ORDER_RATE_LIMITED).length;
    assert.equal(ok, 30);
    assert.equal(limited, 10);
  });

  it("70 new devices from 70 addresses at once get exactly 60 orders (the site-wide cap)", async () => {
    const { env, itemId } = await apiHarness();
    const results = await Promise.all(
      Array.from({ length: 70 }, (_, i) => order(env.createClient(), itemId, `site-${i}`, `192.0.2.${i + 1}`)),
    );
    noServerErrors(results);
    assert.equal(results.filter((r) => r.status < 300).length, 60);
    assert.equal(results.filter((r) => r.body.error?.code === API_ERROR_CODES.ORDER_RATE_LIMITED).length, 10);
    const codes = new Set(results.filter((r) => r.status < 300).map((r) => r.body.order.paymentCode));
    assert.equal(codes.size, 60, "every accepted order holds its own payment code");
  });

  it("one phone sending six different orders at once gets exactly three (Rule 8)", async () => {
    const { env, itemId } = await apiHarness();
    const phone = env.createClient();
    await phone.json("GET", API_ROUTES.myOrders); // gets the device cookie
    assert.ok(phone.cookies.size > 0, "the phone should hold a device cookie before the burst");
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => order(phone, itemId, `six-${i}`)));
    noServerErrors(results);
    assert.equal(results.filter((r) => r.status < 300).length, 3);
    assert.equal(results.filter((r) => r.body.error?.code === API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED).length, 3);
    const mine = await phone.json<{ orders: unknown[] }>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders.length, 3);
  });

  it("two counter screens paying the same order at once: one pays, the other is refused, and the money counts once", async () => {
    const { env, counter, itemId } = await apiHarness();
    const second = await loginStaff(env, "counter");
    const placed = await order(env.createClient(), itemId, "to-pay");
    const id = placed.body.order.id;
    const path = `/api/counter/orders/${id}/pay`;
    const results = await Promise.all([
      counter.json<{ order: { pickupCode: string } } & ErrorBody>("POST", path, { actionId: "screen-1" }),
      second.json<{ order: { pickupCode: string } } & ErrorBody>("POST", path, { actionId: "screen-2" }),
    ]);
    noServerErrors(results);
    const paid = results.filter((r) => r.status < 300);
    assert.equal(paid.length, 1, "exactly one screen takes the payment");
    assert.equal(results.find((r) => r.status >= 300)?.body.error?.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);
    assert.equal(paid[0]!.body.order.pickupCode, "1000");

    const admin = await loginStaff(env, "admin");
    const report = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(report.body.report.paidTotal, 20, "the order is counted once");
    const next = await counter.json<{ order: { pickupCode: string } }>("POST", API_ROUTES.counterDirectOrder, {
      actionId: "after",
      items: line(itemId),
    });
    assert.equal(next.body.order.pickupCode, "1001", "the refused screen did not use up a pickup code");
  });

  it("both kitchens finishing a mixed order at once move it to the counter exactly once (Rule 12)", async () => {
    const { env, counter, itemId, meatId } = await apiHarness();
    const phone = env.createClient();
    const placed = await phone.json<OrderResult>("POST", API_ROUTES.orders, {
      actionId: "mixed",
      items: [...line(itemId), { menuItemId: meatId, qty: 1, expectedUnitPrice: 40 }],
    });
    assert.equal(placed.status, 201);
    const id = placed.body.order.id;
    assert.equal((await counter.json("POST", `/api/counter/orders/${id}/pay`, { actionId: "pay-mixed" })).status, 200);

    const meat = await loginStaff(env, "kitchen_a");
    const soda = await loginStaff(env, "kitchen_b");
    const path = `/api/kitchen/orders/${id}/complete`;
    const results = await Promise.all([
      meat.json<KitchenCompleteResponse>("POST", path, { actionId: "meat-done" }),
      soda.json<KitchenCompleteResponse>("POST", path, { actionId: "soda-done" }),
    ]);
    noServerErrors(results);
    assert.deepEqual(results.map((r) => r.status), [200, 200], "each kitchen finishes its own part");
    assert.equal(results.filter((r) => r.body.movedToWaitingCounter).length, 1, "only the second finish moves the order on");

    const counterView = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.deepEqual(counterView.body.waitingCounter.map((o) => o.id), [id]);
    assert.equal(counterView.body.making.length, 0);
    for (const kitchen of [meat, soda]) {
      const queue = await kitchen.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
      assert.equal(queue.body.orders.length, 0, "neither kitchen still shows the order");
    }
    const mine = await phone.json<{ orders: { status: string }[] }>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders[0]?.status, "waiting_counter");
  });
});

describe("verifier: a resent request after the order hub restarts (Rule 2)", () => {
  it("answers with the first result and changes nothing", async () => {
    const { env, counter, itemId } = await apiHarness();
    const phone = env.createClient();
    const first = await order(phone, itemId, "before-restart");
    assert.equal(first.status, 201);
    const id = first.body.order.id;
    const paid = await counter.json<{ order: { pickupCode: string } }>("POST", `/api/counter/orders/${id}/pay`, { actionId: "pay-before" });
    assert.equal(paid.status, 200);
    const version = env.hub.getVersion();

    // A fresh hub on the same database, as after a Durable Object restart.
    const hub = new RondoHub({ storage: nodeSqlite(env.db), secrets: TEST_SECRETS, sockets: new MemorySocketRegistry(), now: () => env.getNow() });
    const restarted: TestEnv = { ...env, hub, app: createWorkerApp(hub), createClient: () => new TestClient(restarted) };
    const counterAfter = new TestClient(restarted);
    const phoneAfter = new TestClient(restarted);
    for (const [name, value] of counter.cookies) counterAfter.cookies.set(name, value);
    for (const [name, value] of phone.cookies) phoneAfter.cookies.set(name, value);

    const orderAgain = await order(phoneAfter, itemId, "before-restart");
    assert.ok(orderAgain.status < 300, `resent order answered ${orderAgain.status}`);
    assert.equal(orderAgain.body.deduplicated, true);
    assert.equal(orderAgain.body.order.id, id, "the resent order names the first order");

    const payAgain = await counterAfter.json<{ order: { pickupCode: string }; deduplicated: boolean }>(
      "POST",
      `/api/counter/orders/${id}/pay`,
      { actionId: "pay-before" },
    );
    assert.equal(payAgain.status, 200);
    assert.equal(payAgain.body.deduplicated, true);
    assert.equal(payAgain.body.order.pickupCode, paid.body.order.pickupCode);
    assert.equal(hub.getVersion(), version, "nothing changed");

    const mine = await phoneAfter.json<{ orders: unknown[] }>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders.length, 1, "still one order");
  });
});
