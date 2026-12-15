import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  createInitialState,
  createMenuItem,
  createOrder,
  getKitchenOrders,
  payOrder,
  updateMenuItem,
  type CounterMenuMutationResponse,
  type CounterOrderMutationResponse,
  type CreateOrderResponse,
  type DomainState,
  type KitchenOrdersResponse,
  type MenuOptionGroup,
  type MutationOutcome,
} from "../core/src/index.ts";
import { completeFirstSetup, createTestEnv, loginStaff } from "./helpers/harness.ts";

// Rule decided on 12-15: an unpaid order whose item was paused, or whose chosen
// size or option was deleted from the menu, is refused at payment. The counter
// gets a clear message and no kitchen ever receives the order.

function unwrap<T>(outcome: MutationOutcome<T>): Extract<MutationOutcome<T>, { ok: true }> {
  if (!outcome.ok) {
    assert.fail(`Unexpected error: ${outcome.error.code} ${outcome.error.message}`);
  }
  return outcome;
}

const T0 = 1_700_000_000_000;
const SIZES: MenuOptionGroup = {
  id: "size",
  title: "尺寸",
  selectionType: "single",
  required: true,
  choices: [
    { id: "m", label: "中杯", priceDelta: 0 },
    { id: "l", label: "大杯", priceDelta: 10 },
  ],
};

function drinkWithLargeOrder(): { state: DomainState; itemId: string; orderId: string } {
  let state = createInitialState();
  const created = unwrap(
    createMenuItem(
      state,
      { actionId: "pb-menu", name: "紅茶", price: 30, kitchen: "B", optionGroups: [SIZES] },
      { now: T0, actor: "counter" },
    ),
  );
  state = created.state;
  const itemId = created.result.item.id;
  const order = unwrap(
    createOrder(
      state,
      {
        actionId: "pb-order",
        deviceId: "dev-1",
        items: [
          {
            menuItemId: itemId,
            qty: 1,
            expectedUnitPrice: 40,
            selectedOptions: [{ groupId: "size", choiceIds: ["l"] }],
          },
        ],
      },
      { now: T0 + 1000, actor: "customer" },
    ),
  );
  return { state: order.state, itemId, orderId: order.result.order.id };
}

function expectRefused(state: DomainState, orderId: string, code: string, words: string): void {
  const outcome = payOrder(state, { actionId: `pb-pay-${code}`, orderId }, { now: T0 + 9000, actor: "counter" });
  assert.equal(outcome.ok, false);
  if (outcome.ok) return;
  assert.equal(outcome.error.code, code);
  assert.match(outcome.error.message, new RegExp(words));
  assert.match(outcome.error.message, /不能收款/);
  assert.equal(state.orders[orderId]?.status, "waiting_payment");
  assert.equal(getKitchenOrders(state, "A").length, 0);
  assert.equal(getKitchenOrders(state, "B").length, 0);
}

describe("payment refuses orders the menu no longer offers (decided 12-15)", () => {
  it("refuses a paused item, then takes payment once it is back on sale", () => {
    const fixture = drinkWithLargeOrder();
    let state = unwrap(
      updateMenuItem(
        fixture.state,
        { actionId: "pb-pause", itemId: fixture.itemId, paused: true },
        { now: T0 + 2000, actor: "counter" },
      ),
    ).state;
    expectRefused(state, fixture.orderId, API_ERROR_CODES.ITEM_PAUSED, "紅茶.*已暫停販售");

    state = unwrap(
      updateMenuItem(
        state,
        { actionId: "pb-unpause", itemId: fixture.itemId, paused: false },
        { now: T0 + 3000, actor: "counter" },
      ),
    ).state;
    const paid = unwrap(
      payOrder(state, { actionId: "pb-pay-ok", orderId: fixture.orderId }, { now: T0 + 4000, actor: "counter" }),
    );
    assert.equal(paid.result.order.status, "making");
    assert.equal(paid.result.order.total, 40);
    assert.equal(getKitchenOrders(paid.state, "B").length, 1);
  });

  it("refuses an order whose chosen size was deleted, even if the item is still on sale", () => {
    const fixture = drinkWithLargeOrder();
    const state = unwrap(
      updateMenuItem(
        fixture.state,
        {
          actionId: "pb-drop-large",
          itemId: fixture.itemId,
          optionGroups: [{ ...SIZES, choices: [SIZES.choices[0]!] }],
        },
        { now: T0 + 2000, actor: "counter" },
      ),
    ).state;
    expectRefused(state, fixture.orderId, API_ERROR_CODES.INVALID_OPTION_SELECTION, "大杯.*已從菜單刪除");
  });

  it("refuses an order whose whole option group was deleted", () => {
    const fixture = drinkWithLargeOrder();
    const state = unwrap(
      updateMenuItem(
        fixture.state,
        { actionId: "pb-drop-group", itemId: fixture.itemId, optionGroups: [] },
        { now: T0 + 2000, actor: "counter" },
      ),
    ).state;
    expectRefused(state, fixture.orderId, API_ERROR_CODES.INVALID_OPTION_SELECTION, "大杯.*已從菜單刪除");
  });

  it("names the paused item first when an order has both problems", () => {
    const fixture = drinkWithLargeOrder();
    const state = unwrap(
      updateMenuItem(
        fixture.state,
        { actionId: "pb-both", itemId: fixture.itemId, paused: true, optionGroups: [] },
        { now: T0 + 2000, actor: "counter" },
      ),
    ).state;
    expectRefused(state, fixture.orderId, API_ERROR_CODES.ITEM_PAUSED, "已暫停販售");
  });

  it("still takes payment when only a price, a label or the kitchen changed", () => {
    const fixture = drinkWithLargeOrder();
    const state = unwrap(
      updateMenuItem(
        fixture.state,
        {
          actionId: "pb-edit",
          itemId: fixture.itemId,
          price: 35,
          kitchen: "A",
          optionGroups: [{ ...SIZES, choices: [SIZES.choices[0]!, { id: "l", label: "特大杯", priceDelta: 20 }] }],
        },
        { now: T0 + 2000, actor: "counter" },
      ),
    ).state;
    const paid = unwrap(
      payOrder(state, { actionId: "pb-pay-edit", orderId: fixture.orderId }, { now: T0 + 3000, actor: "counter" }),
    );
    assert.equal(paid.result.order.total, 40);
    assert.equal(getKitchenOrders(paid.state, "A").length, 1);
  });

  it("over HTTP: the counter gets the message and the kitchen never sees the order", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const kitchenB = await loginStaff(env, "kitchen_b");
    const customer = env.createClient();

    const menu = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "pb-http-menu",
      name: "紅茶",
      price: 30,
      kitchen: "B",
      optionGroups: [SIZES],
    });
    assert.equal(menu.status, 201);
    const itemId = menu.body.item.id;
    const order = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "pb-http-order",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 40, selectedOptions: [{ groupId: "size", choiceIds: ["l"] }] }],
    });
    assert.equal(order.status, 201);
    const payPath = `/api/counter/orders/${order.body.order.id}/pay`;

    const dropLarge = await counter.json("PUT", `/api/counter/menu/${itemId}`, {
      actionId: "pb-http-drop",
      optionGroups: [{ ...SIZES, choices: [SIZES.choices[0]] }],
    });
    assert.equal(dropLarge.status, 200);
    const sizeGone = await counter.json<{ error: { code: string; message: string } }>("POST", payPath, {
      actionId: "pb-http-pay-1",
    });
    assert.equal(sizeGone.status, 400);
    assert.equal(sizeGone.body.error.code, API_ERROR_CODES.INVALID_OPTION_SELECTION);
    assert.match(sizeGone.body.error.message, /大杯.*已從菜單刪除/);

    await counter.json("PUT", `/api/counter/menu/${itemId}`, { actionId: "pb-http-pause", paused: true });
    const paused = await counter.json<{ error: { code: string; message: string } }>("POST", payPath, {
      actionId: "pb-http-pay-2",
    });
    assert.equal(paused.status, 409);
    assert.equal(paused.body.error.code, API_ERROR_CODES.ITEM_PAUSED);
    assert.match(paused.body.error.message, /紅茶.*已暫停販售/);

    const kitchen = await kitchenB.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kitchen.body.orders.length, 0);

    // A fresh order for the medium size, after the item is back, goes through.
    await counter.json("PUT", `/api/counter/menu/${itemId}`, { actionId: "pb-http-unpause", paused: false });
    const medium = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "pb-http-order-2",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 30, selectedOptions: [{ groupId: "size", choiceIds: ["m"] }] }],
    });
    assert.equal(medium.status, 201);
    const paid = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${medium.body.order.id}/pay`,
      { actionId: "pb-http-pay-3" },
    );
    assert.equal(paid.status, 200);
    const after = await kitchenB.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(after.body.orders.length, 1);
    assert.equal(after.body.orders[0]?.id, medium.body.order.id);
  });
});
