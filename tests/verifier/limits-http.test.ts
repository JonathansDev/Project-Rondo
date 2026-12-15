// The number pools and time windows of Rules 5, 8 and 9, driven end to end through the
// HTTP API rather than the engine, so the verifier does not lean on the builder's unit
// tests for the places where off-by-one bugs live.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  type CounterOrderMutationResponse,
  type CreateOrderResponse,
  type VoidOverdueOrdersResponse,
} from "../../core/src/index.ts";
import type { TestClient } from "../helpers/harness.ts";
import { addItem, newTeam, orderPath, type ApiError } from "./http-kit.ts";

const MINUTE = 60_000;
const SINK_MS = 15 * MINUTE;

function placer(soda: string) {
  return (client: TestClient, actionId: string, ip?: string) =>
    client.json<CreateOrderResponse & ApiError>(
      "POST",
      API_ROUTES.orders,
      { actionId, items: [{ menuItemId: soda, qty: 1, expectedUnitPrice: 25 }] },
      ip !== undefined ? { headers: { "cf-connecting-ip": ip } } : undefined,
    );
}

describe("verifier: the payment code pool through the API (Rule 5)", () => {
  it("hands out all 999 codes, refuses the 1,000th, reuses a paid one, and wraps after 999 skipping codes still unpaid", async () => {
    const t = await newTeam();
    const soda = await addItem(t.counter, "m-1", { name: "汽水", price: 25, kitchen: "B" });
    const place = placer(soda);

    // 999 unpaid orders, three per phone, sixty a minute, so no other limit gets in the way.
    const byCode = new Map<string, string>();
    let phone = t.env.createClient();
    for (let i = 0; i < 999; i += 1) {
      if (i % 3 === 0) {
        phone = t.env.createClient();
      }
      if (i > 0 && i % 60 === 0) {
        t.env.advanceBy(MINUTE);
      }
      const res = await place(phone, `fill-${i}`);
      assert.equal(res.status, 201, `order ${i + 1} answered ${res.status} ${res.body.error?.code ?? ""}`);
      byCode.set(res.body.order.paymentCode!, res.body.order.id);
    }
    assert.equal(byCode.size, 999, "999 orders hold 999 different codes");
    assert.ok(byCode.has("001") && byCode.has("999"), "the codes run from 001 to 999");

    // Every code is held by an unpaid order: the next customer is turned away, but the counter can still sell.
    t.env.advanceBy(MINUTE);
    const full = await place(t.env.createClient(), "one-too-many");
    assert.equal(full.body.error?.code, API_ERROR_CODES.PAYMENT_CODE_EXHAUSTED);
    const walkIn = await t.counter.json("POST", API_ROUTES.counterDirectOrder, {
      actionId: "walk-in",
      items: [{ menuItemId: soda, qty: 1, expectedUnitPrice: 25 }],
    });
    assert.equal(walkIn.status, 201, "a counter order does not need a payment code");

    // Paying 500 frees that one code; the next customer gets it, because every other code is still held.
    assert.equal((await t.counter.json("POST", orderPath(byCode.get("500")!, "pay"), { actionId: "pay-500" })).status, 200);
    const reuse = await place(t.env.createClient(), "reuse");
    assert.equal(reuse.status, 201);
    assert.equal(reuse.body.order.paymentCode, "500");

    // Clear the overdue ones: everything placed more than 15 minutes ago goes back into the pool.
    t.env.advanceBy(SINK_MS);
    const voided = await t.counter.json<VoidOverdueOrdersResponse>("POST", API_ROUTES.counterVoidOverdue, { actionId: "void" });
    assert.ok(voided.body.voidedCount >= 998, `voided ${voided.body.voidedCount}`);

    // The counter carries on after 500 and does not go back to 001 while 501 is free.
    const after = await place(t.env.createClient(), "after-void");
    assert.equal(after.body.order.paymentCode, "501", "codes keep counting from where they were");
  });

  it("wraps from 999 back to 001, skipping a code an unpaid order still holds", async () => {
    const t = await newTeam();
    const soda = await addItem(t.counter, "m-1", { name: "汽水", price: 25, kitchen: "B" });
    const place = placer(soda);
    // Order 001 stays unpaid all along; every later order is paid straight away, so its code is free again.
    const keep = await place(t.env.createClient(), "keep-001");
    assert.equal(keep.body.order.paymentCode, "001");
    for (let i = 2; i <= 999; i += 1) {
      if (i % 60 === 0) {
        t.env.advanceBy(MINUTE);
      }
      const res = await place(t.env.createClient(), `run-${i}`);
      assert.equal(res.body.order.paymentCode, String(i).padStart(3, "0"));
      const paid = await t.counter.json<CounterOrderMutationResponse>("POST", orderPath(res.body.order.id, "pay"), { actionId: `pay-${i}` });
      assert.equal(paid.status, 200);
    }
    t.env.advanceBy(MINUTE);
    const wrapped = await place(t.env.createClient(), "wrap");
    assert.equal(wrapped.body.order.paymentCode, "002", "after 999 the codes start again at 001, and 001 is still held, so 002");
  });
});

describe("verifier: the order limits use a sliding minute, not a clock minute (Rule 8)", () => {
  it("frees exactly the orders older than a minute, and counter orders never count", async () => {
    const t = await newTeam();
    const soda = await addItem(t.counter, "m-1", { name: "汽水", price: 25, kitchen: "B" });
    const place = placer(soda);
    let n = 0;
    const burst = async (count: number) => {
      const results = [];
      for (let i = 0; i < count; i += 1) {
        n += 1;
        results.push(await place(t.env.createClient(), `slide-${n}`, `192.0.2.${n % 250}`));
      }
      return results;
    };

    // Thirty orders now, thirty more half a minute later: the site is full.
    assert.ok((await burst(30)).every((r) => r.status === 201));
    t.env.advanceBy(30_000);
    assert.ok((await burst(30)).every((r) => r.status === 201));
    const full = await place(t.env.createClient(), "full", "198.51.100.200");
    assert.equal(full.body.error?.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    const retryAfter = Number(full.headers.get("retry-after"));
    assert.ok(retryAfter >= 1 && retryAfter <= 30, `retry-after ${retryAfter} should point at the first batch's minute`);

    // While the site is full, the counter still takes walk-in orders (Rule 8: counter orders do not count).
    const walkIn = await t.counter.json("POST", API_ROUTES.counterDirectOrder, {
      actionId: "walk-in",
      items: [{ menuItemId: soda, qty: 1, expectedUnitPrice: 25 }],
    });
    assert.equal(walkIn.status, 201);

    // One minute after the first batch, exactly its thirty places come free; the second batch still counts.
    t.env.advanceBy(29_999);
    assert.equal((await place(t.env.createClient(), "early", "198.51.100.201")).body.error?.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    t.env.advanceBy(1);
    const reopened = await burst(31);
    assert.equal(reopened.filter((r) => r.status === 201).length, 30, "thirty places come free, not sixty");
    assert.equal(reopened.at(-1)?.body.error?.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
  });
});
