import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  LOCKOUT_MS,
  MAX_LOGIN_FAILURES,
  SITE_WIDE_LOGIN_FAILURES_PER_MIN,
  type AdminEventsResponse,
  type CounterMenuMutationResponse,
  type CounterOrderMutationResponse,
  type CounterSearchResponse,
  type CreateOrderResponse,
  type KitchenOrdersResponse,
  type MyOrdersResponse,
  type PublicMenuResponse,
} from "../core/src/index.ts";
import { DEVICE_COOKIE, SESSION_COOKIE } from "../worker/src/app.ts";
import {
  SETUP_SECRETS,
  TEST_SECRETS,
  adminChangeBody,
  assertNoLeakedFields,
  completeFirstSetup,
  createTestEnv,
  loginStaff,
  setupBody,
  testCredential,
} from "./helpers/harness.ts";

describe("attack table: role isolation, anti-free-food, and Rule 20 recursive leak scanner", () => {
  it("blocks customers, kitchen, admin, and forged sessions from counter pay and direct-order APIs", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const kitchenA = await loginStaff(env, "kitchen_a");
    const admin = await loginStaff(env, "admin");
    const customer = env.createClient();
    const anon = env.createClient();

    const menuRes = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "sec-m1",
      name: "鹽酥雞",
      price: 70,
      kitchen: "A",
    });
    const itemId = menuRes.body.item.id;

    const orderRes = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "sec-o1",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 70 }],
    });
    const orderId = orderRes.body.order.id;

    for (const attacker of [anon, customer, kitchenA, admin]) {
      const payAttempt = await attacker.json("POST", `/api/counter/orders/${orderId}/pay`, {
        actionId: `steal-pay-${Math.random()}`,
      });
      assert.ok(payAttempt.status === 401 || payAttempt.status === 403);

      const directAttempt = await attacker.json("POST", API_ROUTES.counterDirectOrder, {
        actionId: `steal-direct-${Math.random()}`,
        items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 70 }],
      });
      assert.ok(directAttempt.status === 401 || directAttempt.status === 403);
    }

    // Cross-origin CSRF attempts on pay and direct-order are blocked even with valid counter session.
    const csrfPay = await counter.json<{ error: { code: string } }>(
      "POST",
      `/api/counter/orders/${orderId}/pay`,
      { actionId: "csrf-pay" },
      { origin: "https://evil.example" },
    );
    assert.equal(csrfPay.status, 403);
    assert.equal(csrfPay.body.error.code, API_ERROR_CODES.INVALID_ORIGIN);

    const csrfDirect = await counter.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.counterDirectOrder,
      { actionId: "csrf-direct", items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 70 }] },
      { origin: "https://evil.example" },
    );
    assert.equal(csrfDirect.status, 403);
    assert.equal(csrfDirect.body.error.code, API_ERROR_CODES.INVALID_ORIGIN);

    // Forged session cookie cannot escalate privileges.
    const forged = env.createClient();
    const forgedPay = await forged.json(
      "POST",
      `/api/counter/orders/${orderId}/pay`,
      { actionId: "forged-pay" },
      { rawCookies: `${SESSION_COOKIE}=${"a".repeat(64)}` },
    );
    assert.equal(forgedPay.status, 401);
  });

  it("isolates orders by signed device ID and rejects forged device cookies", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const menuRes = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "dev-m1",
      name: "紅茶",
      price: 30,
      kitchen: "B",
    });
    const itemId = menuRes.body.item.id;

    const victim = env.createClient();
    const created = await victim.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "dev-o1",
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 30 }],
    });
    assert.equal(created.status, 201);

    const otherCustomer = env.createClient();
    const otherOrders = await otherCustomer.json<MyOrdersResponse>("GET", API_ROUTES.myOrders);
    assert.equal(otherOrders.body.orders.length, 0);

    // Forged or signature-tampered device cookie is rejected and replaced with a fresh empty device.
    const victimCookie = victim.cookies.get(DEVICE_COOKIE) ?? "";
    const [rawId] = victimCookie.split(".");
    const tamperedCookie = `${rawId}.${"0".repeat(64)}`;

    const attacker = env.createClient();
    const spoofed = await attacker.json<MyOrdersResponse>("GET", API_ROUTES.myOrders, undefined, {
      rawCookies: `${DEVICE_COOKIE}=${tamperedCookie}`,
    });
    assert.equal(spoofed.status, 200);
    assert.equal(spoofed.body.orders.length, 0);

    const newCookie = spoofed.setCookies.find((c) => c.startsWith(`${DEVICE_COOKIE}=`));
    assert.ok(newCookie);
    assert.equal(newCookie.includes(tamperedCookie), false);
  });

  it("recursively scans ALL non-admin HTTP and WebSocket payloads for cost, profit, and deviceId leaks (Rule 20) and blocks admin endpoints", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const kitchenA = await loginStaff(env, "kitchen_a");
    const kitchenB = await loginStaff(env, "kitchen_b");
    const admin = await loginStaff(env, "admin");
    const customer = env.createClient();

    const mA = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "leak-mA",
      name: "雞排",
      price: 80,
      kitchen: "A",
    });
    const mB = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "leak-mB",
      name: "綠茶",
      price: 30,
      kitchen: "B",
    });

    await admin.json("PUT", `/api/admin/menu/${mA.body.item.id}/cost`, {
      actionId: "leak-cA",
      cost: 35,
    });
    await admin.json("PUT", API_ROUTES.adminOpeningCash, {
      actionId: "leak-open",
      amount: 1000,
    });

    const boardWs = await customer.openWs("board");
    const customerWs = await customer.openWs("customer");
    const counterWs = await counter.openWs("counter");
    const kitchenAWs = await kitchenA.openWs("kitchen");
    const kitchenBWs = await kitchenB.openWs("kitchen");
    if (!boardWs.ok || !customerWs.ok || !counterWs.ok || !kitchenAWs.ok || !kitchenBWs.ok) {
      assert.fail("Expected all WebSocket connections to succeed");
    }

    const created = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
      actionId: "leak-ord",
      items: [
        { menuItemId: mA.body.item.id, qty: 1, expectedUnitPrice: 80 },
        { menuItemId: mB.body.item.id, qty: 1, expectedUnitPrice: 30 },
      ],
      note: "秘密備註",
    });
    assertNoLeakedFields(created.body, undefined, "POST /api/orders");

    const direct = await counter.json("POST", API_ROUTES.counterDirectOrder, {
      actionId: "leak-direct",
      items: [{ menuItemId: mA.body.item.id, qty: 1, expectedUnitPrice: 80 }],
    });
    assertNoLeakedFields(direct.body, undefined, "POST /api/counter/orders/direct");

    const paid = await counter.json("POST", `/api/counter/orders/${created.body.order.id}/pay`, {
      actionId: "leak-pay",
    });
    assertNoLeakedFields(paid.body, undefined, "POST /api/counter/orders/:id/pay");

    const responses: Array<[string, unknown]> = [
      ["GET /api/menu", (await customer.json<PublicMenuResponse>("GET", API_ROUTES.menu)).body],
      ["GET /api/me/orders", (await customer.json<MyOrdersResponse>("GET", API_ROUTES.myOrders)).body],
      ["GET /api/board", (await customer.json("GET", API_ROUTES.board)).body],
      ["GET /api/session", (await counter.json("GET", API_ROUTES.session)).body],
      ["GET /api/counter/orders", (await counter.json("GET", API_ROUTES.counterOrders)).body],
      ["GET /api/counter/search", (await counter.json<CounterSearchResponse>("GET", `${API_ROUTES.counterSearch}?q=1001`)).body],
      ["GET /api/counter/menu", (await counter.json("GET", API_ROUTES.counterMenu)).body],
      ["GET /api/kitchen/orders A", (await kitchenA.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders)).body],
      ["GET /api/kitchen/orders B", (await kitchenB.json<KitchenOrdersResponse>("GET", API_ROUTES.kitchenOrders)).body],
      ["POST /api/kitchen/orders/:id/complete A", (await kitchenA.json("POST", `/api/kitchen/orders/${created.body.order.id}/complete`, { actionId: "leak-ka" })).body],
      ["POST /api/kitchen/orders/:id/complete B", (await kitchenB.json("POST", `/api/kitchen/orders/${created.body.order.id}/complete`, { actionId: "leak-kb" })).body],
      ["POST /api/counter/orders/:id/confirm", (await counter.json("POST", `/api/counter/orders/${created.body.order.id}/confirm`, { actionId: "leak-conf" })).body],
      ["POST /api/counter/orders/:id/complete", (await counter.json("POST", `/api/counter/orders/${created.body.order.id}/complete`, { actionId: "leak-comp" })).body],
    ];

    for (const [label, body] of responses) {
      assertNoLeakedFields(body, undefined, label);
    }

    // Check every pushed WS message on non-admin channels.
    for (const [label, peer] of [
      ["WS board", boardWs.peer],
      ["WS customer", customerWs.peer],
      ["WS counter", counterWs.peer],
      ["WS kitchen A", kitchenAWs.peer],
      ["WS kitchen B", kitchenBWs.peer],
    ] as const) {
      for (const msg of peer.parseAll()) {
        assertNoLeakedFields(msg, undefined, label);
      }
    }

    // Strict /board shape check: only pickup codes and preparing/ready buckets.
    const boardJson = (await customer.json("GET", API_ROUTES.board)).body;
    assert.deepEqual(Object.keys(boardJson).sort(), ["preparing", "ready", "version"]);
    for (const msg of boardWs.peer.parseAll()) {
      if (msg.type === "snapshot" && msg.payload.channel === "board") {
        assert.deepEqual(Object.keys(msg.payload).sort(), ["board", "channel"]);
        assert.deepEqual(Object.keys(msg.payload.board).sort(), ["preparing", "ready"]);
      }
    }

    // Non-admin roles cannot access any admin endpoint or WS channel.
    for (const nonAdmin of [customer, counter, kitchenA, kitchenB]) {
      assert.ok([401, 403].includes((await nonAdmin.json("GET", API_ROUTES.adminMenu)).status));
      assert.ok([401, 403].includes((await nonAdmin.json("GET", API_ROUTES.adminReport)).status));
      assert.ok([401, 403].includes((await nonAdmin.rawRequest("GET", API_ROUTES.adminReportCsv)).status));
      assert.ok([401, 403].includes((await nonAdmin.json("GET", API_ROUTES.adminEvents)).status));
      assert.ok([401, 403].includes((await nonAdmin.json("PUT", `/api/admin/menu/${mA.body.item.id}/cost`, { actionId: "x", cost: 10 })).status));
      assert.ok([401, 403].includes((await nonAdmin.json("PUT", API_ROUTES.adminOpeningCash, { actionId: "x", amount: 0 })).status));
      assert.ok([401, 403].includes((await nonAdmin.json("PUT", API_ROUTES.adminActualCash, { actionId: "x", amount: 0 })).status));
      assert.ok([401, 403].includes((await nonAdmin.json("POST", API_ROUTES.adminAuth, adminChangeBody(SETUP_SECRETS.adminCode, testCredential("hacked")))).status));
      const wsDenied = await nonAdmin.openWs("admin");
      assert.equal(wsDenied.ok, false);
    }
  });
});

describe("attack table: price tampering, option tampering, quantities, and unpaid flooding", () => {
  it("rejects tampered prices, negative/duplicate/foreign options, invalid quantities, and 4th unpaid order", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const customer = env.createClient();

    const m1 = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "tamper-m1",
      name: "牛肉麵",
      price: 120,
      kitchen: "A",
      optionGroups: [
        {
          id: "size",
          title: "份量",
          selectionType: "single",
          required: true,
          choices: [
            { id: "normal", label: "正常", priceDelta: 0 },
            { id: "large", label: "加大", priceDelta: 20 },
          ],
        },
        {
          id: "extra",
          title: "加點",
          selectionType: "multi",
          required: false,
          choices: [{ id: "egg", label: "滷蛋", priceDelta: 15 }],
        },
      ],
    });
    const m2 = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "tamper-m2",
      name: "免費試吃",
      price: 0,
      kitchen: "B",
      optionGroups: [
        {
          id: "sauce",
          title: "醬料",
          selectionType: "single",
          required: false,
          choices: [{ id: "soy", label: "醬油", priceDelta: 0 }],
        },
      ],
    });
    const item1 = m1.body.item.id;
    const item2 = m2.body.item.id;

    // Negative priceDelta on menu creation rejected.
    const negDelta = await counter.json<{ error: { code: string } }>("POST", API_ROUTES.counterMenu, {
      actionId: "neg-delta",
      name: "惡意品項",
      price: 50,
      kitchen: "A",
      optionGroups: [
        {
          id: "g",
          title: "加購",
          selectionType: "single",
          required: false,
          choices: [{ id: "c", label: "折扣", priceDelta: -40 }],
        },
      ],
    });
    assert.equal(negDelta.status, 400);
    assert.equal(negDelta.body.error.code, API_ERROR_CODES.INVALID_PRICE);

    // Price tampering: claiming 1 dollar instead of 140.
    const tamperedPrice = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "t-price",
      items: [
        {
          menuItemId: item1,
          qty: 1,
          expectedUnitPrice: 1,
          selectedOptions: [{ groupId: "size", choiceIds: ["large"] }],
        },
      ],
    });
    assert.equal(tamperedPrice.status, 409);
    assert.equal(tamperedPrice.body.error.code, API_ERROR_CODES.PRICE_MISMATCH);

    // Duplicate choiceIds in multi-choice group rejected.
    const dupChoice = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "t-dup-choice",
      items: [
        {
          menuItemId: item1,
          qty: 1,
          expectedUnitPrice: 135,
          selectedOptions: [
            { groupId: "size", choiceIds: ["normal"] },
            { groupId: "extra", choiceIds: ["egg", "egg"] },
          ],
        },
      ],
    });
    assert.equal(dupChoice.status, 400);
    assert.equal(dupChoice.body.error.code, API_ERROR_CODES.INVALID_OPTION_SELECTION);

    // Foreign choiceId belonging to item2 used on item1 rejected.
    const foreignChoice = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "t-foreign-choice",
      items: [
        {
          menuItemId: item1,
          qty: 1,
          expectedUnitPrice: 120,
          selectedOptions: [{ groupId: "sauce", choiceIds: ["soy"] }],
        },
      ],
    });
    assert.equal(foreignChoice.status, 400);
    assert.equal(foreignChoice.body.error.code, API_ERROR_CODES.INVALID_OPTION_SELECTION);

    // Omitting required option rejected.
    const missingRequired = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "t-missing-required",
      items: [{ menuItemId: item1, qty: 1, expectedUnitPrice: 120 }],
    });
    assert.equal(missingRequired.status, 400);
    assert.equal(missingRequired.body.error.code, API_ERROR_CODES.REQUIRED_OPTION_MISSING);

    // Prototype-property keys over HTTP return clean 4xx errors rather than 500 crashes.
    const protoItem = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "t-proto-item",
      items: [{ menuItemId: "constructor", qty: 1, expectedUnitPrice: 10 }],
    });
    assert.equal(protoItem.status, 404);
    assert.equal(protoItem.body.error.code, API_ERROR_CODES.ITEM_NOT_FOUND);

    const protoOrder = await counter.json<{ error: { code: string } }>(
      "POST",
      "/api/counter/orders/toString/pay",
      { actionId: "t-proto-order" },
    );
    assert.equal(protoOrder.status, 404);
    assert.equal(protoOrder.body.error.code, API_ERROR_CODES.ORDER_NOT_FOUND);

    const protoAction = await counter.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.counterDirectOrder,
      { actionId: "__proto__", items: [{ menuItemId: item2, qty: 1, expectedUnitPrice: 0 }] },
    );
    assert.equal(protoAction.status, 400);
    assert.equal(protoAction.body.error.code, API_ERROR_CODES.INVALID_ACTION_ID);

    // Bad quantities rejected.
    for (const badQty of [-5, 0, 1.5, 21, 999999]) {
      const res = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
        actionId: `t-qty-${badQty}`,
        items: [{ menuItemId: item2, qty: badQty, expectedUnitPrice: 0 }],
      });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, API_ERROR_CODES.INVALID_QUANTITY);
    }

    // Flood limit: 3 unpaid orders (even $0 items) succeed; 4th rejected.
    for (let i = 1; i <= 3; i += 1) {
      const ok = await customer.json("POST", API_ROUTES.orders, {
        actionId: `flood-${i}`,
        items: [{ menuItemId: item2, qty: 1, expectedUnitPrice: 0 }],
      });
      assert.equal(ok.status, 201);
    }
    const fourth = await customer.json<{ error: { code: string } }>("POST", API_ROUTES.orders, {
      actionId: "flood-4",
      items: [{ menuItemId: item2, qty: 1, expectedUnitPrice: 0 }],
    });
    assert.equal(fourth.status, 409);
    assert.equal(fourth.body.error.code, API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED);
  });

  it("stops fresh devices after 60 new unpaid orders in a minute, still serves walk-ins, and recovers after the window", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const menu = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
      actionId: "cap-menu",
      name: "紅茶",
      price: 20,
      kitchen: "B",
    });
    const itemId = menu.body.item.id;
    const body = (actionId: string) => ({
      actionId,
      items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 20 }],
    });

    // Sixty brand-new devices (no cookie yet) each place one order.
    for (let i = 1; i <= 60; i += 1) {
      const fresh = env.createClient();
      const res = await fresh.json("POST", API_ROUTES.orders, body(`cap-${i}`));
      assert.equal(res.status, 201);
      env.advanceBy(100);
    }

    const sixtyFirst = env.createClient();
    const blocked = await sixtyFirst.json<{ error: { code: string; message: string } }>(
      "POST",
      API_ROUTES.orders,
      body("cap-61"),
    );
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    assert.equal(blocked.body.error.message, "目前點餐人數較多，請稍候再試");
    // The first of the sixty orders leaves the minute 54 s from now (60 s minus 60 × 100 ms).
    assert.equal(blocked.headers.get("retry-after"), "54");

    const walkIn = await counter.json("POST", API_ROUTES.counterDirectOrder, body("cap-walk"));
    assert.equal(walkIn.status, 201);

    env.advanceBy(60_000);
    const retry = await sixtyFirst.json("POST", API_ROUTES.orders, body("cap-61-retry"));
    assert.equal(retry.status, 201);
  });
});

describe("attack table: brute force, setup hijacking, DB secret storage, replay, XSS, and audit log", () => {
  it("enforces first-login setup boundaries and rejects kitchen/admin before setup", async () => {
    const env = createTestEnv();
    const attacker = env.createClient();

    // Before setup: kitchen & admin login rejected.
    for (const role of ["kitchen_a", "kitchen_b", "admin"] as const) {
      const res = await attacker.json<{ error: { code: string } }>("POST", API_ROUTES.login, {
        role,
        passcode: testCredential("pre-setup"),
      });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, API_ERROR_CODES.SETUP_REQUIRED);
    }

    // Setup with wrong initial passcode rejected.
    const hijack = await attacker.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.setup,
      setupBody({
        initialCounterPasscode: testCredential("wrong-init"),
        counterPasscode: testCredential("attacker-1"),
        kitchenPasscode: testCredential("attacker-2"),
        adminCode: testCredential("attacker-3"),
      }),
    );
    assert.equal(hijack.status, 401);
    assert.equal(hijack.body.error.code, API_ERROR_CODES.INVALID_PASSCODE);

    // Valid setup succeeds once.
    await completeFirstSetup(env);

    // Second setup call rejected even with valid initial passcode.
    const secondSetup = await attacker.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.setup,
      setupBody({
        initialCounterPasscode: TEST_SECRETS.initialCounterPasscode,
        counterPasscode: testCredential("hijack-1"),
        kitchenPasscode: testCredential("hijack-2"),
        adminCode: testCredential("hijack-3"),
      }),
    );
    assert.equal(secondSetup.status, 409);
    assert.equal(secondSetup.body.error.code, API_ERROR_CODES.SETUP_ALREADY_COMPLETED);

    // Initial counter passcode is invalidated forever after setup.
    const oldInitLogin = await attacker.json<{ error: { code: string } }>("POST", API_ROUTES.login, {
      role: "counter",
      passcode: TEST_SECRETS.initialCounterPasscode,
    });
    assert.equal(oldInitLogin.status, 401);
    assert.equal(oldInitLogin.body.error.code, API_ERROR_CODES.INVALID_PASSCODE);
  });

  it("locks out device after 10 wrong attempts for 5 minutes and enforces site-wide per-minute cap", async () => {
    const env = createTestEnv(1_733_364_000_000);
    await completeFirstSetup(env);

    const attacker = env.createClient();
    for (let i = 1; i <= MAX_LOGIN_FAILURES; i += 1) {
      const res = await attacker.json<{ error: { code: string } }>("POST", API_ROUTES.login, {
        role: "admin",
        passcode: `wrong-${i}`,
      });
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, API_ERROR_CODES.INVALID_PASSCODE);
    }

    // 11th attempt (even with the correct password) is locked out for 5 minutes (429).
    const lockedOutCorrect = await attacker.json<{
      error: { code: string; details?: { retryAfterSeconds?: number } };
    }>("POST", API_ROUTES.login, { role: "admin", passcode: SETUP_SECRETS.adminCode });
    assert.equal(lockedOutCorrect.status, 429);
    assert.equal(lockedOutCorrect.body.error.code, API_ERROR_CODES.RATE_LIMITED);
    assert.ok((lockedOutCorrect.body.error.details?.retryAfterSeconds ?? 0) > 0);
    assert.ok(lockedOutCorrect.headers.get("retry-after"));

    // After 5 minutes (LOCKOUT_MS), login succeeds.
    env.advanceBy(LOCKOUT_MS + 1000);
    const unlocked = await attacker.json("POST", API_ROUTES.login, {
      role: "admin",
      passcode: SETUP_SECRETS.adminCode,
    });
    assert.equal(unlocked.status, 200);

    // Site-wide per-minute cap blocks rotating device IDs after 60 attempts.
    env.advanceBy(60_000);
    for (let i = 0; i < SITE_WIDE_LOGIN_FAILURES_PER_MIN; i += 1) {
      const rotated = env.createClient();
      const res = await rotated.json("POST", API_ROUTES.login, {
        role: "counter",
        passcode: testCredential("wrong"),
      });
      assert.equal(res.status, 401);
    }

    const nextRotated = env.createClient();
    const blockedSiteWide = await nextRotated.json<{ error: { code: string } }>(
      "POST",
      API_ROUTES.login,
      { role: "counter", passcode: SETUP_SECRETS.counterPasscode },
    );
    assert.equal(blockedSiteWide.status, 429);
    assert.equal(blockedSiteWide.body.error.code, API_ERROR_CODES.RATE_LIMITED);
  });

  it("stores zero plaintext passcodes, passwords, or session tokens in SQLite", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const admin = await loginStaff(env, "admin");
    assert.ok(counter.cookies.get(SESSION_COOKIE));
    const adminToken = admin.cookies.get(SESSION_COOKIE) ?? "";

    const authRows = env.db.prepare("SELECT key, value FROM auth_config").all() as Array<{
      key: string;
      value: string;
    }>;
    const sessionRows = env.db.prepare("SELECT token_hash, role FROM sessions").all() as Array<{
      token_hash: string;
      role: string;
    }>;
    const auditRows = env.db.prepare("SELECT details FROM audit_log").all() as Array<{
      details: string;
    }>;

    const allStoredText = JSON.stringify({ authRows, sessionRows, auditRows });
    for (const secret of [
      TEST_SECRETS.initialCounterPasscode,
      SETUP_SECRETS.counterPasscode,
      SETUP_SECRETS.kitchenPasscode,
      SETUP_SECRETS.adminCode,
      adminToken,
    ]) {
      assert.equal(allStoredText.includes(secret), false, "Secret must never be stored in SQLite");
    }

    assert.ok(sessionRows.length >= 2);
    for (const row of sessionRows) {
      assert.match(row.token_hash, /^[0-9a-f]{64}$/);
    }
  });

  it("prevents replay attacks, double redemption, and stores XSS payloads safely as plain text with full audit trail", async () => {
    const env = createTestEnv();
    const counter = await completeFirstSetup(env);
    const admin = await loginStaff(env, "admin");
    const customer = env.createClient();

    const xssItemName = '<script>alert("xss")</script>';
    const xssOptionLabel = '<img src=x onerror=alert(1)>';
    const xssNote = '<svg onload=alert(2)>';

    const createdItem = await counter.json<CounterMenuMutationResponse>(
      "POST",
      API_ROUTES.counterMenu,
      {
        actionId: "xss-menu",
        name: xssItemName,
        price: 50,
        kitchen: "A",
        optionGroups: [
          {
            id: "opt",
            title: "備註選項",
            selectionType: "single",
            required: false,
            choices: [{ id: "c1", label: xssOptionLabel, priceDelta: 0 }],
          },
        ],
      },
    );
    assert.equal(createdItem.status, 201);
    assert.equal(createdItem.body.item.name, xssItemName);
    const itemId = createdItem.body.item.id;

    // Replay attack: send exact same order 20 times -> only 1 order created.
    const orderIds = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const res = await customer.json<CreateOrderResponse>("POST", API_ROUTES.orders, {
        actionId: "replay-order-1",
        items: [
          {
            menuItemId: itemId,
            qty: 1,
            expectedUnitPrice: 50,
            selectedOptions: [{ groupId: "opt", choiceIds: ["c1"] }],
            note: xssNote,
          },
        ],
        note: xssNote,
      });
      assert.equal(res.status, 201);
      orderIds.add(res.body.order.id);
      if (i > 0) {
        assert.equal(res.body.deduplicated, true);
      }
    }
    assert.equal(orderIds.size, 1);
    const orderId = [...orderIds][0] ?? "";

    // Replay pay 20 times -> only 1 pickup code allocated.
    for (let i = 0; i < 20; i += 1) {
      const pay = await counter.json<CounterOrderMutationResponse>(
        "POST",
        `/api/counter/orders/${orderId}/pay`,
        { actionId: "replay-pay-1" },
      );
      assert.equal(pay.status, 200);
      assert.equal(pay.body.order.pickupCode, "1000");
    }

    // Undo payment voids pickup code and removes from search & board.
    const undoPay = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${orderId}/undo`,
      { actionId: "undo-to-unpaid" },
    );
    assert.equal(undoPay.body.order.status, "waiting_payment");
    assert.equal(undoPay.body.order.pickupCode, null);
    const searchVoided = await counter.json<CounterSearchResponse>(
      "GET",
      `${API_ROUTES.counterSearch}?q=1000`,
    );
    assert.equal(searchVoided.body.matches.length, 0);

    // Re-pay (gets 1001), complete kitchen, confirm, complete -> cannot redeem twice.
    await counter.json("POST", `/api/counter/orders/${orderId}/pay`, { actionId: "repay-2" });
    const kitchenA = await loginStaff(env, "kitchen_a");
    await kitchenA.json("POST", `/api/kitchen/orders/${orderId}/complete`, { actionId: "ka-comp" });
    await counter.json("POST", `/api/counter/orders/${orderId}/confirm`, { actionId: "conf-2" });
    const comp1 = await counter.json<CounterOrderMutationResponse>(
      "POST",
      `/api/counter/orders/${orderId}/complete`,
      { actionId: "comp-2" },
    );
    assert.equal(comp1.body.order.status, "completed");

    // Second complete with a NEW actionId rejected (cannot double-redeem).
    const doubleRedeem = await counter.json<{ error: { code: string } }>(
      "POST",
      `/api/counter/orders/${orderId}/complete`,
      { actionId: "comp-2-again" },
    );
    assert.equal(doubleRedeem.status, 409);
    assert.equal(doubleRedeem.body.error.code, API_ERROR_CODES.INVALID_STATE_TRANSITION);

    // Audit events contain actor, timestamp, action, details for mutations.
    const eventsRes = await admin.json<AdminEventsResponse>("GET", API_ROUTES.adminEvents);
    assert.equal(eventsRes.status, 200);
    const actions = new Set(eventsRes.body.events.map((e) => e.action));
    for (const expectedAction of [
      "first_setup",
      "login_success",
      "create_menu_item",
      "create_order",
      "pay_order",
      "undo_order",
      "kitchen_complete",
      "confirm_order",
      "complete_order",
    ] as const) {
      assert.equal(actions.has(expectedAction), true, `Missing audit action ${expectedAction}`);
    }
    for (const evt of eventsRes.body.events) {
      assert.ok(evt.timestamp > 0);
      assert.ok(evt.actor.length > 0);
      assert.ok(typeof evt.details === "object" && evt.details !== null);
    }
  });
});
