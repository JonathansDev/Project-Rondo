import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodePathParam,
  isKitchen,
  isStaffRole,
  isWsChannel,
  kitchenForRole,
  parseAdminMenuCostItemId,
  parseCounterMenuItemId,
  parseKitchenCompleteOrderId,
  parseNonNegativeIntParam,
  parseOrderIdAction,
} from "../worker/src/routes/params.ts";

describe("route path parsers", () => {
  it("decodes a path segment, and refuses an empty or badly escaped one", () => {
    assert.equal(decodePathParam("ord_000001"), "ord_000001");
    assert.equal(decodePathParam("%E7%83%A4"), "烤");
    assert.equal(decodePathParam("a%2Fb"), "a/b");
    assert.equal(decodePathParam(""), null);
    assert.equal(decodePathParam("%"), null);
    assert.equal(decodePathParam("%E0%A4%A"), null);
  });

  it("reads a counter order action only from /api/counter/orders/{id}/{action}", () => {
    assert.deepEqual(parseOrderIdAction("/api/counter/orders/ord_1/pay"), { orderId: "ord_1", action: "pay" });
    assert.deepEqual(parseOrderIdAction("/api/counter/orders/ord%201/undo"), { orderId: "ord 1", action: "undo" });
    // The action is not checked here; the counter routes answer unknown actions with 404.
    assert.deepEqual(parseOrderIdAction("/api/counter/orders/ord_1/bogus"), { orderId: "ord_1", action: "bogus" });
    assert.equal(parseOrderIdAction("/api/counter/orders/ord_1"), null);
    assert.equal(parseOrderIdAction("/api/counter/orders/ord_1/pay/extra"), null);
    assert.equal(parseOrderIdAction("/api/counter/orders//pay"), null);
    assert.equal(parseOrderIdAction("/api/counter/orders/%/pay"), null);
    assert.equal(parseOrderIdAction("/api/kitchen/orders/ord_1/pay"), null);
  });

  it("reads a kitchen order ID only from /api/kitchen/orders/{id}/complete", () => {
    assert.equal(parseKitchenCompleteOrderId("/api/kitchen/orders/ord_1/complete"), "ord_1");
    assert.equal(parseKitchenCompleteOrderId("/api/kitchen/orders/a/b/complete"), null);
    assert.equal(parseKitchenCompleteOrderId("/api/kitchen/orders//complete"), null);
    assert.equal(parseKitchenCompleteOrderId("/api/kitchen/orders/%ZZ/complete"), null);
    assert.equal(parseKitchenCompleteOrderId("/api/kitchen/orders/ord_1"), null);
    assert.equal(parseKitchenCompleteOrderId("/api/kitchen/orders/ord_1/complete/"), null);
  });

  it("reads a counter menu item ID only from /api/counter/menu/{id}", () => {
    assert.equal(parseCounterMenuItemId("/api/counter/menu/item_0001"), "item_0001");
    assert.equal(parseCounterMenuItemId("/api/counter/menu/"), null);
    assert.equal(parseCounterMenuItemId("/api/counter/menu/a/b"), null);
    assert.equal(parseCounterMenuItemId("/api/counter/menu"), null);
    assert.equal(parseCounterMenuItemId("/api/admin/menu/item_0001"), null);
  });

  it("reads an admin cost item ID only from /api/admin/menu/{id}/cost", () => {
    assert.equal(parseAdminMenuCostItemId("/api/admin/menu/item_0001/cost"), "item_0001");
    assert.equal(parseAdminMenuCostItemId("/api/admin/menu/a/b/cost"), null);
    assert.equal(parseAdminMenuCostItemId("/api/admin/menu//cost"), null);
    assert.equal(parseAdminMenuCostItemId("/api/admin/menu/item_0001"), null);
  });

  it("reads only plain non-negative whole numbers from query parameters", () => {
    assert.equal(parseNonNegativeIntParam("0"), 0);
    assert.equal(parseNonNegativeIntParam("42"), 42);
    assert.equal(parseNonNegativeIntParam("007"), 7);
    assert.equal(parseNonNegativeIntParam(null), null);
    assert.equal(parseNonNegativeIntParam(""), null);
    assert.equal(parseNonNegativeIntParam("-1"), null);
    assert.equal(parseNonNegativeIntParam("1.5"), null);
    assert.equal(parseNonNegativeIntParam("1e3"), null);
    assert.equal(parseNonNegativeIntParam(" 1"), null);
    assert.equal(parseNonNegativeIntParam("abc"), null);
    assert.equal(parseNonNegativeIntParam("99999999999999999999"), null);
  });
});

describe("role, kitchen and channel guards", () => {
  it("accepts exactly the four staff roles", () => {
    for (const role of ["counter", "kitchen_a", "kitchen_b", "admin"]) {
      assert.equal(isStaffRole(role), true, role);
    }
    for (const value of ["customer", "Counter", "kitchen", "", null, undefined, 1, {}]) {
      assert.equal(isStaffRole(value), false, String(value));
    }
  });

  it("accepts kitchens A and B only, and maps each kitchen role to its kitchen", () => {
    assert.equal(isKitchen("A"), true);
    assert.equal(isKitchen("B"), true);
    for (const value of ["a", "C", "", null, 0]) {
      assert.equal(isKitchen(value), false, String(value));
    }
    assert.equal(kitchenForRole("kitchen_a"), "A");
    assert.equal(kitchenForRole("kitchen_b"), "B");
    assert.equal(kitchenForRole("counter"), null);
    assert.equal(kitchenForRole("admin"), null);
  });

  it("accepts only the known WebSocket channels", () => {
    for (const channel of ["board", "customer", "counter", "kitchen", "admin"]) {
      assert.equal(isWsChannel(channel), true, channel);
    }
    for (const value of ["Board", "staff", "", null]) {
      assert.equal(isWsChannel(value), false, String(value));
    }
  });
});
