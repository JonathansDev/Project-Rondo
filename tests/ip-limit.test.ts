import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  API_ROUTES,
  MAX_ORDERS_PER_IP_PER_WINDOW,
  NEW_ORDER_WINDOW_MS,
  type CounterMenuMutationResponse,
  type CreateOrderResponse,
} from "../core/src/index.ts";
import { MemorySocketRegistry, RondoHub, createWorkerApp, nodeSqlite } from "../worker/src/app.ts";
import { networkKey } from "../worker/src/ip-limit.ts";
import {
  TEST_ORIGIN,
  TEST_SECRETS,
  completeFirstSetup,
  createTestEnv,
  type TestClient,
  type TestEnv,
} from "./helpers/harness.ts";

const SCHOOL_IP = "203.0.113.7";
const OTHER_IP = "198.51.100.20";

interface Harness {
  readonly env: TestEnv;
  readonly counter: TestClient;
  readonly itemId: string;
}

async function harness(): Promise<Harness> {
  const env = createTestEnv();
  const counter = await completeFirstSetup(env);
  const menu = await counter.json<CounterMenuMutationResponse>("POST", API_ROUTES.counterMenu, {
    actionId: "ip-menu",
    name: "紅茶",
    price: 20,
    kitchen: "B",
  });
  assert.equal(menu.status, 201);
  return { env, counter, itemId: menu.body.item.id };
}

type OrderResult = CreateOrderResponse & {
  error?: { code: string; message: string; details?: { retryAfterSeconds?: number } };
};

function orderFrom(client: TestClient, ip: string | null, itemId: string, actionId: string) {
  return client.json<OrderResult>(
    "POST",
    API_ROUTES.orders,
    { actionId, items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 20 }] },
    ip === null ? undefined : { headers: { "cf-connecting-ip": ip } },
  );
}

/** Places `count` orders from `ip`, each from a brand-new device, 100 ms apart. */
async function fillFromIp(env: TestEnv, ip: string, itemId: string, count: number, prefix: string): Promise<void> {
  for (let i = 1; i <= count; i += 1) {
    const res = await orderFrom(env.createClient(), ip, itemId, `${prefix}-${i}`);
    assert.equal(res.status, 201, `order ${i} from ${ip} should be accepted`);
    env.advanceBy(100);
  }
}

describe("network key for the per-IP order limit", () => {
  it("uses a whole IPv4 address", () => {
    assert.equal(networkKey("203.0.113.7"), "203.0.113.7");
    assert.notEqual(networkKey("203.0.113.7"), networkKey("203.0.113.8"));
  });

  it("uses the first 64 bits of an IPv6 address, whatever its written form", () => {
    const full = networkKey("2001:0db8:0001:0002:0000:0000:0000:0001");
    assert.equal(full, "2001:db8:1:2");
    assert.equal(networkKey("2001:db8:1:2::1"), full);
    assert.equal(networkKey("2001:DB8:1:2:ffff:eeee:dddd:cccc"), full);
    assert.equal(networkKey("2001:db8::1"), "2001:db8:0:0");
    assert.notEqual(networkKey("2001:db8:1:3::1"), full);
  });

  it("reads an IPv4 address written inside IPv6 as the IPv4 address", () => {
    assert.equal(networkKey("::ffff:203.0.113.7"), "203.0.113.7");
  });

  it("returns null for a missing or malformed address", () => {
    assert.equal(networkKey(null), null);
    assert.equal(networkKey(""), null);
    assert.equal(networkKey("not-an-ip"), null);
    assert.equal(networkKey("256.1.1.1"), null);
    assert.equal(networkKey("1.2.3"), null);
    assert.equal(networkKey("2001:db8::1::2"), null);
    assert.equal(networkKey("2001:db8:1:2:3:4:5:6:7"), null);
    assert.equal(networkKey("12345::1"), null);
  });
});

describe("per-IP limit on customer orders (Rule 8)", () => {
  it("allows 30 orders a minute from one address, refuses the 31st with Retry-After, and recovers after the window", async () => {
    const { env, itemId } = await harness();
    assert.equal(MAX_ORDERS_PER_IP_PER_WINDOW, 30);
    await fillFromIp(env, SCHOOL_IP, itemId, MAX_ORDERS_PER_IP_PER_WINDOW, "ip");

    const late = env.createClient();
    const blocked = await orderFrom(late, SCHOOL_IP, itemId, "ip-31");
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.error?.code, API_ERROR_CODES.ORDER_RATE_LIMITED);
    assert.equal(blocked.body.error?.message, "目前點餐人數較多，請稍候再試");
    const retryAfter = Number(blocked.headers.get("retry-after"));
    assert.ok(retryAfter >= 1 && retryAfter <= 60, `Retry-After was ${blocked.headers.get("retry-after")}`);
    assert.equal(blocked.body.error?.details?.retryAfterSeconds, retryAfter);

    // The first order leaves the window exactly one minute after it was placed.
    env.advanceBy(NEW_ORDER_WINDOW_MS - MAX_ORDERS_PER_IP_PER_WINDOW * 100 - 1);
    const stillBlocked = await orderFrom(late, SCHOOL_IP, itemId, "ip-31-early");
    assert.equal(stillBlocked.status, 429);
    env.advanceBy(1);
    const recovered = await orderFrom(late, SCHOOL_IP, itemId, "ip-31-retry");
    assert.equal(recovered.status, 201);
  });

  it("keeps serving other addresses and walk-ins while one address is at its limit", async () => {
    const { env, counter, itemId } = await harness();
    await fillFromIp(env, SCHOOL_IP, itemId, MAX_ORDERS_PER_IP_PER_WINDOW, "busy");

    const elsewhere = await orderFrom(env.createClient(), OTHER_IP, itemId, "elsewhere-1");
    assert.equal(elsewhere.status, 201);

    const walkIn = await counter.json(
      "POST",
      API_ROUTES.counterDirectOrder,
      { actionId: "busy-walk", items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 20 }] },
      { headers: { "cf-connecting-ip": SCHOOL_IP } },
    );
    assert.equal(walkIn.status, 201);
  });

  it("answers a resent order from an address at its limit with the first result, not a refusal", async () => {
    const { env, itemId } = await harness();
    const first = env.createClient();
    const placed = await orderFrom(first, SCHOOL_IP, itemId, "resend-1");
    assert.equal(placed.status, 201);
    await fillFromIp(env, SCHOOL_IP, itemId, MAX_ORDERS_PER_IP_PER_WINDOW - 1, "resend-fill");

    const resent = await orderFrom(first, SCHOOL_IP, itemId, "resend-1");
    assert.equal(resent.status, 201);
    assert.equal(resent.body.deduplicated, true);
    assert.equal(resent.body.order.paymentCode, placed.body.order.paymentCode);
  });

  it("does not count refused orders against the address", async () => {
    const { env, itemId } = await harness();
    for (let i = 1; i <= MAX_ORDERS_PER_IP_PER_WINDOW + 5; i += 1) {
      const bad = await env.createClient().json("POST", API_ROUTES.orders, {
        actionId: `bad-${i}`,
        items: [{ menuItemId: itemId, qty: 0, expectedUnitPrice: 20 }],
      }, { headers: { "cf-connecting-ip": SCHOOL_IP } });
      assert.equal(bad.status, 400);
    }
    const good = await orderFrom(env.createClient(), SCHOOL_IP, itemId, "after-bad");
    assert.equal(good.status, 201);
  });

  it("shares one limit across an IPv6 /64 network", async () => {
    const { env, itemId } = await harness();
    for (let i = 1; i <= MAX_ORDERS_PER_IP_PER_WINDOW; i += 1) {
      const res = await orderFrom(env.createClient(), `2001:db8:1:2::${i.toString(16)}`, itemId, `v6-${i}`);
      assert.equal(res.status, 201);
    }
    const sameNetwork = await orderFrom(env.createClient(), "2001:db8:1:2:aaaa::1", itemId, "v6-31");
    assert.equal(sameNetwork.status, 429);
    const otherNetwork = await orderFrom(env.createClient(), "2001:db8:1:3::1", itemId, "v6-other");
    assert.equal(otherNetwork.status, 201);
  });

  it("applies no per-IP limit when the request carries no client address", async () => {
    const { env, itemId } = await harness();
    for (let i = 1; i <= MAX_ORDERS_PER_IP_PER_WINDOW + 1; i += 1) {
      const res = await orderFrom(env.createClient(), null, itemId, `noip-${i}`);
      assert.equal(res.status, 201);
    }
  });

  it("stores no client address in the database and keeps the count across a restart", async () => {
    const { env, itemId } = await harness();
    await fillFromIp(env, SCHOOL_IP, itemId, MAX_ORDERS_PER_IP_PER_WINDOW, "restart");

    const tables = env.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    for (const { name } of tables) {
      const rows = env.db.prepare(`SELECT * FROM "${name}"`).all();
      assert.equal(JSON.stringify(rows).includes(SCHOOL_IP), false, `table ${name} holds the raw address`);
    }

    const restarted = createWorkerApp(
      new RondoHub({
        storage: nodeSqlite(env.db),
        secrets: TEST_SECRETS,
        sockets: new MemorySocketRegistry(),
        now: () => env.getNow(),
      }),
    );
    const res = await restarted.fetch(
      new Request(`${TEST_ORIGIN}${API_ROUTES.orders}`, {
        method: "POST",
        headers: { origin: TEST_ORIGIN, "content-type": "application/json", "cf-connecting-ip": SCHOOL_IP },
        body: JSON.stringify({
          actionId: "restart-31",
          items: [{ menuItemId: itemId, qty: 1, expectedUnitPrice: 20 }],
        }),
      }),
    );
    assert.equal(res.status, 429);
  });
});
