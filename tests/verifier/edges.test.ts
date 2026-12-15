// Targeted edge cases at the exact limits the spec names, plus concurrent requests
// through the HTTP API. A test marked `todo` records a finding for the builder:
// it runs and reports, but does not turn CI red.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  createInitialState,
  createMenuItem,
  createDirectOrder,
  createOrder,
  payOrder,
  searchCounterOrders,
  type CounterMenuMutationResponse,
  type CreateOrderResponse,
  type DomainState,
  type MutationContext,
} from "../../core/src/index.ts";
import { completeFirstSetup, createTestEnv, type TestClient } from "../helpers/harness.ts";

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
  it("the site-wide window allows 60 customer orders and opens again at exactly 60,000 ms", () => {
    let { state, itemId } = menuState();
    for (let i = 0; i < 60; i += 1) {
      const out = createOrder(state, { actionId: `w-${i}`, deviceId: `dev-${i}`, items: line(itemId) }, at(T0));
      assert.ok(out.ok, `order ${i} inside the window should pass`);
      state = out.state;
    }
    const early = createOrder(state, { actionId: "w-early", deviceId: "dev-x", items: line(itemId) }, at(T0 + 59_999));
    assert.equal(early.ok, false);
    assert.equal(!early.ok && early.error.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    const onTime = createOrder(state, { actionId: "w-on-time", deviceId: "dev-x", items: line(itemId) }, at(T0 + 60_000));
    assert.ok(onTime.ok, "the 61st order at exactly 60,000 ms should pass");
  });

  it("walk-in orders never count toward the site-wide window", () => {
    let { state, itemId } = menuState();
    for (let i = 0; i < 60; i += 1) {
      const out = createOrder(state, { actionId: `c-${i}`, deviceId: `dev-${i}`, items: line(itemId) }, at(T0));
      assert.ok(out.ok);
      state = out.state;
    }
    const walkIn = createDirectOrder(state, { actionId: "walk-in", items: line(itemId) }, { now: T0, actor: "counter" });
    assert.ok(walkIn.ok, "a walk-in order should pass while customers are rate limited");
  });

  it("hands out all 999 payment codes, refuses the 1000th, and reuses a code once its order is paid", () => {
    let { state, itemId } = menuState();
    let now = T0;
    const codes = new Set<string>();
    let firstOrderId = "";
    for (let i = 0; i < 999; i += 1) {
      now += 1_100; // stays under 60 orders a minute
      const out = createOrder(state, { actionId: `p-${i}`, deviceId: `dev-${i}`, items: line(itemId) }, at(now));
      assert.ok(out.ok, `order ${i} should get a code`);
      state = out.state;
      const code = out.result.order.paymentCode;
      assert.ok(code !== null && /^\d{3}$/.test(code) && code !== "000", `code ${String(code)} should be 001 to 999`);
      codes.add(code);
      if (i === 0) {
        firstOrderId = out.result.order.id;
      }
    }
    assert.equal(codes.size, 999, "every unpaid order should hold its own code");

    now += 1_100;
    const full = createOrder(state, { actionId: "p-full", deviceId: "dev-full", items: line(itemId) }, at(now));
    assert.equal(full.ok, false);
    assert.equal(!full.ok && full.error.code, API_ERROR_CODES.PAYMENT_CODE_EXHAUSTED);

    const paid = payOrder(state, { actionId: "pay-first", orderId: firstOrderId }, { now, actor: "counter" });
    assert.ok(paid.ok);
    state = paid.state;
    const again = createOrder(state, { actionId: "p-again", deviceId: "dev-again", items: line(itemId) }, at(now + 1_100));
    assert.ok(again.ok, "a freed code should be reusable");
    assert.equal(again.result.order.paymentCode, "001");
  });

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

async function apiHarness(): Promise<{ env: ReturnType<typeof createTestEnv>; itemId: string }> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const menu = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
    actionId: "menu-1",
    name: "紅茶",
    price: 20,
    kitchen: "B",
  });
  assert.equal(menu.status, 201);
  return { env, itemId: menu.body.item.id };
}

function order(client: TestClient, itemId: string, actionId: string, ip: string) {
  return client.json<OrderResult>(
    "POST",
    API_ROUTES.orders,
    { actionId, items: line(itemId) },
    { headers: { "cf-connecting-ip": ip } },
  );
}

describe("verifier: concurrent requests through the API", () => {
  it("20 identical requests sent at once make exactly one order", async () => {
    const { env, itemId } = await apiHarness();
    const client = env.createClient();
    await order(client, itemId, "warm-up", "203.0.113.1"); // gets the device cookie
    const results = await Promise.all(Array.from({ length: 20 }, () => order(client, itemId, "twin", "203.0.113.1")));
    const ids = new Set(results.filter((r) => r.status < 300).map((r) => r.body.order.id));
    assert.equal(results.filter((r) => r.status >= 500).length, 0, "no request should crash");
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
});
