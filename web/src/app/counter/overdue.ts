import { API_ROUTES, createActionId } from "@/lib/api";
import type { ApiResult } from "@/lib/api";
import type {
  CounterOverdueCountResponse,
  VoidOverdueOrdersResponse,
} from "../../../../core/src/api.ts";

const NETWORK_FAILURE: ApiResult<never> = {
  ok: false,
  error: {
    code: "NETWORK_ERROR",
    message: "無法連線至伺服器，請檢查網路狀態",
    status: 0,
  },
};

/** Reads `error.message` from the API's error envelope. */
function readErrorMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return null;
  }
  const error = body.error;
  if (typeof error !== "object" || error === null || !("message" in error)) {
    return null;
  }
  return typeof error.message === "string" && error.message.length > 0 ? error.message : null;
}

async function callJson<T>(path: string, method: "GET" | "POST", body?: unknown): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }
    if (!response.ok) {
      const message = readErrorMessage(parsed) ?? (response.status === 401 ? "請先登入" : "操作失敗，請稍後再試");
      return {
        ok: false,
        error: { code: "NETWORK_ERROR", message, status: response.status },
      };
    }
    return { ok: true, data: parsed as T };
  } catch {
    return NETWORK_FAILURE;
  }
}

/** Counts unpaid customer orders older than the overdue threshold. */
export function getOverdueCount(): Promise<ApiResult<CounterOverdueCountResponse>> {
  return callJson<CounterOverdueCountResponse>(API_ROUTES.counterOverdueCount, "GET");
}

/** Voids every overdue unpaid order in one call. */
export function voidOverdueOrders(
  actionId: string = createActionId(),
): Promise<ApiResult<VoidOverdueOrdersResponse>> {
  return callJson<VoidOverdueOrdersResponse>(API_ROUTES.counterVoidOverdue, "POST", { actionId });
}
