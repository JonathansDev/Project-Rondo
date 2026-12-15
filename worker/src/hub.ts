import {
  API_ERROR_CODES,
  MAX_ORDERS_PER_IP_PER_WINDOW,
  NEW_ORDER_WINDOW_MS,
  ORDER_RATE_LIMITED_MESSAGE,
  WS_CHANNELS,
  clearRecords,
  toClearedIdempotencyRecord,
  createInitialState,
  generateAdminReport,
  getAdminMenu,
  getCounterMenu,
  getCounterOrders,
  getCustomerOrders,
  getKitchenOrders,
  getMenuCategories,
  getPublicBoardView,
  type AuditActionType,
  type AuditActor,
  type AuditEvent,
  type DomainState,
  type IdempotencyRecord,
  type InternalMenuItem,
  type InternalOrder,
  type MutationContext,
  type MutationOutcome,
  type StaffRole,
  type WsChannel,
  type WsServerMessage,
  type WsSnapshotPayload,
} from "../../core/src/index.ts";
import { Auth, type SecretChange, type Session } from "./auth.ts";
import { endOfBusinessDay, type Clock } from "./clock.ts";
import {
  issueDeviceId,
  readCookie,
  readDeviceId,
  serializeCookie,
} from "./crypto.ts";
import {
  errorResponse,
  hasSameOrigin,
  isMutating,
  notFoundResponse,
} from "./http.ts";
import { applySchema } from "./schema.ts";
import {
  MemorySocketRegistry,
  decodeSocketTags,
  encodeSocketTags,
  type SocketMeta,
  type SocketPeer,
  type SocketRegistry,
} from "./sockets.ts";
import { Db, type SqlStorageLike } from "./storage.ts";
import { DEVICE_COOKIE, SESSION_COOKIE } from "./cookies.ts";
import { handleAdminRoutes } from "./routes/admin.ts";
import { handleAuthRoutes } from "./routes/auth.ts";
import { handleCounterRoutes } from "./routes/counter.ts";
import type { DomainMutationResult, RequestContext, RouteHost } from "./routes/host.ts";
import { handleKitchenRoutes } from "./routes/kitchen.ts";
import { isWsChannel, kitchenForRole, parseNonNegativeIntParam } from "./routes/params.ts";
import { handleCustomerRoutes } from "./routes/customer.ts";

export { DEVICE_COOKIE, SESSION_COOKIE };
export const WS_CLOSE_SESSION_INVALIDATED = 4001;

const DEVICE_COOKIE_MAX_AGE_SECONDS = 86_400;

/** Route groups in the order the hub tries them; the first non-null answer wins. */
const ROUTE_GROUPS: readonly ((host: RouteHost, ctx: RequestContext) => Promise<Response | null>)[] = [
  handleCustomerRoutes,
  handleAuthRoutes,
  handleCounterRoutes,
  handleKitchenRoutes,
  handleAdminRoutes,
];

export interface RondoSecrets {
  readonly passcodeKey: string;
  readonly deviceKey: string;
  readonly initialCounterPasscode: string;
}

export interface RondoHubOptions {
  readonly storage: SqlStorageLike;
  readonly secrets: RondoSecrets;
  readonly sockets?: SocketRegistry;
  readonly now?: Clock;
}

export interface VersionedEvent {
  readonly version: number;
  readonly at: number;
  readonly summary: string;
}

export type WsAuthResult =
  | {
      readonly ok: true;
      readonly meta: SocketMeta;
      readonly sinceVersion: number | null;
      readonly headers: Headers;
    }
  | { readonly ok: false; readonly response: Response };

interface AuditRow {
  event_id: string | null;
  seq: number;
  at: number;
  actor: AuditActor;
  action: AuditActionType;
  target_id: string | null;
  details: string;
}

interface EventRow {
  version: number;
  at: number;
  summary: string;
}

/**
 * Core Durable Object engine: persists every change to SQLite before replying,
 * delegates all business rules to `core/`, enforces auth and role filtering,
 * and broadcasts versioned snapshots over WebSockets.
 */
export class RondoHub {
  private readonly db: Db;
  private readonly secrets: RondoSecrets;
  private readonly sockets: SocketRegistry;
  private readonly now: Clock;
  private readonly auth: Auth;
  private state: DomainState;
  private version: number;
  private readonly routeHost: RouteHost;

  constructor(options: RondoHubOptions) {
    this.db = new Db(options.storage);
    this.secrets = options.secrets;
    this.sockets = options.sockets ?? new MemorySocketRegistry();
    this.now = options.now ?? (() => Date.now());
    applySchema(this.db);
    this.auth = new Auth(
      this.db,
      {
        passcodeKey: options.secrets.passcodeKey,
        initialCounterPasscode: options.secrets.initialCounterPasscode,
      },
      this.now,
    );
    const loaded = this.loadStateFromDb();
    this.state = loaded.state;
    this.version = loaded.version;
    this.routeHost = this.createRouteHost();
  }

  /** Lends the route modules what they need without making it public. */
  private createRouteHost(): RouteHost {
    // The getters below need the hub itself, not the object literal.
    const hub = this;
    return {
      get state() {
        return hub.state;
      },
      get version() {
        return hub.version;
      },
      auth: hub.auth,
      deviceKey: hub.secrets.deviceKey,
      now: () => hub.now(),
      ensureDevice: (cookieHeader, headers) => hub.ensureDevice(cookieHeader, headers),
      requireStaff: (session, allowedRoles, headers) => hub.requireStaff(session, allowedRoles, headers),
      runDomainMutation: (actionId, actor, mutate, notifyChannels, customerDeviceFilter) =>
        hub.runDomainMutation(actionId, actor, mutate, notifyChannels, customerDeviceFilter),
      lookupIdempotency: (actionId, now) => hub.lookupIdempotency(actionId, now),
      networkOrderRetryAfter: (networkHash, now) => hub.networkOrderRetryAfter(networkHash, now),
      recordNetworkOrder: (networkHash, at) => {
        hub.db.run("INSERT INTO network_orders (network_hash, at) VALUES (?, ?)", networkHash, at);
      },
      orderRateLimitedResponse: (retryAfterSeconds, headers) => hub.orderRateLimitedResponse(retryAfterSeconds, headers),
      authFailureResponse: (reason, retryAfterSeconds, headers) =>
        hub.authFailureResponse(reason, retryAfterSeconds, headers),
      secretChangeErrorResponse: (result, headers) => hub.secretChangeErrorResponse(result, headers),
      recordAuthAudit: (actor, action, targetId, details) => hub.recordAuthAudit(actor, action, targetId, details),
      readAuditEvents: (limit) => hub.readAuditEvents(limit),
      clearAllRecords: () => hub.clearAllRecords(),
      closeSocketsForRoles: (roles) => hub.closeSocketsForRoles(roles),
      closeSocketsForSession: (tokenHash) => hub.closeSocketsForSession(tokenHash),
    };
  }

  getVersion(): number {
    return this.version;
  }

  getEventsSince(sinceVersion: number): VersionedEvent[] {
    const rows = this.db.all<EventRow>(
      "SELECT version, at, summary FROM events WHERE version > ? ORDER BY version ASC",
      sinceVersion,
    );
    return rows.map((row) => ({ version: row.version, at: row.at, summary: row.summary }));
  }

  async handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method.toUpperCase();

    if (isMutating(method) && !hasSameOrigin(request)) {
      return errorResponse(API_ERROR_CODES.INVALID_ORIGIN, "來源網域不符，請求已拒絕");
    }

    const headers = new Headers();
    const cookieHeader = request.headers.get("cookie");
    const context: RequestContext = {
      request,
      url,
      pathname,
      method,
      headers,
      cookieHeader,
      session: await this.auth.authenticate(readCookie(cookieHeader, SESSION_COOKIE)),
    };
    for (const handle of ROUTE_GROUPS) {
      const response = await handle(this.routeHost, context);
      if (response !== null) {
        return response;
      }
    }
    return notFoundResponse(headers);
  }

  /** Authorizes a WebSocket upgrade request and builds its role-scoped tags. */
  async authorizeWebSocket(request: Request): Promise<WsAuthResult> {
    if (request.headers.get("origin") !== null && !hasSameOrigin(request)) {
      return {
        ok: false,
        response: errorResponse(API_ERROR_CODES.INVALID_ORIGIN, "來源網域不符，請求已拒絕"),
      };
    }

    const url = new URL(request.url);
    const cookieHeader = request.headers.get("cookie");
    const headers = new Headers();
    const session = await this.auth.authenticate(readCookie(cookieHeader, SESSION_COOKIE));

    const rawChannel = url.searchParams.get("channel");
    let channel: WsChannel;
    if (rawChannel === null) {
      if (session !== null && !session.needsSetup && this.auth.isSetupComplete()) {
        channel =
          session.role === "counter"
            ? "counter"
            : session.role === "admin"
              ? "admin"
              : "kitchen";
      } else {
        channel = "board";
      }
    } else if (isWsChannel(rawChannel)) {
      channel = rawChannel;
    } else {
      return {
        ok: false,
        response: errorResponse(API_ERROR_CODES.INVALID_INPUT, "無效的即時頻道"),
      };
    }

    const sinceVersion = parseNonNegativeIntParam(url.searchParams.get("sinceVersion"));

    if (channel === "board") {
      return {
        ok: true,
        meta: { channel: "board", deviceId: null, role: null, kitchen: null, sessionHash: null },
        sinceVersion,
        headers,
      };
    }

    if (channel === "customer") {
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      return {
        ok: true,
        meta: { channel: "customer", deviceId, role: null, kitchen: null, sessionHash: null },
        sinceVersion,
        headers,
      };
    }

    const allowedRoles: StaffRole[] =
      channel === "counter"
        ? ["counter"]
        : channel === "admin"
          ? ["admin"]
          : ["kitchen_a", "kitchen_b"];
    const denied = this.requireStaff(session, allowedRoles, headers);
    if (denied !== null) {
      return { ok: false, response: denied };
    }

    return {
      ok: true,
      meta: {
        channel,
        deviceId: null,
        role: session!.role,
        kitchen: kitchenForRole(session!.role),
        sessionHash: session!.tokenHash,
      },
      sinceVersion,
      headers,
    };
  }

  /** Registers an accepted socket and immediately catches it up when behind. */
  attachWebSocket(socket: SocketPeer, meta: SocketMeta, sinceVersion: number | null): void {
    this.sockets.accept(socket, encodeSocketTags(meta));
    if (sinceVersion === null || this.version > sinceVersion) {
      this.sendSnapshot(socket, meta);
    }
  }

  /** Handles an incoming client WebSocket frame (including after hibernation). */
  handleWebSocketMessage(socket: SocketPeer, raw: string | ArrayBuffer): void {
    const meta = decodeSocketTags(this.sockets.getTags(socket));
    if (meta === null) {
      socket.close(WS_CLOSE_SESSION_INVALIDATED, "Unknown channel");
      this.sockets.remove(socket);
      return;
    }
    if (meta.sessionHash !== null) {
      const active = this.auth.authenticateByHash(meta.sessionHash);
      if (active === null || active.needsSetup || !this.auth.isSetupComplete()) {
        socket.close(WS_CLOSE_SESSION_INVALIDATED, "Session invalidated");
        this.sockets.remove(socket);
        return;
      }
    }

    const text = typeof raw === "string" ? raw : new TextDecoder().decode(raw);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.sendWs(socket, {
        type: "error",
        code: API_ERROR_CODES.INVALID_INPUT,
        message: "訊息格式不正確",
      });
      return;
    }
    if (typeof parsed !== "object" || parsed === null) {
      this.sendWs(socket, {
        type: "error",
        code: API_ERROR_CODES.INVALID_INPUT,
        message: "訊息格式不正確",
      });
      return;
    }

    const msg = parsed as Record<string, unknown>;
    if (msg["type"] === "ping") {
      this.sendWs(socket, { type: "pong", now: this.now() });
      return;
    }
    if (
      msg["type"] === "sync" &&
      typeof msg["sinceVersion"] === "number" &&
      Number.isSafeInteger(msg["sinceVersion"])
    ) {
      if (msg["sinceVersion"] < 0 || this.version > msg["sinceVersion"]) {
        this.sendSnapshot(socket, meta);
      }
      return;
    }

    this.sendWs(socket, {
      type: "error",
      code: API_ERROR_CODES.INVALID_INPUT,
      message: "不支援的訊息類型",
    });
  }

  handleWebSocketClose(socket: SocketPeer): void {
    this.sockets.remove(socket);
  }

  private async ensureDevice(cookieHeader: string | null, headers: Headers): Promise<string> {
    const existing = await readDeviceId(
      this.secrets.deviceKey,
      readCookie(cookieHeader, DEVICE_COOKIE),
    );
    if (existing !== null) {
      return existing;
    }
    const signed = await issueDeviceId(this.secrets.deviceKey);
    headers.append(
      "set-cookie",
      serializeCookie(DEVICE_COOKIE, signed, "Lax", DEVICE_COOKIE_MAX_AGE_SECONDS),
    );
    return signed.slice(0, 32);
  }

  private requireStaff(
    session: Session | null,
    allowedRoles: readonly StaffRole[],
    headers: Headers,
  ): Response | null {
    if (session === null) {
      return errorResponse(API_ERROR_CODES.UNAUTHORIZED, "請先登入", undefined, headers);
    }
    if (!this.auth.isSetupComplete() || session.needsSetup) {
      return errorResponse(API_ERROR_CODES.SETUP_REQUIRED, "請先完成首次密碼設定", undefined, headers);
    }
    if (!allowedRoles.includes(session.role)) {
      return errorResponse(API_ERROR_CODES.FORBIDDEN, "沒有權限執行此操作", undefined, headers);
    }
    return null;
  }

  /**
   * Seconds until the network may order again, or null while it is under
   * `MAX_ORDERS_PER_IP_PER_WINDOW` orders in the last `NEW_ORDER_WINDOW_MS`.
   * Uses the same window as the site-wide cap in `createOrder`.
   */
  private networkOrderRetryAfter(networkHash: string, now: number): number | null {
    this.db.run("DELETE FROM network_orders WHERE at <= ?", now - NEW_ORDER_WINDOW_MS);
    const row = this.db.get<{ count: number; oldest: number | null }>(
      "SELECT COUNT(*) AS count, MIN(at) AS oldest FROM network_orders WHERE network_hash = ?",
      networkHash,
    );
    if (row === undefined || row.oldest === null || row.count < MAX_ORDERS_PER_IP_PER_WINDOW) {
      return null;
    }
    return Math.max(1, Math.ceil((row.oldest + NEW_ORDER_WINDOW_MS - now) / 1000));
  }

  /** The refusal for both order limits (site-wide and per network), with a Retry-After header. */
  private orderRateLimitedResponse(retryAfterSeconds: number, headers: Headers): Response {
    const out = new Headers(headers);
    out.set("retry-after", String(retryAfterSeconds));
    return errorResponse(
      API_ERROR_CODES.ORDER_RATE_LIMITED,
      ORDER_RATE_LIMITED_MESSAGE,
      { retryAfterSeconds },
      out,
    );
  }

  private authFailureResponse(
    reason: "invalid" | "locked" | "rate_limited" | "setup_required",
    retryAfterSeconds: number | undefined,
    headers: Headers,
  ): Response {
    if (reason === "setup_required") {
      return errorResponse(API_ERROR_CODES.SETUP_REQUIRED, "請先由櫃檯完成首次密碼設定", undefined, headers);
    }
    if (reason === "locked" || reason === "rate_limited") {
      const out = new Headers(headers);
      if (retryAfterSeconds !== undefined) {
        out.set("retry-after", String(retryAfterSeconds));
      }
      const message =
        reason === "locked"
          ? "連續輸入錯誤次數過多，請 5 分鐘後再試"
          : "目前登入嘗試次數過多，請稍後再試";
      return errorResponse(
        API_ERROR_CODES.RATE_LIMITED,
        message,
        retryAfterSeconds !== undefined ? { retryAfterSeconds } : undefined,
        out,
      );
    }
    return errorResponse(API_ERROR_CODES.INVALID_PASSCODE, "通行碼或密碼不正確", undefined, headers);
  }

  private secretChangeErrorResponse(
    result: Exclude<SecretChange, { ok: true }>,
    headers: Headers,
  ): Response {
    switch (result.reason) {
      case "already_setup":
        return errorResponse(API_ERROR_CODES.SETUP_ALREADY_COMPLETED, "已完成首次設定，無法重複設定", undefined, headers);
      case "setup_required":
        return errorResponse(API_ERROR_CODES.SETUP_REQUIRED, "請先完成首次密碼設定", undefined, headers);
      case "forbidden":
        return errorResponse(API_ERROR_CODES.FORBIDDEN, "沒有權限執行此操作", undefined, headers);
      case "invalid_secret":
        return errorResponse(API_ERROR_CODES.WEAK_PASSCODE, "通行碼與管理密碼至少需 6 個字元", undefined, headers);
      case "invalid":
      case "locked":
      case "rate_limited":
        return this.authFailureResponse(result.reason, result.retryAfterSeconds, headers);
    }
  }

  private runDomainMutation<TResult>(
    actionId: unknown,
    actor: AuditActor,
    mutate: (state: DomainState, ctx: MutationContext) => MutationOutcome<TResult>,
    notifyChannels: readonly WsChannel[],
    customerDeviceFilter?: string,
  ): DomainMutationResult<TResult> {
    const now = this.now();
    const existingIdempotency = this.lookupIdempotency(actionId, now);
    const outcome = mutate(this.state, {
      now,
      actor,
      existingIdempotency,
      recordIdempotencyInState: false,
      recordAuditInState: false,
    });
    if (!outcome.ok) {
      return outcome;
    }
    if (outcome.deduplicated) {
      return { ok: true, outcome, version: this.version };
    }

    const nextVersion = this.version + 1;
    const expiresAt = endOfBusinessDay(now);

    this.db.transaction(() => {
      for (const menuId of outcome.changes.upsertedMenuItemIds) {
        const item = outcome.state.menu[menuId];
        if (item !== undefined) {
          this.db.run(
            "INSERT INTO menu_items (id, position, data) VALUES (?, ?, ?) " +
              "ON CONFLICT(id) DO UPDATE SET position = excluded.position, data = excluded.data",
            item.id,
            item.sortOrder,
            JSON.stringify(item),
          );
        }
      }

      for (const orderId of outcome.changes.upsertedOrderIds) {
        const order = outcome.state.orders[orderId];
        if (order !== undefined) {
          this.db.run(
            "INSERT INTO orders (id, device_id, status, created_at, data) VALUES (?, ?, ?, ?, ?) " +
              "ON CONFLICT(id) DO UPDATE SET device_id = excluded.device_id, status = excluded.status, " +
              "created_at = excluded.created_at, data = excluded.data",
            order.id,
            order.deviceId,
            order.status,
            order.createdAt,
            JSON.stringify(order),
          );
        }
      }

      if (outcome.changes.countersChanged) {
        this.writeCounter("nextPaymentCode", outcome.state.counters.nextPaymentCode);
        this.writeCounter("nextPickupCode", outcome.state.counters.nextPickupCode);
        this.writeCounter("nextOrderSeq", outcome.state.counters.nextOrderSeq);
        this.writeCounter("nextMenuItemSeq", outcome.state.counters.nextMenuItemSeq);
        this.writeCounter("nextEventSeq", outcome.state.counters.nextEventSeq);
      }

      if (outcome.changes.cashChanged) {
        this.writeCash("openingCash", outcome.state.cash.openingCash);
        this.writeCash("actualCash", outcome.state.cash.actualCash);
      }

      if (outcome.changes.settingsChanged) {
        this.writeSetting("categoriesEnabled", outcome.state.settings.categoriesEnabled ? "1" : "0");
      }

      for (const event of outcome.events) {
        this.db.run(
          "INSERT INTO audit_log (event_id, at, actor, action, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
          event.id,
          event.timestamp,
          event.actor,
          event.action,
          event.targetId,
          JSON.stringify(event.details),
        );
      }

      if (outcome.changes.idempotencyRecorded) {
        this.db.run(
          "INSERT INTO idempotency (scope_key, payload_hash, record, expires_at) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT(scope_key) DO UPDATE SET payload_hash = excluded.payload_hash, " +
            "record = excluded.record, expires_at = excluded.expires_at",
          outcome.idempotencyRecord.actionId,
          outcome.idempotencyRecord.payloadFingerprint,
          JSON.stringify(outcome.idempotencyRecord),
          expiresAt,
        );
      }

      this.writeCounter("version", nextVersion);
      this.db.run(
        "INSERT INTO events (version, at, summary) VALUES (?, ?, ?)",
        nextVersion,
        now,
        JSON.stringify({
          action: outcome.idempotencyRecord.actionType,
          orders: outcome.changes.upsertedOrderIds,
          menu: outcome.changes.upsertedMenuItemIds,
        }),
      );
    });

    this.state = outcome.state;
    this.version = nextVersion;
    this.broadcast(notifyChannels, customerDeviceFilter);
    return { ok: true, outcome, version: this.version };
  }

  /**
   * Permanently deletes every order, both cash amounts and the audit log,
   * restarts payment and pickup codes, and pushes the emptied state to every
   * screen. Remembered action ids keep only their id, type and fingerprint
   * until they expire as before, so a phone resending a request from before
   * the deletion is refused instead of opening a new order. Returns how many
   * orders were deleted.
   */
  private clearAllRecords(): number {
    const deletedOrders = Object.keys(this.state.orders).length;
    const next = clearRecords(this.state);
    const nextVersion = this.version + 1;
    const now = this.now();
    this.db.transaction(() => {
      this.db.run("DELETE FROM orders");
      this.db.run("DELETE FROM audit_log");
      this.clearIdempotencyRecords(now);
      this.db.run("DELETE FROM events");
      this.writeCounter("nextPaymentCode", next.counters.nextPaymentCode);
      this.writeCounter("nextPickupCode", next.counters.nextPickupCode);
      this.writeCash("openingCash", next.cash.openingCash);
      this.writeCash("actualCash", next.cash.actualCash);
      this.writeCounter("version", nextVersion);
      this.db.run(
        "INSERT INTO events (version, at, summary) VALUES (?, ?, ?)",
        nextVersion,
        now,
        JSON.stringify({ action: "clear_records", orders: [], menu: [] }),
      );
    });
    this.state = next;
    this.version = nextVersion;
    this.broadcast(WS_CHANNELS);
    return deletedOrders;
  }

  /** Drops expired action records and strips the result from the rest. */
  private clearIdempotencyRecords(now: number): void {
    this.db.run("DELETE FROM idempotency WHERE expires_at <= ?", now);
    const rows = this.db.all<{ scope_key: string; record: string }>(
      "SELECT scope_key, record FROM idempotency",
    );
    for (const row of rows) {
      const cleared = toClearedIdempotencyRecord(JSON.parse(row.record) as IdempotencyRecord);
      this.db.run(
        "UPDATE idempotency SET record = ? WHERE scope_key = ?",
        JSON.stringify(cleared),
        row.scope_key,
      );
    }
  }

  private recordAuthAudit(
    actor: AuditActor,
    action: AuditActionType,
    targetId: string | null,
    details: Readonly<Record<string, unknown>>,
  ): void {
    const now = this.now();
    const seq = this.state.counters.nextEventSeq;
    const eventId = `evt_${String(seq).padStart(6, "0")}`;
    this.db.transaction(() => {
      this.db.run(
        "INSERT INTO audit_log (event_id, at, actor, action, target_id, details) VALUES (?, ?, ?, ?, ?, ?)",
        eventId,
        now,
        actor,
        action,
        targetId,
        JSON.stringify(details),
      );
      this.writeCounter("nextEventSeq", seq + 1);
    });
    this.state = {
      ...this.state,
      counters: {
        ...this.state.counters,
        nextEventSeq: seq + 1,
      },
    };
  }

  private lookupIdempotency(actionId: unknown, now: number): IdempotencyRecord | null {
    if (typeof actionId !== "string") {
      return null;
    }
    const trimmed = actionId.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const row = this.db.get<{ record: string; expires_at: number }>(
      "SELECT record, expires_at FROM idempotency WHERE scope_key = ?",
      trimmed,
    );
    if (row === undefined) {
      return null;
    }
    if (row.expires_at <= now) {
      this.db.run("DELETE FROM idempotency WHERE scope_key = ?", trimmed);
      return null;
    }
    return JSON.parse(row.record) as IdempotencyRecord;
  }

  private readAuditEvents(limit: number): AuditEvent[] {
    const rows = this.db.all<AuditRow>(
      "SELECT seq, event_id, at, actor, action, target_id, details FROM audit_log ORDER BY seq DESC LIMIT ?",
      limit,
    );
    rows.reverse();
    return rows.map((row) => ({
      id: row.event_id ?? `evt_${String(row.seq).padStart(6, "0")}`,
      timestamp: row.at,
      actor: row.actor,
      action: row.action,
      targetId: row.target_id,
      details: JSON.parse(row.details) as Readonly<Record<string, unknown>>,
    }));
  }

  private loadStateFromDb(): { state: DomainState; version: number } {
    const initial = createInitialState();
    const menu: Record<string, InternalMenuItem> = {};
    for (const row of this.db.all<{ data: string }>("SELECT data FROM menu_items ORDER BY position ASC, id ASC")) {
      const item = JSON.parse(row.data) as InternalMenuItem;
      menu[item.id] = item;
    }

    const orders: Record<string, InternalOrder> = {};
    for (const row of this.db.all<{ data: string }>("SELECT data FROM orders ORDER BY created_at ASC, id ASC")) {
      const order = JSON.parse(row.data) as InternalOrder;
      orders[order.id] = order;
    }

    const counterMap = new Map<string, number>();
    for (const row of this.db.all<{ key: string; value: number }>("SELECT key, value FROM counters")) {
      counterMap.set(row.key, row.value);
    }

    const cashMap = new Map<string, number | null>();
    for (const row of this.db.all<{ key: string; value: number | null }>("SELECT key, value FROM cash_settings")) {
      cashMap.set(row.key, row.value);
    }

    const settingMap = new Map<string, string>();
    for (const row of this.db.all<{ key: string; value: string }>("SELECT key, value FROM app_settings")) {
      settingMap.set(row.key, row.value);
    }

    const state: DomainState = {
      menu,
      orders,
      counters: {
        nextPaymentCode: counterMap.get("nextPaymentCode") ?? initial.counters.nextPaymentCode,
        nextPickupCode: counterMap.get("nextPickupCode") ?? initial.counters.nextPickupCode,
        nextOrderSeq: counterMap.get("nextOrderSeq") ?? initial.counters.nextOrderSeq,
        nextMenuItemSeq: counterMap.get("nextMenuItemSeq") ?? initial.counters.nextMenuItemSeq,
        nextEventSeq: counterMap.get("nextEventSeq") ?? initial.counters.nextEventSeq,
      },
      cash: {
        openingCash: cashMap.get("openingCash") ?? initial.cash.openingCash,
        actualCash: cashMap.has("actualCash") ? (cashMap.get("actualCash") ?? null) : initial.cash.actualCash,
      },
      settings: {
        categoriesEnabled: settingMap.get("categoriesEnabled") === "1",
      },
      idempotency: {},
      auditLog: [],
    };
    const version = counterMap.get("version") ?? 0;
    return { state, version };
  }

  private writeCounter(key: string, value: number): void {
    this.db.run(
      "INSERT INTO counters (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  private writeCash(key: string, value: number | null): void {
    this.db.run(
      "INSERT INTO cash_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  private writeSetting(key: string, value: string): void {
    this.db.run(
      "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  private buildSnapshot(meta: SocketMeta): WsSnapshotPayload {
    switch (meta.channel) {
      case "board":
        return {
          channel: "board",
          board: getPublicBoardView(this.state),
        };
      case "customer":
        return {
          channel: "customer",
          board: getPublicBoardView(this.state),
          orders: meta.deviceId !== null ? getCustomerOrders(this.state, meta.deviceId) : [],
        };
      case "counter": {
        const menu = getCounterMenu(this.state);
        return {
          channel: "counter",
          orders: getCounterOrders(this.state, this.now()),
          menu,
          categoriesEnabled: this.state.settings.categoriesEnabled,
          categories: getMenuCategories(menu),
        };
      }
      case "kitchen": {
        const kitchen = meta.kitchen ?? "A";
        return {
          channel: "kitchen",
          kitchen,
          orders: getKitchenOrders(this.state, kitchen),
        };
      }
      case "admin":
        return {
          channel: "admin",
          report: generateAdminReport(this.state),
          menu: getAdminMenu(this.state),
        };
    }
  }

  private sendSnapshot(socket: SocketPeer, meta: SocketMeta): void {
    this.sendWs(socket, {
      type: "snapshot",
      version: this.version,
      payload: this.buildSnapshot(meta),
    });
  }

  private sendWs(socket: SocketPeer, message: WsServerMessage): void {
    try {
      socket.send(JSON.stringify(message));
    } catch {
      this.sockets.remove(socket);
    }
  }

  private broadcast(channels: readonly WsChannel[], customerDeviceFilter?: string): void {
    for (const channel of channels) {
      const tag =
        channel === "customer" && customerDeviceFilter !== undefined
          ? `device:${customerDeviceFilter}`
          : `channel:${channel}`;
      for (const socket of this.sockets.getSockets(tag)) {
        const meta = decodeSocketTags(this.sockets.getTags(socket));
        if (meta === null) {
          continue;
        }
        if (meta.sessionHash !== null) {
          const active = this.auth.authenticateByHash(meta.sessionHash);
          if (active === null || active.needsSetup || !this.auth.isSetupComplete()) {
            this.closeQuietly(socket, WS_CLOSE_SESSION_INVALIDATED, "Session invalidated");
            this.sockets.remove(socket);
            continue;
          }
        }
        this.sendSnapshot(socket, meta);
      }
    }
  }

  private closeSocketsForRoles(roles: readonly StaffRole[]): void {
    for (const role of roles) {
      for (const socket of this.sockets.getSockets(`role:${role}`)) {
        this.closeQuietly(socket, WS_CLOSE_SESSION_INVALIDATED, "Session invalidated");
        this.sockets.remove(socket);
      }
    }
  }

  private closeSocketsForSession(tokenHash: string): void {
    for (const socket of this.sockets.getSockets(`session:${tokenHash}`)) {
      this.closeQuietly(socket, WS_CLOSE_SESSION_INVALIDATED, "Session invalidated");
      this.sockets.remove(socket);
    }
  }

  private closeQuietly(socket: SocketPeer, code: number, reason: string): void {
    try {
      socket.close(code, reason);
    } catch {
      // Ignore already-closed sockets.
    }
  }
}
