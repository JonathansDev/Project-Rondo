import {
  API_ROUTES,
  type AdminEventsResponse,
  type AdminMenuMutationResponse,
  type AdminMenuResponse,
  type AdminReportResponse,
  type ApiErrorResponse,
  type BoardResponse,
  type CounterMenuMutationResponse,
  type CounterMenuResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CounterOverdueCountResponse,
  type CounterSearchResponse,
  type VoidOverdueOrdersResponse,
  type CreateDirectOrderRequest,
  type CreateDirectOrderResponse,
  type CreateMenuItemRequest,
  type CreateOrderRequest,
  type CreateOrderResponse,
  type KitchenCompleteResponse,
  type KitchenOrdersResponse,
  type LoginRequest,
  type LoginResponse,
  type LogoutResponse,
  type MyOrdersResponse,
  type OrderActionRequest,
  type PriceMismatchDetails,
  type PublicMenuResponse,
  type SessionResponse,
  type SetActualCashRequest,
  type SetActualCashResponse,
  type SetCategoriesEnabledRequest,
  type SetCategoriesEnabledResponse,
  type SetOpeningCashRequest,
  type SetOpeningCashResponse,
  type SetupRequest,
  type SetupResponse,
  type UndoOrderRequest,
  type UpdateAdminPasswordRequest,
  type UpdateMenuItemCostRequest,
  type UpdateMenuItemRequest,
  type UpdatePasscodeRequest,
  type UpdatePasscodeResponse,
  type ClearRecordsRequest,
  type ClearRecordsResponse,
} from "../../../core/src/api.ts";
import {
  API_ERROR_CODES,
  type ApiErrorCode,
  type Kitchen,
  type PriceMismatchItem,
  type PublicMenuItem,
} from "../../../core/src/types.ts";

export { API_ROUTES, WS_CHANNELS } from "../../../core/src/api.ts";
export {
  API_ERROR_CODES,
  KITCHENS,
  MAX_CATEGORY_LENGTH,
  MAX_ITEM_QTY,
  MAX_MENU_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  MAX_UNPAID_ORDERS_PER_DEVICE,
  MIN_ITEM_QTY,
  MIN_PASSCODE_LENGTH,
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  STAFF_ROLES,
} from "../../../core/src/types.ts";

export type {
  AdminEventsResponse,
  AdminMenuMutationResponse,
  AdminMenuResponse,
  AdminReportResponse,
  BoardResponse,
  CounterMenuMutationResponse,
  CounterMenuResponse,
  CounterOrderMutationResponse,
  CounterOrdersResponse,
  CounterSearchResponse,
  CreateDirectOrderRequest,
  CreateDirectOrderResponse,
  CreateMenuItemRequest,
  CreateOrderItemRequest,
  CreateOrderRequest,
  CreateOrderResponse,
  KitchenCompleteResponse,
  KitchenOrdersResponse,
  LoginRequest,
  LoginResponse,
  LogoutResponse,
  MyOrdersResponse,
  PriceMismatchDetails,
  PublicMenuResponse,
  SessionResponse,
  SetActualCashRequest,
  SetActualCashResponse,
  SetCategoriesEnabledRequest,
  SetCategoriesEnabledResponse,
  SetOpeningCashRequest,
  SetOpeningCashResponse,
  SetupRequest,
  SetupResponse,
  UndoOrderRequest,
  UpdateAdminPasswordRequest,
  UpdateMenuItemCostRequest,
  UpdateMenuItemRequest,
  UpdatePasscodeRequest,
  UpdatePasscodeResponse,
  WsChannel,
  WsClientMessage,
  WsServerMessage,
  WsSnapshotPayload,
} from "../../../core/src/api.ts";

export type {
  AdminMenuItem,
  AdminOrderView,
  AdminReport,
  AdminReportItem,
  ApiErrorCode,
  AuditEvent,
  CounterMenuItem,
  CounterOrderItemView,
  CounterOrderView,
  CounterOrdersView,
  CounterSearchResult,
  CustomerOrderItemView,
  CustomerOrderView,
  Kitchen,
  KitchenOrderItemView,
  KitchenOrderView,
  MenuOptionChoice,
  MenuOptionGroup,
  OptionSelectionType,
  OrderKitchenStatus,
  OrderStatus,
  PriceMismatchItem,
  PublicBoardView,
  PublicMenuItem,
  SelectedOptionChoiceSnapshot,
  SelectedOptionInput,
  SelectedOptionSnapshot,
  StaffRole,
} from "../../../core/src/types.ts";

export interface UncategorizedItemSummary {
  readonly id: string;
  readonly name: string;
}

export interface ApiClientError {
  readonly code: ApiErrorCode | "NETWORK_ERROR";
  readonly message: string;
  readonly status: number;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly priceMismatch?: PriceMismatchDetails;
  readonly uncategorizedItemIds?: readonly string[];
  readonly uncategorizedItems?: readonly UncategorizedItemSummary[];
  readonly retryAfterSeconds?: number;
}

export type ApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: ApiClientError };

/** Generates a unique idempotency key for mutating API requests (Rule 2). */
export function createActionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `act-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/**
 * Returns the completed label for deduplicated retries (per spec technical decisions)
 * or the normal success message otherwise.
 */
export function getMutationFeedback(
  result: { readonly deduplicated: boolean },
  successMessage: string,
): string {
  return result.deduplicated ? "已完成" : successMessage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractPriceMismatch(
  code: ApiErrorCode,
  details: Readonly<Record<string, unknown>> | undefined,
): PriceMismatchDetails | undefined {
  if (code !== API_ERROR_CODES.PRICE_MISMATCH || !details) {
    return undefined;
  }
  const priceChanges = details["priceChanges"];
  const menu = details["menu"];
  if (!Array.isArray(priceChanges) || !Array.isArray(menu)) {
    return undefined;
  }
  return {
    priceChanges: priceChanges as readonly PriceMismatchItem[],
    menu: menu as readonly PublicMenuItem[],
  };
}

function extractUncategorizedItems(
  code: ApiErrorCode,
  details: Readonly<Record<string, unknown>> | undefined,
): {
  readonly ids?: readonly string[];
  readonly items?: readonly UncategorizedItemSummary[];
} {
  if (code !== API_ERROR_CODES.UNCATEGORIZED_ITEMS || !details) {
    return {};
  }
  const rawIds = details["missingItemIds"];
  const rawItems = details["missingItems"];
  const ids = Array.isArray(rawIds)
    ? rawIds.filter((item): item is string => typeof item === "string")
    : undefined;
  const items = Array.isArray(rawItems)
    ? rawItems.filter(
        (entry): entry is UncategorizedItemSummary =>
          isRecord(entry) && typeof entry["id"] === "string" && typeof entry["name"] === "string",
      )
    : undefined;
  return { ids, items };
}

function extractRetryAfterSeconds(
  details: Readonly<Record<string, unknown>> | undefined,
  retryAfterHeader: string | null,
): number | undefined {
  if (details) {
    const fromDetails = details["retryAfterSeconds"] ?? details["retryAfterSec"];
    if (typeof fromDetails === "number" && Number.isFinite(fromDetails) && fromDetails > 0) {
      return Math.ceil(fromDetails);
    }
  }
  if (retryAfterHeader !== null) {
    const parsed = Number.parseInt(retryAfterHeader, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

function parseApiError(
  status: number,
  body: unknown,
  retryAfterHeader: string | null,
): ApiClientError {
  if (isRecord(body) && isRecord(body["error"])) {
    const err = body["error"] as ApiErrorResponse["error"];
    const code = typeof err.code === "string" ? err.code : API_ERROR_CODES.INTERNAL_ERROR;
    const message =
      typeof err.message === "string" && err.message.length > 0
        ? err.message
        : "操作失敗，請稍後再試";
    const details = isRecord(err.details) ? err.details : undefined;
    const priceMismatch = extractPriceMismatch(code, details);
    const uncategorized = extractUncategorizedItems(code, details);
    const retryAfterSeconds = extractRetryAfterSeconds(details, retryAfterHeader);
    return {
      code,
      message,
      status,
      ...(details ? { details } : {}),
      ...(priceMismatch ? { priceMismatch } : {}),
      ...(uncategorized.ids ? { uncategorizedItemIds: uncategorized.ids } : {}),
      ...(uncategorized.items ? { uncategorizedItems: uncategorized.items } : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    };
  }

  const retryAfterSeconds = extractRetryAfterSeconds(undefined, retryAfterHeader);
  return {
    code:
      status === 401
        ? API_ERROR_CODES.UNAUTHORIZED
        : status === 403
          ? API_ERROR_CODES.FORBIDDEN
          : status === 404
            ? API_ERROR_CODES.NOT_FOUND
            : status === 429
              ? API_ERROR_CODES.RATE_LIMITED
              : API_ERROR_CODES.INTERNAL_ERROR,
    message: status === 401 ? "請先登入" : "操作失敗，請稍後再試",
    status,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

async function requestJson<T>(
  path: string,
  options: {
    readonly method?: "GET" | "POST" | "PUT";
    readonly body?: unknown;
    readonly signal?: AbortSignal;
  } = {},
): Promise<ApiResult<T>> {
  const { method = "GET", body, signal } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  let serializedBody: string | undefined;

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    serializedBody = JSON.stringify(body);
  }

  try {
    const response = await fetch(path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers,
      ...(serializedBody !== undefined ? { body: serializedBody } : {}),
      ...(signal ? { signal } : {}),
    });

    let parsed: unknown = null;
    const text = await response.text();
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      return {
        ok: false,
        error: parseApiError(response.status, parsed, response.headers.get("retry-after")),
      };
    }

    return {
      ok: true,
      data: parsed as T,
    };
  } catch {
    return {
      ok: false,
      error: {
        code: "NETWORK_ERROR",
        message: "無法連線至伺服器，請檢查網路狀態",
        status: 0,
      },
    };
  }
}

/* Public & Customer API */

export function getPublicMenu(signal?: AbortSignal): Promise<ApiResult<PublicMenuResponse>> {
  return requestJson<PublicMenuResponse>(API_ROUTES.menu, { signal });
}

export function getMyOrders(signal?: AbortSignal): Promise<ApiResult<MyOrdersResponse>> {
  return requestJson<MyOrdersResponse>(API_ROUTES.myOrders, { signal });
}

export function createOrder(
  input: Omit<CreateOrderRequest, "actionId"> & { readonly actionId?: string },
): Promise<ApiResult<CreateOrderResponse>> {
  const payload: CreateOrderRequest = {
    ...input,
    actionId: input.actionId ?? createActionId(),
  };
  return requestJson<CreateOrderResponse>(API_ROUTES.orders, {
    method: "POST",
    body: payload,
  });
}

export function getBoard(signal?: AbortSignal): Promise<ApiResult<BoardResponse>> {
  return requestJson<BoardResponse>(API_ROUTES.board, { signal });
}

/* Staff Authentication, Setup & Passcode Settings */

export function getSession(signal?: AbortSignal): Promise<ApiResult<SessionResponse>> {
  return requestJson<SessionResponse>(API_ROUTES.session, { signal });
}

export function login(input: LoginRequest): Promise<ApiResult<LoginResponse>> {
  return requestJson<LoginResponse>(API_ROUTES.login, {
    method: "POST",
    body: input,
  });
}

export function logout(): Promise<ApiResult<LogoutResponse>> {
  return requestJson<LogoutResponse>(API_ROUTES.logout, {
    method: "POST",
    body: {},
  });
}

export function completeFirstSetup(input: SetupRequest): Promise<ApiResult<SetupResponse>> {
  return requestJson<SetupResponse>(API_ROUTES.setup, {
    method: "POST",
    body: input,
  });
}

export function updateCounterPasscode(
  input: UpdatePasscodeRequest,
): Promise<ApiResult<UpdatePasscodeResponse>> {
  return requestJson<UpdatePasscodeResponse>(API_ROUTES.counterPasscode, {
    method: "POST",
    body: input,
  });
}

export function updateKitchenPasscode(
  input: UpdatePasscodeRequest,
): Promise<ApiResult<UpdatePasscodeResponse>> {
  return requestJson<UpdatePasscodeResponse>(API_ROUTES.kitchenPasscode, {
    method: "POST",
    body: input,
  });
}

export function updateAdminPassword(
  input: UpdateAdminPasswordRequest,
): Promise<ApiResult<UpdatePasscodeResponse>> {
  return requestJson<UpdatePasscodeResponse>(API_ROUTES.adminAuth, {
    method: "POST",
    body: input,
  });
}

export function clearRecords(password: string): Promise<ApiResult<ClearRecordsResponse>> {
  const body: ClearRecordsRequest = { password };
  return requestJson<ClearRecordsResponse>(API_ROUTES.adminClearRecords, {
    method: "POST",
    body,
  });
}

/* Counter API */

export function getCounterOrders(signal?: AbortSignal): Promise<ApiResult<CounterOrdersResponse>> {
  return requestJson<CounterOrdersResponse>(API_ROUTES.counterOrders, { signal });
}

/** Counts unpaid customer orders older than the overdue threshold. */
export function getOverdueCount(): Promise<ApiResult<CounterOverdueCountResponse>> {
  return requestJson<CounterOverdueCountResponse>(API_ROUTES.counterOverdueCount);
}

/** Voids every overdue unpaid order in one call; cannot be undone. */
export function voidOverdueOrders(
  actionId: string = createActionId(),
): Promise<ApiResult<VoidOverdueOrdersResponse>> {
  return requestJson<VoidOverdueOrdersResponse>(API_ROUTES.counterVoidOverdue, {
    method: "POST",
    body: { actionId },
  });
}

export function searchCounterOrders(
  query: string,
  signal?: AbortSignal,
): Promise<ApiResult<CounterSearchResponse>> {
  const url = `${API_ROUTES.counterSearch}?q=${encodeURIComponent(query)}`;
  return requestJson<CounterSearchResponse>(url, { signal });
}

export function createDirectOrder(
  input: Omit<CreateDirectOrderRequest, "actionId"> & { readonly actionId?: string },
): Promise<ApiResult<CreateDirectOrderResponse>> {
  const payload: CreateDirectOrderRequest = {
    ...input,
    actionId: input.actionId ?? createActionId(),
  };
  return requestJson<CreateDirectOrderResponse>(API_ROUTES.counterDirectOrder, {
    method: "POST",
    body: payload,
  });
}

export function payOrder(
  orderId: string,
  actionId?: string,
): Promise<ApiResult<CounterOrderMutationResponse>> {
  const payload: OrderActionRequest = { actionId: actionId ?? createActionId() };
  return requestJson<CounterOrderMutationResponse>(
    `${API_ROUTES.counterOrders}/${encodeURIComponent(orderId)}/pay`,
    { method: "POST", body: payload },
  );
}

export function confirmOrder(
  orderId: string,
  actionId?: string,
): Promise<ApiResult<CounterOrderMutationResponse>> {
  const payload: OrderActionRequest = { actionId: actionId ?? createActionId() };
  return requestJson<CounterOrderMutationResponse>(
    `${API_ROUTES.counterOrders}/${encodeURIComponent(orderId)}/confirm`,
    { method: "POST", body: payload },
  );
}

export function completeOrder(
  orderId: string,
  actionId?: string,
): Promise<ApiResult<CounterOrderMutationResponse>> {
  const payload: OrderActionRequest = { actionId: actionId ?? createActionId() };
  return requestJson<CounterOrderMutationResponse>(
    `${API_ROUTES.counterOrders}/${encodeURIComponent(orderId)}/complete`,
    { method: "POST", body: payload },
  );
}

export function undoOrder(
  orderId: string,
  options?: { readonly targetKitchen?: Kitchen; readonly actionId?: string },
): Promise<ApiResult<CounterOrderMutationResponse>> {
  const payload: UndoOrderRequest = {
    actionId: options?.actionId ?? createActionId(),
    ...(options?.targetKitchen !== undefined ? { targetKitchen: options.targetKitchen } : {}),
  };
  return requestJson<CounterOrderMutationResponse>(
    `${API_ROUTES.counterOrders}/${encodeURIComponent(orderId)}/undo`,
    { method: "POST", body: payload },
  );
}

export function getCounterMenu(signal?: AbortSignal): Promise<ApiResult<CounterMenuResponse>> {
  return requestJson<CounterMenuResponse>(API_ROUTES.counterMenu, { signal });
}

export function createMenuItem(
  input: Omit<CreateMenuItemRequest, "actionId"> & { readonly actionId?: string },
): Promise<ApiResult<CounterMenuMutationResponse>> {
  const payload: CreateMenuItemRequest = {
    ...input,
    actionId: input.actionId ?? createActionId(),
  };
  return requestJson<CounterMenuMutationResponse>(API_ROUTES.counterMenu, {
    method: "POST",
    body: payload,
  });
}

export function updateMenuItem(
  itemId: string,
  input: Omit<UpdateMenuItemRequest, "actionId"> & { readonly actionId?: string },
): Promise<ApiResult<CounterMenuMutationResponse>> {
  const payload: UpdateMenuItemRequest = {
    ...input,
    actionId: input.actionId ?? createActionId(),
  };
  return requestJson<CounterMenuMutationResponse>(
    `${API_ROUTES.counterMenu}/${encodeURIComponent(itemId)}`,
    { method: "PUT", body: payload },
  );
}

export function setCategoriesEnabled(
  input: Omit<SetCategoriesEnabledRequest, "actionId"> & { readonly actionId?: string },
): Promise<ApiResult<SetCategoriesEnabledResponse>> {
  const payload: SetCategoriesEnabledRequest = {
    ...input,
    actionId: input.actionId ?? createActionId(),
  };
  return requestJson<SetCategoriesEnabledResponse>(API_ROUTES.counterCategories, {
    method: "PUT",
    body: payload,
  });
}

/* Kitchen API */

export function getKitchenOrders(signal?: AbortSignal): Promise<ApiResult<KitchenOrdersResponse>> {
  return requestJson<KitchenOrdersResponse>(API_ROUTES.kitchenOrders, { signal });
}

export function completeKitchenOrder(
  orderId: string,
  actionId?: string,
): Promise<ApiResult<KitchenCompleteResponse>> {
  const payload: OrderActionRequest = { actionId: actionId ?? createActionId() };
  return requestJson<KitchenCompleteResponse>(
    `${API_ROUTES.kitchenOrders}/${encodeURIComponent(orderId)}/complete`,
    { method: "POST", body: payload },
  );
}

/* Admin API */

export function getAdminMenu(signal?: AbortSignal): Promise<ApiResult<AdminMenuResponse>> {
  return requestJson<AdminMenuResponse>(API_ROUTES.adminMenu, { signal });
}

export function updateMenuItemCost(
  itemId: string,
  cost: number | null,
  actionId?: string,
): Promise<ApiResult<AdminMenuMutationResponse>> {
  const payload: UpdateMenuItemCostRequest = {
    actionId: actionId ?? createActionId(),
    cost,
  };
  return requestJson<AdminMenuMutationResponse>(
    `${API_ROUTES.adminMenu}/${encodeURIComponent(itemId)}/cost`,
    { method: "PUT", body: payload },
  );
}

export function setOpeningCash(
  amount: number,
  actionId?: string,
): Promise<ApiResult<SetOpeningCashResponse>> {
  const payload: SetOpeningCashRequest = {
    actionId: actionId ?? createActionId(),
    amount,
  };
  return requestJson<SetOpeningCashResponse>(API_ROUTES.adminOpeningCash, {
    method: "PUT",
    body: payload,
  });
}

export function setActualCash(
  amount: number | null,
  actionId?: string,
): Promise<ApiResult<SetActualCashResponse>> {
  const payload: SetActualCashRequest = {
    actionId: actionId ?? createActionId(),
    amount,
  };
  return requestJson<SetActualCashResponse>(API_ROUTES.adminActualCash, {
    method: "PUT",
    body: payload,
  });
}

export function getAdminReport(signal?: AbortSignal): Promise<ApiResult<AdminReportResponse>> {
  return requestJson<AdminReportResponse>(API_ROUTES.adminReport, { signal });
}

export function getAdminEvents(signal?: AbortSignal): Promise<ApiResult<AdminEventsResponse>> {
  return requestJson<AdminEventsResponse>(API_ROUTES.adminEvents, { signal });
}

export function getAdminReportCsvUrl(): string {
  return API_ROUTES.adminReportCsv;
}
