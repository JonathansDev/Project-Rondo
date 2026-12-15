// A Durable Object can be put to sleep and woken at any moment. These tests restart the
// order hub on the same database mid-fair and check that nothing lived only in memory:
// code counters, cash, menu edits, kitchen lists, the per-address window and overdue orders.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  type AdminReportResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CounterOverdueCountResponse,
  type CreateOrderResponse,
  type KitchenOrdersResponse,
  type PublicMenuResponse,
  type VoidOverdueOrdersResponse,
} from "../../core/src/index.ts";
import type { TestClient } from "../helpers/harness.ts";
import { addItem, kitchenPath, newTeam, orderPath, restartHub, type ApiError, type Team } from "./http-kit.ts";

const SINK_MS = 15 * 60_000;

async function screens(t: Team): Promise<string> {
  const counter = await t.counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
  const a = await t.kitchens.A.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
  const b = await t.kitchens.B.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
  const report = await t.admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
  const menu = await t.env.createClient().json<PublicMenuResponse>("GET", API_ROUTES.menu);
  const board = await t.env.createClient().json("GET", API_ROUTES.board);
  const strip = ({ version: _v, ...rest }: Record<string, unknown>) => rest;
  return JSON.stringify({
    counter: strip(counter.body as never),
    a: strip(a.body as never),
    b: strip(b.body as never),
    report: strip(report.body as never),
    menu: strip(menu.body as never),
    board: strip(board.body as never),
  });
}

function order(client: TestClient, actionId: string, items: unknown[], ip?: string) {
  return client.json<CreateOrderResponse & ApiError>(
    "POST",
    API_ROUTES.orders,
    { actionId, items },
    ip !== undefined ? { headers: { "cf-connecting-ip": ip } } : undefined,
  );
}

describe("verifier: a restart of the order hub in the middle of the fair (Rules 1, 5, 8, 9, 18)", () => {
  it("keeps every screen, the code counters, cash, menu edits and the per-address window", async () => {
    const t = await newTeam();
    const meat = await addItem(t.counter, "m-1", { name: "烤肉串", price: 40, kitchen: "A" });
    const soda = await addItem(t.counter, "m-2", { name: "汽水", price: 25, kitchen: "B" });
    assert.equal((await t.admin.json("PUT", API_ROUTES.adminOpeningCash, { actionId: "open", amount: 1000 })).status, 200);
    assert.equal((await t.counter.json("PUT", `${API_ROUTES.counterMenu}/${soda}`, { actionId: "soda-up", price: 30, name: "大汽水" })).status, 200);
    assert.equal((await t.counter.json("PUT", `${API_ROUTES.counterMenu}/${meat}`, { actionId: "meat-move", kitchen: "B" })).status, 200);

    // Thirty orders from one address, on thirty phones, so the address is full for this minute.
    const ids: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const res = await order(t.env.createClient(), `ip-${i}`, [{ menuItemId: soda, qty: 1, expectedUnitPrice: 30 }], "198.51.100.7");
      assert.equal(res.status, 201);
      ids.push(res.body.order.id);
    }
    // Two paid: one still cooking, one finished by its kitchen and waiting at the counter.
    for (const [n, id] of [ids[0]!, ids[1]!].entries()) {
      assert.equal((await t.counter.json("POST", orderPath(id, "pay"), { actionId: `pay-${n}` })).status, 200);
    }
    assert.equal((await t.kitchens.B.json("POST", kitchenPath(ids[1]!), { actionId: "b-done" })).status, 200);

    const before = await screens(t);
    restartHub(t.env);
    assert.equal(await screens(t), before, "every screen reads the same after the restart");

    // The address is still full: the window was in the database, not in memory.
    const blocked = await order(t.env.createClient(), "ip-31", [{ menuItemId: soda, qty: 1, expectedUnitPrice: 30 }], "198.51.100.7");
    assert.equal(blocked.body.error?.code, API_ERROR_CODES.ORDER_RATE_LIMITED, "the 31st order from the address is still refused");

    // The counters carry on instead of starting again at 001 and 1000.
    const next = await order(t.env.createClient(), "after", [{ menuItemId: meat, qty: 1, expectedUnitPrice: 40 }], "203.0.113.5");
    assert.equal(next.status, 201);
    assert.equal(next.body.order.paymentCode, "031", "the next payment code follows the thirty before the restart");
    const paid = await t.counter.json<CounterOrderMutationResponse>("POST", orderPath(next.body.order.id, "pay"), { actionId: "pay-after" });
    assert.equal(paid.body.order.pickupCode, "1002", "the next pickup code follows the two before the restart");
    const kitchenB = await t.kitchens.B.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.ok(kitchenB.body.orders.some((o) => o.id === next.body.order.id), "the moved item goes to Soda, the kitchen it was moved to before the restart");
  });

  it("orders that went past 15 minutes while the hub slept can be paid or voided once it wakes", async () => {
    const t = await newTeam();
    const soda = await addItem(t.counter, "m-1", { name: "汽水", price: 25, kitchen: "B" });
    const a = await order(t.env.createClient(), "late-a", [{ menuItemId: soda, qty: 1, expectedUnitPrice: 25 }]);
    const b = await order(t.env.createClient(), "late-b", [{ menuItemId: soda, qty: 2, expectedUnitPrice: 25 }]);
    assert.equal(a.status, 201);
    assert.equal(b.status, 201);

    // The hub sleeps across the 15-minute mark and wakes one millisecond after it.
    t.env.advanceBy(SINK_MS + 1);
    restartHub(t.env);

    const overdue = await t.counter.json<CounterOverdueCountResponse>("GET", API_ROUTES.counterOverdueCount);
    assert.equal(overdue.body.count, 2, "both orders count as overdue after waking");
    const lists = await t.counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.deepEqual(lists.body.waitingPayment.map((o) => o.id).sort(), [a.body.order.id, b.body.order.id].sort());

    // The customer of A turns up at last and pays at the same moment the counter clears the overdue ones.
    const [pay, cleared] = await Promise.all([
      t.counter.json<CounterOrderMutationResponse>("POST", orderPath(a.body.order.id, "pay"), { actionId: "late-pay" }),
      t.counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, { actionId: "late-void" }),
    ]);
    assert.ok(pay.status < 500 && cleared.status < 500, "no request crashes");
    const report = (await t.admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body;
    const statusOf = (id: string) => report.orders.find((o) => o.id === id)?.status;
    assert.equal(statusOf(b.body.order.id), "voided", "the order nobody came for is voided");
    if (pay.status === 200) {
      assert.equal(statusOf(a.body.order.id), "making");
      assert.equal(cleared.body.voidedCount, 1);
      assert.equal(report.report.paidTotal, 25);
    } else {
      assert.equal(statusOf(a.body.order.id), "voided");
      assert.equal(cleared.body.voidedCount, 2);
      assert.equal(report.report.paidTotal, 0);
    }

    // A voided order's payment code goes back into the pool after the restart too.
    restartHub(t.env);
    const fresh = await order(t.env.createClient(), "fresh", [{ menuItemId: soda, qty: 1, expectedUnitPrice: 25 }]);
    assert.equal(fresh.status, 201);
    assert.equal(fresh.body.order.paymentCode, "003", "codes keep counting up after a restart; they only wrap after 999");
  });
});
