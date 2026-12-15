import { API_ERROR_CODES, type ApiErrorCode, type ApiErrorResponse } from "../../core/src/index.ts";

const MAX_BODY_BYTES = 64 * 1024;

const STATUS_BY_CODE: Readonly<Record<ApiErrorCode, number>> = {
  INVALID_INPUT: 400,
  INVALID_ACTION_ID: 400,
  ACTION_ID_CONFLICT: 409,
  ACTION_BEFORE_RECORDS_CLEARED: 409,
  EMPTY_ORDER: 400,
  INVALID_QUANTITY: 400,
  INVALID_NOTE: 400,
  INVALID_OPTION_GROUP: 400,
  INVALID_OPTION_SELECTION: 400,
  REQUIRED_OPTION_MISSING: 400,
  ITEM_NOT_FOUND: 404,
  ITEM_PAUSED: 409,
  PRICE_MISMATCH: 409,
  MAX_UNPAID_ORDERS_REACHED: 409,
  ORDER_RATE_LIMITED: 429,
  PAYMENT_CODE_EXHAUSTED: 409,
  ORDER_NOT_FOUND: 404,
  INVALID_STATE_TRANSITION: 409,
  KITCHEN_NOT_ASSIGNED: 409,
  KITCHEN_ALREADY_DONE: 409,
  KITCHEN_NOT_DONE: 409,
  INVALID_UNDO_TARGET: 409,
  INVALID_PRICE: 400,
  INVALID_COST: 400,
  INVALID_CASH_AMOUNT: 400,
  INVALID_MENU_NAME: 400,
  INVALID_CATEGORY: 400,
  CATEGORY_REQUIRED: 400,
  UNCATEGORIZED_ITEMS: 409,
  INVALID_KITCHEN: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  SETUP_REQUIRED: 403,
  SETUP_ALREADY_COMPLETED: 409,
  INVALID_PASSCODE: 401,
  WEAK_PASSCODE: 400,
  RATE_LIMITED: 429,
  INVALID_ORIGIN: 403,
  NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
};

export function jsonResponse(body: unknown, status = 200, headers?: Headers): Response {
  const out = headers !== undefined ? new Headers(headers) : new Headers();
  out.set("content-type", "application/json; charset=utf-8");
  out.set("cache-control", "no-store");
  out.set("x-content-type-options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers: out });
}

export function errorResponse(
  code: ApiErrorCode,
  message: string,
  details?: Readonly<Record<string, unknown>>,
  headers?: Headers,
): Response {
  const body: ApiErrorResponse = {
    error: details === undefined ? { code, message } : { code, message, details },
  };
  return jsonResponse(body, STATUS_BY_CODE[code], headers);
}

export function notFoundResponse(headers?: Headers): Response {
  return errorResponse(API_ERROR_CODES.NOT_FOUND, "找不到這個網址", undefined, headers);
}

/** Reads a JSON object body; returns null when the body is missing, too large or not an object. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (text.length === 0 || text.length > MAX_BODY_BYTES) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isMutating(method: string): boolean {
  return MUTATING_METHODS.has(method.toUpperCase());
}

/** True when the request names its own site as its origin. */
export function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}
