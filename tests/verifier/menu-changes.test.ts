// The counter may change a menu item at any time (Rule 16): its name, price, kitchen,
// sizes, or pause it. Orders already placed must keep what the customer saw, and the
// kitchen is fixed at the moment of payment (the spec's technical decisions). This
// checks every screen, the report and the CSV after hard changes to items in open orders.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  type AdminReportResponse,
  type CounterOrdersResponse,
  type CreateOrderResponse,
  type KitchenOrdersResponse,
  type MyOrdersResponse,
} from "../../core/src/index.ts";
import { sizeGroups } from "./actions.ts";
import { addItem, kitchenPath, newTeam, orderPath, type ApiError } from "./http-kit.ts";

describe("verifier: hard menu changes while orders are open (Rule 16)", () => {
  it("rename, new price, a size removed, a move to the other kitchen and a pause leave old orders as they were placed", async () => {
    const t = await newTeam();
    const skewer = await addItem(t.counter, "m-1", { name: "烤肉串", price: 40, kitchen: "A", optionGroups: sizeGroups([0, 15]) });
    const soda = await addItem(t.counter, "m-2", { name: "汽水", price: 25, kitchen: "B" });
    const big = { menuItemId: skewer, qty: 2, expectedUnitPrice: 55, selectedOptions: [{ groupId: "size", choiceIds: ["s1"] }] };
    const place = async (actionId: string, items: unknown[]) => {
      const phone = t.env.createClient();
      const res = await phone.json<CreateOrderResponse & ApiError>("POST", API_ROUTES.orders, { actionId, items });
      assert.equal(res.status, 201, `${actionId} answered ${res.status} ${res.body.error?.code ?? ""}`);
      return { phone, id: res.body.order.id };
    };
    const pay = async (id: string, actionId: string) => {
      const res = await t.counter.json("POST", orderPath(id, "pay"), { actionId });
      assert.equal(res.status, 200, `${actionId} answered ${res.status}`);
    };

    // Three orders in three states, all with the large skewer.
    const unpaid = await place("o-unpaid", [big, { menuItemId: soda, qty: 1, expectedUnitPrice: 25 }]);
    const making = await place("o-making", [big]);
    await pay(making.id, "p-making");
    const undone = await place("o-undone", [big]);
    await pay(undone.id, "p-undone");

    // The counter rewrites the skewer: new name, new price, the large size removed, moved to Soda, paused.
    const edit = await t.counter.json("PUT", `${API_ROUTES.counterMenu}/${skewer}`, {
      actionId: "edit",
      name: "雞肉串",
      price: 60,
      kitchen: "B",
      paused: true,
      optionGroups: sizeGroups([0]),
    });
    assert.equal(edit.status, 200);

    // A new order for the large size, or for the paused item, is refused.
    const lateBig = await t.env.createClient().json<ApiError>("POST", API_ROUTES.orders, { actionId: "late", items: [big] });
    assert.ok(lateBig.status >= 400 && lateBig.status < 500);
    assert.ok(
      [API_ERROR_CODES.ITEM_PAUSED, API_ERROR_CODES.INVALID_OPTION_SELECTION, API_ERROR_CODES.PRICE_MISMATCH].includes(lateBig.body.error?.code as never),
      `refused with ${lateBig.body.error?.code}`,
    );

    // The paid order stays with Meat, the kitchen it had when it was paid, under the name and size it was ordered with.
    const meat = await t.kitchens.A.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    const onMeat = meat.body.orders.find((o) => o.id === making.id);
    assert.ok(onMeat, "the order paid before the move stays on Meat's list");
    assert.equal(onMeat.items[0]?.name, "烤肉串", "the kitchen sees the name it was ordered under");
    assert.equal(onMeat.items[0]?.selectedOptions[0]?.choices[0]?.choiceId, "s1", "the kitchen still sees the large size");
    const sodaQueue = await t.kitchens.B.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.ok(!sodaQueue.body.orders.some((o) => o.id === making.id), "the move does not copy a paid order to Soda");
    assert.equal((await t.kitchens.A.json("POST", kitchenPath(making.id), { actionId: "meat-done" })).status, 200, "Meat can still finish it");

    // The customer still sees the price and total they agreed to.
    const mine = await unpaid.phone.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders[0]?.total, 135, "2 × $55 + $25, as placed");
    assert.equal(mine.body.orders[0]?.items[0]?.name, "烤肉串");

    // Undo a payment and pay again: the kitchen is the one at the new moment of payment, Soda.
    assert.equal((await t.counter.json("POST", orderPath(undone.id, "undo"), { actionId: "u-undone" })).status, 200);
    await pay(undone.id, "p-undone-again");
    const sodaAfter = await t.kitchens.B.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.ok(sodaAfter.body.orders.some((o) => o.id === undone.id), "paid again after the move, it goes to Soda");
    const meatAfter = await t.kitchens.A.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.ok(!meatAfter.body.orders.some((o) => o.id === undone.id), "and not to Meat");

    // The unpaid order holds a paused item and a size that no longer exists. Paying it must not crash or reprice it.
    const unpaidPay = await t.counter.json<ApiError>("POST", orderPath(unpaid.id, "pay"), { actionId: "p-unpaid" });
    assert.ok(unpaidPay.status < 500, `paying an order with a changed item answered ${unpaidPay.status}`);

    // The report counts each sale at the price it was sold for, under the item's current name.
    const report = (await t.admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body;
    const expectedPaid = 110 + 110 + (unpaidPay.status === 200 ? 135 : 0);
    assert.equal(report.report.paidTotal, expectedPaid);
    const skewerLine = report.report.items.find((i) => i.menuItemId === skewer);
    assert.equal(skewerLine?.name, "雞肉串", "the report row carries the item's current name");
    assert.equal(skewerLine?.revenue, unpaidPay.status === 200 ? 330 : 220, "revenue is what was charged, not 60 × quantity");
    assert.equal(
      report.report.items.reduce((sum, i) => sum + i.revenue, 0),
      report.report.paidTotal,
      "item revenues add up to the paid total",
    );

    // The counter's lists and the CSV keep the name each order was placed with.
    const lists = await t.counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    const all = [...lists.body.waitingPayment, ...lists.body.making, ...lists.body.waitingCounter];
    assert.ok(all.length >= 3);
    for (const o of all) {
      assert.ok(o.items.every((i) => i.menuItemId !== skewer || i.name === "烤肉串"), `order ${o.id} lost its name`);
    }
    const csv = await (await t.admin.rawRequest("GET", API_ROUTES.adminReportCsv)).text();
    assert.equal((csv.match(/烤肉串\(份量:份量1\) x2/g) ?? []).length, 3, "all three orders keep their size in the CSV");
    assert.ok(!csv.includes("雞肉串"), "no old order is rewritten under the new name");
  });
});
