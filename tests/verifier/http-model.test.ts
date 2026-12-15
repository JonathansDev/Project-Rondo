// Drives the real HTTP API (Worker app, order hub and SQLite) with the same random
// action sequences as the engine suite, and checks every answer and, at the end of
// each sequence, every screen a person would open against the reference model.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ROUTES,
  type AdminReportResponse,
  type BoardResponse,
  type CounterMenuMutationResponse,
  type CounterOrderView,
  type CounterOrdersResponse,
  type KitchenOrdersResponse,
  type MyOrdersResponse,
} from "../../core/src/index.ts";
import { assertNoLeakedFields, completeFirstSetup, createTestEnv, loginStaff, type TestClient, type TestEnv } from "../helpers/harness.ts";
import { ReferenceModel, type LineRequest, type MKitchen, type Prediction } from "./reference-model.ts";
import { MENU_FIXTURE, actionsArb, checkAsyncProperty, menuChange, sizeGroups, type Action, type LineSpec } from "./actions.ts";
import { restartHub } from "./http-kit.ts";

interface Http {
  readonly env: TestEnv;
  readonly model: ReferenceModel;
  readonly counter: TestClient;
  readonly kitchens: Record<MKitchen, TestClient>;
  readonly admin: TestClient;
  readonly devices: TestClient[];
  readonly itemIds: string[];
  seq: number;
  /** When set, every answer to a customer, counter or kitchen is scanned for admin-only fields. */
  scan: boolean;
  /** The last request that changed state, kept so it can be resent. */
  last: { readonly client: TestClient; readonly method: string; readonly path: string; readonly body: Record<string, unknown>; readonly status: number } | null;
  readonly log: string[];
}

type Answer = { status: number; body: Record<string, unknown> };

async function newHttp(): Promise<Http> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const model = new ReferenceModel();
  const itemIds: string[] = [];
  for (const [index, fixture] of MENU_FIXTURE.entries()) {
    const res = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: `menu-${index}`,
      name: fixture.name,
      price: fixture.price,
      kitchen: fixture.kitchen,
      ...(fixture.sizes !== null
        ? {
            optionGroups: [
              {
                id: "size",
                title: "份量",
                selectionType: "single",
                required: true,
                choices: fixture.sizes.map((delta, i) => ({ id: `s${i}`, label: `份量${i}`, priceDelta: delta })),
              },
            ],
          }
        : {}),
    });
    assert.equal(res.status, 201, "fixture menu item should be created");
    itemIds.push(res.body.item.id);
    model.addItem(res.body.item.id, fixture.price, fixture.kitchen, fixture.sizes);
  }
  const devices: TestClient[] = [];
  for (let d = 0; d < 5; d += 1) {
    devices.push(env.createClient());
  }
  return {
    env,
    model,
    counter,
    kitchens: { A: await loginStaff(env, "kitchen_a"), B: await loginStaff(env, "kitchen_b") },
    admin: await loginStaff(env, "admin"),
    devices,
    itemIds,
    seq: 0,
    scan: false,
    last: null,
    log: [],
  };
}

function menuIdFor(h: Http, slot: number): string {
  return h.itemIds[slot] ?? "item_missing";
}

function toRequests(h: Http, specs: readonly LineSpec[]): { body: Record<string, unknown>[]; model: LineRequest[] } {
  const body: Record<string, unknown>[] = [];
  const model: LineRequest[] = [];
  for (const spec of specs) {
    const menuId = menuIdFor(h, spec.slot);
    const item = h.model.items.get(menuId);
    const delta = item?.sizeDeltas != null && spec.choice !== null ? (item.sizeDeltas[spec.choice] ?? 0) : 0;
    const expectedUnitPrice = (item === undefined ? 10 : item.price + delta) + spec.priceDrift;
    const sized = item !== undefined && item.sizeDeltas !== null;
    body.push({
      menuItemId: menuId,
      qty: spec.qty,
      expectedUnitPrice,
      ...(spec.choice !== null
        ? { selectedOptions: [{ groupId: "size", choiceIds: [sized && spec.choice < 2 ? `s${spec.choice}` : "nope"] }] }
        : {}),
    });
    model.push({ menuId, qty: spec.qty, expectedUnitPrice, choice: spec.choice });
  }
  return { body, model };
}

function pickOrder(h: Http, pick: number): string {
  const ids = [...h.model.orders.keys()];
  return pick === 40 || ids.length === 0 ? "ord_999999" : ids[pick % ids.length]!;
}

function errorCode(answer: Answer): string {
  return String((answer.body["error"] as { code?: unknown } | undefined)?.code);
}

function compare(h: Http, label: string, predicted: Prediction, answer: Answer): void {
  const trail = h.log.join("\n");
  assert.ok(answer.status < 500, `${label}: server error ${answer.status}\n${trail}`);
  if (predicted.ok) {
    assert.ok(answer.status < 300, `${label}: model accepts it, API answered ${answer.status} ${errorCode(answer)}\n${trail}`);
    assert.equal(answer.body["deduplicated"], false, `${label}: a fresh action id must not be deduplicated`);
  } else {
    assert.ok(answer.status >= 400, `${label}: model refuses it (${[...predicted.codes].join(", ")}), API accepted\n${trail}`);
    assert.ok(
      predicted.codes.has(errorCode(answer)),
      `${label}: API code ${errorCode(answer)} not among the model's reasons ${[...predicted.codes].join(", ")}\n${trail}`,
    );
  }
}

async function send(
  h: Http,
  client: TestClient,
  method: string,
  path: string,
  body: Record<string, unknown>,
  predicted: Prediction,
  label: string,
): Promise<Answer> {
  const answer = await client.json<Record<string, unknown>>(method, path, body);
  compare(h, label, predicted, answer);
  if (h.scan && client !== h.admin) {
    assertNoLeakedFields(answer.body);
  }
  if (answer.status < 300) {
    h.last = { client, method, path, body, status: answer.status };
  }
  return answer;
}

async function apply(h: Http, action: Action): Promise<void> {
  h.log.push(JSON.stringify(action));
  const actionId = `act-${(h.seq += 1)}`;
  const now = h.env.getNow();
  const orderPath = (id: string, step: string) => `/api/counter/orders/${encodeURIComponent(id)}/${step}`;

  switch (action.kind) {
    case "create": {
      const req = toRequests(h, action.lines);
      const predicted = h.model.createOrder(`dev-${action.device}`, req.model, now);
      await send(h, h.devices[action.device]!, "POST", API_ROUTES.orders, { actionId, items: req.body }, predicted, "create");
      return;
    }
    case "direct": {
      const req = toRequests(h, action.lines);
      const predicted = h.model.createDirectOrder(req.model, now);
      await send(h, h.counter, "POST", API_ROUTES.counterDirectOrder, { actionId, items: req.body }, predicted, "direct");
      return;
    }
    case "pay": {
      const id = pickOrder(h, action.pick);
      await send(h, h.counter, "POST", orderPath(id, "pay"), { actionId }, h.model.pay(id, now), "pay");
      return;
    }
    case "kitchen": {
      const id = pickOrder(h, action.pick);
      const path = `/api/kitchen/orders/${encodeURIComponent(id)}/complete`;
      await send(h, h.kitchens[action.kitchen], "POST", path, { actionId }, h.model.kitchenDone(id, action.kitchen, now), "kitchen");
      return;
    }
    case "confirm": {
      const id = pickOrder(h, action.pick);
      await send(h, h.counter, "POST", orderPath(id, "confirm"), { actionId }, h.model.confirm(id, now), "confirm");
      return;
    }
    case "complete": {
      const id = pickOrder(h, action.pick);
      await send(h, h.counter, "POST", orderPath(id, "complete"), { actionId }, h.model.complete(id, now), "complete");
      return;
    }
    case "undo": {
      const id = pickOrder(h, action.pick);
      const body = { actionId, ...(action.target !== null ? { targetKitchen: action.target } : {}) };
      const before = h.model.orders.get(id);
      const doneBefore = before === undefined ? null : { A: before.A.done, B: before.B.done };
      const answer = await h.counter.json<{ order?: CounterOrderView }>("POST", orderPath(id, "undo"), body);
      // Read which kitchen the API undid, only to settle a same-millisecond tie in the model.
      let chosen: MKitchen | null = null;
      const after = answer.body.order?.kitchenStatus;
      if (answer.status < 300 && doneBefore !== null && after !== undefined) {
        chosen = doneBefore.A && !after.A.done ? "A" : doneBefore.B && !after.B.done ? "B" : null;
      }
      compare(h, "undo", h.model.undo(id, action.target ?? undefined, chosen), answer as Answer);
      if (answer.status < 300) {
        h.last = { client: h.counter, method: "POST", path: orderPath(id, "undo"), body, status: answer.status };
      }
      return;
    }
    case "void": {
      const count = h.model.voidOverdue(now);
      const answer = await send(h, h.counter, "POST", API_ROUTES.counterVoidOverdue, { actionId }, { ok: true }, "void");
      assert.equal(answer.body["voidedCount"], count, "voided count");
      return;
    }
    case "menu": {
      const id = menuIdFor(h, action.slot);
      const change = menuChange(action);
      const { sizes, ...rest } = change;
      const body = { actionId, ...rest, ...(sizes !== undefined ? { optionGroups: sizeGroups(sizes) } : {}) };
      const snapshot = { ...h.model.items.get(id)! };
      const predicted = h.model.updateItem(id, change);
      const answer = await send(h, h.counter, "PUT", `${API_ROUTES.counterMenu}/${encodeURIComponent(id)}`, body, predicted, "menu");
      if (answer.status >= 300) {
        Object.assign(h.model.items.get(id)!, snapshot);
      }
      return;
    }
    case "opening":
      await send(h, h.admin, "PUT", API_ROUTES.adminOpeningCash, { actionId, amount: action.amount }, h.model.setOpeningCash(action.amount), "opening");
      return;
    case "actual":
      await send(h, h.admin, "PUT", API_ROUTES.adminActualCash, { actionId, amount: action.amount }, h.model.setActualCash(action.amount), "actual");
      return;
    case "wait":
      h.env.advanceBy(action.ms);
      return;
    case "restart": {
      // Only what reached SQLite survives. The version, every code counter, the per-address window,
      // sessions, device cookies and resent requests must all carry on as if nothing happened.
      const version = h.env.hub.getVersion();
      restartHub(h.env);
      assert.equal(h.env.hub.getVersion(), version, `the version survives a restart\n${h.log.join("\n")}`);
      return;
    }
    case "retry": {
      // Rule 2 over the wire: the same request again answers as before and changes nothing.
      if (h.last === null) {
        return;
      }
      const version = h.env.hub.getVersion();
      const again = await h.last.client.json<Record<string, unknown>>(h.last.method, h.last.path, h.last.body);
      assert.equal(again.status, h.last.status, `resent ${h.last.path} answers with the first status`);
      assert.equal(again.body["deduplicated"], true, "a resent request is deduplicated");
      assert.equal(h.env.hub.getVersion(), version, "a resent request does not move the version");
      return;
    }
    case "reuse": {
      if (h.last === null) {
        return;
      }
      const out = await h.admin.json("PUT", API_ROUTES.adminOpeningCash, { actionId: h.last.body["actionId"], amount: 123_456 });
      assert.equal(out.status, 409, "an action id reused for other content is refused");
      assert.equal(errorCode(out as Answer), "ACTION_ID_CONFLICT");
      return;
    }
  }
}

async function checkScreens(h: Http): Promise<void> {
  const m = h.model;
  const trail = h.log.join("\n");

  // Rule 13a: the public board, from a phone with no orders.
  const board = await h.env.createClient().json<BoardResponse>("GET", API_ROUTES.board);
  assert.deepEqual({ preparing: board.body.preparing, ready: board.body.ready }, m.board(), `board\n${trail}`);

  // Rule 4: each phone sees exactly its own orders, with only the code it currently uses.
  for (const [d, client] of h.devices.entries()) {
    const mine = await client.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    const expected = m.orderList().filter((o) => o.device === `dev-${d}`);
    const seen = [...(mine.body.orders ?? [])].sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(
      seen.map((o) => ({ id: o.id, status: o.status, total: o.total, paymentCode: o.paymentCode, pickupCode: o.pickupCode })),
      expected
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((o) => ({
          id: o.id,
          status: o.status,
          total: o.total,
          paymentCode: o.status === "waiting_payment" ? o.paymentCode : null,
          pickupCode: o.pickupCode,
        })),
      `device ${d} orders\n${trail}`,
    );
  }

  // Rule 11: each kitchen's queue.
  for (const k of ["A", "B"] as const) {
    const queue = await h.kitchens[k].json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.deepEqual(
      queue.body.orders.map((o) => ({ id: o.id, menuIds: o.items.map((i) => i.menuItemId) })),
      m.kitchenQueue(k),
      `kitchen ${k} queue\n${trail}`,
    );
  }

  // Rule 9: the counter's unpaid list.
  const counter = await h.counter.json<CounterOrdersResponse>("GET", API_ROUTES.counterOrders);
  assert.deepEqual(
    counter.body.waitingPayment.map((o) => o.id),
    m.counterWaitingPayment(h.env.getNow()),
    `counter unpaid list\n${trail}`,
  );

  // Rule 18: the admin report.
  const report = (await h.admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport)).body.report;
  const expected = m.report();
  assert.deepEqual(
    {
      openingCash: report.openingCash,
      actualCash: report.actualCash,
      paidOrderCount: report.paidOrderCount,
      paidTotal: report.paidTotal,
      expectedCash: report.expectedCash,
      cashDifference: report.cashDifference,
      unpaidOrderCount: report.unpaidOrderCount,
      voidedOrderCount: report.voidedOrderCount,
    },
    {
      openingCash: m.openingCash,
      actualCash: m.actualCash,
      paidOrderCount: expected.paidOrderCount,
      paidTotal: expected.paidTotal,
      expectedCash: expected.expectedCash,
      cashDifference: expected.cashDifference,
      unpaidOrderCount: expected.unpaidOrderCount,
      voidedOrderCount: expected.voidedOrderCount,
    },
    `report\n${trail}`,
  );
}

describe("verifier: HTTP API against the reference model (Rules 1 to 13a, 18, 21)", () => {
  it("agrees with the model on every answer, and on every screen at the end, over random sequences", async () => {
    await checkAsyncProperty(
      actionsArb(60),
      async (actions) => {
        const h = await newHttp();
        for (const action of actions) {
          await apply(h, action);
        }
        await checkScreens(h);
      },
      100,
    );
  });
});

describe("verifier: no admin-only field reaches a customer, counter or kitchen (Rule 20)", () => {
  it("never shows cost, profit or a device id outside the admin page, over random sequences", async () => {
    await checkAsyncProperty(
      actionsArb(50),
      async (actions) => {
        const h = await newHttp();
        h.scan = true;
        // Costs filled in for half the menu, so both "cost set" and "cost not set" paths are live.
        for (const [index, id] of h.itemIds.entries()) {
          if (index % 2 === 0) {
            const res = await h.admin.json("PUT", `/api/admin/menu/${encodeURIComponent(id)}/cost`, { actionId: `cost-${index}`, cost: 7 });
            assert.equal(res.status, 200, "admin should set a cost");
          }
        }
        for (const action of actions) {
          await apply(h, action);
        }
        const reads: [TestClient, string][] = [
          [h.env.createClient(), API_ROUTES.board],
          [h.env.createClient(), API_ROUTES.menu],
          [h.counter, API_ROUTES.counterOrders],
          [h.counter, API_ROUTES.counterMenu],
          [h.kitchens.A, API_ROUTES.kitchenOrders],
          [h.kitchens.B, API_ROUTES.kitchenOrders],
          ...h.devices.map((d): [TestClient, string] => [d, API_ROUTES.myOrders]),
        ];
        for (const code of ["001", "002", "1000", "1001"]) {
          reads.push([h.counter, `${API_ROUTES.counterSearch}?q=${code}`]);
        }
        for (const [client, path] of reads) {
          const res = await client.json("GET", path);
          assert.ok(res.status < 500, `${path} answered ${res.status}`);
          assertNoLeakedFields(res.body);
        }
      },
      60,
    );
  });
});
