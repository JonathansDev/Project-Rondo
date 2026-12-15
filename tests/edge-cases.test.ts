import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  UNPAID_SINK_MS,
  type AdminReportResponse,
  type BoardResponse,
  type CounterMenuMutationResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CounterSearchResponse,
  type CreateDirectOrderResponse,
  type CreateOrderResponse,
  type KitchenCompleteResponse,
  type KitchenOrdersResponse,
  type PublicMenuResponse,
  type SetCategoriesEnabledResponse,
} from "../core/src/index.ts";
import {
  assertNoLeakedFields,
  completeFirstSetup,
  createTestEnv,
  loginStaff,
} from "./helpers/harness.ts";

describe("HTTP API edge cases: split lines, options, and mid-checkout menu edits", () => {
  it("handles same menuItemId split lines with different options/notes up to 20 total and rejects 21", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const customer = env.createClient();

    const menuRes = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "edge-split-menu",
      name: "珍珠奶茶",
      price: 50,
      kitchen: "B",
      optionGroups: [
        {
          id: "ice",
          title: "冰塊",
          selectionType: "single",
          required: true,
          choices: [
            { id: "normal", label: "正常冰", priceDelta: 0 },
            { id: "less", label: "少冰", priceDelta: 0 },
          ],
        },
        {
          id: "addon",
          title: "加料",
          selectionType: "multi",
          required: false,
          choices: [
            { id: "pearl", label: "珍珠", priceDelta: 10 },
            { id: "coconut", label: "椰果", priceDelta: 10 },
          ],
        },
      ],
    });
    assert.equal(menuRes.status, 201);
    const teaId = menuRes.body.item.id;

    // 12 + 9 = 21 across split lines rejected with 400 INVALID_QUANTITY.
    const overLimit = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "edge-split-21",
      items: [
        {
          menuItemId: teaId,
          qty: 12,
          expectedUnitPrice: 50,
          selectedOptions: [{ groupId: "ice", choiceIds: ["normal"] }],
          note: "第一杯規格",
        },
        {
          menuItemId: teaId,
          qty: 9,
          expectedUnitPrice: 60,
          selectedOptions: [
            { groupId: "ice", choiceIds: ["less"] },
            { groupId: "addon", choiceIds: ["pearl"] },
          ],
          note: "第二杯規格",
        },
      ],
    });
    assert.equal(overLimit.status, 400);
    assert.equal(overLimit.body.error.code, API_ERROR_CODES.INVALID_QUANTITY);

    // 12 + 8 = 20 across split lines succeeds (0-cost + paid options + optional multi-choice with 0 selections).
    const exactOk = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "edge-split-20",
      items: [
        {
          menuItemId: teaId,
          qty: 12,
          expectedUnitPrice: 50,
          selectedOptions: [{ groupId: "ice", choiceIds: ["normal"] }],
          note: "不加料",
        },
        {
          menuItemId: teaId,
          qty: 8,
          expectedUnitPrice: 70,
          selectedOptions: [
            { groupId: "ice", choiceIds: ["less"] },
            { groupId: "addon", choiceIds: ["pearl", "coconut"] },
          ],
          note: "雙料",
        },
      ],
    });
    assert.equal(exactOk.status, 201);
    assert.equal(exactOk.body.order.items.length, 2);
    // 12*50 + 8*70 = 600 + 560 = 1160.
    assert.equal(exactOk.body.order.total, 1160);
  });

  it("handles mid-checkout option priceDelta changes, pause before/after payment, and kitchen switch before/after payment", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const kitchenA = await loginStaff(env, "kitchen_a");
    const kitchenB = await loginStaff(env, "kitchen_b");
    const customer = env.createClient();

    const mRes = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "edge-mid-m1",
      name: "香酥雞排",
      price: 80,
      kitchen: "A",
      optionGroups: [
        {
          id: "addon",
          title: "加料",
          selectionType: "multi",
          required: false,
          choices: [{ id: "cheese", label: "起司", priceDelta: 10 }],
        },
      ],
    });
    const itemId = mRes.body.item.id;

    // Counter updates option priceDelta 10 -> 20 before customer submits.
    await counter.json("PUT", `/api/counter/menu/${itemId}`, {
      actionId: "edge-mid-delta",
      optionGroups: [
        {
          id: "addon",
          title: "加料",
          selectionType: "multi",
          required: false,
          choices: [{ id: "cheese", label: "起司", priceDelta: 20 }],
        },
      ],
    });

    // Customer submits with old expectedUnitPrice 90 -> 409 PRICE_MISMATCH with fresh prices.
    const mismatch = await customer.json<{
      error: {
        code: string;
        details?: { priceChanges?: Array<{ submittedPrice: number; currentPrice: number }> };
      };
    }>("POST", API_ROUTES.orders, {
      actionId: "edge-mid-ord-old",
      items: [
        {
          menuItemId: itemId,
          qty: 1,
          expectedUnitPrice: 90,
          selectedOptions: [{ groupId: "addon", choiceIds: ["cheese"] }],
        },
      ],
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.body.error.code, API_ERROR_CODES.PRICE_MISMATCH);
    assert.equal(mismatch.body.error.details?.priceChanges?.[0]?.currentPrice, 100);

    // Customer retries with updated price 100 -> succeeds.
    const order1 = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "edge-mid-ord-1",
      items: [
        {
          menuItemId: itemId,
          qty: 1,
          expectedUnitPrice: 100,
          selectedOptions: [{ groupId: "addon", choiceIds: ["cheese"] }],
        },
      ],
    });
    assert.equal(order1.status, 201);

    // Create a second unpaid order before switching kitchen A -> B.
    const order2 = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "edge-mid-ord-2",
      items: [
        {
          menuItemId: itemId,
          qty: 1,
          expectedUnitPrice: 100,
          selectedOptions: [{ groupId: "addon", choiceIds: ["cheese"] }],
        },
      ],
    });
    assert.equal(order2.status, 201);

    // Pay order1 while item is still in Kitchen A.
    const pay1 = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${order1.body.order.id}/pay`,
      { actionId: "edge-mid-pay-1" },
    );
    assert.equal(pay1.status, 200);

    // Now Counter renames item, raises price, changes option label/delta, switches kitchen A -> B, AND pauses it.
    await counter.json("PUT", `/api/counter/menu/${itemId}`, {
      actionId: "edge-mid-rework",
      name: "改版雞排",
      price: 120,
      kitchen: "B",
      paused: true,
      optionGroups: [
        {
          id: "addon",
          title: "特選加料",
          selectionType: "multi",
          required: false,
          choices: [{ id: "cheese", label: "雙倍起司", priceDelta: 30 }],
        },
      ],
    });

    // Submitting new order for paused item fails with 409 ITEM_PAUSED.
    const pausedOrder = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "edge-mid-paused",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 120 }],
    });
    assert.equal(pausedOrder.status, 409);
    assert.equal(pausedOrder.body.error.code, API_ERROR_CODES.ITEM_PAUSED);

    // Order1 (paid before edits) stays in Kitchen A with original name, price, and option label!
    const kaOrders = await kitchenA.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kaOrders.body.orders.length, 1);
    assert.equal(kaOrders.body.orders[0]?.items[0]?.name, "香酥雞排");
    assert.equal(kaOrders.body.orders[0]?.items[0]?.selectedOptions[0]?.choices[0]?.label, "起司");

    // Paying order2 while its item is paused is refused, and Kitchen B never sees it.
    const pay2Paused = await counter.json<{ error: { code: string } }>(
      "POST",
      `/api/counter/orders/${order2.body.order.id}/pay`,
      { actionId: "edge-mid-pay-2" },
    );
    assert.equal(pay2Paused.status, 409);
    assert.equal(pay2Paused.body.error.code, API_ERROR_CODES.ITEM_PAUSED);
    const kbBefore = await kitchenB.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kbBefore.body.orders.length, 0);

    // Back on sale: paying order2 routes it to Kitchen B, keeping its price snapshot (100).
    await counter.json("PUT", `/api/counter/menu/${itemId}`, {
      actionId: "edge-mid-unpause",
      paused: false,
    });
    const pay2 = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${order2.body.order.id}/pay`,
      { actionId: "edge-mid-pay-2b" },
    );
    assert.equal(pay2.status, 200);
    assert.equal(pay2.body.order.total, 100);

    const kbOrders = await kitchenB.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kbOrders.body.orders.length, 1);
    assert.equal(kbOrders.body.orders[0]?.id, order2.body.order.id);

    // Order1 still completes cleanly through Kitchen A and Counter even while item is paused.
    await kitchenA.json("POST", `/api/kitchen/orders/${order1.body.order.id}/complete`, {
      actionId: "edge-mid-ka-done",
    });
    await counter.json("POST", `/api/counter/orders/${order1.body.order.id}/confirm`, {
      actionId: "edge-mid-conf",
    });
    const comp1 = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${order1.body.order.id}/complete`,
      { actionId: "edge-mid-comp" },
    );
    assert.equal(comp1.status, 200);
    assert.equal(comp1.body.order.status, "completed");
  });
});

describe("HTTP API edge cases: notes, Unicode, malformed inputs, and CSV", () => {
  it("supports 100-char Unicode/formula/HTML notes safely, rejects 101-char notes and bad payloads, and never exposes notes on /board", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const kitchenA = await loginStaff(env, "kitchen_a");
    const admin = await loginStaff(env, "admin");
    const customer = env.createClient();

    const mRes = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "edge-note-menu",
      name: "蛋餅",
      price: 40,
      kitchen: "A",
    });
    const itemId = mRes.body.item.id;

    // 100-char payload containing CJK, quotes, commas, newlines, formula trigger, and script tag.
    const prefix = '=SUM(A1),"a",\n<script>';
    const note100 = `${prefix}${"字".repeat(100 - prefix.length)}`;
    assert.equal(note100.length, 100);

    const okNoteOrder = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "edge-note-100",
      items: [
        {
          menuItemId: itemId,
          qty: 1,
          expectedUnitPrice: 40,
          note: `  ${note100}  `,
        },
        {
          menuItemId: itemId,
          qty: 1,
          expectedUnitPrice: 40,
          note: "   ",
        },
      ],
      note: note100,
    });
    assert.equal(okNoteOrder.status, 201);
    assert.equal(okNoteOrder.body.order.note, note100);
    assert.equal(okNoteOrder.body.order.items[0]?.note, note100);
    assert.equal(okNoteOrder.body.order.items[1]?.note, "");

    // Pay so Kitchen sees it and /board updates.
    await counter.json("POST", `/api/counter/orders/${okNoteOrder.body.order.id}/pay`, {
      actionId: "edge-note-pay",
    });

    const kaList = await kitchenA.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kaList.body.orders[0]?.note, note100);
    assert.equal(kaList.body.orders[0]?.items[0]?.note, note100);
    assertNoLeakedFields(kaList.body);

    const boardRes = await customer.json<BoardResponse>("GET", API_ROUTES.board);
    assert.deepEqual(Object.keys(boardRes.body).sort(), ["preparing", "ready", "version"]);
    assert.equal(JSON.stringify(boardRes.body).includes("SUM"), false);
    assert.equal(JSON.stringify(boardRes.body).includes("script"), false);

    // Verify CSV UTF-8 BOM, quoting, and formula neutralization.
    const csvRes = await admin.rawRequest("GET", API_ROUTES.adminReportCsv);
    assert.equal(csvRes.status, 200);
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.equal(csvBytes[0], 0xef);
    assert.equal(csvBytes[1], 0xbb);
    assert.equal(csvBytes[2], 0xbf);
    const csvText = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(csvBytes);
    assert.equal(csvText.includes("'=SUM(A1)"), true);

    // 101-char item note or order note -> 400 INVALID_NOTE.
    const longItemNote = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "edge-note-101-item",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 40, note: "字".repeat(101) }],
    });
    assert.equal(longItemNote.status, 400);
    assert.equal(longItemNote.body.error.code, API_ERROR_CODES.INVALID_NOTE);

    const longOrderNote = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "edge-note-101-ord",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 40 }],
      note: "字".repeat(101),
    });
    assert.equal(longOrderNote.status, 400);
    assert.equal(longOrderNote.body.error.code, API_ERROR_CODES.INVALID_NOTE);

    // Malformed JSON, empty items, invalid quantities -> clean 400.
    const malformedJson = await customer.rawRequest("POST", API_ROUTES.orders, "{broken-json");
    assert.equal(malformedJson.status, 400);

    const emptyItems = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "edge-empty-items",
      items: [],
    });
    assert.equal(emptyItems.status, 400);
    assert.equal(emptyItems.body.error.code, API_ERROR_CODES.EMPTY_ORDER);

    for (const badQty of [0, -1, 1.5, 21, Number.MAX_SAFE_INTEGER]) {
      const badQtyRes = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
        actionId: `edge-bad-qty-${badQty}`,
        items: [{ menuItemId: itemId, qty: badQty, expectedUnitPrice: 40 }],
      });
      assert.equal(badQtyRes.status, 400);
      assert.equal(badQtyRes.body.error.code, API_ERROR_CODES.INVALID_QUANTITY);
    }
  });
});

describe("HTTP API edge cases: unpaid quota, 15-min sink, offline retry deduplication, and categories", () => {
  it("enforces 3-unpaid quota, deduplicates 5x offline retries without consuming extra quota, and sinks >15 min orders", async () => {
    const env = createTestEnv(1_733_364_000_000);
    const counter = await completeFirstSetup(env);
    const customer = env.createClient();

    const mRes = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "edge-sink-menu",
      name: "紅茶",
      price: 30,
      kitchen: "B",
    });
    const teaId = mRes.body.item.id;

    // 1. Offline retry simulation: same actionId sent 5 times -> deduplicated, counts as 1 unpaid order!
    let firstOrderId = "";
    for (let i = 0; i < 5; i += 1) {
      const res = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
        actionId: "offline-retry-1",
        items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 30 }],
      });
      assert.equal(res.status, 201);
      if (i === 0) {
        assert.equal(res.body.deduplicated, false);
        firstOrderId = res.body.order.id;
      } else {
        assert.equal(res.body.deduplicated, true);
        assert.equal(res.body.order.id, firstOrderId);
      }
    }

    // Same actionId with a different cart -> 409 ACTION_ID_CONFLICT.
    const conflict = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "offline-retry-1",
      items: [{ menuItemId: teaId, qty: 2, expectedUnitPrice: 30 }],
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, API_ERROR_CODES.ACTION_ID_CONFLICT);

    // 2. Customer can still create 2 more unpaid orders (total 3), then 4th is blocked.
    const ord2 = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "quota-2",
      items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 30 }],
    });
    assert.equal(ord2.status, 201);

    // Advance 16 minutes so orders 1 & 2 become older than 15 minutes, then create order 3.
    env.advanceBy(UNPAID_SINK_MS + 60_000);
    const ord3 = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "quota-3",
      items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 30 }],
    });
    assert.equal(ord3.status, 201);

    // 4th unpaid order blocked with 409 MAX_UNPAID_ORDERS_REACHED.
    const ord4Blocked = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "quota-4-blocked",
      items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 30 }],
    });
    assert.equal(ord4Blocked.status, 409);
    assert.equal(ord4Blocked.body.error.code, API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED);

    // Counter sees ord3 (fresh) ABOVE sunk ord1 & ord2, and sunk orders are still searchable and payable.
    const counterOrders = await counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
    assert.deepEqual(
      counterOrders.body.waitingPayment.map((o) => o.id),
      [ord3.body.order.id, firstOrderId, ord2.body.order.id],
    );
    assert.deepEqual(
      counterOrders.body.waitingPayment.map((o) => o.isSunk),
      [false, true, true],
    );

    const searchSunk = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=001`,
    );
    assert.equal(searchSunk.body.matches[0]?.id, firstOrderId);

    const paySunk = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${firstOrderId}/pay`,
      { actionId: "pay-sunk-1" },
    );
    assert.equal(paySunk.status, 200);

    // Paying 1 frees a slot so customer can order again immediately!
    const ord4Allowed = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "quota-4-allowed",
      items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 30 }],
    });
    assert.equal(ord4Allowed.status, 201);
  });

  it("handles category toggle blocking migration, enforcement while enabled, and disabling again", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const customer = env.createClient();

    const m1 = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "cat-m1",
      name: "雞塊",
      price: 50,
      kitchen: "A",
    });
    const m2 = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "cat-m2",
      name: "冬瓜茶",
      price: 25,
      kitchen: "B",
    });
    const id1 = m1.body.item.id;
    const id2 = m2.body.item.id;

    // Empty map -> 409 UNCATEGORIZED_ITEMS listing both IDs.
    const failEmpty = await counter.json<{ error: { code: string; details?: { missingItemIds?: string[] } } }>(
      "PUT",
      API_ROUTES.counterCategories,
      { actionId: "cat-on-empty", categoriesEnabled: true },
    );
    assert.equal(failEmpty.status, 409);
    assert.equal(failEmpty.body.error.code, API_ERROR_CODES.UNCATEGORIZED_ITEMS);
    assert.deepEqual(failEmpty.body.error.details?.missingItemIds, [id1, id2]);

    // Partial map -> 409 UNCATEGORIZED_ITEMS listing remaining ID.
    const failPartial = await counter.json<{ error: { code: string; details?: { missingItemIds?: string[] } } }>(
      "PUT",
      API_ROUTES.counterCategories,
      {
        actionId: "cat-on-partial",
        categoriesEnabled: true,
        itemCategories: { [id1]: "炸物" },
      },
    );
    assert.equal(failPartial.status, 409);
    assert.equal(failPartial.body.error.code, API_ERROR_CODES.UNCATEGORIZED_ITEMS);
    assert.deepEqual(failPartial.body.error.details?.missingItemIds, [id2]);

    // Complete map -> 200, GET /api/menu returns categoriesEnabled: true & ordered categories.
    const okOn = await counter.json<SetCategoriesEnabledResponse>(
      "PUT",
      API_ROUTES.counterCategories,
      {
        actionId: "cat-on-all",
        categoriesEnabled: true,
        itemCategories: { [id1]: "炸物", [id2]: "飲料" },
      },
    );
    assert.equal(okOn.status, 200);
    assert.equal(okOn.body.categoriesEnabled, true);

    const pubMenuOn = await customer.json<PublicMenuResponse>("GET", API_ROUTES.menu);
    assert.equal(pubMenuOn.body.categoriesEnabled, true);
    assert.deepEqual(pubMenuOn.body.categories, ["炸物", "飲料"]);

    // Creating item without category while enabled -> 400 CATEGORY_REQUIRED.
    const reqCat = await counter.json<{ error: { code: string } }>("POST", API_ROUTES.counterMenu, {
      actionId: "cat-create-no-cat",
      name: "薯條",
      price: 40,
      kitchen: "A",
    });
    assert.equal(reqCat.status, 400);
    assert.equal(reqCat.body.error.code, API_ERROR_CODES.CATEGORY_REQUIRED);

    // Disabling categories allows creating uncategorized items again.
    const okOff = await counter.json<SetCategoriesEnabledResponse>(
      "PUT",
      API_ROUTES.counterCategories,
      { actionId: "cat-off", categoriesEnabled: false },
    );
    assert.equal(okOff.status, 200);
    assert.equal(okOff.body.categoriesEnabled, false);

    const createAfterOff = await counter.json<CounterMenuMutationResponse>(
      "POST",
      API_ROUTES.counterMenu,
      { actionId: "cat-create-after-off", name: "薯條", price: 40, kitchen: "A" },
    );
    assert.equal(createAfterOff.status, 201);
  });
});

describe("HTTP API edge cases: counter direct walk-in orders, undo matrix, and search boundaries", () => {
  it("supports 5 consecutive direct orders, direct-order undo & re-pay, mixed-kitchen undo matrix, and search boundary inputs", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const kitchenA = await loginStaff(env, "kitchen_a");
    const kitchenB = await loginStaff(env, "kitchen_b");
    const admin = await loginStaff(env, "admin");

    const mA = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "dir-mA",
      name: "雞排",
      price: 80,
      kitchen: "A",
    });
    const mB = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "dir-mB",
      name: "冬瓜茶",
      price: 30,
      kitchen: "B",
    });
    const itemA = mA.body.item.id;
    const itemB = mB.body.item.id;

    // 5 direct walk-in orders in a row (not restricted by 3-unpaid limit).
    const directIds: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const res = await counter.json<CreateDirectOrderResponse>(
        "POST",
        API_ROUTES.counterDirectOrder,
        {
          actionId: `dir-walkin-${i}`,
          items: [
            { menuItemId: itemA, qty: 1, expectedUnitPrice: 80 },
            { menuItemId: itemB, qty: 1, expectedUnitPrice: 30 },
          ],
          note: `現場單 ${i}`,
        },
      );
      assert.equal(res.status, 201);
      assert.equal(res.body.order.paymentCode, null);
      assert.equal(res.body.order.pickupCode, String(1000 + i - 1));
      assert.equal(res.body.order.status, "making");
      directIds.push(res.body.order.id);
    }

    // Immediate paidTotal = 5 * 110 = 550.
    const reportBeforeUndo = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(reportBeforeUndo.body.report.paidTotal, 550);

    // Undo 1st direct order (making -> waiting_payment): allocates paymentCode 001, voids 1000, subtracts 110.
    const targetId = directIds[0] ?? "";
    const undoDirect = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${targetId}/undo`,
      { actionId: "dir-undo-to-unpaid" },
    );
    assert.equal(undoDirect.status, 200);
    assert.equal(undoDirect.body.order.status, "waiting_payment");
    assert.equal(undoDirect.body.order.paymentCode, "001");
    assert.equal(undoDirect.body.order.pickupCode, null);

    const reportAfterUndo = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(reportAfterUndo.body.report.paidTotal, 440);

    const boardAfterUndo = await counter.json<BoardResponse>("GET", API_ROUTES.board);
    assert.equal(boardAfterUndo.body.preparing.includes("1000"), false);

    // CSV outputs empty paymentCode for active direct orders (1001..1004) and 001 for undone order.
    const csvRes = await admin.rawRequest("GET", API_ROUTES.adminReportCsv);
    const csvText = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(
      new Uint8Array(await csvRes.arrayBuffer()),
    );
    assert.equal(csvText.includes(",1001,"), true);

    // Re-pay undone order -> allocates new higher pickupCode 1005.
    const repay = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${targetId}/pay`,
      { actionId: "dir-repay" },
    );
    assert.equal(repay.status, 200);
    assert.equal(repay.body.order.pickupCode, "1005");

    // Mixed A+B undo matrix on targetId:
    // Kitchen A completes -> Counter undoes Kitchen A -> Kitchen A sees it again.
    await kitchenA.json("POST", `/api/kitchen/orders/${targetId}/complete`, { actionId: "mat-ka-1" });
    const kaAfterDone = await kitchenA.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kaAfterDone.body.orders.some((o) => o.id === targetId), false);

    const undoKa = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${targetId}/undo`,
      { actionId: "mat-undo-ka", targetKitchen: "A" },
    );
    assert.equal(undoKa.status, 200);
    assert.equal(undoKa.body.order.kitchenStatus.A.done, false);
    const kaAfterUndo = await kitchenA.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kaAfterUndo.body.orders.some((o) => o.id === targetId), true);

    // Both kitchens complete -> waiting_counter -> confirm -> ready_pickup -> complete -> completed.
    await kitchenA.json("POST", `/api/kitchen/orders/${targetId}/complete`, { actionId: "mat-ka-2" });
    const kbDone = await kitchenB.json<KitchenCompleteResponse>(
      "POST",
      `/api/kitchen/orders/${targetId}/complete`,
      { actionId: "mat-kb-1" },
    );
    assert.equal(kbDone.body.movedToWaitingCounter, true);

    await counter.json("POST", `/api/counter/orders/${targetId}/confirm`, { actionId: "mat-conf" });
    await counter.json("POST", `/api/counter/orders/${targetId}/complete`, { actionId: "mat-comp" });

    // Undo completed -> ready_pickup: reappears on readyPickup & /board!
    const undoComp = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${targetId}/undo`,
      { actionId: "mat-undo-comp" },
    );
    assert.equal(undoComp.status, 200);
    assert.equal(undoComp.body.order.status, "ready_pickup");

    const counterAfterUndoComp = await counter.json<CounterOrdersResponse>(
      "GET",
      API_ROUTES.counterOrders,
    );
    assert.equal(counterAfterUndoComp.body.readyPickup.some((o) => o.id === targetId), true);
    const boardAfterUndoComp = await counter.json<BoardResponse>("GET", API_ROUTES.board);
    assert.equal(boardAfterUndoComp.body.ready.includes("1005"), true);

    // Counter search boundary inputs: empty, non-digits, 2 digits, 10 digits, nonexistent 3, 4 and 5 digits.
    for (const q of ["", "abc", "12", "1234567890"]) {
      const res = await counter.json<CounterSearchResponse>(
        "GET",
        `${API_ROUTES.counterSearch}?q=${encodeURIComponent(q)}`,
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.kind, "invalid");
      assert.equal(res.body.matches.length, 0);
    }

    const missingPayCode = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=999`,
    );
    assert.equal(missingPayCode.status, 200);
    assert.equal(missingPayCode.body.kind, "payment_code");
    assert.equal(missingPayCode.body.matches.length, 0);

    const missingPickupCode = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=9999`,
    );
    assert.equal(missingPickupCode.status, 200);
    assert.equal(missingPickupCode.body.kind, "pickup_code");
    assert.equal(missingPickupCode.body.matches.length, 0);

    // Pickup codes pass 9999 after 9,000 paid orders, so 5 digits is a pickup code too.
    const missingLongPickupCode = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=12345`,
    );
    assert.equal(missingLongPickupCode.status, 200);
    assert.equal(missingLongPickupCode.body.kind, "pickup_code");
    assert.equal(missingLongPickupCode.body.matches.length, 0);
  });
});
