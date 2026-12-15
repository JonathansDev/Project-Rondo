import {
  API_ERROR_CODES,
  API_ROUTES,
  generateAdminReport,
  generateReportCsv,
  getAdminMenu,
  getMenuCategories,
  setActualCash,
  setOpeningCash,
  toAdminMenuItem,
  toAdminOrder,
  updateMenuItemCost,
  type AdminEventsResponse,
  type AdminMenuMutationResponse,
  type AdminMenuResponse,
  type AdminReportResponse,
  type ClearRecordsResponse,
  type SetActualCashResponse,
  type SetOpeningCashResponse,
} from "../../../core/src/index.ts";
import { errorResponse, jsonResponse, readJsonObject } from "../http.ts";
import { parseNonNegativeIntParam, parseAdminMenuCostItemId } from "./params.ts";
import type { RequestContext, RouteHost } from "./host.ts";

const DEFAULT_AUDIT_LIMIT = 500;
const MAX_AUDIT_LIMIT = 2000;

/** Admin endpoints: costs, cash, the closing report, audit log, deleting records. Returns null when no route here matches. */
export async function handleAdminRoutes(host: RouteHost, ctx: RequestContext): Promise<Response | null> {
  const { request, url, pathname, method, headers, cookieHeader, session } = ctx;

  if (method === "GET" && pathname === API_ROUTES.adminMenu) {
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const items = getAdminMenu(host.state);
    const body: AdminMenuResponse = {
      version: host.version,
      categoriesEnabled: host.state.settings.categoriesEnabled,
      categories: getMenuCategories(items),
      items,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "PUT") {
    const costItemId = parseAdminMenuCostItemId(pathname);
    if (costItemId !== null) {
      const denied = host.requireStaff(session, ["admin"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = host.runDomainMutation(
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
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const actionId = payload["actionId"];
    const res = host.runDomainMutation(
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
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const actionId = payload["actionId"];
    const res = host.runDomainMutation(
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
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const orders = Object.values(host.state.orders)
      .sort((a, b) => (a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id.localeCompare(b.id)))
      .map(toAdminOrder);
    const body: AdminReportResponse = {
      version: host.version,
      report: generateAdminReport(host.state),
      orders,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "GET" && pathname === API_ROUTES.adminReportCsv) {
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const csv = generateReportCsv(host.state);
    const csvHeaders = new Headers(headers);
    csvHeaders.set("content-type", "text/csv; charset=utf-8");
    csvHeaders.set("content-disposition", 'attachment; filename="rondo-report.csv"');
    csvHeaders.set("cache-control", "no-store");
    csvHeaders.set("x-content-type-options", "nosniff");
    return new Response(csv, { status: 200, headers: csvHeaders });
  }

  if (method === "GET" && pathname === API_ROUTES.adminEvents) {
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const rawLimit = parseNonNegativeIntParam(url.searchParams.get("limit"));
    const limit =
      rawLimit !== null && rawLimit > 0 ? Math.min(rawLimit, MAX_AUDIT_LIMIT) : DEFAULT_AUDIT_LIMIT;
    const events = host.readAuditEvents(limit);
    const body: AdminEventsResponse = {
      version: host.version,
      events,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.adminClearRecords) {
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const deviceId = await host.ensureDevice(cookieHeader, headers);
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const confirmed = await host.auth.confirmAdminPassword(deviceId, session!, payload["password"]);
    if (!confirmed.ok) {
      if (confirmed.reason === "forbidden") {
        return errorResponse(API_ERROR_CODES.FORBIDDEN, "沒有權限執行此操作", undefined, headers);
      }
      host.recordAuthAudit("admin", "login_failed", null, { scope: "clear_records", reason: confirmed.reason });
      return host.authFailureResponse(
        confirmed.reason,
        confirmed.reason === "locked" || confirmed.reason === "rate_limited" ? confirmed.retryAfterSeconds : undefined,
        headers,
      );
    }
    const deletedOrders = host.clearAllRecords();
    host.recordAuthAudit("admin", "clear_records", null, { deletedOrders });
    const body: ClearRecordsResponse = { version: host.version, deletedOrders };
    return jsonResponse(body, 200, headers);
  }

  return null;
}
