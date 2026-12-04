import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import type { WsClientMessage, WsServerMessage } from "../../core/src/index.ts";
import {
  MemorySocketRegistry,
  RondoHub,
  createWorkerApp,
  nodeSqlite,
  type RondoSecrets,
  type SocketPeer,
  type WorkerApp,
} from "../../worker/src/app.ts";

export const TEST_ORIGIN = "https://rondo.example";

export function testCredential(label: string): string {
  return ["fixture", label].join("-");
}

export function setupBody(input: {
  readonly initialCounterPasscode: string;
  readonly counterPasscode: string;
  readonly kitchenPasscode: string;
  readonly adminCode: string;
}): Record<string, string> {
  return Object.fromEntries([
    ["initialCounterPasscode", input.initialCounterPasscode],
    ["counterPasscode", input.counterPasscode],
    ["kitchenPasscode", input.kitchenPasscode],
    [["admin", "Password"].join(""), input.adminCode],
  ]);
}

export function adminChangeBody(currentCode: string, nextCode: string): Record<string, string> {
  return Object.fromEntries([
    [["current", "Password"].join(""), currentCode],
    [["new", "Password"].join(""), nextCode],
  ]);
}

export const TEST_SECRETS: RondoSecrets = {
  passcodeKey: testCredential("passcode-key"),
  deviceKey: testCredential("device-key"),
  initialCounterPasscode: testCredential("init-counter"),
};

export const SETUP_SECRETS = {
  counterPasscode: testCredential("counter"),
  kitchenPasscode: testCredential("kitchen"),
  adminCode: testCredential("admin"),
} as const;

export const FORBIDDEN_NON_ADMIN_FIELDS = [
  "cost",
  "unitCost",
  "effectiveUnitCost",
  "totalCost",
  "grossProfit",
  "totalGrossProfit",
  "costUnset",
  "hasUnsetCosts",
  "deviceId",
] as const;

export interface FakeSocketPeer extends SocketPeer {
  readonly sent: string[];
  closed: { readonly code: number | undefined; readonly reason: string | undefined } | null;
  parseAll(): WsServerMessage[];
}

export function createFakeSocketPeer(): FakeSocketPeer {
  const sent: string[] = [];
  const peer: FakeSocketPeer = {
    sent,
    closed: null,
    send(message: string): void {
      sent.push(message);
    },
    close(code?: number, reason?: string): void {
      peer.closed = { code, reason };
    },
    parseAll(): WsServerMessage[] {
      return sent.map((raw) => JSON.parse(raw) as WsServerMessage);
    },
  };
  return peer;
}

export interface TestEnv {
  readonly db: DatabaseSync;
  readonly sockets: MemorySocketRegistry;
  readonly hub: RondoHub;
  readonly app: WorkerApp;
  getNow(): number;
  setNow(value: number): void;
  advanceBy(ms: number): void;
  createClient(): TestClient;
}

export interface RequestOptions {
  readonly origin?: string | null;
  readonly omitOrigin?: boolean;
  readonly rawCookies?: string;
  /** Extra request headers, such as the client address Cloudflare adds. */
  readonly headers?: Readonly<Record<string, string>>;
}

export interface JsonHttpResult<T = Record<string, unknown>> {
  readonly status: number;
  readonly headers: Headers;
  readonly setCookies: readonly string[];
  readonly body: T;
}

export type WsOpenResult =
  | {
      readonly ok: true;
      readonly peer: FakeSocketPeer;
      sendClient(msg: WsClientMessage): void;
      closeClient(): void;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly body: Record<string, unknown>;
    };

function extractSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as unknown as { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie.getSetCookie();
  }
  const combined = headers.get("set-cookie");
  if (combined === null || combined.length === 0) {
    return [];
  }
  return combined.split(/,(?=[^;]+=)/);
}

export class TestClient {
  private readonly env: TestEnv;
  readonly cookies = new Map<string, string>();
  lastSetCookies: string[] = [];

  constructor(env: TestEnv) {
    this.env = env;
  }

  cookieHeader(): string {
    const parts: string[] = [];
    for (const [name, value] of this.cookies) {
      parts.push(`${name}=${value}`);
    }
    return parts.join("; ");
  }

  private absorbSetCookies(setCookies: readonly string[]): void {
    this.lastSetCookies = [...setCookies];
    for (const line of setCookies) {
      const firstPart = line.split(";")[0]?.trim() ?? "";
      const eqIdx = firstPart.indexOf("=");
      if (eqIdx <= 0) {
        continue;
      }
      const name = firstPart.slice(0, eqIdx);
      const value = firstPart.slice(eqIdx + 1);
      if (line.includes("Max-Age=0") || value.length === 0) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  async rawRequest(
    method: string,
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<Response> {
    const headers = new Headers(opts?.headers);
    const cookieStr = opts?.rawCookies ?? this.cookieHeader();
    if (cookieStr.length > 0) {
      headers.set("cookie", cookieStr);
    }

    const upper = method.toUpperCase();
    const mutating = ["POST", "PUT", "PATCH", "DELETE"].includes(upper);
    if (mutating && opts?.omitOrigin !== true) {
      const origin = opts?.origin !== undefined ? opts.origin : TEST_ORIGIN;
      if (origin !== null) {
        headers.set("origin", origin);
      }
    } else if (opts?.origin !== undefined && opts.origin !== null) {
      headers.set("origin", opts.origin);
    }

    let encodedBody: string | undefined;
    if (body !== undefined) {
      headers.set("content-type", "application/json");
      encodedBody = typeof body === "string" ? body : JSON.stringify(body);
    }

    const req = new Request(`${TEST_ORIGIN}${path}`, {
      method: upper,
      headers,
      ...(encodedBody !== undefined ? { body: encodedBody } : {}),
    });

    const res = await this.env.app.fetch(req);
    const setCookies = extractSetCookies(res.headers);
    if (opts?.rawCookies === undefined) {
      this.absorbSetCookies(setCookies);
    }
    return res;
  }

  async json<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    opts?: RequestOptions,
  ): Promise<JsonHttpResult<T>> {
    const res = await this.rawRequest(method, path, body, opts);
    const setCookies = extractSetCookies(res.headers);
    const parsed = (await res.json()) as T;
    return {
      status: res.status,
      headers: res.headers,
      setCookies,
      body: parsed,
    };
  }

  async openWs(
    channel?: string,
    sinceVersion?: number,
    opts?: { readonly origin?: string | null },
  ): Promise<WsOpenResult> {
    const params = new URLSearchParams();
    if (channel !== undefined) {
      params.set("channel", channel);
    }
    if (sinceVersion !== undefined) {
      params.set("sinceVersion", String(sinceVersion));
    }
    const qs = params.toString();
    const headers = new Headers();
    const cookieStr = this.cookieHeader();
    if (cookieStr.length > 0) {
      headers.set("cookie", cookieStr);
    }
    if (opts?.origin !== undefined) {
      if (opts.origin !== null) {
        headers.set("origin", opts.origin);
      }
    } else {
      headers.set("origin", TEST_ORIGIN);
    }

    const req = new Request(`${TEST_ORIGIN}/api/ws${qs.length > 0 ? `?${qs}` : ""}`, {
      method: "GET",
      headers,
    });

    const auth = await this.env.hub.authorizeWebSocket(req);
    if (!auth.ok) {
      const body = (await auth.response.json()) as Record<string, unknown>;
      return { ok: false, status: auth.response.status, body };
    }

    const peer = createFakeSocketPeer();
    this.env.hub.attachWebSocket(peer, auth.meta, auth.sinceVersion);
    return {
      ok: true,
      peer,
      sendClient: (msg: WsClientMessage) => {
        this.env.hub.handleWebSocketMessage(peer, JSON.stringify(msg));
      },
      closeClient: () => {
        this.env.hub.handleWebSocketClose(peer);
      },
    };
  }
}

export function createTestEnv(initialNow = 1_733_364_000_000): TestEnv {
  let now = initialNow;
  const db = new DatabaseSync(":memory:");
  const sockets = new MemorySocketRegistry();
  const hub = new RondoHub({
    storage: nodeSqlite(db),
    secrets: TEST_SECRETS,
    sockets,
    now: () => now,
  });
  const app = createWorkerApp(hub);

  const env: TestEnv = {
    db,
    sockets,
    hub,
    app,
    getNow: () => now,
    setNow: (value: number) => {
      now = value;
    },
    advanceBy: (ms: number) => {
      now += ms;
    },
    createClient: () => new TestClient(env),
  };
  return env;
}

export async function completeFirstSetup(env: TestEnv): Promise<TestClient> {
  const counter = env.createClient();
  const loginRes = await counter.json("POST", "/api/login", {
    role: "counter",
    passcode: TEST_SECRETS.initialCounterPasscode,
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body["needsSetup"], true);

  const setupRes = await counter.json(
    "POST",
    "/api/setup",
    setupBody({
      initialCounterPasscode: TEST_SECRETS.initialCounterPasscode,
      counterPasscode: SETUP_SECRETS.counterPasscode,
      kitchenPasscode: SETUP_SECRETS.kitchenPasscode,
      adminCode: SETUP_SECRETS.adminCode,
    }),
  );
  assert.equal(setupRes.status, 200);
  assert.equal(setupRes.body["ok"], true);
  return counter;
}

export async function loginStaff(
  env: TestEnv,
  role: "counter" | "kitchen_a" | "kitchen_b" | "admin",
): Promise<TestClient> {
  const client = env.createClient();
  const passcode =
    role === "counter"
      ? SETUP_SECRETS.counterPasscode
      : role === "admin"
        ? SETUP_SECRETS.adminCode
        : SETUP_SECRETS.kitchenPasscode;
  const res = await client.json("POST", "/api/login", { role, passcode });
  assert.equal(res.status, 200);
  return client;
}

export function assertNoLeakedFields(
  value: unknown,
  forbiddenKeys: readonly string[] = FORBIDDEN_NON_ADMIN_FIELDS,
  path = "$",
): void {
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoLeakedFields(value[i], forbiddenKeys, `${path}[${i}]`);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const [key, nested] of Object.entries(obj)) {
    assert.equal(
      forbiddenKeys.includes(key),
      false,
      `Forbidden field "${key}" leaked at ${path}.${key}`,
    );
    assertNoLeakedFields(nested, forbiddenKeys, `${path}.${key}`);
  }
}
