import {
  API_ERROR_CODES,
  API_ROUTES,
  UNPAID_SINK_MS,
  completeOrder,
  confirmOrder,
  createDirectOrder,
  createMenuItem,
  getCounterMenu,
  getCounterOrders,
  getMenuCategories,
  getVoidableOrders,
  payOrder,
  searchCounterOrders,
  setCategoriesEnabled,
  toCounterMenuItem,
  toCounterOrder,
  undoOrder,
  updateMenuItem,
  voidOverdueOrders,
  type CounterMenuMutationResponse,
  type CounterMenuResponse,
  type CounterOrderMutationResponse,
  type CounterOrdersResponse,
  type CounterOverdueCountResponse,
  type CounterSearchResponse,
  type CreateDirectOrderResponse,
  type CreateOrderItemInput,
  type Kitchen,
  type MenuOptionGroup,
  type SetCategoriesEnabledResponse,
  type VoidOverdueOrdersResponse,
} from "../../../core/src/index.ts";
import { errorResponse, jsonResponse, readJsonObject } from "../http.ts";
import { isKitchen, parseOrderIdAction, parseCounterMenuItemId } from "./params.ts";
import type { RequestContext, RouteHost } from "./host.ts";

/** Counter endpoints: order queue, payment, walk-ins, menu editing. Returns null when no route here matches. */
export async function handleCounterRoutes(host: RouteHost, ctx: RequestContext): Promise<Response | null> {
  const { request, url, pathname, method, headers, session } = ctx;

  if (method === "GET" && pathname === API_ROUTES.counterOrders) {
    const denied = host.requireStaff(session, ["counter"], headers);
    if (denied !== null) {
      return denied;
    }
    const body: CounterOrdersResponse = {
      version: host.version,
      ...getCounterOrders(host.state, host.now()),
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "GET" && pathname === API_ROUTES.counterOverdueCount) {
    const denied = host.requireStaff(session, ["counter"], headers);
    if (denied !== null) {
      return denied;
    }
    const body: CounterOverdueCountResponse = {
      version: host.version,
      count: getVoidableOrders(host.state, host.now()).length,
      thresholdMs: UNPAID_SINK_MS,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.counterVoidOverdue) {
    const denied = host.requireStaff(session, ["counter"], headers);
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
    const denied = host.requireStaff(session, ["counter"], headers);
    if (denied !== null) {
      return denied;
    }
    const query = url.searchParams.get("q") ?? "";
    const body: CounterSearchResponse = {
      version: host.version,
      ...searchCounterOrders(host.state, query, host.now()),
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.counterDirectOrder) {
    const denied = host.requireStaff(session, ["counter"], headers);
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

    const res = host.runDomainMutation(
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
      order: toCounterOrder(res.outcome.result.order, host.now()),
      deduplicated: res.outcome.deduplicated,
    };
    return jsonResponse(body, 201, headers);
  }

  if (method === "POST") {
    const counterAction = parseOrderIdAction(pathname);
    if (counterAction !== null) {
      const denied = host.requireStaff(session, ["counter"], headers);
      if (denied !== null) {
        return denied;
      }
      const payload = await readJsonObject(request);
      if (payload === null) {
        return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
      }
      const actionId = payload["actionId"];
      if (counterAction.action === "pay") {
        const res = host.runDomainMutation(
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
          order: toCounterOrder(res.outcome.result.order, host.now()),
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
      if (counterAction.action === "confirm") {
        const res = host.runDomainMutation(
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
          order: toCounterOrder(res.outcome.result.order, host.now()),
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
      if (counterAction.action === "complete") {
        const res = host.runDomainMutation(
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
          order: toCounterOrder(res.outcome.result.order, host.now()),
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
      if (counterAction.action === "undo") {
        const rawKitchen = payload["targetKitchen"];
        if (rawKitchen !== undefined && !isKitchen(rawKitchen)) {
          return errorResponse(API_ERROR_CODES.INVALID_KITCHEN, "廚房代號必須為 A 或 B", undefined, headers);
        }
        const res = host.runDomainMutation(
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
          order: toCounterOrder(res.outcome.result.order, host.now()),
          deduplicated: res.outcome.deduplicated,
        };
        return jsonResponse(body, 200, headers);
      }
    }
  }

  if (method === "GET" && pathname === API_ROUTES.counterMenu) {
    const denied = host.requireStaff(session, ["counter"], headers);
    if (denied !== null) {
      return denied;
    }
    const items = getCounterMenu(host.state);
    const body: CounterMenuResponse = {
      version: host.version,
      categoriesEnabled: host.state.settings.categoriesEnabled,
      categories: getMenuCategories(items),
      items,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.counterMenu) {
    const denied = host.requireStaff(session, ["counter"], headers);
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
    const denied = host.requireStaff(session, ["counter"], headers);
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
    const items = getCounterMenu(host.state);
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
      const denied = host.requireStaff(session, ["counter"], headers);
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

  return null;
}
