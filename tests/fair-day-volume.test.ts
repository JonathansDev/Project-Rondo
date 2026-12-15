import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  API_ROUTES,
  type AdminReportResponse,
  type BoardResponse,
  type CounterOrdersResponse,
} from "../core/src/index.ts";
import { completeFirstSetup, createTestEnv, loginStaff, type TestClient } from "./helpers/harness.ts";

// A busy stretch of a fair day over HTTP: hundreds of customer orders and walk-ins
// go all the way round, and every count and amount must still add up exactly.
describe("fair-day volume over HTTP (Rules 1, 5, 17, 21)", () => {
  it("takes 300 customer orders and 100 walk-ins round the full flow with exact totals and unique pickup codes", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const meat = await counter.json<{ item: { id: string } }>("POST", API_ROUTES.counterMenu, {
      actionId: "vol-meat",
      name: "烤肉",
      price: 80,
      kitchen: "A",
    });
    const soda = await counter.json<{ item: { id: string } }>("POST", API_ROUTES.counterMenu, {
      actionId: "vol-soda",
      name: "汽水",
      price: 35,
      kitchen: "B",
    });
    const meatId = meat.body.item.id;
    const sodaId = soda.body.item.id;
    const kitchenA = await loginStaff(env, "kitchen_a");
    const kitchenB = await loginStaff(env, "kitchen_b");
    const admin = await loginStaff(env, "admin");

    const pickupCodes = new Set<string>();
    let expectedPaid = 0;
    let n = 0;

    async function roundTrip(orderId: string, kitchens: readonly TestClient[], paid: boolean): Promise<void> {
      n += 1;
      if (!paid) {
        const pay = await counter.json<{ order: { pickupCode: string } }>("POST", `/api/counter/orders/${orderId}/pay`, {
          actionId: `vol-pay-${n}`,
        });
        assert.equal(pay.status, 200);
        pickupCodes.add(pay.body.order.pickupCode);
      }
      for (const kitchen of kitchens) {
        const done = await kitchen.json("POST", `/api/kitchen/orders/${orderId}/complete`, { actionId: `vol-k-${n}-${kitchens.indexOf(kitchen)}` });
        assert.equal(done.status, 200);
      }
      const confirm = await counter.json("POST", `/api/counter/orders/${orderId}/confirm`, { actionId: `vol-confirm-${n}` });
      assert.equal(confirm.status, 200);
      const complete = await counter.json("POST", `/api/counter/orders/${orderId}/complete`, { actionId: `vol-complete-${n}` });
      assert.equal(complete.status, 200);
    }

    for (let i = 0; i < 400; i++) {
      // Stay under the 60-a-minute site cap on new customer orders.
      env.advanceBy(1_100);
      if (i % 4 === 3) {
        const walkIn = await counter.json<{ order: { id: string; pickupCode: string; total: number } }>(
          "POST",
          API_ROUTES.counterDirectOrder,
          { actionId: `vol-walkin-${i}`, items: [{ menuItemId: sodaId, qty: 1, expectedUnitPrice: 35 }] },
        );
        assert.equal(walkIn.status, 201);
        pickupCodes.add(walkIn.body.order.pickupCode);
        expectedPaid += walkIn.body.order.total;
        await roundTrip(walkIn.body.order.id, [kitchenB], true);
        continue;
      }
      const customer = env.createClient();
      const qty = (i % 3) + 1;
      const order = await customer.json<{ order: { id: string; total: number } }>(
        "POST",
        API_ROUTES.orders,
        {
          actionId: `vol-order-${i}`,
          items: [
            { menuItemId: meatId, qty, expectedUnitPrice: 80 },
            { menuItemId: sodaId, qty: 1, expectedUnitPrice: 35 },
          ],
        },
        { headers: { "cf-connecting-ip": `198.51.100.${i % 250}` } },
      );
      assert.equal(order.status, 201, `order ${i}`);
      assert.equal(order.body.order.total, qty * 80 + 35);
      expectedPaid += order.body.order.total;
      await roundTrip(order.body.order.id, [kitchenA, kitchenB], false);
    }

    assert.equal(pickupCodes.size, 400, "every order got its own pickup code");

    const queue = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.equal(queue.body.waitingPayment.length, 0);
    assert.equal(queue.body.making.length, 0);
    assert.equal(queue.body.waitingCounter.length, 0);
    assert.equal(queue.body.readyPickup.length, 0);
    assert.equal(queue.body.completedTotal, 400);
    assert.equal(queue.body.completed.length, 50, "the counter still receives only the newest 50 completed orders");

    const board = await env.createClient().json<BoardResponse>("GET", API_ROUTES.board);
    assert.deepEqual(board.body.preparing, []);
    assert.deepEqual(board.body.ready, []);

    await admin.json("PUT", API_ROUTES.adminOpeningCash, { actionId: "vol-open", amount: 2000 });
    await admin.json("PUT", API_ROUTES.adminActualCash, { actionId: "vol-actual", amount: 2000 + expectedPaid });
    const report = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(report.status, 200);
    assert.equal(report.body.report.paidOrderCount, 400);
    assert.equal(report.body.report.paidTotal, expectedPaid);
    assert.equal(report.body.report.expectedCash, 2000 + expectedPaid);
    assert.equal(report.body.report.cashDifference, 0);
    assert.equal(report.body.report.unpaidOrderCount, 0);
    const sold = Object.fromEntries(report.body.report.items.map((item) => [item.name, item.soldQty]));
    // 300 customer orders hold 1, 2 or 3 meats in turn and one soda each; walk-ins hold one soda.
    assert.deepEqual(sold, { 烤肉: 600, 汽水: 400 });
  });
});
