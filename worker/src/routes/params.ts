import { STAFF_ROLES, WS_CHANNELS, type Kitchen, type StaffRole, type WsChannel } from "../../../core/src/index.ts";

/** Request parsing helpers shared by the route modules and the WebSocket handshake. */

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export function isWsChannel(value: unknown): value is WsChannel {
  return typeof value === "string" && (WS_CHANNELS as readonly string[]).includes(value);
}

export function isKitchen(value: unknown): value is Kitchen {
  return value === "A" || value === "B";
}

export function kitchenForRole(role: StaffRole): Kitchen | null {
  if (role === "kitchen_a") {
    return "A";
  }
  if (role === "kitchen_b") {
    return "B";
  }
  return null;
}

export function decodePathParam(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

export function parseNonNegativeIntParam(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number.parseInt(raw, 10);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function parseOrderIdAction(pathname: string): { orderId: string; action: string } | null {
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

export function parseKitchenCompleteOrderId(pathname: string): string | null {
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

export function parseCounterMenuItemId(pathname: string): string | null {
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

export function parseAdminMenuCostItemId(pathname: string): string | null {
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
