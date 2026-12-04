import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  COUNTER_COMPLETED_LIMIT,
  MAX_NEW_UNPAID_ORDERS_PER_WINDOW,
  MAX_UNPAID_ORDERS_PER_DEVICE,
  NEW_ORDER_WINDOW_MS,
  UNPAID_SINK_MS,
  completeOrder,
  confirmOrder,
  createDirectOrder,
  createInitialState,
  createMenuItem,
  createOrder,
  generateAdminReport,
  generateReportCsv,
  getCounterOrders,
  getCustomerOrders,
  getKitchenOrders,
  getPublicBoardView,
  getVoidableOrders,
  kitchenComplete,
  payOrder,
  searchCounterOrders,
  undoOrder,
  voidOverdueOrders,
  type BoardResponse,
  type CounterMenuMutationResponse,
  type CounterOrdersResponse,
  type CounterOverdueCountResponse,
  type CounterSearchResponse,
  type CreateOrderResponse,
  type DomainError,
  type DomainState,
  type MutationOutcome,
  type MyOrdersResponse,
  type VoidOverdueOrdersResponse,
  type WsServerMessage,
} from "../core/src/index.ts";
import { MemorySocketRegistry, RondoHub, createWorkerApp, nodeSqlite } from "../worker/src/app.ts";
import {
  TEST_ORIGIN,
  TEST_SECRETS,
  completeFirstSetup,
  createTestEnv,
  loginStaff,
  type TestClient,
  type TestEnv,
} from "./helpers/harness.ts";

const T0 = 1_700_000_000_000;
const MINUTE = 60 * 1000;

function unwrap<T>(outcome: MutationOutcome<T>): Extract<MutationOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    assert.fail(`Unexpected error: ${outcome.error.code} ${outcome.error.message}`);
  }
  return outcome;
}

function unwrapError(outcome: MutationOutcome<unknown>): DomainError {
  if (outcome.ok) {
    assert.fail("Expected mutation to fail");
  }
  return outcome.error;
}

function menuState(): { state: DomainState; itemId: string } {
  const created = unwrap(
    createMenuItem(
      createInitialState(),
      { actionId: "menu-rice", name: "滷肉飯", price: 50, kitchen: "A" },
      { now: T0, actor: "counter" },
    ),
  );
  return { state: created.state, itemId: created.result.item.id };
}

function placeOrder(
  state: DomainState,
  itemId: string,
  actionId: string,
  deviceId: string,
  now: number,
): { state: DomainState; orderId: string } {
  const created = unwrap(
    createOrder(
      state,
      {
        actionId,
        deviceId,
        items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
      },
      { now, actor: "customer" },
    ),
  );
  return { state: created.state, orderId: created.result.order.id };
}

function placeWalkIn(state: DomainState, itemId: string, actionId: string, now: number): DomainState {
  return unwrap(
    createDirectOrder(
      state,
      { actionId, items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }] },
      { now, actor: "counter" },
    ),
  ).state;
}

function voidAll(state: DomainState, actionId: string, now: number) {
  return unwrap(voidOverdueOrders(state, { actionId }, { now, actor: "counter" }));
}

function runToCompleted(state: DomainState, orderId: string, tag: string, now: number): DomainState {
  let next = unwrap(
    kitchenComplete(state, { actionId: `kc-${tag}`, orderId, kitchen: "A" }, { now, actor: "kitchen_a" }),
  ).state;
  next = unwrap(confirmOrder(next, { actionId: `cf-${tag}`, orderId }, { now: now + 1, actor: "counter" })).state;
  next = unwrap(completeOrder(next, { actionId: `cp-${tag}`, orderId }, { now: now + 2, actor: "counter" })).state;
  return next;
}

// Builds a state with `count` customer orders, each paid and handed over, one every 5 seconds.
function stateWithCompletedOrders(count: number): { state: DomainState; orderIds: string[] } {
  const base = menuState();
  const itemId = base.itemId;
  let state = base.state;
  const orderIds: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const now = T0 + 1000 + i * 5000;
    const placed = placeOrder(state, itemId, `ord-${i}`, `dev-${i}`, now);
    state = placed.state;
    state = unwrap(payOrder(state, { actionId: `pay-${i}`, orderId: placed.orderId }, { now: now + 1, actor: "counter" })).state;
    state = runToCompleted(state, placed.orderId, String(i), now + 2);
    orderIds.push(placed.orderId);
  }
  return { state, orderIds };
}

describe("void overdue unpaid orders (Rules 1, 9)", () => {
  it("treats an order as overdue only when unpaid for strictly more than 15 minutes", () => {
    const { state: base, itemId } = menuState();
    const { state } = placeOrder(base, itemId, "o1", "dev-1", T0 + 1000);

    assert.equal(UNPAID_SINK_MS, 15 * MINUTE);
    assert.equal(getVoidableOrders(state, T0 + 1000 + UNPAID_SINK_MS).length, 0);
    assert.equal(getVoidableOrders(state, T0 + 1000 + UNPAID_SINK_MS + 1).length, 1);

    const atBoundary = voidAll(state, "void-boundary", T0 + 1000 + UNPAID_SINK_MS);
    assert.equal(atBoundary.result.voidedCount, 0);
    assert.equal(Object.values(atBoundary.state.orders)[0]?.status, "waiting_payment");

    const justOver = voidAll(state, "void-over", T0 + 1000 + UNPAID_SINK_MS + 1);
    assert.equal(justOver.result.voidedCount, 1);
    assert.equal(Object.values(justOver.state.orders)[0]?.status, "voided");
  });

  it("voids every overdue unpaid order at once and leaves recent and paid orders alone", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    const old1 = placeOrder(state, itemId, "o-old1", "dev-1", T0);
    state = old1.state;
    const old2 = placeOrder(state, itemId, "o-old2", "dev-2", T0 + 5000);
    state = old2.state;
    const paidOld = placeOrder(state, itemId, "o-paid", "dev-3", T0 + 6000);
    state = unwrap(
      payOrder(paidOld.state, { actionId: "pay-old", orderId: paidOld.orderId }, { now: T0 + 7000, actor: "counter" }),
    ).state;
    const recent = placeOrder(state, itemId, "o-recent", "dev-4", T0 + 10 * MINUTE);
    state = recent.state;

    const now = T0 + 16 * MINUTE;
    assert.equal(getVoidableOrders(state, now).length, 2);
    const voided = voidAll(state, "void-1", now);

    assert.equal(voided.result.voidedCount, 2);
    assert.deepEqual([...voided.result.voidedOrderIds].sort(), [old1.orderId, old2.orderId].sort());
    assert.equal(voided.state.orders[old1.orderId]?.status, "voided");
    assert.equal(voided.state.orders[old2.orderId]?.status, "voided");
    assert.equal(voided.state.orders[paidOld.orderId]?.status, "making");
    assert.equal(voided.state.orders[recent.orderId]?.status, "waiting_payment");
    assert.equal(getVoidableOrders(voided.state, now).length, 0);
  });

  it("never counts or voids walk-in orders, even one undone back to unpaid", () => {
    const { state: base, itemId } = menuState();
    let state = placeWalkIn(base, itemId, "walk-1", T0);
    const walkInId = Object.keys(state.orders)[0] as string;

    assert.equal(getVoidableOrders(state, T0 + 20 * MINUTE).length, 0);
    const none = voidAll(state, "void-walk-1", T0 + 20 * MINUTE);
    assert.equal(none.result.voidedCount, 0);
    assert.equal(none.state.orders[walkInId]?.status, "making");

    state = unwrap(undoOrder(state, { actionId: "walk-undo", orderId: walkInId }, { now: T0 + 1000, actor: "counter" })).state;
    assert.equal(state.orders[walkInId]?.status, "waiting_payment");
    assert.equal(getVoidableOrders(state, T0 + 20 * MINUTE).length, 0);
    assert.equal(voidAll(state, "void-walk-2", T0 + 20 * MINUTE).state.orders[walkInId]?.status, "waiting_payment");
  });

  it("frees the payment code of a voided order for the next order", () => {
    const { state: base, itemId } = menuState();
    const first = placeOrder(base, itemId, "o-code", "dev-1", T0);
    assert.equal(first.state.orders[first.orderId]?.paymentCode, "001");

    // Rewinding the code counter to 001 makes the allocator meet the old code again.
    const rewind = (state: DomainState): DomainState => ({
      ...state,
      counters: { ...state.counters, nextPaymentCode: 1 },
    });

    const withoutVoid = placeOrder(rewind(first.state), itemId, "o-next-a", "dev-2", T0 + 16 * MINUTE);
    assert.equal(withoutVoid.state.orders[withoutVoid.orderId]?.paymentCode, "002");

    const voided = voidAll(first.state, "void-code", T0 + 16 * MINUTE).state;
    const reused = placeOrder(rewind(voided), itemId, "o-next-b", "dev-2", T0 + 16 * MINUTE);
    assert.equal(reused.state.orders[reused.orderId]?.paymentCode, "001");
  });

  it("frees the voided order's slot in the per-device unpaid limit", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    for (let i = 0; i < MAX_UNPAID_ORDERS_PER_DEVICE; i += 1) {
      state = placeOrder(state, itemId, `slot-${i}`, "dev-1", T0 + i * 1000).state;
    }
    const later = T0 + 16 * MINUTE;
    const blocked = unwrapError(
      createOrder(
        state,
        { actionId: "slot-x", deviceId: "dev-1", items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }] },
        { now: later, actor: "customer" },
      ),
    );
    assert.equal(blocked.code, API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED);

    state = voidAll(state, "void-slots", later).state;
    const allowed = placeOrder(state, itemId, "slot-y", "dev-1", later);
    assert.equal(allowed.state.orders[allowed.orderId]?.status, "waiting_payment");
  });

  it("rejects payment, undo, kitchen, confirm and complete on a voided order and keeps it off every kitchen and board list", () => {
    const { state: base, itemId } = menuState();
    const placed = placeOrder(base, itemId, "o-v", "dev-1", T0);
    const now = T0 + 16 * MINUTE;
    const state = voidAll(placed.state, "void-v", now).state;
    const orderId = placed.orderId;

    const pay = unwrapError(payOrder(state, { actionId: "v-pay", orderId }, { now, actor: "counter" }));
    assert.equal(pay.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);
    const undo = unwrapError(undoOrder(state, { actionId: "v-undo", orderId }, { now, actor: "counter" }));
    assert.equal(undo.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);
    const kitchen = unwrapError(
      kitchenComplete(state, { actionId: "v-kc", orderId, kitchen: "A" }, { now, actor: "kitchen_a" }),
    );
    assert.equal(kitchen.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);
    const confirm = unwrapError(confirmOrder(state, { actionId: "v-cf", orderId }, { now, actor: "counter" }));
    assert.equal(confirm.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);
    const complete = unwrapError(completeOrder(state, { actionId: "v-cp", orderId }, { now, actor: "counter" }));
    assert.equal(complete.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    assert.deepEqual(getKitchenOrders(state, "A"), []);
    assert.deepEqual(getKitchenOrders(state, "B"), []);
    assert.deepEqual(getPublicBoardView(state), { preparing: [], ready: [] });
  });

  it("removes voided orders from the counter's active lists but keeps them searchable by payment code", () => {
    const { state: base, itemId } = menuState();
    const placed = placeOrder(base, itemId, "o-s", "dev-1", T0);
    const now = T0 + 16 * MINUTE;
    const state = voidAll(placed.state, "void-s", now).state;

    const view = getCounterOrders(state, now);
    assert.equal(view.waitingPayment.length, 0);
    assert.equal(view.making.length, 0);
    assert.equal(view.waitingCounter.length, 0);
    assert.equal(view.readyPickup.length, 0);
    assert.equal(view.completed.length, 0);
    assert.equal(view.completedTotal, 0);

    const found = searchCounterOrders(state, "001", now);
    assert.equal(found.matches.length, 1);
    assert.equal(found.matches[0]?.status, "voided");
    assert.equal(found.matches[0]?.isSunk, false);
  });

  it("shows the customer the voided status without a payment code", () => {
    const { state: base, itemId } = menuState();
    const placed = placeOrder(base, itemId, "o-c", "dev-1", T0);
    const state = voidAll(placed.state, "void-c", T0 + 16 * MINUTE).state;

    const views = getCustomerOrders(state, "dev-1");
    assert.equal(views.length, 1);
    assert.equal(views[0]?.status, "voided");
    assert.equal(views[0]?.paymentCode, null);
    assert.equal(views[0]?.pickupCode, null);
  });

  it("excludes voided orders from revenue and reports them in the report and CSV", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    const paid = placeOrder(state, itemId, "o-pay", "dev-1", T0);
    state = unwrap(
      payOrder(paid.state, { actionId: "pay-r", orderId: paid.orderId }, { now: T0 + 1000, actor: "counter" }),
    ).state;
    state = placeOrder(state, itemId, "o-void", "dev-2", T0 + 2000).state;
    state = placeOrder(state, itemId, "o-keep", "dev-3", T0 + 14 * MINUTE).state;
    state = voidAll(state, "void-r", T0 + 16 * MINUTE).state;

    const report = generateAdminReport(state);
    assert.equal(report.paidOrderCount, 1);
    assert.equal(report.paidTotal, 50);
    assert.equal(report.expectedCash, 50);
    assert.equal(report.voidedOrderCount, 1);
    assert.equal(report.unpaidOrderCount, 1);
    assert.equal(report.items[0]?.soldQty, 1);
    assert.equal(report.items[0]?.revenue, 50);

    const lines = generateReportCsv(state).split("\r\n");
    assert.equal(lines.filter((line) => line.includes(",已作廢,")).length, 1);
    assert.equal(lines.includes("已作廢訂單數,1"), true);
    assert.equal(lines.includes("已收款總額,50"), true);
  });

  it("answers a repeated void action once with the first count", () => {
    const { state: base, itemId } = menuState();
    const placed = placeOrder(base, itemId, "o-i", "dev-1", T0);
    const now = T0 + 16 * MINUTE;
    const first = voidAll(placed.state, "void-idem", now);
    const again = unwrap(voidOverdueOrders(first.state, { actionId: "void-idem" }, { now: now + 1000, actor: "counter" }));

    assert.equal(again.deduplicated, true);
    assert.equal(again.result.voidedCount, 1);
    assert.deepEqual(again.state, first.state);
  });
});

describe("site-wide cap on new unpaid orders (Rule 8)", () => {
  function fillWindow(count: number): { state: DomainState; itemId: string } {
    const { state: base, itemId } = menuState();
    let state = base;
    for (let i = 0; i < count; i += 1) {
      state = placeOrder(state, itemId, `fill-${i}`, `dev-${i}`, T0 + 1000 + i * 100).state;
    }
    return { state, itemId };
  }

  function tryOrder(state: DomainState, itemId: string, tag: string, now: number): MutationOutcome<unknown> {
    return createOrder(
      state,
      {
        actionId: `try-${tag}`,
        deviceId: `try-dev-${tag}`,
        items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
      },
      { now, actor: "customer" },
    );
  }

  it("accepts the 60th order in a minute and rejects the 61st with a Chinese message", () => {
    assert.equal(MAX_NEW_UNPAID_ORDERS_PER_WINDOW, 60);
    assert.equal(NEW_ORDER_WINDOW_MS, MINUTE);

    const { state, itemId } = fillWindow(MAX_NEW_UNPAID_ORDERS_PER_WINDOW);
    assert.equal(Object.keys(state.orders).length, 60);

    const rejected = unwrapError(tryOrder(state, itemId, "61", T0 + 10_000));
    assert.equal(rejected.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    assert.equal(rejected.message, "目前點餐人數較多，請稍候再試");

    const justBelow = fillWindow(MAX_NEW_UNPAID_ORDERS_PER_WINDOW - 1);
    assert.equal(tryOrder(justBelow.state, justBelow.itemId, "60", T0 + 10_000).ok, true);
  });

  it("allows the 61st order again once the oldest order leaves the minute window", () => {
    const { state, itemId } = fillWindow(MAX_NEW_UNPAID_ORDERS_PER_WINDOW);
    const oldest = T0 + 1000;

    const stillBlocked = unwrapError(tryOrder(state, itemId, "a", oldest + MINUTE - 1));
    assert.equal(stillBlocked.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    assert.equal(stillBlocked.details?.["retryAfterSeconds"], 1);

    assert.equal(tryOrder(state, itemId, "b", oldest + MINUTE).ok, true);
  });

  it("counts orders already paid, because they were new orders in the window", () => {
    const { state: filled, itemId } = fillWindow(MAX_NEW_UNPAID_ORDERS_PER_WINDOW);
    const firstId = Object.keys(filled.orders)[0] as string;
    const paid = unwrap(
      payOrder(filled, { actionId: "cap-pay", orderId: firstId }, { now: T0 + 5000, actor: "counter" }),
    ).state;
    assert.equal(unwrapError(tryOrder(paid, itemId, "paid", T0 + 6000)).code, API_ERROR_CODES.ORDER_RATE_LIMITED);
  });

  it("ignores walk-in orders: they neither fill the cap nor get blocked by it", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    for (let i = 0; i < 70; i += 1) {
      state = placeWalkIn(state, itemId, `walk-${i}`, T0 + 1000 + i * 100);
    }
    assert.equal(tryOrder(state, itemId, "after-walkins", T0 + 10_000).ok, true);

    const full = fillWindow(MAX_NEW_UNPAID_ORDERS_PER_WINDOW);
    const walkIn = createDirectOrder(
      full.state,
      { actionId: "walk-at-cap", items: [{ menuItemId: full.itemId, qty: 1, expectedUnitPrice: 50 }] },
      { now: T0 + 10_000, actor: "counter" },
    );
    assert.equal(walkIn.ok, true);
  });

  it("keeps the per-device limit of 3 unpaid orders in force below the site cap", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    for (let i = 0; i < MAX_UNPAID_ORDERS_PER_DEVICE; i += 1) {
      state = placeOrder(state, itemId, `dev-limit-${i}`, "dev-same", T0 + i * 100).state;
    }
    const fourth = unwrapError(
      createOrder(
        state,
        { actionId: "dev-limit-x", deviceId: "dev-same", items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }] },
        { now: T0 + 1000, actor: "customer" },
      ),
    );
    assert.equal(fourth.code, API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED);
  });
});

describe("counter snapshot size and search (Rule 9)", () => {
  it("sends all 50 completed orders when there are exactly 50", () => {
    const { state } = stateWithCompletedOrders(COUNTER_COMPLETED_LIMIT);
    const view = getCounterOrders(state, T0 + 10 * MINUTE);
    assert.equal(view.completed.length, 50);
    assert.equal(view.completedTotal, 50);
  });

  it("sends only the newest 50 completed orders when there are 51, and search still finds the oldest", () => {
    const { state, orderIds } = stateWithCompletedOrders(COUNTER_COMPLETED_LIMIT + 1);
    const now = T0 + 10 * MINUTE;
    const view = getCounterOrders(state, now);

    assert.equal(view.completed.length, 50);
    assert.equal(view.completedTotal, 51);
    assert.equal(view.completed[0]?.id, orderIds[50]);
    assert.equal(view.completed[49]?.id, orderIds[1]);
    assert.equal(view.completed.some((order) => order.id === orderIds[0]), false);

    const byPickup = searchCounterOrders(state, "1000", now);
    assert.equal(byPickup.matches.length, 1);
    assert.equal(byPickup.matches[0]?.id, orderIds[0]);
    assert.equal(byPickup.matches[0]?.status, "completed");

    const byPayment = searchCounterOrders(state, "001", now);
    assert.equal(byPayment.matches[0]?.id, orderIds[0]);
  });

  it("never trims the active lists", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    for (let i = 0; i < 55; i += 1) {
      state = placeOrder(state, itemId, `act-${i}`, `dev-${i}`, T0 + 1000 + i * 100).state;
    }
    const view = getCounterOrders(state, T0 + 10_000);
    assert.equal(view.waitingPayment.length, 55);
  });
});

describe("public board keeps orders waiting for the counter under preparing (Rule 13a)", () => {
  it("moves a code to ready only when the counter confirms, while the customer still sees waiting_counter", () => {
    const { state: base, itemId } = menuState();
    let state = base;
    const a = placeOrder(state, itemId, "b-a", "dev-a", T0);
    state = unwrap(payOrder(a.state, { actionId: "b-pay-a", orderId: a.orderId }, { now: T0 + 1, actor: "counter" })).state;
    const b = placeOrder(state, itemId, "b-b", "dev-b", T0 + 2);
    state = unwrap(payOrder(b.state, { actionId: "b-pay-b", orderId: b.orderId }, { now: T0 + 3, actor: "counter" })).state;

    state = unwrap(
      kitchenComplete(state, { actionId: "b-kc-a", orderId: a.orderId, kitchen: "A" }, { now: T0 + 10, actor: "kitchen_a" }),
    ).state;
    state = unwrap(
      kitchenComplete(state, { actionId: "b-kc-b", orderId: b.orderId, kitchen: "A" }, { now: T0 + 11, actor: "kitchen_a" }),
    ).state;
    assert.deepEqual(getPublicBoardView(state), { preparing: ["1000", "1001"], ready: [] });
    assert.equal(getCustomerOrders(state, "dev-a")[0]?.status, "waiting_counter");

    state = unwrap(confirmOrder(state, { actionId: "b-cf-a", orderId: a.orderId }, { now: T0 + 20, actor: "counter" })).state;
    assert.deepEqual(getPublicBoardView(state), { preparing: ["1001"], ready: ["1000"] });
  });
});

interface Harness {
  readonly env: TestEnv;
  readonly counter: TestClient;
  readonly itemId: string;
}

async function harness(): Promise<Harness> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const menu = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
    actionId: "vc-menu",
    name: "滷肉飯",
    price: 50,
    kitchen: "A",
  });
  assert.equal(menu.status, 201);
  return { env, counter, itemId: menu.body.item.id };
}

async function customerOrder(client: TestClient, itemId: string, actionId: string) {
  return client.json<CreateOrderResponse & { error?: { code: string; message: string } }>("POST", API_ROUTES.orders, {
    actionId,
    items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
  });
}

describe("void and overdue count over HTTP (Rules 1, 9, 21)", () => {
  it("lets only the counter read the overdue count or void", async () => {
    const { env, itemId } = await harness();
    const kitchen = await loginStaff(env, "kitchen_a");
    const admin = await loginStaff(env, "admin");
    const customer = env.createClient();
    await customerOrder(customer, itemId, "auth-o1");
    env.advanceBy(UNPAID_SINK_MS + 1000);
    const anon = env.createClient();

    for (const attacker of [anon, customer, kitchen, admin]) {
      const read = await attacker.json("GET", API_ROUTES.counterOverdueCount);
      assert.ok(read.status === 401 || read.status === 403);
      const voidRes = await attacker.json("POST", API_ROUTES.counterVoidOverdue, { actionId: `v-${Math.random()}` });
      assert.ok(voidRes.status === 401 || voidRes.status === 403);
    }

    const mine = await customer.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders[0]?.status, "waiting_payment");
  });

  it("reports the overdue count at the 15 minute boundary and voids them with a count", async () => {
    const { env, counter, itemId } = await harness();
    const customer = env.createClient();
    const placed = await customerOrder(customer, itemId, "http-o1");
    assert.equal(placed.status, 201);

    env.advanceBy(UNPAID_SINK_MS);
    const atBoundary = await counter.json<CounterOverdueCountResponse>("GET", API_ROUTES.counterOverdueCount);
    assert.equal(atBoundary.status, 200);
    assert.equal(atBoundary.body.count, 0);
    assert.equal(atBoundary.body.thresholdMs, UNPAID_SINK_MS);

    env.advanceBy(1);
    const over = await counter.json<CounterOverdueCountResponse>("GET", API_ROUTES.counterOverdueCount);
    assert.equal(over.body.count, 1);

    const voided = await counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, {
      actionId: "http-void-1",
    });
    assert.equal(voided.status, 200);
    assert.equal(voided.body.voidedCount, 1);
    assert.equal(voided.body.deduplicated, false);

    const replay = await counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, {
      actionId: "http-void-1",
    });
    assert.equal(replay.body.voidedCount, 1);
    assert.equal(replay.body.deduplicated, true);

    const after = await counter.json<CounterOverdueCountResponse>("GET", API_ROUTES.counterOverdueCount);
    assert.equal(after.body.count, 0);

    const mine = await customer.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders[0]?.status, "voided");
    assert.equal(mine.body.orders[0]?.paymentCode, null);

    const orders = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.equal(orders.body.waitingPayment.length, 0);

    const search = await counter.json<CounterSearchResponse>("GET", `${API_ROUTES.counterSearch}?q=001`);
    assert.equal(search.body.matches[0]?.status, "voided");
  });

  it("does not count or void walk-in orders", async () => {
    const { env, counter, itemId } = await harness();
    const walkIn = await counter.json("POST", API_ROUTES.counterDirectOrder, {
      actionId: "http-walk",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
    });
    assert.equal(walkIn.status, 201);
    env.advanceBy(UNPAID_SINK_MS + 5000);

    const count = await counter.json<CounterOverdueCountResponse>("GET", API_ROUTES.counterOverdueCount);
    assert.equal(count.body.count, 0);
    const voided = await counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, {
      actionId: "http-void-walk",
    });
    assert.equal(voided.body.voidedCount, 0);
    const orders = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.equal(orders.body.making.length, 1);
  });

  it("broadcasts a void to the counter and to customer sockets", async () => {
    const { env, counter, itemId } = await harness();
    const customer = env.createClient();
    await customerOrder(customer, itemId, "ws-o1");

    const counterWs = await counter.openWs("counter");
    const customerWs = await customer.openWs("customer");
    assert.equal(counterWs.ok && customerWs.ok, true);
    if (!counterWs.ok || !customerWs.ok) {
      return;
    }
    const counterBefore = counterWs.peer.parseAll().length;
    const customerBefore = customerWs.peer.parseAll().length;

    env.advanceBy(UNPAID_SINK_MS + 1000);
    const voided = await counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, {
      actionId: "ws-void",
    });
    assert.equal(voided.body.voidedCount, 1);

    const lastSnapshot = (messages: WsServerMessage[]): Extract<WsServerMessage, { type: "snapshot" }> => {
      const last = messages[messages.length - 1];
      assert.equal(last?.type, "snapshot");
      return last as Extract<WsServerMessage, { type: "snapshot" }>;
    };

    const counterMessages = counterWs.peer.parseAll();
    assert.equal(counterMessages.length, counterBefore + 1);
    const counterPayload = lastSnapshot(counterMessages).payload;
    assert.equal(counterPayload.channel, "counter");
    if (counterPayload.channel === "counter") {
      assert.equal(counterPayload.orders.waitingPayment.length, 0);
    }

    const customerMessages = customerWs.peer.parseAll();
    assert.equal(customerMessages.length, customerBefore + 1);
    const customerPayload = lastSnapshot(customerMessages).payload;
    assert.equal(customerPayload.channel, "customer");
    if (customerPayload.channel === "customer") {
      assert.equal(customerPayload.orders[0]?.status, "voided");
    }
  });

  it("keeps voided orders voided after the order hub restarts, and payment codes continue from the next number", async () => {
    const { env, counter, itemId } = await harness();
    const customer = env.createClient();
    const placed = await customerOrder(customer, itemId, "rs-o1");
    assert.equal(placed.body.order.paymentCode, "001");
    env.advanceBy(UNPAID_SINK_MS + 1000);
    const voided = await counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, {
      actionId: "rs-void",
    });
    assert.equal(voided.body.voidedCount, 1);

    const restarted = createWorkerApp(
      new RondoHub({
        storage: nodeSqlite(env.db),
        secrets: TEST_SECRETS,
        sockets: new MemorySocketRegistry(),
        now: () => env.getNow(),
      }),
    );
    const call = async <T>(client: TestClient, method: string, path: string, body?: unknown): Promise<T> => {
      const headers: Record<string, string> = { cookie: client.cookieHeader() };
      if (body !== undefined) {
        headers["origin"] = TEST_ORIGIN;
        headers["content-type"] = "application/json";
      }
      const res = await restarted.fetch(
        new Request(`${TEST_ORIGIN}${path}`, {
          method,
          headers,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        }),
      );
      return (await res.json()) as T;
    };

    const mine = await call<MyOrdersResponse>(customer, "GET", API_ROUTES.myOrders);
    assert.equal(mine.orders[0]?.status, "voided");
    assert.equal(mine.orders[0]?.paymentCode, null);

    const overdue = await call<CounterOverdueCountResponse>(counter, "GET", API_ROUTES.counterOverdueCount);
    assert.equal(overdue.count, 0);

    const report = await call<{ report: { voidedOrderCount: number; paidTotal: number } }>(
      await loginStaff(env, "admin"),
      "GET",
      API_ROUTES.adminReport,
    );
    assert.equal(report.report.voidedOrderCount, 1);
    assert.equal(report.report.paidTotal, 0);

    const next = await call<CreateOrderResponse>(env.createClient(), "POST", API_ROUTES.orders, {
      actionId: "rs-o2",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
    });
    // A freed code is issued again only when the codes wrap past 999 (see the
    // allocator test above); until then numbering continues where it was.
    assert.equal(next.order.paymentCode, "002");
  });
});

describe("counter push size over HTTP and WebSocket (Rule 9)", () => {
  it("sends the newest 50 completed orders in both, and search finds the 51st", async () => {
    const { env, counter, itemId } = await harness();
    const kitchen = await loginStaff(env, "kitchen_a");

    const total = COUNTER_COMPLETED_LIMIT + 1;
    const orderIds: string[] = [];
    for (let i = 0; i < total; i += 1) {
      const made = await counter.json<{ order: { id: string; pickupCode: string } }>(
        "POST",
        API_ROUTES.counterDirectOrder,
        { actionId: `push-d-${i}`, items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }] },
      );
      assert.equal(made.status, 201);
      const id = made.body.order.id;
      orderIds.push(id);
      assert.equal((await kitchen.json("POST", `/api/kitchen/orders/${id}/complete`, { actionId: `push-k-${i}` })).status, 200);
      assert.equal((await counter.json("POST", `/api/counter/orders/${id}/confirm`, { actionId: `push-c-${i}` })).status, 200);
      assert.equal((await counter.json("POST", `/api/counter/orders/${id}/complete`, { actionId: `push-e-${i}` })).status, 200);
      env.advanceBy(1000);
    }

    const http = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.equal(http.body.completed.length, 50);
    assert.equal(http.body.completedTotal, 51);
    assert.equal(http.body.completed[0]?.id, orderIds[50]);
    assert.equal(http.body.completed.some((order) => order.id === orderIds[0]), false);

    const ws = await counter.openWs("counter");
    assert.equal(ws.ok, true);
    if (ws.ok) {
      const first = ws.peer.parseAll()[0];
      assert.equal(first?.type, "snapshot");
      if (first?.type === "snapshot" && first.payload.channel === "counter") {
        assert.equal(first.payload.orders.completed.length, 50);
        assert.equal(first.payload.orders.completedTotal, 51);
      }
    }

    const search = await counter.json<CounterSearchResponse>("GET", `${API_ROUTES.counterSearch}?q=1000`);
    assert.equal(search.body.matches.length, 1);
    assert.equal(search.body.matches[0]?.id, orderIds[0]);
  });

  it("serves the public board with waiting_counter orders under preparing", async () => {
    const { env, counter, itemId } = await harness();
    const kitchen = await loginStaff(env, "kitchen_a");
    const made = await counter.json<{ order: { id: string } }>("POST", API_ROUTES.counterDirectOrder, {
      actionId: "board-d",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 50 }],
    });
    const id = made.body.order.id;
    await kitchen.json("POST", `/api/kitchen/orders/${id}/complete`, { actionId: "board-k" });

    const anon = env.createClient();
    const waiting = await anon.json<BoardResponse>("GET", API_ROUTES.board);
    assert.deepEqual(waiting.body.preparing, ["1000"]);
    assert.deepEqual(waiting.body.ready, []);

    await counter.json("POST", `/api/counter/orders/${id}/confirm`, { actionId: "board-c" });
    const ready = await anon.json<BoardResponse>("GET", API_ROUTES.board);
    assert.deepEqual(ready.body.preparing, []);
    assert.deepEqual(ready.body.ready, ["1000"]);
  });
});
