import type { IssuedSession } from "./auth.ts";
import { clearCookie, serializeCookie } from "./crypto.ts";

export const DEVICE_COOKIE = "__Host-rondo_device";
export const SESSION_COOKIE = "__Host-rondo_session";

export function attachSessionCookie(headers: Headers, issued: IssuedSession): void {
  headers.append("set-cookie", serializeCookie(SESSION_COOKIE, issued.token, "Strict", issued.maxAgeSeconds));
}

export function clearSessionCookie(headers: Headers): void {
  headers.append("set-cookie", clearCookie(SESSION_COOKIE, "Strict"));
}
