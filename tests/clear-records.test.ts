import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  clearRecords,
  createInitialState,
  createMenuItem,
  createOrder,
  payOrder,
  setOpeningCash,
  type AdminEventsResponse,
  type AdminMenuResponse,
  type AdminReportResponse,
  type BoardResponse,
  type ClearRecordsResponse,
  type CounterMenuMutationResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CreateOrderResponse,
  type DomainState,
  type KitchenOrdersResponse,
  type MutationOutcome,
  type MyOrdersResponse,
} from "../core/src/index.ts";
import { MemorySocketRegistry, RondoHub, createWorkerApp, nodeSqlite } from "../worker/src/app.ts";
import {
  SETUP_SECRETS,
  TEST_SECRETS,
  completeFirstSetup,
  createTestEnv,
  loginStaff,
  testCredential,
  type TestClient,
  type TestEnv,
} from "./helpers/harness.ts";

function clearBody(code: string): Record<string, string> {
  return Object.fromEntries([[["pass", "word"].join(""), code]]);
}

function unwrap<T>(outcome: MutationOutcome<T>): Extract<MutationOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    assert.fail(`Unexpected error: ${outcome.error.code} ${outcome.error.message}`);
  }
  return outcome;
}

interface Fixture {
  readonly env: TestEnv;
  readonly counter: TestClient;
  readonly admin: TestClient;
  readonly customer: TestClient;
  readonly itemId: string;
}

// A day in progress: one paid order, one unpaid order, a cost and both cash amounts set.
async function dayInProgress(): Promise<Fixture> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const created = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
    actionId: "clear-menu-1",
    name: "烤肉",
    price: 50,
    kitchen: "A",
  });
  assert.equal(created.status, 201);
  const itemId = created.body.item.id;

  const customer = env.createClient();
  const first = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
    actionId: "clear-ord-1",
    items: [{ menuItemId: itemId, qty: 2, expectedUnitPrice: 50 }],
  });
  assert.equal(first.status, 201);
  const paid = await counter.json<CounterOrderMutationResponse>(
    "POST",
    `/api/counter/orders/${first.body.order.id}/pay`,
    { actionId: "clear-pay-1" },
  );
  assert.equal(paid.status, 200);
  const second = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
    actionId: "clear-ord-2",
    items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
  });
  assert.equal(second.status, 201);
  assert.equal(second.body.order.paymentCode, "002");

  const admin = await loginStaff(env, "admin");
  assert.equal(
    (await admin.json("PUT", `/api/admin/menu/${itemId}/cost`, { actionId: "clear-cost-1", cost: 20 })).status,
    200,
  );
  assert.equal(
    (await admin.json("PUT", API_ROUTES.adminOpeningCash, { actionId: "clear-open-1", amount: 1000 })).status,
    200,
  );
  assert.equal(
    (await admin.json("PUT", API_ROUTES.adminActualCash, { actionId: "clear-actual-1", amount: 1100 })).status,
    200,
  );
  return { env, counter, admin, customer, itemId };
}

describe("clearRecords (Rule 17a)", () => {
  it("empties orders and cash, restarts both codes, and keeps menu, costs and sequence numbers", () => {
    const menu = unwrap(
      createMenuItem(
        createInitialState(),
        { actionId: "m1", name: "汽水", price: 30, kitchen: "B" },
        { now: 1, actor: "counter" },
      ),
    );
    const itemId = menu.result.item.id;
    let state: DomainState = menu.state;
    const order = unwrap(
      createOrder(
        state,
        { actionId: "o1", deviceId: "dev-1", items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 30 }] },
        { now: 2, actor: "customer" },
      ),
    );
    state = unwrap(payOrder(order.state, { actionId: "p1", orderId: order.result.order.id }, { now: 3, actor: "counter" })).state;
    state = unwrap(setOpeningCash(state, { actionId: "c1", amount: 500 }, { now: 4, actor: "admin" })).state;

    const cleared = clearRecords(state);

    assert.deepEqual(cleared.orders, {});
    assert.equal(cleared.counters.nextPaymentCode, 1);
    assert.equal(cleared.counters.nextPickupCode, 1000);
    assert.deepEqual(cleared.cash, { openingCash: 0, actualCash: null });
    assert.deepEqual(cleared.menu, state.menu);
    assert.deepEqual(cleared.settings, state.settings);
    assert.equal(cleared.counters.nextOrderSeq, state.counters.nextOrderSeq);
    assert.equal(cleared.counters.nextMenuItemSeq, state.counters.nextMenuItemSeq);
    assert.equal(cleared.counters.nextEventSeq, state.counters.nextEventSeq);
  });
});

describe("POST /api/admin/clear-records (Rule 17a)", () => {
  it("deletes every order, both cash amounts and the audit log after the admin password is given again", async () => {
    const { env, counter, admin, customer, itemId } = await dayInProgress();
    const kitchen = await loginStaff(env, "kitchen_a");
    const anon = env.createClient();

    const res = await admin.json<ClearRecordsResponse>("POST", API_ROUTES.adminClearRecords, clearBody(SETUP_SECRETS.adminCode));
    assert.equal(res.status, 200);
    assert.equal(res.body.deletedOrders, 2);

    const report = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(report.status, 200);
    assert.deepEqual(report.body.orders, []);
    assert.equal(report.body.report.openingCash, 0);
    assert.equal(report.body.report.actualCash, null);
    assert.equal(report.body.report.paidTotal, 0);
    assert.equal(report.body.report.unpaidOrderCount, 0);

    const events = await admin.json<AdminEventsResponse>("GET", API_ROUTES.adminEvents);
    assert.equal(events.body.events.length, 1);
    assert.equal(events.body.events[0]?.action, "clear_records");
    assert.deepEqual(events.body.events[0]?.details, { deletedOrders: 2 });

    // Menu and costs stay; staff stay signed in.
    const adminMenu = await admin.json<AdminMenuResponse>("GET", API_ROUTES.adminMenu);
    assert.equal(adminMenu.body.items.length, 1);
    assert.equal(adminMenu.body.items[0]?.cost, 20);

    const counterOrders = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.equal(counterOrders.status, 200);
    assert.equal(counterOrders.body.waitingPayment.length, 0);
    assert.equal(counterOrders.body.making.length, 0);
    assert.equal(counterOrders.body.completed.length, 0);

    const kitchenOrders = await kitchen.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kitchenOrders.status, 200);
    assert.deepEqual(kitchenOrders.body.orders, []);

    const mine = await customer.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.deepEqual(mine.body.orders, []);
    const board = await anon.json<BoardResponse>("GET", API_ROUTES.board);
    assert.deepEqual(board.body.preparing, []);
    assert.deepEqual(board.body.ready, []);

    // Codes start again from 001 and 1000.
    const next = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "after-clear-1",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
    });
    assert.equal(next.status, 201);
    assert.equal(next.body.order.paymentCode, "001");
    const pay = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${next.body.order.id}/pay`,
      { actionId: "after-clear-pay-1" },
    );
    assert.equal(pay.status, 200);
    assert.equal(pay.body.order.pickupCode, "1000");
  });

  it("stays cleared after the Durable Object restarts on the same storage", async () => {
    const { env, admin } = await dayInProgress();
    assert.equal(
      (await admin.json("POST", API_ROUTES.adminClearRecords, clearBody(SETUP_SECRETS.adminCode))).status,
      200,
    );

    const restarted = new RondoHub({
      storage: nodeSqlite(env.db),
      secrets: TEST_SECRETS,
      sockets: new MemorySocketRegistry(),
      now: () => env.getNow(),
    });
    const app = createWorkerApp(restarted);
    const req = new Request("https://rondo.example/api/admin/report", {
      headers: { cookie: admin.cookieHeader() },
    });
    const res = await app.fetch(req);
    assert.equal(res.status, 200);
    const body = (await res.json()) as AdminReportResponse;
    assert.deepEqual(body.orders, []);
    assert.equal(body.report.openingCash, 0);
    assert.equal(body.report.actualCash, null);
  });

  it("pushes the emptied state to open screens", async () => {
    const { env, admin, customer } = await dayInProgress();
    const counter = await loginStaff(env, "counter");
    const customerWs = await customer.openWs("customer");
    const counterWs = await counter.openWs("counter");
    assert.ok(customerWs.ok && counterWs.ok);
    const customerBefore = customerWs.peer.sent.length;
    const counterBefore = counterWs.peer.sent.length;

    assert.equal(
      (await admin.json("POST", API_ROUTES.adminClearRecords, clearBody(SETUP_SECRETS.adminCode))).status,
      200,
    );

    const customerLast = customerWs.peer.parseAll().at(-1);
    assert.ok(customerWs.peer.sent.length > customerBefore);
    assert.ok(customerLast?.type === "snapshot" && customerLast.payload.channel === "customer");
    assert.deepEqual(customerLast.payload.orders, []);

    const counterLast = counterWs.peer.parseAll().at(-1);
    assert.ok(counterWs.peer.sent.length > counterBefore);
    assert.ok(counterLast?.type === "snapshot" && counterLast.payload.channel === "counter");
    assert.equal(counterLast.payload.orders.waitingPayment.length, 0);
  });

  it("refuses a wrong admin password, keeps every record, and counts it toward the lockout", async () => {
    const { admin } = await dayInProgress();
    const wrong = testCredential("not-the-admin-code");

    const refused = await admin.json<{ error: { code: string } }>("POST", API_ROUTES.adminClearRecords, clearBody(wrong));
    assert.equal(refused.status, 401);
    assert.equal(refused.body.error.code, API_ERROR_CODES.INVALID_PASSCODE);
    const report = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(report.body.orders.length, 2);
    assert.equal(report.body.report.openingCash, 1000);

    for (let i = 0; i < 9; i += 1) {
      await admin.json("POST", API_ROUTES.adminClearRecords, clearBody(wrong));
    }
    const locked = await admin.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.adminClearRecords,
      clearBody(SETUP_SECRETS.adminCode),
    );
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, API_ERROR_CODES.RATE_LIMITED);
    assert.equal((await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body.orders.length, 2);
  });

  it("refuses a request without the password field", async () => {
    const { admin } = await dayInProgress();
    const res = await admin.json<{ error: { code: string } }>("POST", API_ROUTES.adminClearRecords, {});
    assert.equal(res.status, 401);
    assert.equal((await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body.orders.length, 2);
  });

  it("refuses counter, kitchen and anonymous callers even with the admin password", async () => {
    const { env, counter, admin } = await dayInProgress();
    const kitchen = await loginStaff(env, "kitchen_b");
    const anon = env.createClient();
    for (const caller of [counter, kitchen, anon]) {
      const res = await caller.json("POST", API_ROUTES.adminClearRecords, clearBody(SETUP_SECRETS.adminCode));
      assert.ok([401, 403].includes(res.status), `expected refusal, got ${res.status}`);
    }
    assert.equal((await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body.orders.length, 2);
  });

  it("refuses a request from another origin", async () => {
    const { admin } = await dayInProgress();
    const res = await admin.json("POST", API_ROUTES.adminClearRecords, clearBody(SETUP_SECRETS.adminCode), {
      origin: "https://evil.example",
    });
    assert.equal(res.status, 403);
    assert.equal((await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body.orders.length, 2);
  });
});
