import {
  API_ERROR_CODES,
  API_ROUTES,
  type LoginResponse,
  type LogoutResponse,
  type SessionResponse,
  type SetupResponse,
  type UpdatePasscodeResponse,
} from "../../../core/src/index.ts";
import { endOfBusinessDay } from "../clock.ts";
import { attachSessionCookie, clearSessionCookie } from "../cookies.ts";
import { errorResponse, jsonResponse, readJsonObject } from "../http.ts";
import { isStaffRole } from "./params.ts";
import type { RequestContext, RouteHost } from "./host.ts";

/** Sign-in, first setup and passcode changes. Returns null when no route here matches. */
export async function handleAuthRoutes(host: RouteHost, ctx: RequestContext): Promise<Response | null> {
  const { request, pathname, method, headers, cookieHeader, session } = ctx;

  if (method === "GET" && pathname === API_ROUTES.session) {
    await host.ensureDevice(cookieHeader, headers);
    const body: SessionResponse = {
      setupCompleted: host.auth.isSetupComplete(),
      role: session?.role ?? null,
      needsSetup: session?.needsSetup ?? false,
      expiresAt: session?.expiresAt ?? null,
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.login) {
    const deviceId = await host.ensureDevice(cookieHeader, headers);
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const role = payload["role"];
    const passcode = payload["passcode"];
    if (!isStaffRole(role) || typeof passcode !== "string") {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請輸入有效的身分與通行碼", undefined, headers);
    }
    const result = await host.auth.login(deviceId, role, passcode);
    if (!result.ok) {
      host.recordAuthAudit(role, "login_failed", null, { reason: result.reason });
      return host.authFailureResponse(result.reason, result.reason === "locked" || result.reason === "rate_limited" ? result.retryAfterSeconds : undefined, headers);
    }
    host.recordAuthAudit(role, "login_success", null, { needsSetup: result.issued.session.needsSetup });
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
      host.auth.logout(session);
      host.closeSocketsForSession(session.tokenHash);
      host.recordAuthAudit(session.role, "logout", null, {});
    }
    clearSessionCookie(headers);
    const body: LogoutResponse = { ok: true };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.setup) {
    const deviceId = await host.ensureDevice(cookieHeader, headers);
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const result = await host.auth.setup(deviceId, session, payload["initialCounterPasscode"], {
      counterPasscode: payload["counterPasscode"],
      kitchenPasscode: payload["kitchenPasscode"],
      adminPassword: payload["adminPassword"],
    });
    if (!result.ok) {
      host.recordAuthAudit("counter", "login_failed", null, { scope: "first_setup", reason: result.reason });
      return host.secretChangeErrorResponse(result, headers);
    }
    host.closeSocketsForRoles(result.closedRoles);
    host.recordAuthAudit("counter", "first_setup", null, {});
    if (result.issued !== null) {
      attachSessionCookie(headers, result.issued);
    }
    const body: SetupResponse = {
      ok: true,
      role: "counter",
      expiresAt: result.issued?.session.expiresAt ?? endOfBusinessDay(host.now()),
    };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.counterPasscode) {
    const denied = host.requireStaff(session, ["counter"], headers);
    if (denied !== null) {
      return denied;
    }
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const result = await host.auth.changeStaffPasscode(session!, "counter", payload["passcode"]);
    if (!result.ok) {
      return host.secretChangeErrorResponse(result, headers);
    }
    host.closeSocketsForRoles(result.closedRoles);
    host.recordAuthAudit("counter", "update_counter_passcode", null, {});
    if (result.issued !== null) {
      attachSessionCookie(headers, result.issued);
    }
    const body: UpdatePasscodeResponse = { ok: true };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.kitchenPasscode) {
    const denied = host.requireStaff(session, ["counter"], headers);
    if (denied !== null) {
      return denied;
    }
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const result = await host.auth.changeStaffPasscode(session!, "kitchen", payload["passcode"]);
    if (!result.ok) {
      return host.secretChangeErrorResponse(result, headers);
    }
    host.closeSocketsForRoles(result.closedRoles);
    host.recordAuthAudit("counter", "update_kitchen_passcode", null, {});
    const body: UpdatePasscodeResponse = { ok: true };
    return jsonResponse(body, 200, headers);
  }

  if (method === "POST" && pathname === API_ROUTES.adminAuth) {
    const denied = host.requireStaff(session, ["admin"], headers);
    if (denied !== null) {
      return denied;
    }
    const deviceId = await host.ensureDevice(cookieHeader, headers);
    const payload = await readJsonObject(request);
    if (payload === null) {
      return errorResponse(API_ERROR_CODES.INVALID_INPUT, "請求格式不正確", undefined, headers);
    }
    const result = await host.auth.changeAdminPassword(
      deviceId,
      session!,
      payload["currentPassword"],
      payload["newPassword"],
    );
    if (!result.ok) {
      return host.secretChangeErrorResponse(result, headers);
    }
    host.closeSocketsForRoles(result.closedRoles);
    host.recordAuthAudit("admin", "update_admin_password", null, {});
    if (result.issued !== null) {
      attachSessionCookie(headers, result.issued);
    }
    const body: UpdatePasscodeResponse = { ok: true };
    return jsonResponse(body, 200, headers);
  }

  return null;
}
