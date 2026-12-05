import {
  API_ERROR_CODES,
  API_ROUTES,
  MAX_ORDERS_PER_IP_PER_WINDOW,
  NEW_ORDER_WINDOW_MS,
  ORDER_RATE_LIMITED_MESSAGE,
  STAFF_ROLES,
  UNPAID_SINK_MS,
  WS_CHANNELS,
  clearRecords,
  completeOrder,
  confirmOrder,
  createDirectOrder,
  createInitialState,
  createMenuItem,
  createOrder,
  generateAdminReport,
  generateReportCsv,
  getAdminMenu,
  getCounterMenu,
  getCounterOrders,
  getCustomerOrders,
  getKitchenOrders,
  getMenuCategories,
  getPublicBoardView,
  getPublicMenu,
  getVoidableOrders,
  kitchenComplete,
  payOrder,
  searchCounterOrders,
  setActualCash,
  setCategoriesEnabled,
  setOpeningCash,
  toAdminMenuItem,
  toAdminOrder,
  toCounterMenuItem,
  toCounterOrder,
  toCustomerOrder,
  undoOrder,
  updateMenuItem,
  updateMenuItemCost,
  voidOverdueOrders,
  type AdminEventsResponse,
  type AdminMenuMutationResponse,
  type AdminMenuResponse,
  type AdminReportResponse,
  type AuditActionType,
  type AuditActor,
  type AuditEvent,
  type BoardResponse,
  type ClearRecordsResponse,
  type CounterMenuMutationResponse,
  type CounterMenuResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CounterOverdueCountResponse,
  type CounterSearchResponse,
  type CreateDirectOrderResponse,
  type CreateOrderItemInput,
  type CreateOrderResponse,
  type DomainError,
  type DomainState,
  type IdempotencyRecord,
  type InternalMenuItem,
  type InternalOrder,
  type Kitchen,
  type KitchenCompleteResponse,
  type KitchenOrdersResponse,
  type LoginResponse,
  type LogoutResponse,
  type MenuOptionGroup,
  type MutationContext,
  type MutationOutcome,
  type MutationSuccess,
  type MyOrdersResponse,
  type PublicMenuResponse,
  type SessionResponse,
  type SetActualCashResponse,
  type SetCategoriesEnabledResponse,
  type SetOpeningCashResponse,
  type SetupResponse,
  type StaffRole,
  type UpdatePasscodeResponse,
  type VoidOverdueOrdersResponse,
  type WsChannel,
  type WsServerMessage,
  type WsSnapshotPayload,
} from "../../core/src/index.ts";
import { Auth, type IssuedSession, type SecretChange, type Session } from "./auth.ts";
import { endOfBusinessDay, type Clock } from "./clock.ts";
import {
  clearCookie,
  hashNetworkKey,
  issueDeviceId,
  readCookie,
  readDeviceId,
  serializeCookie,
} from "./crypto.ts";
import {
  errorResponse,
  hasSameOrigin,
  isMutating,
  jsonResponse,
  notFoundResponse,
  readJsonObject,
} from "./http.ts";
import { CLIENT_IP_HEADER, networkKey } from "./ip-limit.ts";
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

export const DEVICE_COOKIE = "__Host-rondo_device";
export const SESSION_COOKIE = "__Host-rondo_session";
export const WS_CLOSE_SESSION_INVALIDATED = 4001;

const DEVICE_COOKIE_MAX_AGE_SECONDS = 86_400;
const DEFAULT_AUDIT_LIMIT = 500;
const MAX_AUDIT_LIMIT = 2000;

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

function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

function isWsChannel(value: unknown): value is WsChannel {
  return typeof value === "string" && (WS_CHANNELS as readonly string[]).includes(value);
}

function isKitchen(value: unknown): value is Kitchen {
  return value === "A" || value === "B";
}

function kitchenForRole(role: StaffRole): Kitchen | null {
  if (role === "kitchen_a") {
    return "A";
  }
  if (role === "kitchen_b") {
    return "B";
  }
  return null;
}

function decodePathParam(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

function parseNonNegativeIntParam(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseOrderIdAction(pathname: string): { orderId: string; action: string } | null {
  const prefix = "/api/counter/orders/";
  if (!pathname.startsWith(prefix)) {
    return null;
  }
  const rest = pathname.slice(prefix.length).split("/");
  if (rest.length !== 2) {
    return null;
  }
  const [rawId, action] = rest;
  if (rawId === undefined || action === undefined) {
    return null;
  }
  const orderId = decodePathParam(rawId);
  if (orderId === null) {
    return null;
  }
  return { orderId, action };
}

function parseKitchenCompleteOrderId(pathname: string): string | null {
  const prefix = "/api/kitchen/orders/";
  const suffix = "/complete";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) {
    return null;
  }
  const middle = pathname.slice(prefix.length, pathname.length - suffix.length);
  if (middle.includes("/")) {
    return null;
  }
  return decodePathParam(middle);
}

function parseCounterMenuItemId(pathname: string): string | null {
  const prefix = "/api/counter/menu/";
  if (!pathname.startsWith(prefix)) {
    return null;
  }
  const middle = pathname.slice(prefix.length);
  if (middle.includes("/")) {
    return null;
  }
  return decodePathParam(middle);
}

function parseAdminMenuCostItemId(pathname: string): string | null {
  const prefix = "/api/admin/menu/";
  const suffix = "/cost";
  if (!pathname.startsWith(prefix) || !pathname.endsWith(suffix)) {
    return null;
  }
  const middle = pathname.slice(prefix.length, pathname.length - suffix.length);
  if (middle.includes("/")) {
    return null;
  }
  return decodePathParam(middle);
}

function attachSessionCookie(headers: Headers, issued: IssuedSession): void {
  headers.append("set-cookie", serializeCookie(SESSION_COOKIE, issued.token, "Strict", issued.maxAgeSeconds));
}

function clearSessionCookie(headers: Headers): void {
  headers.append("set-cookie", clearCookie(SESSION_COOKIE, "Strict"));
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
    const session = await this.auth.authenticate(readCookie(cookieHeader, SESSION_COOKIE));

    // Public and customer endpoints
    if (method === "GET" && pathname === API_ROUTES.menu) {
      await this.ensureDevice(cookieHeader, headers);
      const items = getPublicMenu(this.state);
      const body: PublicMenuResponse = {
        version: this.version,
        categoriesEnabled: this.state.settings.categoriesEnabled,
        categories: getMenuCategories(items),
        items,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.myOrders) {
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      const body: MyOrdersResponse = {
        version: this.version,
        orders: getCustomerOrders(this.state, deviceId),
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.orders) {
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const items = payload["items"] as readonly CreateOrderItemInput[];
      const note = payload["note"] as string | undefined;

      const network = networkKey(request.headers.get(CLIENT_IP_HEADER));
      const networkHash = network === null ? null : await hashNetworkKey(this.secrets.deviceKey, network);
      if (networkHash !== null && this.lookupIdempotency(actionId, this.now()) === null) {
        const retryAfterSeconds = this.networkOrderRetryAfter(networkHash, this.now());
        if (retryAfterSeconds !== null) {
          return this.orderRateLimitedResponse(retryAfterSeconds, headers);
        }
      }

      const res = this.runDomainMutation(
        actionId,
        "customer",
        (state, ctx) =>
          createOrder(
            state,
            {
              actionId: actionId as string,
              deviceId,
              items,
              note,
            },
            ctx,
          ),
        ["counter", "admin", "customer"],
        deviceId,
      );
      if (!res.ok) {
        const retryAfterSeconds = res.error.details?.["retryAfterSeconds"];
        if (res.error.code === API_ERROR_CODES.ORDER_RATE_LIMITED && typeof retryAfterSeconds === "number") {
          return this.orderRateLimitedResponse(retryAfterSeconds, headers);
        }
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      if (networkHash !== null && !res.outcome.deduplicated) {
        this.db.run("INSERT INTO network_orders (network_hash, at) VALUES (?, ?)", networkHash, this.now());
      }
      const body: CreateOrderResponse = {
        version: res.version,
        order: toCustomerOrder(res.outcome.result.order),
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 201, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.ws) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "此端點需要 WebSocket 連線", undefined, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.board) {
      const board = getPublicBoardView(this.state);
      const body: BoardResponse = {
        version: this.version,
        preparing: board.preparing,
        ready: board.ready,
      };
      return jsonResponse(body, 200, headers);
    }

    // Auth and setup endpoints
    if (method === "GET" && pathname === API_ROUTES.session) {
      await this.ensureDevice(cookieHeader, headers);
      const body: SessionResponse = {
        setupCompleted: this.auth.isSetupComplete(),
        role: session?.role ?? null,
        needsSetup: session?.needsSetup ?? false,
        expiresAt: session?.expiresAt ?? null,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.login) {
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const role = payload["role"];
      const passcode = payload["passcode"];
      if (!isStaffRole(role) || typeof passcode !== "string") {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請輸入有效的身分與通行碼", undefined, headers);
      }
      const result = await this.auth.login(deviceId, role, passcode);
      if (!result.ok) {
        this.recordAuthAudit(role, "login_failed", null, { reason: result.reason });
        return this.authFailureResponse(result.reason, result.reason === "locked" || result.reason === "rate_limited" ? result.retryAfterSeconds : undefined, headers);
      }
      this.recordAuthAudit(role, "login_success", null, { needsSetup: result.issued.session.needsSetup });
      attachSessionCookie(headers, result.issued);
      const body: LoginResponse = {
        role: result.issued.session.role,
        needsSetup: result.issued.session.needsSetup,
        expiresAt: result.issued.session.expiresAt,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.logout) {
      if (session !== null) {
        this.auth.logout(session);
        this.closeSocketsForSession(session.tokenHash);
        this.recordAuthAudit(session.role, "logout", null, {});
      }
      clearSessionCookie(headers);
      const body: LogoutResponse = { ok: true };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.setup) {
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const result = await this.auth.setup(deviceId, session, payload["initialCounterPasscode"], {
        counterPasscode: payload["counterPasscode"],
        kitchenPasscode: payload["kitchenPasscode"],
        adminPassword: payload["adminPassword"],
      });
      if (!result.ok) {
        this.recordAuthAudit("counter", "login_failed", null, { scope: "first_setup", reason: result.reason });
        return this.secretChangeErrorResponse(result, headers);
      }
      this.closeSocketsForRoles(result.closedRoles);
      this.recordAuthAudit("counter", "first_setup", null, {});
      if (result.issued !== null) {
        attachSessionCookie(headers, result.issued);
      }
      const body: SetupResponse = {
        ok: true,
        role: "counter",
        expiresAt: result.issued?.session.expiresAt ?? endOfBusinessDay(this.now()),
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.counterPasscode) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const result = await this.auth.changeStaffPasscode(session!, "counter", payload["passcode"]);
      if (!result.ok) {
        return this.secretChangeErrorResponse(result, headers);
      }
      this.closeSocketsForRoles(result.closedRoles);
      this.recordAuthAudit("counter", "update_counter_passcode", null, {});
      if (result.issued !== null) {
        attachSessionCookie(headers, result.issued);
      }
      const body: UpdatePasscodeResponse = { ok: true };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.kitchenPasscode) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const result = await this.auth.changeStaffPasscode(session!, "kitchen", payload["passcode"]);
      if (!result.ok) {
        return this.secretChangeErrorResponse(result, headers);
      }
      this.closeSocketsForRoles(result.closedRoles);
      this.recordAuthAudit("counter", "update_kitchen_passcode", null, {});
      const body: UpdatePasscodeResponse = { ok: true };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.adminAuth) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const result = await this.auth.changeAdminPassword(
        deviceId,
        session!,
        payload["currentPassword"],
        payload["newPassword"],
      );
      if (!result.ok) {
        return this.secretChangeErrorResponse(result, headers);
      }
      this.closeSocketsForRoles(result.closedRoles);
      this.recordAuthAudit("admin", "update_admin_password", null, {});
      if (result.issued !== null) {
        attachSessionCookie(headers, result.issued);
      }
      const body: UpdatePasscodeResponse = { ok: true };
      return jsonResponse(body, 200, headers);
    }

    // Counter endpoints
    if (method === "GET" && pathname === API_ROUTES.counterOrders) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const body: CounterOrdersResponse = {
        version: this.version,
        ...getCounterOrders(this.state, this.now()),
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.counterOverdueCount) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const body: CounterOverdueCountResponse = {
        version: this.version,
        count: getVoidableOrders(this.state, this.now()).length,
        thresholdMs: UNPAID_SINK_MS,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.counterVoidOverdue) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = this.runDomainMutation(
        actionId,
        "counter",
        (state, ctx) => voidOverdueOrders(state, { actionId: actionId as string }, ctx),
        ["counter", "customer", "admin"],
      );
      if (!res.ok) {
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      const body: VoidOverdueOrdersResponse = {
        version: res.version,
        voidedCount: res.outcome.result.voidedCount,
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.counterSearch) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const query = url.searchParams.get("q") ?? "";
      const body: CounterSearchResponse = {
        version: this.version,
        ...searchCounterOrders(this.state, query, this.now()),
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.counterDirectOrder) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const items = payload["items"] as readonly CreateOrderItemInput[];
      const note = payload["note"] as string | undefined;

      const res = this.runDomainMutation(
        actionId,
        "counter",
        (state, ctx) =>
          createDirectOrder(
            state,
            {
              actionId: actionId as string,
              items,
              note,
            },
            ctx,
          ),
        ["board", "customer", "counter", "kitchen", "admin"],
      );
      if (!res.ok) {
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      const body: CreateDirectOrderResponse = {
        version: res.version,
        order: toCounterOrder(res.outcome.result.order, this.now()),
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 201, headers);
    }

    if (method === "POST") {
      const counterAction = parseOrderIdAction(pathname);
      if (counterAction !== null) {
        const denied = this.requireStaff(session, ["counter"], headers);
        if (denied !== null) {
          return denied;
        }
        const payload = await readJsonObject(request);
        if (payload === null) {
          return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
        }
        const actionId = payload["actionId"];
        if (counterAction.action === "pay") {
          const res = this.runDomainMutation(
            actionId,
            "counter",
            (state, ctx) => payOrder(state, { actionId: actionId as string, orderId: counterAction.orderId }, ctx),
            ["board", "customer", "counter", "kitchen", "admin"],
          );
          if (!res.ok) {
            return errorResponse(res.error.code, res.error.message, res.error.details, headers);
          }
          const body: CounterOrderMutationResponse = {
            version: res.version,
            order: toCounterOrder(res.outcome.result.order, this.now()),
            deduplicated: res.outcome.deduplicated,
          };
          return jsonResponse(body, 200, headers);
        }
        if (counterAction.action === "confirm") {
          const res = this.runDomainMutation(
            actionId,
            "counter",
            (state, ctx) => confirmOrder(state, { actionId: actionId as string, orderId: counterAction.orderId }, ctx),
            ["board", "customer", "counter", "admin"],
          );
          if (!res.ok) {
            return errorResponse(res.error.code, res.error.message, res.error.details, headers);
          }
          const body: CounterOrderMutationResponse = {
            version: res.version,
            order: toCounterOrder(res.outcome.result.order, this.now()),
            deduplicated: res.outcome.deduplicated,
          };
          return jsonResponse(body, 200, headers);
        }
        if (counterAction.action === "complete") {
          const res = this.runDomainMutation(
            actionId,
            "counter",
            (state, ctx) => completeOrder(state, { actionId: actionId as string, orderId: counterAction.orderId }, ctx),
            ["board", "customer", "counter", "admin"],
          );
          if (!res.ok) {
            return errorResponse(res.error.code, res.error.message, res.error.details, headers);
          }
          const body: CounterOrderMutationResponse = {
            version: res.version,
            order: toCounterOrder(res.outcome.result.order, this.now()),
            deduplicated: res.outcome.deduplicated,
          };
          return jsonResponse(body, 200, headers);
        }
        if (counterAction.action === "undo") {
          const rawKitchen = payload["targetKitchen"];
          if (rawKitchen !== undefined && !isKitchen(rawKitchen)) {
            return errorResponse(API_ERROR_CODES.INVALID_KITCHEN, "廚房代號必須為 A 或 B", undefined, headers);
          }
          const res = this.runDomainMutation(
            actionId,
            "counter",
            (state, ctx) =>
              undoOrder(
                state,
                {
                  actionId: actionId as string,
                  orderId: counterAction.orderId,
                  targetKitchen: rawKitchen,
                },
                ctx,
              ),
            ["board", "customer", "counter", "kitchen", "admin"],
          );
          if (!res.ok) {
            return errorResponse(res.error.code, res.error.message, res.error.details, headers);
          }
          const body: CounterOrderMutationResponse = {
            version: res.version,
            order: toCounterOrder(res.outcome.result.order, this.now()),
            deduplicated: res.outcome.deduplicated,
          };
          return jsonResponse(body, 200, headers);
        }
      }
    }

    if (method === "GET" && pathname === API_ROUTES.counterMenu) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const items = getCounterMenu(this.state);
      const body: CounterMenuResponse = {
        version: this.version,
        categoriesEnabled: this.state.settings.categoriesEnabled,
        categories: getMenuCategories(items),
        items,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.counterMenu) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = this.runDomainMutation(
        actionId,
        "counter",
        (state, ctx) =>
          createMenuItem(
            state,
            {
              actionId: actionId as string,
              name: payload["name"] as string,
              price: payload["price"] as number,
              kitchen: payload["kitchen"] as Kitchen,
              paused: payload["paused"] as boolean | undefined,
              category: payload["category"] as string | null | undefined,
              optionGroups: payload["optionGroups"] as readonly MenuOptionGroup[] | undefined,
            },
            ctx,
          ),
        ["counter", "admin"],
      );
      if (!res.ok) {
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      const body: CounterMenuMutationResponse = {
        version: res.version,
        item: toCounterMenuItem(res.outcome.result.item),
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 201, headers);
    }

    if (method === "PUT" && pathname === API_ROUTES.counterCategories) {
      const denied = this.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = this.runDomainMutation(
        actionId,
        "counter",
        (state, ctx) =>
          setCategoriesEnabled(
            state,
            {
              actionId: actionId as string,
              categoriesEnabled: payload["categoriesEnabled"] as boolean,
              itemCategories: payload["itemCategories"] as Readonly<Record<string, string>> | undefined,
            },
            ctx,
          ),
        ["counter", "admin"],
      );
      if (!res.ok) {
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      const items = getCounterMenu(this.state);
      const body: SetCategoriesEnabledResponse = {
        version: res.version,
        categoriesEnabled: res.outcome.result.settings.categoriesEnabled,
        categories: getMenuCategories(items),
        items,
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "PUT") {
      const menuItemId = parseCounterMenuItemId(pathname);
      if (menuItemId !== null) {
        const denied = this.requireStaff(session, ["counter"], headers);
        if (denied !== null) {
          return denied;
        }
        const payload = await readJsonObject(request);
        if (payload === null) {
          return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
        }
        const actionId = payload["actionId"];
        const res = this.runDomainMutation(
          actionId,
          "counter",
          (state, ctx) =>
            updateMenuItem(
              state,
              {
                actionId: actionId as string,
                itemId: menuItemId,
                name: payload["name"] as string | undefined,
                price: payload["price"] as number | undefined,
                kitchen: payload["kitchen"] as Kitchen | undefined,
                paused: payload["paused"] as boolean | undefined,
                category: payload["category"] as string | null | undefined,
                optionGroups: payload["optionGroups"] as readonly MenuOptionGroup[] | undefined,
              },
              ctx,
            ),
          ["counter", "admin"],
        );
        if (!res.ok) {
          return errorResponse(res.error.code, res.error.message, res.error.details, headers);
        }
        const body: CounterMenuMutationResponse = {
          version: res.version,
          item: toCounterMenuItem(res.outcome.result.item),
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
    }

    // Kitchen endpoints
    if (method === "GET" && pathname === API_ROUTES.kitchenOrders) {
      const denied = this.requireStaff(session, ["kitchen_a", "kitchen_b"], headers);
      if (denied !== null) {
        return denied;
      }
      const kitchen = kitchenForRole(session!.role)!;
      const body: KitchenOrdersResponse = {
        version: this.version,
        kitchen,
        orders: getKitchenOrders(this.state, kitchen),
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST") {
      const orderId = parseKitchenCompleteOrderId(pathname);
      if (orderId !== null) {
        const denied = this.requireStaff(session, ["kitchen_a", "kitchen_b"], headers);
        if (denied !== null) {
          return denied;
        }
        const kitchen = kitchenForRole(session!.role)!;
        const payload = await readJsonObject(request);
        if (payload === null) {
          return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
        }
        const actionId = payload["actionId"];
        const res = this.runDomainMutation(
          actionId,
          session!.role,
          (state, ctx) =>
            kitchenComplete(
              state,
              {
                actionId: actionId as string,
                orderId,
                kitchen,
              },
              ctx,
            ),
          ["board", "customer", "counter", "kitchen", "admin"],
        );
        if (!res.ok) {
          return errorResponse(res.error.code, res.error.message, res.error.details, headers);
        }
        const body: KitchenCompleteResponse = {
          version: res.version,
          orderId: res.outcome.result.order.id,
          pickupCode: res.outcome.result.order.pickupCode ?? "",
          completedByKitchen: res.outcome.result.completedByKitchen,
          movedToWaitingCounter: res.outcome.result.movedToWaitingCounter,
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
    }

    // Admin endpoints
    if (method === "GET" && pathname === API_ROUTES.adminMenu) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const items = getAdminMenu(this.state);
      const body: AdminMenuResponse = {
        version: this.version,
        categoriesEnabled: this.state.settings.categoriesEnabled,
        categories: getMenuCategories(items),
        items,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "PUT") {
      const costItemId = parseAdminMenuCostItemId(pathname);
      if (costItemId !== null) {
        const denied = this.requireStaff(session, ["admin"], headers);
        if (denied !== null) {
          return denied;
        }
        const payload = await readJsonObject(request);
        if (payload === null) {
          return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
        }
        const actionId = payload["actionId"];
        const res = this.runDomainMutation(
          actionId,
          "admin",
          (state, ctx) =>
            updateMenuItemCost(
              state,
              {
                actionId: actionId as string,
                itemId: costItemId,
                cost: payload["cost"] as number | null,
              },
              ctx,
            ),
          ["admin"],
        );
        if (!res.ok) {
          return errorResponse(res.error.code, res.error.message, res.error.details, headers);
        }
        const body: AdminMenuMutationResponse = {
          version: res.version,
          item: toAdminMenuItem(res.outcome.result.item),
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
    }

    if (method === "PUT" && pathname === API_ROUTES.adminOpeningCash) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = this.runDomainMutation(
        actionId,
        "admin",
        (state, ctx) =>
          setOpeningCash(
            state,
            {
              actionId: actionId as string,
              amount: payload["amount"] as number,
            },
            ctx,
          ),
        ["admin"],
      );
      if (!res.ok) {
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      const body: SetOpeningCashResponse = {
        version: res.version,
        openingCash: res.outcome.result.cash.openingCash,
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "PUT" && pathname === API_ROUTES.adminActualCash) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = this.runDomainMutation(
        actionId,
        "admin",
        (state, ctx) =>
          setActualCash(
            state,
            {
              actionId: actionId as string,
              amount: payload["amount"] as number | null,
            },
            ctx,
          ),
        ["admin"],
      );
      if (!res.ok) {
        return errorResponse(res.error.code, res.error.message, res.error.details, headers);
      }
      const body: SetActualCashResponse = {
        version: res.version,
        actualCash: res.outcome.result.cash.actualCash,
        deduplicated: res.outcome.deduplicated,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.adminReport) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const orders = Object.values(this.state.orders)
        .sort((a, b) => (a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id.localeCompare(b.id)))
        .map(toAdminOrder);
      const body: AdminReportResponse = {
        version: this.version,
        report: generateAdminReport(this.state),
        orders,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "GET" && pathname === API_ROUTES.adminReportCsv) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const csv = generateReportCsv(this.state);
      const csvHeaders = new Headers(headers);
      csvHeaders.set("content-type", "text/csv; charset=utf-8");
      csvHeaders.set("content-disposition", 'attachment; filename="rondo-report.csv"');
      csvHeaders.set("cache-control", "no-store");
      csvHeaders.set("x-content-type-options", "nosniff");
      return new Response(csv, { status: 200, headers: csvHeaders });
    }

    if (method === "GET" && pathname === API_ROUTES.adminEvents) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const rawLimit = parseNonNegativeIntParam(url.searchParams.get("limit"));
      const limit =
        rawLimit !== null && rawLimit > 0 ? Math.min(rawLimit, MAX_AUDIT_LIMIT) : DEFAULT_AUDIT_LIMIT;
      const events = this.readAuditEvents(limit);
      const body: AdminEventsResponse = {
        version: this.version,
        events,
      };
      return jsonResponse(body, 200, headers);
    }

    if (method === "POST" && pathname === API_ROUTES.adminClearRecords) {
      const denied = this.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const deviceId = await this.ensureDevice(cookieHeader, headers);
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const confirmed = await this.auth.confirmAdminPassword(deviceId, session!, payload["password"]);
      if (!confirmed.ok) {
        if (confirmed.reason === "forbidden") {
          return errorResponse(API_ERROR_CODES.FORBIDDEN, "沒有權限執行此操作", undefined, headers);
        }
        this.recordAuthAudit("admin", "login_failed", null, { scope: "clear_records", reason: confirmed.reason });
        return this.authFailureResponse(
          confirmed.reason,
          confirmed.reason === "locked" || confirmed.reason === "rate_limited" ? confirmed.retryAfterSeconds : undefined,
          headers,
        );
      }
      const deletedOrders = this.clearAllRecords();
      this.recordAuthAudit("admin", "clear_records", null, { deletedOrders });
      const body: ClearRecordsResponse = { version: this.version, deletedOrders };
      return jsonResponse(body, 200, headers);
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
  ): { ok: true; outcome: MutationSuccess<TResult>; version: number } | { ok: false; error: DomainError } {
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
   * Permanently deletes every order, both cash amounts, the audit log and the
   * remembered action ids, restarts payment and pickup codes, and pushes the
   * emptied state to every screen. Returns how many orders were deleted.
   */
  private clearAllRecords(): number {
    const deletedOrders = Object.keys(this.state.orders).length;
    const next = clearRecords(this.state);
    const nextVersion = this.version + 1;
    const now = this.now();
    this.db.transaction(() => {
      this.db.run("DELETE FROM orders");
      this.db.run("DELETE FROM audit_log");
      this.db.run("DELETE FROM idempotency");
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
