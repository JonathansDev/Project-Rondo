import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  LOCKOUT_MS,
  MAX_CATEGORY_LENGTH,
  MAX_ITEM_QTY,
  MAX_LOGIN_FAILURES,
  MAX_NOTE_LENGTH,
  MAX_UNPAID_ORDERS_PER_DEVICE,
  MIN_ITEM_QTY,
  MIN_PASSCODE_LENGTH,
  PAYMENT_CODE_MAX,
  PAYMENT_CODE_MIN,
  PICKUP_CODE_START,
  SITE_WIDE_LOGIN_FAILURES_PER_MIN,
  UNPAID_SINK_MS,
  canonicalizePayload,
  completeOrder,
  confirmOrder,
  createDirectOrder,
  createInitialState,
  createMenuItem,
  createOrder,
  formatTaipeiTimestamp,
  generateAdminReport,
  generateReportCsv,
  getAdminMenu,
  getCounterMenu,
  getCounterOrders,
  getCustomerOrders,
  getKitchenOrders,
  getMenuCategories,
  getPublicBoardView,
  getPublicMenu,
  kitchenComplete,
  parseCounterSearchQuery,
  payOrder,
  sanitizeCsvCell,
  searchCounterOrders,
  setActualCash,
  setCategoriesEnabled,
  setOpeningCash,
  undoOrder,
  updateMenuItem,
  updateMenuItemCost,
  type DomainError,
  type DomainState,
  type MenuOptionGroup,
  type MutationOutcome,
} from "../core/src/index.ts";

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

function buildSampleMenu(baseTime: number): {
  state: DomainState;
  chickenId: string;
  teaId: string;
  friesId: string;
} {
  let state = createInitialState();

  const optionGroups: MenuOptionGroup[] = [
    {
      id: "spice",
      title: "辣度",
      selectionType: "single",
      required: true,
      choices: [
        { id: "mild", label: "微辣", priceDelta: 0 },
        { id: "hot", label: "大辣", priceDelta: 0 },
      ],
    },
    {
      id: "addon",
      title: "加料",
      selectionType: "multi",
      required: false,
      choices: [
        { id: "cheese", label: "起司", priceDelta: 15 },
        { id: "egg", label: "荷包蛋", priceDelta: 10 },
      ],
    },
  ];

  const r1 = unwrap(
    createMenuItem(
      state,
      {
        actionId: "menu-chicken",
        name: "香酥雞排",
        price: 80,
        kitchen: "A",
        optionGroups,
      },
      { now: baseTime, actor: "counter" },
    ),
  );
  state = r1.state;

  const r2 = unwrap(
    createMenuItem(
      state,
      {
        actionId: "menu-tea",
        name: "冬瓜檸檬",
        price: 35,
        kitchen: "B",
      },
      { now: baseTime + 1000, actor: "counter" },
    ),
  );
  state = r2.state;

  const r3 = unwrap(
    createMenuItem(
      state,
      {
        actionId: "menu-fries",
        name: "脆薯",
        price: 50,
        kitchen: "A",
      },
      { now: baseTime + 2000, actor: "counter" },
    ),
  );
  state = r3.state;

  return {
    state,
    chickenId: r1.result.item.id,
    teaId: r2.result.item.id,
    friesId: r3.result.item.id,
  };
}

describe("core constants match specification", () => {
  it("defines exact limits and bounds from the spec", () => {
    assert.equal(MIN_ITEM_QTY, 1);
    assert.equal(MAX_ITEM_QTY, 20);
    assert.equal(MAX_UNPAID_ORDERS_PER_DEVICE, 3);
    assert.equal(UNPAID_SINK_MS, 15 * 60 * 1000);
    assert.equal(PAYMENT_CODE_MIN, 1);
    assert.equal(PAYMENT_CODE_MAX, 999);
    assert.equal(PICKUP_CODE_START, 1000);
    assert.equal(MIN_PASSCODE_LENGTH, 6);
    assert.equal(MAX_LOGIN_FAILURES, 10);
    assert.equal(LOCKOUT_MS, 5 * 60 * 1000);
    assert.equal(SITE_WIDE_LOGIN_FAILURES_PER_MIN, 60);
    assert.equal(MAX_NOTE_LENGTH, 100);
  });
});

describe("order state machine, mixed kitchens, and counter undo (Rules 1, 3, 11, 12)", () => {
  it("follows forward-only transitions for single-kitchen and mixed-kitchen orders", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId, teaId } = buildSampleMenu(t0);
    let state = initState;

    const created = unwrap(
      createOrder(
        state,
        {
          actionId: "ord-mixed-1",
          deviceId: "dev-1",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 95,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["mild"] },
                { groupId: "addon", choiceIds: ["cheese"] },
              ],
              note: "切小塊",
            },
            {
              menuItemId: teaId,
              qty: 2,
              expectedUnitPrice: 35,
              note: "少冰",
            },
          ],
          note: "一起打包",
        },
        { now: t0 + 10_000, actor: "customer" },
      ),
    );
    state = created.state;
    const orderId = created.result.order.id;
    assert.equal(created.result.order.status, "waiting_payment");
    assert.equal(created.result.order.paymentCode, "001");
    assert.equal(created.result.order.pickupCode, null);
    assert.equal(created.result.order.total, 165);

    // Jumping ahead before payment is rejected.
    const jumpConfirm = unwrapError(
      confirmOrder(
        state,
        { actionId: "jump-1", orderId },
        { now: t0 + 11_000, actor: "counter" },
      ),
    );
    assert.equal(jumpConfirm.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    const jumpComplete = unwrapError(
      completeOrder(
        state,
        { actionId: "jump-2", orderId },
        { now: t0 + 11_000, actor: "counter" },
      ),
    );
    assert.equal(jumpComplete.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    const jumpKitchen = unwrapError(
      kitchenComplete(
        state,
        { actionId: "jump-3", orderId, kitchen: "A" },
        { now: t0 + 11_000, actor: "kitchen_a" },
      ),
    );
    assert.equal(jumpKitchen.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    // Unpaid orders must not appear in either kitchen or public board.
    assert.equal(getKitchenOrders(state, "A").length, 0);
    assert.equal(getKitchenOrders(state, "B").length, 0);
    assert.deepEqual(getPublicBoardView(state), { preparing: [], ready: [] });

    // Pay order -> making, pickupCode 1000, split to A and B.
    const paid = unwrap(
      payOrder(state, { actionId: "pay-1", orderId }, { now: t0 + 20_000, actor: "counter" }),
    );
    state = paid.state;
    assert.equal(paid.result.order.status, "making");
    assert.equal(paid.result.order.pickupCode, "1000");

    // Paying again is rejected.
    const doublePay = unwrapError(
      payOrder(
        state,
        { actionId: "pay-1-again", orderId },
        { now: t0 + 21_000, actor: "counter" },
      ),
    );
    assert.equal(doublePay.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    // Kitchen A sees only A's item; Kitchen B sees only B's item.
    const kaOrders = getKitchenOrders(state, "A");
    const kbOrders = getKitchenOrders(state, "B");
    assert.equal(kaOrders.length, 1);
    assert.equal(kbOrders.length, 1);
    assert.equal(kaOrders[0]?.items.length, 1);
    assert.equal(kaOrders[0]?.items[0]?.name, "香酥雞排");
    assert.equal(kaOrders[0]?.items[0]?.note, "切小塊");
    assert.equal(kaOrders[0]?.note, "一起打包");
    assert.equal(kbOrders[0]?.items.length, 1);
    assert.equal(kbOrders[0]?.items[0]?.name, "冬瓜檸檬");
    assert.equal(kbOrders[0]?.items[0]?.note, "少冰");
    assert.equal(kbOrders[0]?.note, "一起打包");

    // Board shows 1000 in preparing.
    assert.deepEqual(getPublicBoardView(state), { preparing: ["1000"], ready: [] });

    // Kitchen A completes -> still making until Kitchen B finishes.
    const doneA = unwrap(
      kitchenComplete(
        state,
        { actionId: "kc-a", orderId, kitchen: "A" },
        { now: t0 + 30_000, actor: "kitchen_a" },
      ),
    );
    state = doneA.state;
    assert.equal(doneA.result.movedToWaitingCounter, false);
    assert.equal(doneA.result.order.status, "making");
    assert.equal(getKitchenOrders(state, "A").length, 0);
    assert.equal(getKitchenOrders(state, "B").length, 1);

    // Kitchen A cannot complete twice.
    const dupA = unwrapError(
      kitchenComplete(
        state,
        { actionId: "kc-a-2", orderId, kitchen: "A" },
        { now: t0 + 31_000, actor: "kitchen_a" },
      ),
    );
    assert.equal(dupA.code, API_ERROR_CODES.KITCHEN_ALREADY_DONE);

    // Kitchen B completes -> transitions to waiting_counter.
    const doneB = unwrap(
      kitchenComplete(
        state,
        { actionId: "kc-b", orderId, kitchen: "B" },
        { now: t0 + 40_000, actor: "kitchen_b" },
      ),
    );
    state = doneB.state;
    assert.equal(doneB.result.movedToWaitingCounter, true);
    assert.equal(doneB.result.order.status, "waiting_counter");
    assert.equal(getKitchenOrders(state, "B").length, 0);

    // Rule 13a: waiting_counter stays under preparing on /board until the counter confirms.
    assert.deepEqual(getPublicBoardView(state), { preparing: ["1000"], ready: [] });

    // Rule 3: cannot completeOrder directly from waiting_counter.
    const skipConfirm = unwrapError(
      completeOrder(
        state,
        { actionId: "skip-confirm", orderId },
        { now: t0 + 45_000, actor: "counter" },
      ),
    );
    assert.equal(skipConfirm.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    // Counter confirm -> ready_pickup.
    const confirmed = unwrap(
      confirmOrder(
        state,
        { actionId: "confirm-1", orderId },
        { now: t0 + 50_000, actor: "counter" },
      ),
    );
    state = confirmed.state;
    assert.equal(confirmed.result.order.status, "ready_pickup");
    assert.deepEqual(getPublicBoardView(state), { preparing: [], ready: ["1000"] });

    // Counter complete -> completed.
    const completed = unwrap(
      completeOrder(
        state,
        { actionId: "complete-1", orderId },
        { now: t0 + 60_000, actor: "counter" },
      ),
    );
    state = completed.state;
    assert.equal(completed.result.order.status, "completed");
    assert.deepEqual(getPublicBoardView(state), { preparing: [], ready: [] });
  });

  it("rejects kitchenComplete for unassigned kitchen", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);
    const created = unwrap(
      createOrder(
        initState,
        {
          actionId: "ord-b-only",
          deviceId: "dev-b",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 1000, actor: "customer" },
      ),
    );
    const paid = unwrap(
      payOrder(
        created.state,
        { actionId: "pay-b-only", orderId: created.result.order.id },
        { now: t0 + 2000, actor: "counter" },
      ),
    );
    const wrongKitchen = unwrapError(
      kitchenComplete(
        paid.state,
        { actionId: "kc-wrong", orderId: created.result.order.id, kitchen: "A" },
        { now: t0 + 3000, actor: "kitchen_a" },
      ),
    );
    assert.equal(wrongKitchen.code, API_ERROR_CODES.KITCHEN_NOT_ASSIGNED);
  });

  it("supports full counter undo chain including per-kitchen undo and payment voiding with revenue exclusion", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId, teaId } = buildSampleMenu(t0);
    let state = initState;

    const created = unwrap(
      createOrder(
        state,
        {
          actionId: "u-ord-1",
          deviceId: "dev-u",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["hot"] }],
            },
            { menuItemId: teaId, qty: 1, expectedUnitPrice: 35 },
          ],
        },
        { now: t0 + 1000, actor: "customer" },
      ),
    );
    state = created.state;
    const orderId = created.result.order.id;

    // Cannot undo waiting_payment.
    const undoUnpaid = unwrapError(
      undoOrder(
        state,
        { actionId: "undo-unpaid", orderId },
        { now: t0 + 1500, actor: "counter" },
      ),
    );
    assert.equal(undoUnpaid.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    state = unwrap(
      payOrder(state, { actionId: "u-pay", orderId }, { now: t0 + 2000, actor: "counter" }),
    ).state;
    state = unwrap(
      kitchenComplete(
        state,
        { actionId: "u-ka", orderId, kitchen: "A" },
        { now: t0 + 3000, actor: "kitchen_a" },
      ),
    ).state;
    state = unwrap(
      kitchenComplete(
        state,
        { actionId: "u-kb", orderId, kitchen: "B" },
        { now: t0 + 4000, actor: "kitchen_b" },
      ),
    ).state;
    state = unwrap(
      confirmOrder(state, { actionId: "u-conf", orderId }, { now: t0 + 5000, actor: "counter" }),
    ).state;
    state = unwrap(
      completeOrder(state, { actionId: "u-comp", orderId }, { now: t0 + 6000, actor: "counter" }),
    ).state;

    // 1. completed -> ready_pickup
    const u1 = unwrap(
      undoOrder(state, { actionId: "u-1", orderId }, { now: t0 + 7000, actor: "counter" }),
    );
    state = u1.state;
    assert.equal(u1.result.fromStatus, "completed");
    assert.equal(u1.result.toStatus, "ready_pickup");
    assert.equal(u1.result.order.completedAt, null);

    // 2. ready_pickup -> waiting_counter
    const u2 = unwrap(
      undoOrder(state, { actionId: "u-2", orderId }, { now: t0 + 8000, actor: "counter" }),
    );
    state = u2.state;
    assert.equal(u2.result.fromStatus, "ready_pickup");
    assert.equal(u2.result.toStatus, "waiting_counter");
    assert.equal(u2.result.order.counterConfirmedAt, null);

    // 3. waiting_counter -> making (specifically undo kitchen A)
    const u3 = unwrap(
      undoOrder(
        state,
        { actionId: "u-3", orderId, targetKitchen: "A" },
        { now: t0 + 9000, actor: "counter" },
      ),
    );
    state = u3.state;
    assert.equal(u3.result.fromStatus, "waiting_counter");
    assert.equal(u3.result.toStatus, "making");
    assert.equal(u3.result.undoneKitchen, "A");
    assert.equal(u3.result.order.kitchenStatus.A.done, false);
    assert.equal(u3.result.order.kitchenStatus.B.done, true);
    assert.equal(u3.result.order.pickupCode, "1000");

    // 4. making -> undo kitchen B while still in making
    const u4 = unwrap(
      undoOrder(state, { actionId: "u-4", orderId }, { now: t0 + 10_000, actor: "counter" }),
    );
    state = u4.state;
    assert.equal(u4.result.fromStatus, "making");
    assert.equal(u4.result.toStatus, "making");
    assert.equal(u4.result.undoneKitchen, "B");
    assert.equal(u4.result.order.kitchenStatus.B.done, false);

    // Verify paid revenue before voiding payment.
    assert.equal(generateAdminReport(state).paidTotal, 115);

    // 5. making (neither kitchen done) -> waiting_payment: voids pickupCode and excludes revenue.
    const u5 = unwrap(
      undoOrder(state, { actionId: "u-5", orderId }, { now: t0 + 11_000, actor: "counter" }),
    );
    state = u5.state;
    assert.equal(u5.result.fromStatus, "making");
    assert.equal(u5.result.toStatus, "waiting_payment");
    assert.equal(u5.result.voidedPickupCode, "1000");
    assert.equal(u5.result.order.pickupCode, null);
    assert.equal(u5.result.order.paidAt, null);
    assert.equal(u5.result.order.kitchenStatus.A.required, false);
    assert.equal(u5.result.order.kitchenStatus.B.required, false);

    const reportAfterVoid = generateAdminReport(state);
    assert.equal(reportAfterVoid.paidOrderCount, 0);
    assert.equal(reportAfterVoid.paidTotal, 0);
    assert.equal(reportAfterVoid.unpaidOrderCount, 1);

    // Audit log recorded every undo with timestamps and details.
    const undoEvents = state.auditLog.filter((evt) => evt.action === "undo_order");
    assert.equal(undoEvents.length, 5);
    assert.equal(undoEvents[4]?.timestamp, t0 + 11_000);
    assert.equal(undoEvents[4]?.details["voidedPickupCode"], "1000");
  });

  it("reallocates paymentCode when undoing payment if original paymentCode was reused by a newer unpaid order", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);
    let state = initState;

    // Create 1st order -> paymentCode 001, then pay it (freeing 001).
    const first = unwrap(
      createOrder(
        state,
        {
          actionId: "col-1",
          deviceId: "dev-1",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    state = unwrap(
      payOrder(
        first.state,
        { actionId: "col-pay-1", orderId: first.result.order.id },
        { now: t0 + 1000, actor: "counter" },
      ),
    ).state;

    // Advance nextPaymentCode through 002..999 and wrap back to 001 while paying each.
    for (let i = 2; i <= 999; i += 1) {
      const ord = unwrap(
        createOrder(
          state,
          {
            actionId: `wrap-${i}`,
            deviceId: `dev-${i % 10}`,
            items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
          },
          { now: t0 + i * 1000, actor: "customer" },
        ),
      );
      state = unwrap(
        payOrder(
          ord.state,
          { actionId: `wrap-pay-${i}`, orderId: ord.result.order.id },
          { now: t0 + i * 1000 + 5, actor: "counter" },
        ),
      ).state;
    }

    // Now nextPaymentCode wrapped back to 001; create an unpaid order that gets 001.
    const reusingOrder = unwrap(
      createOrder(
        state,
        {
          actionId: "reuse-001",
          deviceId: "dev-reuser",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 1_100_000, actor: "customer" },
      ),
    );
    state = reusingOrder.state;
    assert.equal(reusingOrder.result.order.paymentCode, "001");

    // Undoing payment of `first` cannot keep 001 because reusingOrder is waiting_payment with 001.
    const undone = unwrap(
      undoOrder(
        state,
        { actionId: "undo-col-1", orderId: first.result.order.id },
        { now: t0 + 1_101_000, actor: "counter" },
      ),
    );
    assert.equal(undone.result.order.status, "waiting_payment");
    assert.equal(undone.result.order.paymentCode, "002");
  });
});

describe("idempotency (Rule 2)", () => {
  it("deduplicates identical retries and rejects conflicting payloads with the same actionId", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);

    const payload = {
      actionId: "idem-ord-1",
      deviceId: "dev-1",
      items: [{ menuItemId: teaId, qty: 2, expectedUnitPrice: 35 }],
    };

    const first = unwrap(createOrder(initState, payload, { now: t0, actor: "customer" }));
    assert.equal(first.deduplicated, false);

    // Repeat identical request -> returns original order, no state mutation, no extra audit event.
    const replay = unwrap(
      createOrder(first.state, payload, { now: t0 + 5000, actor: "customer" }),
    );
    assert.equal(replay.deduplicated, true);
    assert.equal(replay.result.order.id, first.result.order.id);
    assert.equal(replay.events.length, 0);
    assert.equal(Object.keys(replay.state.orders).length, 1);

    // Different payload with same actionId -> conflict.
    const conflict = unwrapError(
      createOrder(
        first.state,
        {
          actionId: "idem-ord-1",
          deviceId: "dev-1",
          items: [{ menuItemId: teaId, qty: 3, expectedUnitPrice: 35 }],
        },
        { now: t0 + 6000, actor: "customer" },
      ),
    );
    assert.equal(conflict.code, API_ERROR_CODES.ACTION_ID_CONFLICT);

    // Different actionType with same actionId -> conflict.
    const crossActionConflict = unwrapError(
      payOrder(
        first.state,
        { actionId: "idem-ord-1", orderId: first.result.order.id },
        { now: t0 + 7000, actor: "counter" },
      ),
    );
    assert.equal(crossActionConflict.code, API_ERROR_CODES.ACTION_ID_CONFLICT);

    // Empty actionId -> rejected.
    const invalidId = unwrapError(
      createOrder(
        first.state,
        { ...payload, actionId: "   " },
        { now: t0 + 8000, actor: "customer" },
      ),
    );
    assert.equal(invalidId.code, API_ERROR_CODES.INVALID_ACTION_ID);

    // canonicalizePayload sorts keys deterministically.
    assert.equal(
      canonicalizePayload({ b: 2, a: { d: 4, c: 3 } }),
      canonicalizePayload({ a: { c: 3, d: 4 }, b: 2 }),
    );
  });
});

describe("order validation, options, notes, and price snapshot immutability (Rules 4-8, item 10)", () => {
  it("enforces quantity bounds 1..20 per line and per menuItemId across split lines", () => {
    const t0 = 1_700_000_000_000;
    const { state, chickenId, teaId } = buildSampleMenu(t0);

    // Empty order rejected.
    const empty = unwrapError(
      createOrder(
        state,
        { actionId: "q-empty", deviceId: "dev-1", items: [] },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(empty.code, API_ERROR_CODES.EMPTY_ORDER);

    // Invalid quantities: 0, -1, 1.5, 21.
    for (const badQty of [0, -1, 1.5, 21]) {
      const res = unwrapError(
        createOrder(
          state,
          {
            actionId: `q-bad-${badQty}`,
            deviceId: "dev-1",
            items: [{ menuItemId: teaId, qty: badQty, expectedUnitPrice: 35 }],
          },
          { now: t0, actor: "customer" },
        ),
      );
      assert.equal(res.code, API_ERROR_CODES.INVALID_QUANTITY);
    }

    // Boundary qty 1 and 20 succeed.
    const minOk = unwrap(
      createOrder(
        state,
        {
          actionId: "q-min",
          deviceId: "dev-1",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(minOk.result.order.total, 35);

    const maxOk = unwrap(
      createOrder(
        minOk.state,
        {
          actionId: "q-max",
          deviceId: "dev-2",
          items: [{ menuItemId: teaId, qty: 20, expectedUnitPrice: 35 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(maxOk.result.order.total, 700);

    // Split lines for same menuItemId with different options: 12 + 9 = 21 -> rejected.
    const splitExceed = unwrapError(
      createOrder(
        state,
        {
          actionId: "q-split-over",
          deviceId: "dev-3",
          items: [
            {
              menuItemId: chickenId,
              qty: 12,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["mild"] }],
            },
            {
              menuItemId: chickenId,
              qty: 9,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["hot"] }],
            },
          ],
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(splitExceed.code, API_ERROR_CODES.INVALID_QUANTITY);

    // Split lines 11 + 9 = 20 -> allowed.
    const splitOk = unwrap(
      createOrder(
        state,
        {
          actionId: "q-split-ok",
          deviceId: "dev-3",
          items: [
            {
              menuItemId: chickenId,
              qty: 11,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["mild"] }],
              note: "不切",
            },
            {
              menuItemId: chickenId,
              qty: 9,
              expectedUnitPrice: 95,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["hot"] },
                { groupId: "addon", choiceIds: ["cheese"] },
              ],
              note: "加辣加起司",
            },
          ],
        },
        { now: t0, actor: "customer" },
      ),
    );
    // 11*80 + 9*95 = 880 + 855 = 1735.
    assert.equal(splitOk.result.order.total, 1735);
    assert.equal(splitOk.result.order.items.length, 2);
  });

  it("validates optionGroups, required options, single vs multi choice, and note lengths", () => {
    const t0 = 1_700_000_000_000;
    const { state, chickenId, teaId } = buildSampleMenu(t0);

    // Missing required single-choice option group.
    const missingRequired = unwrapError(
      createOrder(
        state,
        {
          actionId: "opt-miss",
          deviceId: "dev-1",
          items: [{ menuItemId: chickenId, qty: 1, expectedUnitPrice: 80 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(missingRequired.code, API_ERROR_CODES.REQUIRED_OPTION_MISSING);

    // Selecting two choices in a single-choice group rejected.
    const multiInSingle = unwrapError(
      createOrder(
        state,
        {
          actionId: "opt-single-2",
          deviceId: "dev-1",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["mild", "hot"] }],
            },
          ],
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(multiInSingle.code, API_ERROR_CODES.INVALID_OPTION_SELECTION);

    // Multi-choice group with 2 choices sums both priceDeltas: 80 + 15 + 10 = 105.
    const multiOk = unwrap(
      createOrder(
        state,
        {
          actionId: "opt-multi-ok",
          deviceId: "dev-1",
          items: [
            {
              menuItemId: chickenId,
              qty: 2,
              expectedUnitPrice: 105,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["mild"] },
                { groupId: "addon", choiceIds: ["cheese", "egg"] },
              ],
            },
          ],
          note: `  ${"a".repeat(100)}  `,
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(multiOk.result.order.total, 210);
    assert.equal(multiOk.result.order.note.length, 100);

    // Order note > 100 chars after trim rejected.
    const longOrderNote = unwrapError(
      createOrder(
        state,
        {
          actionId: "note-long-ord",
          deviceId: "dev-1",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
          note: "a".repeat(101),
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(longOrderNote.code, API_ERROR_CODES.INVALID_NOTE);

    // Item note > 100 chars rejected.
    const longItemNote = unwrapError(
      createOrder(
        state,
        {
          actionId: "note-long-item",
          deviceId: "dev-1",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35, note: "字".repeat(101) }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    assert.equal(longItemNote.code, API_ERROR_CODES.INVALID_NOTE);
  });

  it("rejects paused items, enforces max 3 unpaid orders per device, returns fresh prices on mismatch, and preserves price/option snapshots", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId, teaId, friesId } = buildSampleMenu(t0);

    // Pause fries -> hidden from public menu and rejected on order.
    let state = unwrap(
      updateMenuItem(
        initState,
        { actionId: "pause-fries", itemId: friesId, paused: true },
        { now: t0 + 1000, actor: "counter" },
      ),
    ).state;

    assert.equal(getPublicMenu(state).some((item) => item.id === friesId), false);
    assert.equal(getCounterMenu(state).some((item) => item.id === friesId && item.paused), true);

    const pausedOrder = unwrapError(
      createOrder(
        state,
        {
          actionId: "ord-paused",
          deviceId: "dev-1",
          items: [{ menuItemId: friesId, qty: 1, expectedUnitPrice: 50 }],
        },
        { now: t0 + 2000, actor: "customer" },
      ),
    );
    assert.equal(pausedOrder.code, API_ERROR_CODES.ITEM_PAUSED);

    // Max 3 unpaid orders per device.
    const unpaidIds: string[] = [];
    for (let i = 1; i <= 3; i += 1) {
      const res = unwrap(
        createOrder(
          state,
          {
            actionId: `unpaid-${i}`,
            deviceId: "dev-limit",
            items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
          },
          { now: t0 + 3000 + i * 100, actor: "customer" },
        ),
      );
      state = res.state;
      unpaidIds.push(res.result.order.id);
    }

    const fourthUnpaid = unwrapError(
      createOrder(
        state,
        {
          actionId: "unpaid-4",
          deviceId: "dev-limit",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 4000, actor: "customer" },
      ),
    );
    assert.equal(fourthUnpaid.code, API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED);

    // Different device can still order.
    const otherDevice = unwrap(
      createOrder(
        state,
        {
          actionId: "other-dev-ord",
          deviceId: "dev-other",
          items: [
            {
              menuItemId: chickenId,
              qty: 2,
              expectedUnitPrice: 95,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["mild"] },
                { groupId: "addon", choiceIds: ["cheese"] },
              ],
            },
          ],
        },
        { now: t0 + 5000, actor: "customer" },
      ),
    );
    state = otherDevice.state;
    const chickenOrderId = otherDevice.result.order.id;

    // Paying one of dev-limit's orders allows dev-limit to place another order.
    state = unwrap(
      payOrder(
        state,
        { actionId: "pay-limit-1", orderId: unpaidIds[0] ?? "" },
        { now: t0 + 5500, actor: "counter" },
      ),
    ).state;
    const fourthAfterPay = unwrap(
      createOrder(
        state,
        {
          actionId: "unpaid-4-after-pay",
          deviceId: "dev-limit",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 5600, actor: "customer" },
      ),
    );
    state = fourthAfterPay.state;

    // Update chicken price 80 -> 100 and cheese delta 15 -> 25 and choice label.
    state = unwrap(
      updateMenuItem(
        state,
        {
          actionId: "reprice-chicken",
          itemId: chickenId,
          price: 100,
          optionGroups: [
            {
              id: "spice",
              title: "辣度調整",
              selectionType: "single",
              required: true,
              choices: [{ id: "mild", label: "小辣", priceDelta: 0 }],
            },
            {
              id: "addon",
              title: "加料",
              selectionType: "multi",
              required: false,
              choices: [{ id: "cheese", label: "雙倍起司", priceDelta: 25 }],
            },
          ],
        },
        { now: t0 + 6000, actor: "counter" },
      ),
    ).state;

    // Existing submitted order keeps original snapshot (95 unitPrice, 190 total, old labels).
    const snapshotOrder = state.orders[chickenOrderId];
    assert.ok(snapshotOrder);
    assert.equal(snapshotOrder.total, 190);
    assert.equal(snapshotOrder.items[0]?.unitPrice, 95);
    assert.equal(snapshotOrder.items[0]?.selectedOptions[0]?.groupTitle, "辣度");
    assert.equal(snapshotOrder.items[0]?.selectedOptions[0]?.choices[0]?.label, "微辣");
    assert.equal(snapshotOrder.items[0]?.selectedOptions[1]?.choices[0]?.priceDelta, 15);

    // Submitting with stale price returns PRICE_MISMATCH with fresh server prices and menu.
    const staleSubmit = unwrapError(
      createOrder(
        state,
        {
          actionId: "stale-price",
          deviceId: "dev-other",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 95,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["mild"] },
                { groupId: "addon", choiceIds: ["cheese"] },
              ],
            },
          ],
        },
        { now: t0 + 7000, actor: "customer" },
      ),
    );
    assert.equal(staleSubmit.code, API_ERROR_CODES.PRICE_MISMATCH);
    const changes = staleSubmit.details?.["priceChanges"] as
      | Array<{ submittedPrice: number; currentPrice: number }>
      | undefined;
    assert.equal(changes?.[0]?.submittedPrice, 95);
    assert.equal(changes?.[0]?.currentPrice, 125);
    const freshMenu = staleSubmit.details?.["menu"] as Array<{ id: string; price: number }> | undefined;
    assert.equal(freshMenu?.find((m) => m.id === chickenId)?.price, 100);
  });
});

describe("payment code wrap-around, pickup code sequence, and kitchen snapshot at payment (Rule 5)", () => {
  it("wraps payment codes from 999 back to 001 while skipping active unpaid codes", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);
    let state = initState;

    // Keep 001 and 002 unpaid; pay 003..999 so next wraps to 001.
    for (let i = 1; i <= 999; i += 1) {
      const created = unwrap(
        createOrder(
          state,
          {
            actionId: `seq-${i}`,
            deviceId: `dev-${Math.floor(i / 2)}`,
            items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
          },
          { now: t0 + i * 1000, actor: "customer" },
        ),
      );
      state = created.state;
      assert.equal(created.result.order.paymentCode, String(i).padStart(3, "0"));
      if (i >= 3) {
        state = unwrap(
          payOrder(
            state,
            { actionId: `seq-pay-${i}`, orderId: created.result.order.id },
            { now: t0 + i * 1000 + 5, actor: "counter" },
          ),
        ).state;
      }
    }

    // Order #1000 must skip active unpaid 001 and 002 and receive 003.
    const wrapped = unwrap(
      createOrder(
        state,
        {
          actionId: "seq-1000",
          deviceId: "dev-fresh",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 1_100_000, actor: "customer" },
      ),
    );
    assert.equal(wrapped.result.order.paymentCode, "003");
  });

  it("snapshots item kitchen at payment time so later kitchen changes do not affect paid orders", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId } = buildSampleMenu(t0);
    let state = initState;

    const ord1 = unwrap(
      createOrder(
        state,
        {
          actionId: "ks-1",
          deviceId: "dev-1",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["mild"] }],
            },
          ],
        },
        { now: t0 + 1000, actor: "customer" },
      ),
    );
    state = ord1.state;

    // Pay ord1 while chicken is in kitchen A.
    state = unwrap(
      payOrder(
        state,
        { actionId: "ks-pay-1", orderId: ord1.result.order.id },
        { now: t0 + 2000, actor: "counter" },
      ),
    ).state;

    // Create ord2 (unpaid) before switching chicken to kitchen B.
    const ord2 = unwrap(
      createOrder(
        state,
        {
          actionId: "ks-2",
          deviceId: "dev-2",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["mild"] }],
            },
          ],
        },
        { now: t0 + 3000, actor: "customer" },
      ),
    );
    state = ord2.state;

    // Switch chicken from kitchen A to kitchen B and pause it.
    state = unwrap(
      updateMenuItem(
        state,
        { actionId: "ks-switch", itemId: chickenId, kitchen: "B", paused: true },
        { now: t0 + 4000, actor: "counter" },
      ),
    ).state;

    // Paid ord1 stays in kitchen A.
    assert.equal(getKitchenOrders(state, "A").length, 1);
    assert.equal(getKitchenOrders(state, "B").length, 0);

    // Paying ord2 while its item is paused is refused, and no kitchen gets it.
    const refused = payOrder(
      state,
      { actionId: "ks-pay-2", orderId: ord2.result.order.id },
      { now: t0 + 5000, actor: "counter" },
    );
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.equal(refused.error.code, API_ERROR_CODES.ITEM_PAUSED);
    assert.equal(getKitchenOrders(state, "A").length, 1);
    assert.equal(getKitchenOrders(state, "B").length, 0);

    // Once the item is back on sale, paying ord2 routes it to kitchen B.
    state = unwrap(
      updateMenuItem(
        state,
        { actionId: "ks-unpause", itemId: chickenId, paused: false },
        { now: t0 + 6000, actor: "counter" },
      ),
    ).state;
    state = unwrap(
      payOrder(
        state,
        { actionId: "ks-pay-2b", orderId: ord2.result.order.id },
        { now: t0 + 7000, actor: "counter" },
      ),
    ).state;
    assert.equal(getKitchenOrders(state, "A").length, 1);
    assert.equal(getKitchenOrders(state, "B").length, 1);
  });
});

describe("counter sorting, search, customer view, and admin menu/orders (Rules 4, 5, 9, 20)", () => {
  it("sinks unpaid orders older than 15 minutes to the bottom while keeping FIFO within each group", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);
    let state = initState;

    const o1 = unwrap(
      createOrder(
        state,
        {
          actionId: "s-1",
          deviceId: "d1",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    state = o1.state;

    const o2 = unwrap(
      createOrder(
        state,
        {
          actionId: "s-2",
          deviceId: "d2",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 10_000, actor: "customer" },
      ),
    );
    state = o2.state;

    const o3 = unwrap(
      createOrder(
        state,
        {
          actionId: "s-3",
          deviceId: "d3",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0 + 16 * 60 * 1000, actor: "customer" },
      ),
    );
    state = o3.state;

    // At now = t0 + 16 min + 5s: o1 (16m5s -> sunk), o2 (15m55s -> sunk), o3 (5s -> active).
    const view1 = getCounterOrders(state, t0 + 16 * 60 * 1000 + 5000);
    assert.deepEqual(
      view1.waitingPayment.map((o) => o.paymentCode),
      ["003", "001", "002"],
    );
    assert.deepEqual(
      view1.waitingPayment.map((o) => o.isSunk),
      [false, true, true],
    );

    // Exact 15:00 boundary (900,000 ms) is NOT sunk (> 15 min sinks).
    const exactBoundary = getCounterOrders(state, t0 + UNPAID_SINK_MS);
    assert.equal(exactBoundary.waitingPayment.find((o) => o.paymentCode === "001")?.isSunk, false);
    const overBoundary = getCounterOrders(state, t0 + UNPAID_SINK_MS + 1);
    assert.equal(overBoundary.waitingPayment.find((o) => o.paymentCode === "001")?.isSunk, true);
  });

  it("classifies 3-digit payment code, 4-digit pickup code, and rejects non-digits in counter search", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);
    let state = initState;

    const ord = unwrap(
      createOrder(
        state,
        {
          actionId: "sr-1",
          deviceId: "d1",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    state = unwrap(
      payOrder(
        ord.state,
        { actionId: "sr-pay", orderId: ord.result.order.id },
        { now: t0 + 1000, actor: "counter" },
      ),
    ).state;

    assert.equal(parseCounterSearchQuery("001").kind, "payment_code");
    assert.equal(parseCounterSearchQuery("1000").kind, "pickup_code");
    assert.equal(parseCounterSearchQuery("12345").kind, "pickup_code");
    for (const bad of ["", "12", "1234567890", "abc", "01a", "1000 "]) {
      if (bad === "1000 ") {
        assert.equal(parseCounterSearchQuery(bad).kind, "pickup_code");
      } else {
        assert.equal(parseCounterSearchQuery(bad).kind, "invalid");
      }
    }

    const byPayment = searchCounterOrders(state, "001", t0 + 2000);
    assert.equal(byPayment.kind, "payment_code");
    assert.equal(byPayment.matches.length, 1);
    assert.equal(byPayment.matches[0]?.id, ord.result.order.id);

    const byPickup = searchCounterOrders(state, "1000", t0 + 2000);
    assert.equal(byPickup.kind, "pickup_code");
    assert.equal(byPickup.matches.length, 1);
    assert.equal(byPickup.matches[0]?.id, ord.result.order.id);

    const invalidSearch = searchCounterOrders(state, "abc", t0 + 2000);
    assert.equal(invalidSearch.kind, "invalid");
    assert.equal(invalidSearch.matches.length, 0);
  });

  it("hides paymentCode from customer view once paid and isolates devices", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, teaId } = buildSampleMenu(t0);
    let state = initState;

    const ordA = unwrap(
      createOrder(
        state,
        {
          actionId: "cust-a",
          deviceId: "dev-a",
          items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 35 }],
        },
        { now: t0, actor: "customer" },
      ),
    );
    state = ordA.state;

    const ordB = unwrap(
      createOrder(
        state,
        {
          actionId: "cust-b",
          deviceId: "dev-b",
          items: [{ menuItemId: teaId, qty: 2, expectedUnitPrice: 35 }],
        },
        { now: t0 + 100, actor: "customer" },
      ),
    );
    state = ordB.state;

    // Before payment: dev-a sees only ordA with paymentCode 001.
    const beforePay = getCustomerOrders(state, "dev-a");
    assert.equal(beforePay.length, 1);
    assert.equal(beforePay[0]?.paymentCode, "001");
    assert.equal(beforePay[0]?.pickupCode, null);

    // After payment: dev-a sees paymentCode null and pickupCode 1000.
    state = unwrap(
      payOrder(
        state,
        { actionId: "cust-pay-a", orderId: ordA.result.order.id },
        { now: t0 + 200, actor: "counter" },
      ),
    ).state;
    const afterPay = getCustomerOrders(state, "dev-a");
    assert.equal(afterPay[0]?.paymentCode, null);
    assert.equal(afterPay[0]?.pickupCode, "1000");

    // dev-b only sees ordB.
    const listB = getCustomerOrders(state, "dev-b");
    assert.equal(listB.length, 1);
    assert.equal(listB[0]?.id, ordB.result.order.id);
  });
});

describe("financial report math and CSV formula-injection safety (Rules 17, 18, 19)", () => {
  it("computes hand-calculated report totals, unset costs, cash variance, and excludes unpaid orders", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId, teaId, friesId } = buildSampleMenu(t0);
    let state = initState;

    // Set costs: chicken=35, fries=20, tea=unset (null).
    state = unwrap(
      updateMenuItemCost(
        state,
        { actionId: "cost-1", itemId: chickenId, cost: 35 },
        { now: t0 + 3000, actor: "admin" },
      ),
    ).state;
    state = unwrap(
      updateMenuItemCost(
        state,
        { actionId: "cost-2", itemId: friesId, cost: 20 },
        { now: t0 + 3100, actor: "admin" },
      ),
    ).state;
    state = unwrap(
      setOpeningCash(
        state,
        { actionId: "open-cash", amount: 2000 },
        { now: t0 + 3200, actor: "admin" },
      ),
    ).state;

    // Order 1 (paid): 2x chicken (80 + 10 egg = 90 each -> 180) + 1x tea (35) = 215.
    const o1 = unwrap(
      createOrder(
        state,
        {
          actionId: "rep-o1",
          deviceId: "d1",
          items: [
            {
              menuItemId: chickenId,
              qty: 2,
              expectedUnitPrice: 90,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["mild"] },
                { groupId: "addon", choiceIds: ["egg"] },
              ],
            },
            { menuItemId: teaId, qty: 1, expectedUnitPrice: 35 },
          ],
          note: "不要餐具",
        },
        { now: t0 + 4000, actor: "customer" },
      ),
    );
    state = unwrap(
      payOrder(
        o1.state,
        { actionId: "rep-pay-1", orderId: o1.result.order.id },
        { now: t0 + 4100, actor: "counter" },
      ),
    ).state;

    // Order 2 (paid): 3x fries (50 each -> 150).
    const o2 = unwrap(
      createOrder(
        state,
        {
          actionId: "rep-o2",
          deviceId: "d2",
          items: [{ menuItemId: friesId, qty: 3, expectedUnitPrice: 50 }],
        },
        { now: t0 + 5000, actor: "customer" },
      ),
    );
    state = unwrap(
      payOrder(
        o2.state,
        { actionId: "rep-pay-2", orderId: o2.result.order.id },
        { now: t0 + 5100, actor: "counter" },
      ),
    ).state;

    // Order 3 (unpaid): 5x chicken (400) -> excluded from totals.
    state = unwrap(
      createOrder(
        state,
        {
          actionId: "rep-o3",
          deviceId: "d3",
          items: [
            {
              menuItemId: chickenId,
              qty: 5,
              expectedUnitPrice: 80,
              selectedOptions: [{ groupId: "spice", choiceIds: ["hot"] }],
            },
          ],
        },
        { now: t0 + 6000, actor: "customer" },
      ),
    ).state;

    // Order 4 (paid then undone to waiting_payment): 2x tea (70) -> excluded from totals.
    const o4 = unwrap(
      createOrder(
        state,
        {
          actionId: "rep-o4",
          deviceId: "d4",
          items: [{ menuItemId: teaId, qty: 2, expectedUnitPrice: 35 }],
        },
        { now: t0 + 7000, actor: "customer" },
      ),
    );
    state = unwrap(
      payOrder(
        o4.state,
        { actionId: "rep-pay-4", orderId: o4.result.order.id },
        { now: t0 + 7100, actor: "counter" },
      ),
    ).state;
    state = unwrap(
      undoOrder(
        state,
        { actionId: "rep-undo-4", orderId: o4.result.order.id },
        { now: t0 + 7200, actor: "counter" },
      ),
    ).state;

    // Actual cash = 2355 (expected = 2000 + 215 + 150 = 2365 -> difference = -10).
    state = unwrap(
      setActualCash(
        state,
        { actionId: "act-cash", amount: 2355 },
        { now: t0 + 8000, actor: "admin" },
      ),
    ).state;

    const report = generateAdminReport(state);
    assert.equal(report.openingCash, 2000);
    assert.equal(report.paidOrderCount, 2);
    assert.equal(report.unpaidOrderCount, 2);
    assert.equal(report.paidTotal, 365);
    assert.equal(report.expectedCash, 2365);
    assert.equal(report.actualCash, 2355);
    assert.equal(report.cashDifference, -10);
    assert.equal(report.hasUnsetCosts, true);
    assert.equal(report.totalCost, 130);
    assert.equal(report.totalGrossProfit, 235);

    const chickenRow = report.items.find((i) => i.menuItemId === chickenId);
    assert.deepEqual(chickenRow, {
      menuItemId: chickenId,
      name: "香酥雞排",
      kitchen: "A",
      paused: false,
      soldQty: 2,
      revenue: 180,
      unitCost: 35,
      effectiveUnitCost: 35,
      costUnset: false,
      totalCost: 70,
      grossProfit: 110,
    });

    const teaRow = report.items.find((i) => i.menuItemId === teaId);
    assert.deepEqual(teaRow, {
      menuItemId: teaId,
      name: "冬瓜檸檬",
      kitchen: "B",
      paused: false,
      soldQty: 1,
      revenue: 35,
      unitCost: null,
      effectiveUnitCost: 0,
      costUnset: true,
      totalCost: 0,
      grossProfit: 35,
    });

    const friesRow = report.items.find((i) => i.menuItemId === friesId);
    assert.deepEqual(friesRow, {
      menuItemId: friesId,
      name: "脆薯",
      kitchen: "A",
      paused: false,
      soldQty: 3,
      revenue: 150,
      unitCost: 20,
      effectiveUnitCost: 20,
      costUnset: false,
      totalCost: 60,
      grossProfit: 90,
    });

    // Admin menu exposes cost and costUnset.
    const adminMenu = getAdminMenu(state);
    assert.equal(adminMenu.find((m) => m.id === teaId)?.costUnset, true);
    assert.equal(adminMenu.find((m) => m.id === chickenId)?.cost, 35);
  });

  it("exports CSV with UTF-8 BOM, CRLF, Taipei timestamps, proper quoting, and formula-injection protection", () => {
    // Verify Taipei UTC+8 formatting: 2026-12-05T02:03:04Z -> 2026-12-05 10:03:04.
    const utcMs = Date.UTC(2026, 11, 5, 2, 3, 4);
    assert.equal(formatTaipeiTimestamp(utcMs), "2026-12-05 10:03:04");

    // Verify formula neutralization helper.
    assert.equal(sanitizeCsvCell("=CMD()"), "'=CMD()");
    assert.equal(sanitizeCsvCell("+1+1"), "'+1+1");
    assert.equal(sanitizeCsvCell("-2+3"), "'-2+3");
    assert.equal(sanitizeCsvCell("@SUM(A1)"), "'@SUM(A1)");
    assert.equal(sanitizeCsvCell(" =1"), "' =1");
    assert.equal(sanitizeCsvCell("\t=1"), "'\t=1");
    assert.equal(sanitizeCsvCell("\r=1"), "\"'\r=1\"");
    assert.equal(sanitizeCsvCell('a,"b"'), '"a,""b"""');

    let state = createInitialState();
    const evilItem = unwrap(
      createMenuItem(
        state,
        {
          actionId: "csv-item",
          name: '=HYPERLINK("http://evil.example","點我")',
          price: 45,
          kitchen: "A",
        },
        { now: utcMs, actor: "counter" },
      ),
    );
    state = evilItem.state;

    const ord = unwrap(
      createOrder(
        state,
        {
          actionId: "csv-ord",
          deviceId: "dev-csv",
          items: [
            {
              menuItemId: evilItem.result.item.id,
              qty: 1,
              expectedUnitPrice: 45,
              note: "+1+1,要袋子",
            },
          ],
          note: "@SUM(A1:A10)",
        },
        { now: utcMs, actor: "customer" },
      ),
    );
    state = unwrap(
      payOrder(
        ord.state,
        { actionId: "csv-pay", orderId: ord.result.order.id },
        { now: utcMs + 60_000, actor: "counter" },
      ),
    ).state;

    const csv = generateReportCsv(state);
    assert.equal(csv.startsWith("\uFEFF"), true);
    assert.equal(csv.endsWith("\r\n"), true);
    assert.equal(csv.includes("'=HYPERLINK"), true);
    assert.equal(csv.includes("'@SUM(A1:A10)"), true);
    assert.equal(csv.includes("2026-12-05 10:03:04"), true);
    assert.equal(csv.includes("2026-12-05 10:04:04"), true);
    assert.equal(csv.includes("開店金額,0"), true);
    assert.equal(csv.includes("已收款總額,45"), true);
    assert.equal(csv.includes("應有現金,45"), true);

    // A shortfall the system calculates is a plain number Excel can add up,
    // while typed text keeps its quote.
    const short = unwrap(setActualCash(state, { actionId: "csv-actual", amount: 5 }, { now: utcMs + 120_000, actor: "admin" })).state;
    const shortCsv = generateReportCsv(short);
    assert.equal(shortCsv.includes("現金差額,-40\r\n"), true);
    assert.equal(shortCsv.includes("'-40"), false);
    assert.equal(shortCsv.includes("實點現金,5\r\n"), true);
    assert.equal(shortCsv.includes("'=HYPERLINK"), true);
  });
});

describe("menu categories toggle and validation", () => {
  it("blocks turning categories on when items lack categories, applies atomically when supplied, and enforces category on new/updated items", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId, teaId, friesId } = buildSampleMenu(t0);
    let state = initState;
    assert.equal(state.settings.categoriesEnabled, false);
    assert.equal(MAX_CATEGORY_LENGTH, 30);

    // Turning ON without categories fails with UNCATEGORIZED_ITEMS listing all missing IDs.
    const failOn = unwrapError(
      setCategoriesEnabled(
        state,
        { actionId: "cat-on-fail", categoriesEnabled: true },
        { now: t0 + 3000, actor: "counter" },
      ),
    );
    assert.equal(failOn.code, API_ERROR_CODES.UNCATEGORIZED_ITEMS);
    assert.deepEqual(failOn.details?.["missingItemIds"], [chickenId, teaId, friesId]);

    // Turning ON with partial itemCategories still rejects with the remaining missing ID.
    const partialOn = unwrapError(
      setCategoriesEnabled(
        state,
        {
          actionId: "cat-on-partial",
          categoriesEnabled: true,
          itemCategories: { [chickenId]: "炸物", [teaId]: "飲料" },
        },
        { now: t0 + 3100, actor: "counter" },
      ),
    );
    assert.equal(partialOn.code, API_ERROR_CODES.UNCATEGORIZED_ITEMS);
    assert.deepEqual(partialOn.details?.["missingItemIds"], [friesId]);

    // Supplying categories for all items succeeds atomically.
    const okOn = unwrap(
      setCategoriesEnabled(
        state,
        {
          actionId: "cat-on-ok",
          categoriesEnabled: true,
          itemCategories: { [chickenId]: "炸物", [teaId]: "飲料", [friesId]: "炸物" },
        },
        { now: t0 + 3200, actor: "counter" },
      ),
    );
    state = okOn.state;
    assert.equal(state.settings.categoriesEnabled, true);
    assert.deepEqual(getMenuCategories(getPublicMenu(state)), ["炸物", "飲料"]);

    // Creating or updating an item without a category while enabled fails with CATEGORY_REQUIRED.
    const missingCatCreate = unwrapError(
      createMenuItem(
        state,
        { actionId: "cat-create-miss", name: "玉米濃湯", price: 40, kitchen: "B" },
        { now: t0 + 3300, actor: "counter" },
      ),
    );
    assert.equal(missingCatCreate.code, API_ERROR_CODES.CATEGORY_REQUIRED);

    const clearCatUpdate = unwrapError(
      updateMenuItem(
        state,
        { actionId: "cat-update-clear", itemId: teaId, category: "  " },
        { now: t0 + 3400, actor: "counter" },
      ),
    );
    assert.equal(clearCatUpdate.code, API_ERROR_CODES.CATEGORY_REQUIRED);

    // Category > 30 chars rejected.
    const tooLongCat = unwrapError(
      createMenuItem(
        state,
        {
          actionId: "cat-too-long",
          name: "玉米濃湯",
          price: 40,
          kitchen: "B",
          category: "字".repeat(31),
        },
        { now: t0 + 3500, actor: "counter" },
      ),
    );
    assert.equal(tooLongCat.code, API_ERROR_CODES.INVALID_CATEGORY);
  });
});

describe("counter direct walk-in orders", () => {
  it("creates paid making order with null paymentCode, immediate pickupCode, revenue counting, and undo paymentCode allocation", () => {
    const t0 = 1_700_000_000_000;
    const { state: initState, chickenId, teaId } = buildSampleMenu(t0);
    let state = initState;

    const direct = unwrap(
      createDirectOrder(
        state,
        {
          actionId: "dir-1",
          items: [
            {
              menuItemId: chickenId,
              qty: 1,
              expectedUnitPrice: 95,
              selectedOptions: [
                { groupId: "spice", choiceIds: ["mild"] },
                { groupId: "addon", choiceIds: ["cheese"] },
              ],
              note: "現場等",
            },
            { menuItemId: teaId, qty: 1, expectedUnitPrice: 35 },
          ],
          note: "櫃檯代客點餐",
        },
        { now: t0 + 5000, actor: "counter" },
      ),
    );
    state = direct.state;
    const order = direct.result.order;

    assert.equal(order.status, "making");
    assert.equal(order.paymentCode, null);
    assert.equal(order.pickupCode, "1000");
    assert.equal(order.paidAt, t0 + 5000);
    assert.equal(order.total, 130);
    assert.equal(order.kitchenStatus.A.required, true);
    assert.equal(order.kitchenStatus.B.required, true);
    assert.equal(direct.events[0]?.details["origin"], "counter_direct");

    // Not restricted by 3-unpaid limit and immediately counts in paidTotal & expectedCash.
    const report = generateAdminReport(state);
    assert.equal(report.paidOrderCount, 1);
    assert.equal(report.paidTotal, 130);
    assert.equal(report.expectedCash, 130);

    // CSV outputs empty string for null paymentCode.
    const csv = generateReportCsv(state);
    assert.equal(csv.includes(",1000,"), true);

    // Undoing from making -> waiting_payment allocates a fresh 3-digit paymentCode and voids pickupCode.
    const undone = unwrap(
      undoOrder(
        state,
        { actionId: "dir-undo", orderId: order.id },
        { now: t0 + 6000, actor: "counter" },
      ),
    );
    assert.equal(undone.result.toStatus, "waiting_payment");
    assert.equal(undone.result.voidedPickupCode, "1000");
    assert.equal(undone.result.order.paymentCode, "001");
    assert.equal(undone.result.order.pickupCode, null);
  });
});

describe("prototype-pollution and reserved-key safety", () => {
  it("handles reserved property names in IDs without throwing", () => {
    const t0 = 1_700_000_000_000;
    const state = createInitialState();

    for (const key of ["__proto__", "constructor", "prototype"]) {
      const ordErr = unwrapError(
        createOrder(
          state,
          {
            actionId: `proto-${key}`,
            deviceId: "dev-1",
            items: [{ menuItemId: key, qty: 1, expectedUnitPrice: 10 }],
          },
          { now: t0, actor: "customer" },
        ),
      );
      assert.equal(ordErr.code, API_ERROR_CODES.ITEM_NOT_FOUND);

      const payErr = unwrapError(
        payOrder(
          state,
          { actionId: `proto-pay-${key}`, orderId: key },
          { now: t0, actor: "counter" },
        ),
      );
      assert.equal(payErr.code, API_ERROR_CODES.ORDER_NOT_FOUND);

      const actionIdErr = unwrapError(
        payOrder(
          state,
          { actionId: key, orderId: "ord_000001" },
          { now: t0, actor: "counter" },
        ),
      );
      assert.equal(actionIdErr.code, API_ERROR_CODES.INVALID_ACTION_ID);
    }

    for (const key of ["toString", "valueOf"]) {
      const ordErr = unwrapError(
        createOrder(
          state,
          {
            actionId: `proto-${key}`,
            deviceId: "dev-1",
            items: [{ menuItemId: key, qty: 1, expectedUnitPrice: 10 }],
          },
          { now: t0, actor: "customer" },
        ),
      );
      assert.equal(ordErr.code, API_ERROR_CODES.ITEM_NOT_FOUND);

      const payErr = unwrapError(
        payOrder(
          state,
          { actionId: key, orderId: key },
          { now: t0, actor: "counter" },
        ),
      );
      assert.equal(payErr.code, API_ERROR_CODES.ORDER_NOT_FOUND);
    }
  });
});
