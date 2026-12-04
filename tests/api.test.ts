import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  type AdminMenuResponse,
  type AdminReportResponse,
  type BoardResponse,
  type CounterMenuMutationResponse,
  type CounterMenuResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CounterSearchResponse,
  type CreateDirectOrderResponse,
  type CreateOrderResponse,
  type KitchenCompleteResponse,
  type KitchenOrdersResponse,
  type MyOrdersResponse,
  type PublicMenuResponse,
  type SessionResponse,
  type SetActualCashResponse,
  type SetCategoriesEnabledResponse,
  type SetOpeningCashResponse,
} from "../core/src/index.ts";
import {
  DEVICE_COOKIE,
  MemorySocketRegistry,
  RondoHub,
  SESSION_COOKIE,
  WS_CLOSE_SESSION_INVALIDATED,
  createWorkerApp,
  nodeSqlite,
} from "../worker/src/app.ts";
import {
  SETUP_SECRETS,
  TEST_ORIGIN,
  TEST_SECRETS,
  adminChangeBody,
  completeFirstSetup,
  createTestEnv,
  loginStaff,
  testCredential,
} from "./helpers/harness.ts";

describe("HTTP API end-to-end lifecycle (Rule 21)", () => {
  it("runs full fair-day lifecycle from first setup through CSV export and survives hub restart", async () => {
    const env = createTestEnv(1_733_364_000_000);

    // 1. Before setup: /api/session shows setupCompleted = false.
    const anon = env.createClient();
    const initialSession = await anon.json<SessionResponse>("GET", API_ROUTES.session);
    assert.equal(initialSession.status, 200);
    assert.equal(initialSession.body.setupCompleted, false);
    assert.equal(initialSession.body.role, null);

    // 2. First-login setup by counter.
    const counter = await completeFirstSetup(env);
    const postSetupSession = await counter.json<SessionResponse>("GET", API_ROUTES.session);
    assert.equal(postSetupSession.body.setupCompleted, true);
    assert.equal(postSetupSession.body.role, "counter");
    assert.equal(postSetupSession.body.needsSetup, false);

    // 3. Counter creates menu items (including optionGroups with priceDelta).
    const createChicken = await counter.json<CounterMenuMutationResponse>(
      "POST",
      API_ROUTES.counterMenu,
      {
        actionId: "api-menu-1",
        name: "香酥雞排",
        price: 80,
        kitchen: "A",
        optionGroups: [
          {
            id: "spice",
            title: "辣度",
            selectionType: "single",
            required: true,
            choices: [
              { id: "mild", label: "微辣", priceDelta: 0 },
              { id: "hot", label: "大辣", priceDelta: 5 },
            ],
          },
          {
            id: "addon",
            title: "加料",
            selectionType: "multi",
            required: false,
            choices: [{ id: "cheese", label: "起司", priceDelta: 15 }],
          },
        ],
      },
    );
    assert.equal(createChicken.status, 201);
    const chickenId = createChicken.body.item.id;

    const createTea = await counter.json<CounterMenuMutationResponse>(
      "POST",
      API_ROUTES.counterMenu,
      {
        actionId: "api-menu-2",
        name: "珍珠紅茶",
        price: 40,
        kitchen: "B",
      },
    );
    assert.equal(createTea.status, 201);
    const teaId = createTea.body.item.id;

    // 4. Category toggle: blocks when items lack categories, then succeeds atomically.
    const catFail = await counter.json<{ error: { code: string; details?: { missingItemIds?: string[] } } }>(
      "PUT",
      API_ROUTES.counterCategories,
      { actionId: "api-cat-fail", categoriesEnabled: true },
    );
    assert.equal(catFail.status, 409);
    assert.equal(catFail.body.error.code, API_ERROR_CODES.UNCATEGORIZED_ITEMS);
    assert.deepEqual(catFail.body.error.details?.missingItemIds, [chickenId, teaId]);

    const catOk = await counter.json<SetCategoriesEnabledResponse>(
      "PUT",
      API_ROUTES.counterCategories,
      {
        actionId: "api-cat-ok",
        categoriesEnabled: true,
        itemCategories: { [chickenId]: "炸物", [teaId]: "飲料" },
      },
    );
    assert.equal(catOk.status, 200);
    assert.equal(catOk.body.categoriesEnabled, true);
    assert.deepEqual(catOk.body.categories, ["炸物", "飲料"]);

    const counterMenuRes = await counter.json<CounterMenuResponse>("GET", API_ROUTES.counterMenu);
    assert.equal(counterMenuRes.status, 200);
    assert.equal(counterMenuRes.body.categoriesEnabled, true);
    assert.equal(counterMenuRes.body.items.length, 2);

    // 5. Customer opens menu -> gets device cookie & sees categories + items.
    const customer = env.createClient();
    const menuRes = await customer.json<PublicMenuResponse>("GET", API_ROUTES.menu);
    assert.equal(menuRes.status, 200);
    assert.equal(menuRes.body.categoriesEnabled, true);
    assert.deepEqual(menuRes.body.categories, ["炸物", "飲料"]);
    assert.equal(menuRes.body.items.length, 2);
    assert.ok(customer.cookies.has(DEVICE_COOKIE));

    // 6. Customer submits mixed A+B order with options, item note, and order note.
    // Chicken: 80 + 5 (hot) + 15 (cheese) = 100 x1; Tea: 40 x2 = 80 -> total 180.
    const submitRes = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "api-ord-1",
      items: [
        {
          menuItemId: chickenId,
          qty: 1,
          expectedUnitPrice: 100,
          selectedOptions: [
            { groupId: "spice", choiceIds: ["hot"] },
            { groupId: "addon", choiceIds: ["cheese"] },
          ],
          note: "切小塊",
        },
        {
          menuItemId: teaId,
          qty: 2,
          expectedUnitPrice: 40,
          note: "微糖少冰",
        },
      ],
      note: "麻煩快一點",
    });
    assert.equal(submitRes.status, 201);
    const orderId = submitRes.body.order.id;
    assert.equal(submitRes.body.order.paymentCode, "001");
    assert.equal(submitRes.body.order.pickupCode, null);
    assert.equal(submitRes.body.order.total, 180);

    // 7. Counter submits a direct walk-in order -> immediately making, null paymentCode, pickupCode 1000.
    const directRes = await counter.json<CreateDirectOrderResponse>(
      "POST",
      API_ROUTES.counterDirectOrder,
      {
        actionId: "api-direct-1",
        items: [{ menuItemId: teaId, qty: 1, expectedUnitPrice: 40 }],
        note: "現場帶走",
      },
    );
    assert.equal(directRes.status, 201);
    assert.equal(directRes.body.order.status, "making");
    assert.equal(directRes.body.order.paymentCode, null);
    assert.equal(directRes.body.order.pickupCode, "1000");

    // 8. Counter searches 001 (paymentCode) and pays customer order -> pickupCode 1001.
    const searchPay = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=001`,
    );
    assert.equal(searchPay.status, 200);
    assert.equal(searchPay.body.kind, "payment_code");
    assert.equal(searchPay.body.matches[0]?.id, orderId);

    const payRes = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${orderId}/pay`,
      { actionId: "api-pay-1" },
    );
    assert.equal(payRes.status, 200);
    assert.equal(payRes.body.order.status, "making");
    assert.equal(payRes.body.order.pickupCode, "1001");

    // Customer's /api/me/orders hides paymentCode once paid.
    const myOrders = await customer.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.equal(myOrders.body.orders[0]?.paymentCode, null);
    assert.equal(myOrders.body.orders[0]?.pickupCode, "1001");

    // 9. Kitchen A and Kitchen B complete order.
    const kitchenA = await loginStaff(env, "kitchen_a");
    const kitchenB = await loginStaff(env, "kitchen_b");

    const kaList = await kitchenA.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kaList.body.kitchen, "A");
    assert.equal(kaList.body.orders.length, 1);
    assert.equal(kaList.body.orders[0]?.items[0]?.name, "香酥雞排");
    assert.equal(kaList.body.orders[0]?.note, "麻煩快一點");

    const kbList = await kitchenB.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders);
    assert.equal(kbList.body.kitchen, "B");
    assert.equal(kbList.body.orders.length, 2);

    const kaDone = await kitchenA.json<KitchenCompleteResponse>(
      "POST",
      `/api/kitchen/orders/${orderId}/complete`,
      { actionId: "api-ka-done" },
    );
    assert.equal(kaDone.status, 200);
    assert.equal(kaDone.body.movedToWaitingCounter, false);

    const kbDone = await kitchenB.json<KitchenCompleteResponse>(
      "POST",
      `/api/kitchen/orders/${orderId}/complete`,
      { actionId: "api-kb-done" },
    );
    assert.equal(kbDone.status, 200);
    assert.equal(kbDone.body.movedToWaitingCounter, true);

    // Public /board keeps 1000 (making) and 1001 (waiting for the counter) under preparing.
    const boardRes = await anon.json<BoardResponse>("GET", API_ROUTES.board);
    assert.equal(boardRes.status, 200);
    assert.deepEqual([...boardRes.body.preparing].sort(), ["1000", "1001"]);
    assert.deepEqual(boardRes.body.ready, []);

    // 10. Counter confirms and completes order, searches 1001 by pickup code.
    const confirmRes = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${orderId}/confirm`,
      { actionId: "api-confirm-1" },
    );
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.order.status, "ready_pickup");

    const searchPickup = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=1001`,
    );
    assert.equal(searchPickup.body.kind, "pickup_code");
    assert.equal(searchPickup.body.matches[0]?.id, orderId);

    const completeRes = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${orderId}/complete`,
      { actionId: "api-complete-1" },
    );
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.order.status, "completed");

    // 11. Admin sets cost, opening cash, actual cash, fetches report & CSV.
    const admin = await loginStaff(env, "admin");
    const adminMenu = await admin.json<AdminMenuResponse>("GET", API_ROUTES.adminMenu);
    assert.equal(adminMenu.status, 200);
    assert.equal(adminMenu.body.items.length, 2);

    await admin.json("PUT", `/api/admin/menu/${chickenId}/cost`, {
      actionId: "api-cost-chicken",
      cost: 40,
    });
    await admin.json<SetOpeningCashResponse>("PUT", API_ROUTES.adminOpeningCash, {
      actionId: "api-open-cash",
      amount: 1000,
    });
    // Paid total = 180 + 40 = 220 -> expectedCash = 1220. Set actualCash = 1220 -> diff 0.
    await admin.json<SetActualCashResponse>("PUT", API_ROUTES.adminActualCash, {
      actionId: "api-act-cash",
      amount: 1220,
    });

    const reportRes = await admin.json<AdminReportResponse>("GET", API_ROUTES.adminReport);
    assert.equal(reportRes.status, 200);
    assert.equal(reportRes.body.report.openingCash, 1000);
    assert.equal(reportRes.body.report.paidTotal, 220);
    assert.equal(reportRes.body.report.expectedCash, 1220);
    assert.equal(reportRes.body.report.cashDifference, 0);
    assert.equal(reportRes.body.report.totalCost, 40);
    assert.equal(reportRes.body.report.hasUnsetCosts, true);

    const csvRes = await admin.rawRequest("GET", API_ROUTES.adminReportCsv);
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get("content-type"), "text/csv; charset=utf-8");
    const csvBytes = new Uint8Array(await csvRes.arrayBuffer());
    assert.equal(csvBytes[0], 0xef);
    assert.equal(csvBytes[1], 0xbb);
    assert.equal(csvBytes[2], 0xbf);
    const csvText = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(csvBytes);
    assert.equal(csvText.startsWith("\uFEFF"), true);
    assert.equal(csvText.includes("香酥雞排"), true);
    assert.equal(csvText.includes("應有現金,1220"), true);

    // 12. Simulate Durable Object hibernation / restart on the same SQLite DB.
    const restartedHub = new RondoHub({
      storage: nodeSqlite(env.db),
      secrets: TEST_SECRETS,
      sockets: new MemorySocketRegistry(),
      now: () => env.getNow(),
    });
    const restartedApp = createWorkerApp(restartedHub);
    assert.equal(restartedHub.getVersion(), reportRes.body.version);

    const afterRestartReport = await restartedApp.fetch(
      new Request(`${TEST_ORIGIN}${API_ROUTES.adminReport}`, {
        method: "GET",
        headers: { cookie: admin.cookieHeader() },
      }),
    );
    assert.equal(afterRestartReport.status, 200);
    const restartedBody = (await afterRestartReport.json()) as AdminReportResponse;
    assert.equal(restartedBody.report.paidTotal, 220);
    assert.equal(restartedBody.orders.length, 2);

    // Check counter orders listing still works after restart.
    const counterOrdersAfterRestart = await restartedApp.fetch(
      new Request(`${TEST_ORIGIN}${API_ROUTES.counterOrders}`, {
        method: "GET",
        headers: { cookie: counter.cookieHeader() },
      }),
    );
    const counterOrdersBody = (await counterOrdersAfterRestart.json()) as CounterOrdersResponse;
    assert.equal(counterOrdersBody.completed.length, 1);
    assert.equal(counterOrdersBody.making.length, 1);
  });
});

describe("WebSocket monotonicity, catch-up sync, and passcode revocation", () => {
  it("pushes monotonically increasing versions, supports reconnect catch-up, and closes sockets with 4001 on passcode change", async () => {
    const env = createTestEnv(1_733_364_000_000);
    const counter = await completeFirstSetup(env);
    const kitchenA = await loginStaff(env, "kitchen_a");
    const customer = env.createClient();
    await customer.json("GET", API_ROUTES.menu);

    const itemRes = await counter.json<CounterMenuMutationResponse>(
      "POST",
      API_ROUTES.counterMenu,
      { actionId: "ws-menu-1", name: "雞排", price: 80, kitchen: "A" },
    );
    const itemId = itemRes.body.item.id;
    const baseVersion = itemRes.body.version;

    // Connect board WS at current version -> no catch-up snapshot needed when sinceVersion === baseVersion.
    const boardWs = await customer.openWs("board", baseVersion);
    assert.equal(boardWs.ok, true);
    if (!boardWs.ok) {
      return;
    }
    assert.equal(boardWs.peer.sent.length, 0);

    // Connect counter & kitchen WS without sinceVersion -> immediate initial snapshot.
    const counterWs = await counter.openWs("counter");
    const kitchenWs = await kitchenA.openWs("kitchen");
    assert.equal(counterWs.ok && kitchenWs.ok, true);
    if (!counterWs.ok || !kitchenWs.ok) {
      return;
    }
    assert.equal(counterWs.peer.parseAll().length, 1);
    assert.equal(kitchenWs.peer.parseAll().length, 1);

    // Ping/pong and sync protocol.
    boardWs.sendClient({ type: "ping" });
    const pongMsg = boardWs.peer.parseAll().at(-1);
    assert.equal(pongMsg?.type, "pong");

    // Mutate state: customer creates order, counter pays -> version increases monotonically.
    const ord = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "ws-ord-1",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 80 }],
    });
    const pay = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${ord.body.order.id}/pay`,
      { actionId: "ws-pay-1" },
    );

    const boardSnapshots = boardWs.peer.parseAll().filter((m) => m.type === "snapshot");
    assert.equal(boardSnapshots.length, 1);
    assert.equal(boardSnapshots[0]?.version, pay.body.version);
    assert.ok(pay.body.version > baseVersion);

    const kitchenSnapshots = kitchenWs.peer.parseAll().filter((m) => m.type === "snapshot");
    const versions = kitchenSnapshots.map((s) => s.version);
    assert.equal(versions.length >= 2, true);
    for (let i = 1; i < versions.length; i += 1) {
      assert.ok((versions[i] ?? 0) > (versions[i - 1] ?? 0));
    }

    // Reconnect catch-up with stale sinceVersion delivers current snapshot immediately.
    const caughtUpWs = await kitchenA.openWs("kitchen", baseVersion);
    assert.equal(caughtUpWs.ok, true);
    if (caughtUpWs.ok) {
      const msgs = caughtUpWs.peer.parseAll();
      assert.equal(msgs.length, 1);
      assert.equal(msgs[0]?.type, "snapshot");
      if (msgs[0]?.type === "snapshot") {
        assert.equal(msgs[0].version, pay.body.version);
      }
    }

    // Counter changes kitchen passcode -> old kitchen WS closed with 4001 and session rejected.
    const changeKitchenPass = await counter.json("POST", API_ROUTES.kitchenPasscode, {
      passcode: testCredential("new-kitchen"),
    });
    assert.equal(changeKitchenPass.status, 200);
    assert.equal(kitchenWs.peer.closed?.code, WS_CLOSE_SESSION_INVALIDATED);
    assert.equal(caughtUpWs.ok && caughtUpWs.peer.closed?.code, WS_CLOSE_SESSION_INVALIDATED);

    const oldKitchenAfterChange = await kitchenA.json<SessionResponse>("GET", API_ROUTES.session);
    assert.equal(oldKitchenAfterChange.body.role, null);

    // Counter changes counter passcode -> a second counter session's WS is closed with 4001.
    const secondCounter = await loginStaff(env, "counter");
    const secondCounterWs = await secondCounter.openWs("counter");
    assert.equal(secondCounterWs.ok, true);
    const changeCounterPass = await counter.json("POST", API_ROUTES.counterPasscode, {
      passcode: testCredential("new-counter"),
    });
    assert.equal(changeCounterPass.status, 200);
    assert.equal(
      secondCounterWs.ok && secondCounterWs.peer.closed?.code,
      WS_CLOSE_SESSION_INVALIDATED,
    );

    // Admin changes password -> old admin socket closed with 4001.
    const admin = await loginStaff(env, "admin");
    const adminWs = await admin.openWs("admin");
    assert.equal(adminWs.ok, true);
    const changeAdmin = await admin.json(
      "POST",
      API_ROUTES.adminAuth,
      adminChangeBody(SETUP_SECRETS.adminCode, testCredential("new-admin")),
    );
    assert.equal(changeAdmin.status, 200);
    assert.equal(adminWs.ok && adminWs.peer.closed?.code, WS_CLOSE_SESSION_INVALIDATED);
  });
});

describe("cookie security attributes and Origin enforcement", () => {
  it("sets __Host- cookies with Secure, HttpOnly, SameSite=Lax/Strict and enforces Origin on mutations and WS", async () => {
    const env = createTestEnv(1_733_364_000_000);
    await completeFirstSetup(env);

    // Customer cookie attributes: __Host-rondo_device, Secure, HttpOnly, SameSite=Lax, Path=/
    const customer = env.createClient();
    const menuRes = await customer.json("GET", API_ROUTES.menu);
    assert.equal(menuRes.status, 200);
    const deviceSetCookie = menuRes.setCookies.find((c) => c.startsWith(`${DEVICE_COOKIE}=`));
    assert.ok(deviceSetCookie);
    assert.equal(deviceSetCookie.includes("Secure"), true);
    assert.equal(deviceSetCookie.includes("HttpOnly"), true);
    assert.equal(deviceSetCookie.includes("SameSite=Lax"), true);
    assert.equal(deviceSetCookie.includes("Path=/"), true);

    // Staff session cookie attributes: __Host-rondo_session, Secure, HttpOnly, SameSite=Strict, Path=/
    const counterLogin = env.createClient();
    const loginRes = await counterLogin.json("POST", API_ROUTES.login, {
      role: "counter",
      passcode: SETUP_SECRETS.counterPasscode,
    });
    assert.equal(loginRes.status, 200);
    const sessionSetCookie = loginRes.setCookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(sessionSetCookie);
    assert.equal(sessionSetCookie.includes("Secure"), true);
    assert.equal(sessionSetCookie.includes("HttpOnly"), true);
    assert.equal(sessionSetCookie.includes("SameSite=Strict"), true);
    assert.equal(sessionSetCookie.includes("Path=/"), true);

    // Missing Origin or cross-origin on mutating request rejected with 403 INVALID_ORIGIN.
    const missingOrigin = await counterLogin.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.counterMenu,
      { actionId: "orig-1", name: "測試", price: 10, kitchen: "A" },
      { omitOrigin: true },
    );
    assert.equal(missingOrigin.status, 403);
    assert.equal(missingOrigin.body.error.code, API_ERROR_CODES.INVALID_ORIGIN);

    const crossOrigin = await counterLogin.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.counterMenu,
      { actionId: "orig-2", name: "測試", price: 10, kitchen: "A" },
      { origin: "https://evil.example" },
    );
    assert.equal(crossOrigin.status, 403);
    assert.equal(crossOrigin.body.error.code, API_ERROR_CODES.INVALID_ORIGIN);

    // Cross-origin WebSocket upgrade rejected with 403 INVALID_ORIGIN.
    const evilWs = await counterLogin.openWs("counter", undefined, {
      origin: "https://evil.example",
    });
    assert.equal(evilWs.ok, false);
    if (!evilWs.ok) {
      assert.equal(evilWs.status, 403);
      assert.equal((evilWs.body["error"] as { code?: string }).code, API_ERROR_CODES.INVALID_ORIGIN);
    }
  });
});
