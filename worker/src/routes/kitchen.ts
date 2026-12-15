import {
  API_ERROR_CODES,
  API_ROUTES,
  getKitchenOrders,
  kitchenComplete,
  type KitchenCompleteResponse,
  type KitchenOrdersResponse,
} from "../../../core/src/index.ts";
import { errorResponse, jsonResponse, readJsonObject } from "../http.ts";
import { kitchenForRole, parseKitchenCompleteOrderId } from "./params.ts";
import type { RequestContext, RouteHost } from "./host.ts";

/** Kitchen endpoints: each kitchen's paid orders and finishing them. Returns null when no route here matches. */
export async function handleKitchenRoutes(host: RouteHost, ctx: RequestContext): Promise<Response | null> {
  const { request, pathname, method, headers, session } = ctx;

  if (method === "GET" && pathname === API_ROUTES.kitchenOrders) {
    const denied = host.requireStaff(session, ["kitchen_a", "kitchen_b"], headers);
    if (denied !== null) {
      return denied;
    }
    const kitchen = kitchenForRole(session!.role)!;
    const body: KitchenOrdersResponse = {
      version: host.version,
      kitchen,
      orders: getKitchenOrders(host.state, kitchen),
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST") {
    const orderId = parseKitchenCompleteOrderId(pathname);
    if (orderId !== null) {
      const denied = host.requireStaff(session, ["kitchen_a", "kitchen_b"], headers);
      if (denied !== null) {
        return denied;
      }
      const kitchen = kitchenForRole(session!.role)!;
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      const res = host.runDomainMutation(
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

  return null;
}
