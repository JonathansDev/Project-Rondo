// Who may do what (Rules 15, 17, 17a, 20 and the spec's permission table), tried
// from the attacker's side: every role calls every route it is not allowed to, a
// kitchen reaches for the other kitchen's work, and one phone reaches for another
// phone's order. A refusal must change nothing and show nothing.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  type AdminReportResponse,
  type CreateOrderResponse,
  type KitchenOrdersResponse,
  type MyOrdersResponse,
} from "../../core/src/index.ts";
import { SETUP_SECRETS, adminChangeBody, type TestClient } from "../helpers/harness.ts";
import { addItem, kitchenPath, newTeam, orderPath, type ApiError, type Team } from "./http-kit.ts";

type Role = "none" | "phone" | "kitchen_a" | "kitchen_b" | "counter" | "admin";

interface Route {
  readonly name: string;
  readonly method: "GET" | "POST" | "PUT";
  readonly path: string;
  readonly body?: Record<string, unknown>;
  readonly allowed: readonly Role[];
}

interface World extends Team {
  readonly phone: TestClient;
  readonly meatId: string;
  readonly sodaId: string;
  readonly unpaidId: string;
  readonly cookingId: string;
}

async function world(): Promise<World> {
  const team = await newTeam();
  const meatId = await addItem(team.counter, "m-1", { name: "烤肉串", price: 40, kitchen: "A" });
  const sodaId = await addItem(team.counter, "m-2", { name: "汽水", price: 25, kitchen: "B" });
  const phone = team.env.createClient();
  const unpaid = await phone.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
    actionId: "o-unpaid",
    items: [{ menuItemId: sodaId, qty: 1, expectedUnitPrice: 25 }],
  });
  assert.equal(unpaid.status, 201);
  const cooking = await phone.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
    actionId: "o-cooking",
    items: [
      { menuItemId: meatId, qty: 1, expectedUnitPrice: 40 },
      { menuItemId: sodaId, qty: 1, expectedUnitPrice: 25 },
    ],
  });
  assert.equal(cooking.status, 201);
  const paid = await team.counter.json("POST", orderPath(cooking.body.order.id, "pay"), { actionId: "p-cooking" });
  assert.equal(paid.status, 200);
  return { ...team, phone, meatId, sodaId, unpaidId: unpaid.body.order.id, cookingId: cooking.body.order.id };
}

function routes(w: World): Route[] {
  const counter: Role[] = ["counter"];
  const kitchens: Role[] = ["kitchen_a", "kitchen_b"];
  const admin: Role[] = ["admin"];
  return [
    { name: "counter pay", method: "POST", path: orderPath(w.unpaidId, "pay"), body: { actionId: "x-pay" }, allowed: counter },
    { name: "counter confirm", method: "POST", path: orderPath(w.cookingId, "confirm"), body: { actionId: "x-confirm" }, allowed: counter },
    { name: "counter hand over", method: "POST", path: orderPath(w.cookingId, "complete"), body: { actionId: "x-complete" }, allowed: counter },
    { name: "counter undo", method: "POST", path: orderPath(w.cookingId, "undo"), body: { actionId: "x-undo" }, allowed: counter },
    {
      name: "counter direct order",
      method: "POST",
      path: API_ROUTES.counterDirectOrder,
      body: { actionId: "x-direct", items: [{ menuItemId: w.sodaId, qty: 1, expectedUnitPrice: 25 }] },
      allowed: counter,
    },
    { name: "counter void overdue", method: "POST", path: API_ROUTES.counterVoidOverdue, body: { actionId: "x-void" }, allowed: counter },
    { name: "new menu item", method: "POST", path: API_ROUTES.counterMenu, body: { actionId: "x-menu-new", name: "偷加", price: 1, kitchen: "A" }, allowed: counter },
    { name: "edit menu item", method: "PUT", path: `${API_ROUTES.counterMenu}/${w.sodaId}`, body: { actionId: "x-menu-edit", price: 0 }, allowed: counter },
    { name: "menu categories", method: "PUT", path: API_ROUTES.counterCategories, body: { actionId: "x-cat", categoriesEnabled: true }, allowed: counter },
    { name: "change counter passcode", method: "POST", path: API_ROUTES.counterPasscode, body: { passcode: "99887766" }, allowed: counter },
    { name: "change kitchen passcode", method: "POST", path: API_ROUTES.kitchenPasscode, body: { passcode: "99887766" }, allowed: counter },
    { name: "kitchen finish", method: "POST", path: kitchenPath(w.cookingId), body: { actionId: "x-kitchen" }, allowed: kitchens },
    { name: "set an item's cost", method: "PUT", path: `/api/admin/menu/${w.sodaId}/cost`, body: { actionId: "x-cost", cost: 1 }, allowed: admin },
    { name: "opening cash", method: "PUT", path: API_ROUTES.adminOpeningCash, body: { actionId: "x-open", amount: 500 }, allowed: admin },
    { name: "actual cash", method: "PUT", path: API_ROUTES.adminActualCash, body: { actionId: "x-actual", amount: 500 }, allowed: admin },
    { name: "clear all records", method: "POST", path: API_ROUTES.adminClearRecords, body: { password: SETUP_SECRETS.adminCode }, allowed: admin },
    {
      name: "change admin password",
      method: "POST",
      path: API_ROUTES.adminAuth,
      body: adminChangeBody(SETUP_SECRETS.adminCode, "another-admin-code-1"),
      allowed: admin,
    },
    { name: "counter order lists", method: "GET", path: API_ROUTES.counterOrders, allowed: counter },
    { name: "counter search", method: "GET", path: `${API_ROUTES.counterSearch}?q=001`, allowed: counter },
    { name: "counter menu", method: "GET", path: API_ROUTES.counterMenu, allowed: counter },
    { name: "kitchen queue", method: "GET", path: API_ROUTES.kitchenOrders, allowed: kitchens },
    { name: "admin menu with costs", method: "GET", path: API_ROUTES.adminMenu, allowed: admin },
    { name: "admin report", method: "GET", path: API_ROUTES.adminReport, allowed: admin },
    { name: "admin CSV", method: "GET", path: API_ROUTES.adminReportCsv, allowed: admin },
    { name: "audit log", method: "GET", path: API_ROUTES.adminEvents, allowed: admin },
  ];
}

function clientFor(w: World, role: Role): TestClient {
  switch (role) {
    case "none":
      return w.env.createClient();
    case "phone":
      return w.phone;
    case "kitchen_a":
      return w.kitchens.A;
    case "kitchen_b":
      return w.kitchens.B;
    case "counter":
      return w.counter;
    case "admin":
      return w.admin;
  }
}

async function snapshot(w: World): Promise<string> {
  const report = await w.admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
  const menu = await w.admin.json("GET", API_ROUTES.adminMenu);
  return JSON.stringify({ version: w.env.hub.getVersion(), report: report.body.report, orders: report.body.orders, menu: menu.body });
}

describe("verifier: every role calling every route it is not allowed to (permission table)", () => {
  it("is refused with 401 or 403, changes nothing, and gets no order data back", async () => {
    const w = await world();
    const before = await snapshot(w);
    const roles: Role[] = ["none", "phone", "kitchen_a", "kitchen_b", "counter", "admin"];
    let tried = 0;
    for (const route of routes(w)) {
      for (const role of roles) {
        if (route.allowed.includes(role)) {
          continue;
        }
        tried += 1;
        const res = await clientFor(w, role).json<ApiError & Record<string, unknown>>(route.method, route.path, route.body);
        const expected = role === "none" || role === "phone" ? 401 : 403;
        assert.equal(res.status, expected, `${role} → ${route.name} answered ${res.status} ${res.body.error?.code ?? ""}`);
        const text = JSON.stringify(res.body);
        assert.ok(!text.includes(w.unpaidId) && !text.includes(w.cookingId), `${role} → ${route.name} answer names an order`);
      }
    }
    assert.ok(tried >= 120, `the table should cover well over a hundred refusals, covered ${tried}`);
    assert.equal(await snapshot(w), before, "no refused call may change any order, the menu, the cash or the version");
  });
});

describe("verifier: a kitchen can only finish its own part (Rules 11, 12)", () => {
  it("Meat cannot finish a Soda-only order, cannot finish its part twice, and cannot do the counter's steps", async () => {
    const w = await world();
    const soda = await w.phone.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "o-soda",
      items: [{ menuItemId: w.sodaId, qty: 2, expectedUnitPrice: 25 }],
    });
    assert.equal(soda.status, 201);
    assert.equal((await w.counter.json("POST", orderPath(soda.body.order.id, "pay"), { actionId: "p-soda" })).status, 200);

    // Meat reaches for a Soda-only order.
    const version = w.env.hub.getVersion();
    const wrong = await w.kitchens.A.json<ApiError>("POST", kitchenPath(soda.body.order.id), { actionId: "a-on-soda" });
    assert.ok(wrong.status >= 400 && wrong.status < 500, `Meat finishing a Soda-only order answered ${wrong.status}`);
    assert.equal(w.env.hub.getVersion(), version, "the refused finish changes nothing");
    const sodaQueue = await w.kitchens.B.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.ok(sodaQueue.body.orders.some((o) => o.id === soda.body.order.id), "the order is still on Soda's list");

    // Meat finishes its own part of the mixed order once, then tries again with a new action id.
    assert.equal((await w.kitchens.A.json("POST", kitchenPath(w.cookingId), { actionId: "a-once" })).status, 200);
    const twice = await w.kitchens.A.json<ApiError>("POST", kitchenPath(w.cookingId), { actionId: "a-twice" });
    assert.ok(twice.status >= 400 && twice.status < 500, `a second finish by the same kitchen answered ${twice.status}`);
    const report = await w.admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    const mixed = report.body.orders.find((o) => o.id === w.cookingId);
    assert.equal(mixed?.status, "making", "the mixed order waits for Soda; Meat finishing twice does not move it on");

    // A kitchen session reusing the other kitchen's action id is refused, not answered with the other kitchen's result.
    const reuse = await w.kitchens.B.json<ApiError>("POST", kitchenPath(w.cookingId), { actionId: "a-once" });
    assert.equal(reuse.status, 409, "Soda reusing Meat's action id is a conflict");
    assert.equal(reuse.body.error?.code, API_ERROR_CODES.ACTION_ID_CONFLICT);

    // And a kitchen cannot confirm or hand over at the counter.
    for (const step of ["confirm", "complete", "undo", "pay"]) {
      const res = await w.kitchens.B.json("POST", orderPath(w.cookingId, step), { actionId: `b-${step}` });
      assert.equal(res.status, 403, `Soda calling counter ${step} answered ${res.status}`);
    }
  });
});

describe("verifier: one phone cannot reach another phone's order (Rule 4)", () => {
  it("sees none of it, and resending its action id is refused instead of answered with the other order", async () => {
    const w = await world();
    const other = w.env.createClient();
    const body = { actionId: "o-unpaid", items: [{ menuItemId: w.sodaId, qty: 1, expectedUnitPrice: 25 }] };

    // The second phone sends the very request the first phone sent, as if it had guessed the action id.
    const guess = await other.json<CreateOrderResponse & ApiError>("POST", API_ROUTES.orders, body);
    assert.equal(guess.status, 409, `a guessed action id from another phone answered ${guess.status}`);
    assert.equal(guess.body.error?.code, API_ERROR_CODES.ACTION_ID_CONFLICT);
    assert.ok(!JSON.stringify(guess.body).includes(w.unpaidId), "the answer must not name the first phone's order");

    const mine = await other.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.equal(mine.body.orders.length, 0, "the second phone's list is empty");

    // The board shows pickup codes only: no payment code, no order id, no item.
    const board = await other.json("GET", API_ROUTES.board);
    const text = JSON.stringify(board.body);
    assert.ok(!text.includes(w.unpaidId) && !text.includes(w.cookingId), "the board names no order");
    assert.ok(!/"paymentCode":"\d{3}"/.test(text), "the board shows no payment code");

    // The first phone still sees both of its orders.
    const first = await w.phone.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.deepEqual(first.body.orders.map((o) => o.id).sort(), [w.unpaidId, w.cookingId].sort());
  });
});
