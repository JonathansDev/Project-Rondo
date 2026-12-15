import {
  API_ERROR_CODES,
  API_ROUTES,
  createOrder,
  getCustomerOrders,
  getMenuCategories,
  getPublicBoardView,
  getPublicMenu,
  toCustomerOrder,
  type BoardResponse,
  type CreateOrderItemInput,
  type CreateOrderResponse,
  type MyOrdersResponse,
  type PublicMenuResponse,
} from "../../../core/src/index.ts";
import { hashNetworkKey } from "../crypto.ts";
import { errorResponse, jsonResponse, readJsonObject } from "../http.ts";
import { CLIENT_IP_HEADER, networkKey } from "../ip-limit.ts";
import type { RequestContext, RouteHost } from "./host.ts";

/** Public and customer endpoints: menu, own orders, new orders, board. Returns null when no route here matches. */
export async function handleCustomerRoutes(host: RouteHost, ctx: RequestContext): Promise<Response | null> {
  const { request, pathname, method, headers, cookieHeader } = ctx;

  if (method === "GET" && pathname === API_ROUTES.menu) {
    await host.ensureDevice(cookieHeader, headers);
    const items = getPublicMenu(host.state);
    const body: PublicMenuResponse = {
      version: host.version,
      categoriesEnabled: host.state.settings.categoriesEnabled,
      categories: getMenuCategories(items),
      items,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "GET" && pathname === API_ROUTES.myOrders) {
    const deviceId = await host.ensureDevice(cookieHeader, headers);
    const body: MyOrdersResponse = {
      version: host.version,
      orders: getCustomerOrders(host.state, deviceId),
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.orders) {
    const deviceId = await host.ensureDevice(cookieHeader, headers);
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const actionId = payload["actionId"];
    const items = payload["items"] as readonly CreateOrderItemInput[];
    const note = payload["note"] as string | undefined;

    const network = networkKey(request.headers.get(CLIENT_IP_HEADER));
    const networkHash = network === null ? null : await hashNetworkKey(host.deviceKey, network);
    if (networkHash !== null && host.lookupIdempotency(actionId, host.now()) === null) {
      const retryAfterSeconds = host.networkOrderRetryAfter(networkHash, host.now());
      if (retryAfterSeconds !== null) {
        return host.orderRateLimitedResponse(retryAfterSeconds, headers);
      }
    }

    const res = host.runDomainMutation(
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
        return host.orderRateLimitedResponse(retryAfterSeconds, headers);
      }
      return errorResponse(res.error.code, res.error.message, res.error.details, headers);
    }
    if (networkHash !== null && !res.outcome.deduplicated) {
      host.recordNetworkOrder(networkHash, host.now());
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
    const board = getPublicBoardView(host.state);
    const body: BoardResponse = {
      version: host.version,
      preparing: board.preparing,
      ready: board.ready,
    };
    return jsonResponse(body, 200, headers);
  }

  return null;
}
