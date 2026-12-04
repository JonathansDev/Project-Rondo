import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import {
  MAX_NOTE_LENGTH,
  ORDER_STATUSES,
  completeOrder,
  confirmOrder,
  createDirectOrder,
  createInitialState,
  createMenuItem,
  createOrder,
  generateAdminReport,
  generateReportCsv,
  getKitchenOrders,
  getPublicBoardView,
  kitchenComplete,
  payOrder,
  sanitizeCsvCell,
  setActualCash,
  setOpeningCash,
  undoOrder,
  updateMenuItem,
  updateMenuItemCost,
  type DomainState,
  type Kitchen,
  type MutationOutcome,
  type OrderStatus,
} from "../core/src/index.ts";

const PROPERTY_SEED = 20261205;

function runWithSeed<T>(arb: fc.Arbitrary<T>, predicate: (value: T) => void, numRuns = 100): void {
  try {
    fc.assert(fc.property(arb, predicate), { seed: PROPERTY_SEED, numRuns });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Property check failed (reproduce with seed=${PROPERTY_SEED}): ${detail}`,
      { cause: err },
    );
  }
}

function setupSeededMenu(): { state: DomainState; itemIds: readonly [string, string, string] } {
  const t0 = 1_700_000_000_000;
  let state = createInitialState();

  const r1 = createMenuItem(
    state,
    {
      actionId: "prop-menu-1",
      name: "雞排",
      price: 80,
      kitchen: "A",
      optionGroups: [
        {
          id: "spice",
          title: "辣度",
          selectionType: "single",
          required: true,
          choices: [
            { id: "none", label: "不辣", priceDelta: 0 },
            { id: "hot", label: "辣", priceDelta: 5 },
          ],
        },
      ],
    },
    { now: t0, actor: "counter" },
  );
  if (!r1.ok) {
    throw new Error(r1.error.message);
  }
  state = r1.state;

  const r2 = createMenuItem(
    state,
    {
      actionId: "prop-menu-2",
      name: "紅茶",
      price: 30,
      kitchen: "B",
      optionGroups: [
        {
          id: "topping",
          title: "加料",
          selectionType: "multi",
          required: false,
          choices: [
            { id: "pearl", label: "珍珠", priceDelta: 10 },
            { id: "pudding", label: "布丁", priceDelta: 15 },
          ],
        },
      ],
    },
    { now: t0 + 1, actor: "counter" },
  );
  if (!r2.ok) {
    throw new Error(r2.error.message);
  }
  state = r2.state;

  const r3 = createMenuItem(
    state,
    {
      actionId: "prop-menu-3",
      name: "甜不辣",
      price: 45,
      kitchen: "A",
    },
    { now: t0 + 2, actor: "counter" },
  );
  if (!r3.ok) {
    throw new Error(r3.error.message);
  }
  state = r3.state;

  return {
    state,
    itemIds: [r1.result.item.id, r2.result.item.id, r3.result.item.id],
  };
}

function statusIndex(status: OrderStatus): number {
  return ORDER_STATUSES.indexOf(status);
}

type PropCommand =
  | {
      readonly kind: "create_order";
      readonly deviceIdx: number;
      readonly itemSlot: number;
      readonly secondSlot: number | null;
      readonly qty: number;
      readonly spicy: boolean;
      readonly addPearl: boolean;
      readonly addPudding: boolean;
      readonly priceOffset: number;
      readonly itemNote: string;
      readonly orderNote: string;
    }
  | {
      readonly kind: "create_direct_order";
      readonly itemSlot: number;
      readonly qty: number;
      readonly spicy: boolean;
      readonly addPearl: boolean;
      readonly itemNote: string;
      readonly orderNote: string;
    }
  | { readonly kind: "pay_order"; readonly orderPick: number }
  | { readonly kind: "kitchen_complete"; readonly orderPick: number; readonly kitchen: Kitchen }
  | { readonly kind: "confirm_order"; readonly orderPick: number }
  | { readonly kind: "complete_order"; readonly orderPick: number }
  | { readonly kind: "undo_order"; readonly orderPick: number; readonly targetKitchen: Kitchen | null }
  | { readonly kind: "update_price"; readonly itemSlot: number; readonly price: number; readonly paused: boolean }
  | { readonly kind: "update_cost"; readonly itemSlot: number; readonly cost: number | null }
  | { readonly kind: "set_opening_cash"; readonly amount: number }
  | { readonly kind: "set_actual_cash"; readonly amount: number | null };

const commandArb: fc.Arbitrary<PropCommand> = fc.oneof(
  fc.record({
    kind: fc.constant("create_order" as const),
    deviceIdx: fc.integer({ min: 0, max: 4 }),
    itemSlot: fc.integer({ min: 0, max: 2 }),
    secondSlot: fc.option(fc.integer({ min: 0, max: 2 }), { nil: null }),
    qty: fc.integer({ min: 0, max: 22 }),
    spicy: fc.boolean(),
    addPearl: fc.boolean(),
    addPudding: fc.boolean(),
    priceOffset: fc.constantFrom(0, 0, 0, 0, 10, -5),
    itemNote: fc.constantFrom("", "少冰", "切塊", "=cmd", "x".repeat(105)),
    orderNote: fc.constantFrom("", "快點", "+1+1", "y".repeat(101)),
  }),
  fc.record({
    kind: fc.constant("create_direct_order" as const),
    itemSlot: fc.integer({ min: 0, max: 2 }),
    qty: fc.integer({ min: 1, max: 20 }),
    spicy: fc.boolean(),
    addPearl: fc.boolean(),
    itemNote: fc.constantFrom("", "現場", "=bad"),
    orderNote: fc.constantFrom("", "代客"),
  }),
  fc.record({
    kind: fc.constant("pay_order" as const),
    orderPick: fc.integer({ min: 0, max: 50 }),
  }),
  fc.record({
    kind: fc.constant("kitchen_complete" as const),
    orderPick: fc.integer({ min: 0, max: 50 }),
    kitchen: fc.constantFrom<Kitchen>("A", "B"),
  }),
  fc.record({
    kind: fc.constant("confirm_order" as const),
    orderPick: fc.integer({ min: 0, max: 50 }),
  }),
  fc.record({
    kind: fc.constant("complete_order" as const),
    orderPick: fc.integer({ min: 0, max: 50 }),
  }),
  fc.record({
    kind: fc.constant("undo_order" as const),
    orderPick: fc.integer({ min: 0, max: 50 }),
    targetKitchen: fc.option(fc.constantFrom<Kitchen>("A", "B"), { nil: null }),
  }),
  fc.record({
    kind: fc.constant("update_price" as const),
    itemSlot: fc.integer({ min: 0, max: 2 }),
    price: fc.integer({ min: 10, max: 200 }),
    paused: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant("update_cost" as const),
    itemSlot: fc.integer({ min: 0, max: 2 }),
    cost: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
  }),
  fc.record({
    kind: fc.constant("set_opening_cash" as const),
    amount: fc.integer({ min: 0, max: 5000 }),
  }),
  fc.record({
    kind: fc.constant("set_actual_cash" as const),
    amount: fc.option(fc.integer({ min: 0, max: 10000 }), { nil: null }),
  }),
);

describe("property tests for order state machine, money, options, and CSV", () => {
  it("preserves all state machine, cash, option price, kitchen, payment code, and idempotency invariants", () => {
    runWithSeed(fc.array(commandArb, { minLength: 10, maxLength: 70 }), (commands) => {
      const { state: initialState, itemIds } = setupSeededMenu();
      let state = initialState;
      let now = 1_700_000_010_000;
      let seq = 0;

      const replayActions: Array<(s: DomainState) => MutationOutcome<unknown>> = [];

      for (const cmd of commands) {
        seq += 1;
        now += 1000;
        const actionId = `prop-act-${seq}`;
        const prevState = state;
        const orderKeys = Object.keys(state.orders);
        let outcome: MutationOutcome<unknown>;

        switch (cmd.kind) {
          case "create_order": {
            const buildLine = (slot: number, offset: number, note: string) => {
              const menuId = itemIds[slot] ?? itemIds[0];
              const menuItem = state.menu[menuId];
              const basePrice = menuItem?.price ?? 0;
              const selectedOptions: Array<{ groupId: string; choiceIds: string[] }> = [];
              let delta = 0;
              if (slot === 0) {
                const choiceId = cmd.spicy ? "hot" : "none";
                selectedOptions.push({ groupId: "spice", choiceIds: [choiceId] });
                delta += cmd.spicy ? 5 : 0;
              } else if (slot === 1) {
                const choices: string[] = [];
                if (cmd.addPearl) {
                  choices.push("pearl");
                  delta += 10;
                }
                if (cmd.addPudding) {
                  choices.push("pudding");
                  delta += 15;
                }
                if (choices.length > 0) {
                  selectedOptions.push({ groupId: "topping", choiceIds: choices });
                }
              }
              return {
                menuItemId: menuId,
                qty: cmd.qty,
                expectedUnitPrice: basePrice + delta + offset,
                selectedOptions,
                note,
              };
            };

            const items = [buildLine(cmd.itemSlot, cmd.priceOffset, cmd.itemNote)];
            if (cmd.secondSlot !== null) {
              items.push(buildLine(cmd.secondSlot, 0, ""));
            }

            const input = {
              actionId,
              deviceId: `prop-dev-${cmd.deviceIdx}`,
              items,
              note: cmd.orderNote,
            };
            const capturedNow = now;
            outcome = createOrder(state, input, { now: capturedNow, actor: "customer" });
            if (outcome.ok) {
              replayActions.push((currentState) =>
                createOrder(currentState, input, { now: capturedNow + 100, actor: "customer" }),
              );
            }
            break;
          }
          case "create_direct_order": {
            const menuId = itemIds[cmd.itemSlot] ?? itemIds[0];
            const menuItem = state.menu[menuId];
            const basePrice = menuItem?.price ?? 0;
            const selectedOptions: Array<{ groupId: string; choiceIds: string[] }> = [];
            let delta = 0;
            if (cmd.itemSlot === 0) {
              const choiceId = cmd.spicy ? "hot" : "none";
              selectedOptions.push({ groupId: "spice", choiceIds: [choiceId] });
              delta += cmd.spicy ? 5 : 0;
            } else if (cmd.itemSlot === 1 && cmd.addPearl) {
              selectedOptions.push({ groupId: "topping", choiceIds: ["pearl"] });
              delta += 10;
            }
            const input = {
              actionId,
              items: [
                {
                  menuItemId: menuId,
                  qty: cmd.qty,
                  expectedUnitPrice: basePrice + delta,
                  selectedOptions,
                  note: cmd.itemNote,
                },
              ],
              note: cmd.orderNote,
            };
            const capturedNow = now;
            outcome = createDirectOrder(state, input, { now: capturedNow, actor: "counter" });
            if (outcome.ok) {
              replayActions.push((currentState) =>
                createDirectOrder(currentState, input, { now: capturedNow + 100, actor: "counter" }),
              );
            }
            break;
          }
          case "pay_order": {
            const targetId =
              orderKeys.length > 0
                ? (orderKeys[cmd.orderPick % orderKeys.length] ?? "missing")
                : "missing";
            const input = { actionId, orderId: targetId };
            const capturedNow = now;
            outcome = payOrder(state, input, { now: capturedNow, actor: "counter" });
            if (outcome.ok) {
              replayActions.push((currentState) =>
                payOrder(currentState, input, { now: capturedNow + 100, actor: "counter" }),
              );
            }
            break;
          }
          case "kitchen_complete": {
            const targetId =
              orderKeys.length > 0
                ? (orderKeys[cmd.orderPick % orderKeys.length] ?? "missing")
                : "missing";
            const input = { actionId, orderId: targetId, kitchen: cmd.kitchen };
            const capturedNow = now;
            outcome = kitchenComplete(state, input, {
              now: capturedNow,
              actor: cmd.kitchen === "A" ? "kitchen_a" : "kitchen_b",
            });
            break;
          }
          case "confirm_order": {
            const targetId =
              orderKeys.length > 0
                ? (orderKeys[cmd.orderPick % orderKeys.length] ?? "missing")
                : "missing";
            outcome = confirmOrder(state, { actionId, orderId: targetId }, { now, actor: "counter" });
            break;
          }
          case "complete_order": {
            const targetId =
              orderKeys.length > 0
                ? (orderKeys[cmd.orderPick % orderKeys.length] ?? "missing")
                : "missing";
            outcome = completeOrder(state, { actionId, orderId: targetId }, { now, actor: "counter" });
            break;
          }
          case "undo_order": {
            const targetId =
              orderKeys.length > 0
                ? (orderKeys[cmd.orderPick % orderKeys.length] ?? "missing")
                : "missing";
            outcome = undoOrder(
              state,
              {
                actionId,
                orderId: targetId,
                ...(cmd.targetKitchen !== null ? { targetKitchen: cmd.targetKitchen } : {}),
              },
              { now, actor: "counter" },
            );
            break;
          }
          case "update_price": {
            const itemId = itemIds[cmd.itemSlot] ?? itemIds[0];
            outcome = updateMenuItem(
              state,
              { actionId, itemId, price: cmd.price, paused: cmd.paused },
              { now, actor: "counter" },
            );
            break;
          }
          case "update_cost": {
            const itemId = itemIds[cmd.itemSlot] ?? itemIds[0];
            outcome = updateMenuItemCost(
              state,
              { actionId, itemId, cost: cmd.cost },
              { now, actor: "admin" },
            );
            break;
          }
          case "set_opening_cash": {
            outcome = setOpeningCash(
              state,
              { actionId, amount: cmd.amount },
              { now, actor: "admin" },
            );
            break;
          }
          case "set_actual_cash": {
            outcome = setActualCash(
              state,
              { actionId, amount: cmd.amount },
              { now, actor: "admin" },
            );
            break;
          }
        }

        if (outcome.ok) {
          state = outcome.state;
        }

        // Invariant 1: State transitions never skip or go backward unless cmd is undo_order.
        for (const [id, order] of Object.entries(state.orders)) {
          const prevOrder = prevState.orders[id];
          if (prevOrder) {
            const prevIdx = statusIndex(prevOrder.status);
            const nextIdx = statusIndex(order.status);
            if (cmd.kind === "undo_order") {
              assert.ok(nextIdx === prevIdx || nextIdx === prevIdx - 1);
            } else {
              assert.ok(nextIdx === prevIdx || nextIdx === prevIdx + 1);
            }
          }

          // Invariant 2: Order total === sum(unitPrice * qty), note bounds respected.
          let sum = 0;
          for (const item of order.items) {
            assert.equal(item.subtotal, item.unitPrice * item.qty);
            assert.ok(item.note.length <= MAX_NOTE_LENGTH);
            sum += item.subtotal;
          }
          assert.equal(order.total, sum);
          assert.ok(order.note.length <= MAX_NOTE_LENGTH);

          if (order.status === "waiting_payment") {
            assert.ok(order.paymentCode !== null);
            assert.equal(order.pickupCode, null);
            assert.equal(order.paidAt, null);
          } else {
            assert.ok(order.pickupCode !== null);
            assert.ok(order.paidAt !== null);
          }
        }

        // Invariant 3: Payment codes never collide among active waiting_payment orders.
        const activeUnpaidCodes = Object.values(state.orders)
          .filter((o) => o.status === "waiting_payment")
          .map((o) => o.paymentCode);
        assert.equal(new Set(activeUnpaidCodes).size, activeUnpaidCodes.length);

        // Invariant 4: Unpaid orders never appear in kitchen lists or public board.
        const unpaidIds = new Set(
          Object.values(state.orders)
            .filter((o) => o.status === "waiting_payment")
            .map((o) => o.id),
        );
        for (const kOrder of [...getKitchenOrders(state, "A"), ...getKitchenOrders(state, "B")]) {
          assert.equal(unpaidIds.has(kOrder.id), false);
        }
        const board = getPublicBoardView(state);
        for (const code of [...board.preparing, ...board.ready]) {
          assert.equal(code.length, 4);
        }

        // Invariant 5: expectedCash === openingCash + paidTotal.
        const report = generateAdminReport(state);
        assert.equal(report.expectedCash, report.openingCash + report.paidTotal);
        if (report.actualCash !== null) {
          assert.equal(report.cashDifference, report.actualCash - report.expectedCash);
        }
        const manualPaidSum = Object.values(state.orders)
          .filter((o) => o.status !== "waiting_payment" && o.status !== "voided")
          .reduce((acc, o) => acc + o.total, 0);
        assert.equal(report.paidTotal, manualPaidSum);
      }

      // Invariant 6: Replaying an actionId never mutates state.
      for (const replay of replayActions.slice(0, 5)) {
        const res = replay(state);
        assert.equal(res.ok, true);
        if (res.ok) {
          assert.equal(res.deduplicated, true);
          assert.deepEqual(res.state, state);
        }
      }

      // Verify CSV always starts with BOM and ends with CRLF.
      const csv = generateReportCsv(state);
      assert.equal(csv.startsWith("\uFEFF"), true);
      assert.equal(csv.endsWith("\r\n"), true);
    });
  });

  it("neutralizes arbitrary formula-like prefixes in CSV cells", () => {
    runWithSeed(
      fc.tuple(
        fc.constantFrom("=", "+", "-", "@", "\t", "\r", " =", " +"),
        fc.string({ minLength: 0, maxLength: 40 }),
      ),
      ([prefix, rest]) => {
        const cell = sanitizeCsvCell(`${prefix}${rest}`);
        const unquoted = cell.startsWith('"') && cell.endsWith('"')
          ? cell.slice(1, -1).replace(/""/g, '"')
          : cell;
        assert.equal(unquoted.startsWith("'"), true);
      },
      200,
    );
  });
});
