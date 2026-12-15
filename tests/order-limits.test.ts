// The three limits createOrder checks, and the order it checks them in:
// the per-device unpaid limit, then the per-minute cap, then free payment
// codes. Since 12-15 one pass over the orders feeds all three, so these pin
// that each still fires, and which one answers when several apply.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  MAX_NEW_UNPAID_ORDERS_PER_WINDOW,
  MAX_UNPAID_ORDERS_PER_DEVICE,
  NEW_ORDER_WINDOW_MS,
  PAYMENT_CODE_MAX,
  createInitialState,
  createMenuItem,
  createOrder,
  payOrder,
  type DomainState,
  type MutationOutcome,
} from "../core/src/index.ts";

const T0 = 1_700_000_000_000;

function setup(): { state: DomainState; itemId: string } {
  const r = createMenuItem(createInitialState(), { actionId: "m", name: "烤肉", price: 60, kitchen: "A" }, { now: T0, actor: "admin" });
  assert.ok(r.ok);
  return { state: r.state, itemId: Object.keys(r.state.menu)[0]! };
}

function order(state: DomainState, itemId: string, n: number, deviceId: string, now: number): MutationOutcome<{ order: { id: string; paymentCode: string | null } }> {
  return createOrder(state, { actionId: `o${n}`, deviceId, items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 60 }] }, { now, actor: "counter", recordIdempotencyInState: false, recordAuditInState: false });
}

function code(r: MutationOutcome<unknown>): string | undefined {
  return r.ok ? undefined : r.error.code;
}

/** Fills every payment code with an unpaid order, one device each, spaced so the per-minute cap never fires. */
function fillAllCodes(): { state: DomainState; itemId: string; now: number } {
  let { state, itemId } = setup();
  const gap = Math.ceil(NEW_ORDER_WINDOW_MS / MAX_NEW_UNPAID_ORDERS_PER_WINDOW) + 1;
  let now = T0;
  for (let n = 0; n < PAYMENT_CODE_MAX; n += 1) {
    now += gap;
    const r = order(state, itemId, n, `d${n}`, now);
    assert.ok(r.ok, `order ${n}`);
    state = r.state;
  }
  return { state, itemId, now };
}

describe("createOrder limits", () => {
  it("refuses a new order once every payment code is held by an unpaid order", () => {
    const { state, itemId, now } = fillAllCodes();
    assert.equal(code(order(state, itemId, 5000, "new-device", now + NEW_ORDER_WINDOW_MS)), API_ERROR_CODES.PAYMENT_CODE_EXHAUSTED);
  });

  it("frees a code when its order is paid, and hands out exactly that one", () => {
    const { state, itemId, now } = fillAllCodes();
    const target = Object.values(state.orders).find((o) => o.paymentCode === "500")!;
    const paid = payOrder(state, { actionId: "pay", orderId: target.id }, { now, actor: "counter" });
    assert.ok(paid.ok);
    const r = order(paid.state, itemId, 5000, "new-device", now + NEW_ORDER_WINDOW_MS);
    assert.ok(r.ok);
    assert.equal(r.result.order.paymentCode, "500");
  });

  it("answers with the per-device limit before the per-minute cap", () => {
    let { state, itemId } = setup();
    let n = 0;
    for (; n < MAX_UNPAID_ORDERS_PER_DEVICE; n += 1) {
      const r = order(state, itemId, n, "busy", T0 + n);
      assert.ok(r.ok);
      state = r.state;
    }
    for (; n < MAX_NEW_UNPAID_ORDERS_PER_WINDOW; n += 1) {
      const r = order(state, itemId, n, `d${n}`, T0 + n);
      assert.ok(r.ok);
      state = r.state;
    }
    assert.equal(code(order(state, itemId, n, "other", T0 + n)), API_ERROR_CODES.ORDER_RATE_LIMITED);
    assert.equal(code(order(state, itemId, n, "busy", T0 + n)), API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED);
  });

  it("answers with the per-minute cap before running out of codes", () => {
    const filled = fillAllCodes();
    const { itemId } = filled;
    let s = filled.state;
    // Start once the filling orders have left the one-minute window.
    const now = filled.now + NEW_ORDER_WINDOW_MS;
    let n = 10_000;
    for (let k = 0; k < MAX_NEW_UNPAID_ORDERS_PER_WINDOW; k += 1) {
      const target = Object.values(s.orders).find((o) => o.status === "waiting_payment")!;
      const paid = payOrder(s, { actionId: `pay${k}`, orderId: target.id }, { now, actor: "counter" });
      assert.ok(paid.ok);
      const r = order(paid.state, itemId, n++, `burst${k}`, now + k);
      assert.ok(r.ok, `burst ${k}`);
      s = r.state;
    }
    // Every code is held again and the minute is full: the cap answers first.
    assert.ok(Object.values(s.orders).filter((o) => o.status === "waiting_payment").length === PAYMENT_CODE_MAX);
    const r = order(s, itemId, n, "late", now + MAX_NEW_UNPAID_ORDERS_PER_WINDOW);
    assert.equal(code(r), API_ERROR_CODES.ORDER_RATE_LIMITED);
  });
});
