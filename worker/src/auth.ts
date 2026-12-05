import {
  LOCKOUT_MS,
  MAX_LOGIN_FAILURES,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  SITE_WIDE_LOGIN_FAILURES_PER_MIN,
  STAFF_ROLES,
  type StaffRole,
} from "../../core/src/index.ts";
import { endOfBusinessDay, type Clock } from "./clock.ts";
import { hashSecret, newSessionToken, secretsEqual, sha256Hex, verifySecret } from "./crypto.ts";
import type { Db } from "./storage.ts";

const MINUTE_MS = 60 * 1000;

type SecretScope = "counter" | "kitchen" | "admin";

export interface AuthSecrets {
  passcodeKey: string;
  initialCounterPasscode: string;
}

export interface Session {
  tokenHash: string;
  role: StaffRole;
  needsSetup: boolean;
  expiresAt: number;
}

export interface IssuedSession {
  token: string;
  session: Session;
  maxAgeSeconds: number;
}

export type AttemptFailure = "invalid" | "locked" | "rate_limited";

export interface AttemptRejected {
  ok: false;
  reason: AttemptFailure;
  retryAfterSeconds?: number;
}

export type LoginResult =
  | { ok: true; issued: IssuedSession }
  | AttemptRejected
  | { ok: false; reason: "setup_required" };

export interface NewSecrets {
  counterPasscode: unknown;
  kitchenPasscode: unknown;
  adminPassword: unknown;
}

export type SecretChange =
  | { ok: true; issued: IssuedSession | null; closedRoles: StaffRole[] }
  | AttemptRejected
  | { ok: false; reason: "forbidden" | "invalid_secret" | "already_setup" | "setup_required" };

interface DeviceRow {
  failures: number;
  locked_until: number;
}

interface SessionRow {
  token_hash: string;
  role: StaffRole;
  needs_setup: number;
  expires_at: number;
}

function scopeOfRole(role: StaffRole): SecretScope {
  if (role === "counter") {
    return "counter";
  }
  return role === "admin" ? "admin" : "kitchen";
}

function isValidSecret(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= MIN_PASSCODE_LENGTH &&
    value.length <= MAX_PASSCODE_LENGTH
  );
}

export class Auth {
  private readonly db: Db;
  private readonly secrets: AuthSecrets;
  private readonly now: Clock;

  constructor(db: Db, secrets: AuthSecrets, now: Clock) {
    this.db = db;
    this.secrets = secrets;
    this.now = now;
  }

  isSetupComplete(): boolean {
    return this.config("setup_complete") === "1";
  }

  /** Looks up the session behind a raw cookie token; expired sessions are removed. */
  async authenticate(token: string | undefined): Promise<Session | null> {
    if (token === undefined || !/^[0-9a-f]{64}$/.test(token)) {
      return null;
    }
    const tokenHash = await sha256Hex(token);
    return this.authenticateByHash(tokenHash);
  }

  /** Re-validates an already-hashed session token (used for WebSocket hibernation wakeups). */
  authenticateByHash(tokenHash: string): Session | null {
    const row = this.db.get<SessionRow>(
      "SELECT token_hash, role, needs_setup, expires_at FROM sessions WHERE token_hash = ?",
      tokenHash,
    );
    if (row === undefined) {
      return null;
    }
    if (row.expires_at <= this.now()) {
      this.db.run("DELETE FROM sessions WHERE token_hash = ?", tokenHash);
      return null;
    }
    return {
      tokenHash: row.token_hash,
      role: row.role,
      needsSetup: row.needs_setup === 1,
      expiresAt: row.expires_at,
    };
  }

  async login(deviceId: string, role: StaffRole, passcode: string): Promise<LoginResult> {
    if (!this.isSetupComplete() && role !== "counter") {
      return { ok: false, reason: "setup_required" };
    }
    const attempt = await this.guardedAttempt(deviceId, () => this.checkLogin(role, passcode));
    if (!attempt.ok) {
      return attempt;
    }
    const needsSetup = !this.isSetupComplete();
    return { ok: true, issued: await this.issue(role, needsSetup) };
  }

  /** Ends one session. */
  logout(session: Session): void {
    this.db.run("DELETE FROM sessions WHERE token_hash = ?", session.tokenHash);
  }

  /**
   * First-time setup, allowed once. Whenever `initialPasscode` is supplied, it
   * is verified against the deployment's initial counter passcode; omitting it
   * is allowed only when the caller already holds a `needsSetup` counter session.
   */
  async setup(
    deviceId: string,
    session: Session | null,
    initialPasscode: unknown,
    secrets: NewSecrets,
  ): Promise<SecretChange> {
    if (this.isSetupComplete()) {
      return { ok: false, reason: "already_setup" };
    }
    const viaSession = session !== null && session.role === "counter" && session.needsSetup;
    if (!(viaSession && (initialPasscode === undefined || initialPasscode === ""))) {
      if (typeof initialPasscode !== "string") {
        return { ok: false, reason: "invalid" };
      }
      const attempt = await this.guardedAttempt(deviceId, () => this.checkInitial(initialPasscode));
      if (!attempt.ok) {
        return attempt;
      }
    }
    if (
      !isValidSecret(secrets.counterPasscode) ||
      !isValidSecret(secrets.kitchenPasscode) ||
      !isValidSecret(secrets.adminPassword)
    ) {
      return { ok: false, reason: "invalid_secret" };
    }
    const hashes = {
      counter: await hashSecret(this.secrets.passcodeKey, "counter", secrets.counterPasscode),
      kitchen: await hashSecret(this.secrets.passcodeKey, "kitchen", secrets.kitchenPasscode),
      admin: await hashSecret(this.secrets.passcodeKey, "admin", secrets.adminPassword),
    };
    const rawSession = newSessionToken();
    const tokenHash = await sha256Hex(rawSession);
    const completed = this.db.transaction(() => {
      if (this.isSetupComplete()) {
        return false;
      }
      this.setConfig("counter_hash", hashes.counter);
      this.setConfig("kitchen_hash", hashes.kitchen);
      this.setConfig("admin_hash", hashes.admin);
      this.setConfig("setup_complete", "1");
      this.db.run("DELETE FROM sessions");
      this.insertSession(tokenHash, "counter", false);
      return true;
    });
    if (!completed) {
      return { ok: false, reason: "already_setup" };
    }
    return {
      ok: true,
      issued: this.issuedFor(rawSession, tokenHash, "counter", false),
      closedRoles: [...STAFF_ROLES],
    };
  }

  /** Counter changes the counter or kitchen passcode. */
  async changeStaffPasscode(
    session: Session,
    scope: "counter" | "kitchen",
    value: unknown,
  ): Promise<SecretChange> {
    if (!this.isSetupComplete() || session.needsSetup) {
      return { ok: false, reason: "setup_required" };
    }
    if (session.role !== "counter") {
      return { ok: false, reason: "forbidden" };
    }
    if (!isValidSecret(value)) {
      return { ok: false, reason: "invalid_secret" };
    }
    return this.applySecretChange(session, scope, value);
  }

  /** Only admin changes the admin password, and must prove the current password first. */
  async changeAdminPassword(
    deviceId: string,
    session: Session,
    currentPassword: unknown,
    newPassword: unknown,
  ): Promise<SecretChange> {
    if (!this.isSetupComplete() || session.needsSetup) {
      return { ok: false, reason: "setup_required" };
    }
    if (session.role !== "admin") {
      return { ok: false, reason: "forbidden" };
    }
    if (typeof currentPassword !== "string") {
      return { ok: false, reason: "invalid" };
    }
    const attempt = await this.guardedAttempt(deviceId, () => this.checkLogin("admin", currentPassword));
    if (!attempt.ok) {
      return attempt;
    }
    if (!isValidSecret(newPassword)) {
      return { ok: false, reason: "invalid_secret" };
    }
    return this.applySecretChange(session, "admin", newPassword);
  }

  /**
   * Asks a signed-in admin for the admin password again before an action that
   * cannot be undone; a wrong password counts toward the device's lockout.
   */
  async confirmAdminPassword(
    deviceId: string,
    session: Session,
    password: unknown,
  ): Promise<{ ok: true } | { ok: false; reason: "setup_required" | "forbidden" } | AttemptRejected> {
    if (!this.isSetupComplete() || session.needsSetup) {
      return { ok: false, reason: "setup_required" };
    }
    if (session.role !== "admin") {
      return { ok: false, reason: "forbidden" };
    }
    if (typeof password !== "string") {
      return { ok: false, reason: "invalid" };
    }
    return this.guardedAttempt(deviceId, () => this.checkLogin("admin", password));
  }

  private async applySecretChange(
    session: Session,
    scope: SecretScope,
    value: string,
  ): Promise<SecretChange> {
    const hash = await hashSecret(this.secrets.passcodeKey, scope, value);
    const closedRoles: StaffRole[] =
      scope === "kitchen" ? ["kitchen_a", "kitchen_b"] : [scope === "admin" ? "admin" : "counter"];
    const callerRole = session.role;
    const rawSession = newSessionToken();
    const tokenHash = await sha256Hex(rawSession);
    this.db.transaction(() => {
      this.setConfig(`${scope}_hash`, hash);
      for (const role of closedRoles) {
        this.db.run("DELETE FROM sessions WHERE role = ?", role);
      }
      if (closedRoles.includes(callerRole)) {
        this.insertSession(tokenHash, callerRole, false);
      }
    });
    if (!closedRoles.includes(callerRole)) {
      return { ok: true, issued: null, closedRoles };
    }
    return { ok: true, issued: this.issuedFor(rawSession, tokenHash, callerRole, false), closedRoles };
  }

  private async checkLogin(role: StaffRole, passcode: string): Promise<boolean> {
    if (!this.isSetupComplete()) {
      return this.checkInitial(passcode);
    }
    const stored = this.config(`${scopeOfRole(role)}_hash`);
    if (stored === undefined) {
      return false;
    }
    return verifySecret(this.secrets.passcodeKey, scopeOfRole(role), passcode, stored);
  }

  private checkInitial(passcode: string): Promise<boolean> {
    return secretsEqual(this.secrets.passcodeKey, "initial", passcode, this.secrets.initialCounterPasscode);
  }

  /**
   * Charges one attempt to the device and to the site before checking, so that
   * concurrent guesses cannot slip past a limit, and refunds both on success.
   */
  private async guardedAttempt(
    deviceId: string,
    check: () => Promise<boolean>,
  ): Promise<{ ok: true } | AttemptRejected> {
    const charge = this.chargeAttempt(deviceId);
    if (!charge.ok) {
      return charge;
    }
    if (!(await check())) {
      return { ok: false, reason: "invalid" };
    }
    this.db.transaction(() => {
      this.db.run("DELETE FROM login_devices WHERE device_id = ?", deviceId);
      this.db.run(
        "UPDATE login_minutes SET failures = MAX(failures - 1, 0) WHERE minute = ?",
        charge.minute,
      );
    });
    return { ok: true };
  }

  private chargeAttempt(deviceId: string): { ok: true; minute: number } | AttemptRejected {
    const now = this.now();
    const minute = Math.floor(now / MINUTE_MS);
    return this.db.transaction(() => {
      this.db.run("DELETE FROM login_minutes WHERE minute < ?", minute - 5);
      const device = this.db.get<DeviceRow>(
        "SELECT failures, locked_until FROM login_devices WHERE device_id = ?",
        deviceId,
      );
      if (device !== undefined && device.locked_until > now) {
        return {
          ok: false as const,
          reason: "locked" as const,
          retryAfterSeconds: Math.max(1, Math.ceil((device.locked_until - now) / 1000)),
        };
      }
      const site = this.db.get<{ failures: number }>(
        "SELECT failures FROM login_minutes WHERE minute = ?",
        minute,
      );
      if ((site?.failures ?? 0) >= SITE_WIDE_LOGIN_FAILURES_PER_MIN) {
        return {
          ok: false as const,
          reason: "rate_limited" as const,
          retryAfterSeconds: Math.max(1, Math.ceil(((minute + 1) * MINUTE_MS - now) / 1000)),
        };
      }
      const failures = (device !== undefined && device.locked_until === 0 ? device.failures : 0) + 1;
      const lockedUntil = failures >= MAX_LOGIN_FAILURES ? now + LOCKOUT_MS : 0;
      this.db.run(
        "INSERT INTO login_devices (device_id, failures, locked_until) VALUES (?, ?, ?) " +
          "ON CONFLICT(device_id) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until",
        deviceId,
        lockedUntil === 0 ? failures : 0,
        lockedUntil,
      );
      this.db.run(
        "INSERT INTO login_minutes (minute, failures) VALUES (?, 1) ON CONFLICT(minute) DO UPDATE SET failures = failures + 1",
        minute,
      );
      return { ok: true as const, minute };
    });
  }

  private async issue(role: StaffRole, needsSetup: boolean): Promise<IssuedSession> {
    const rawSession = newSessionToken();
    const tokenHash = await sha256Hex(rawSession);
    this.db.transaction(() => {
      this.insertSession(tokenHash, role, needsSetup);
    });
    return this.issuedFor(rawSession, tokenHash, role, needsSetup);
  }

  private issuedFor(token: string, tokenHash: string, role: StaffRole, needsSetup: boolean): IssuedSession {
    const now = this.now();
    const expiresAt = endOfBusinessDay(now);
    return {
      token,
      session: { tokenHash, role, needsSetup, expiresAt },
      maxAgeSeconds: Math.max(1, Math.floor((expiresAt - now) / 1000)),
    };
  }

  private insertSession(tokenHash: string, role: StaffRole, needsSetup: boolean): void {
    const now = this.now();
    this.db.run(
      "INSERT INTO sessions (token_hash, role, needs_setup, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
      tokenHash,
      role,
      needsSetup ? 1 : 0,
      now,
      endOfBusinessDay(now),
    );
  }

  private config(key: string): string | undefined {
    return this.db.get<{ value: string }>("SELECT value FROM auth_config WHERE key = ?", key)?.value;
  }

  private setConfig(key: string, value: string): void {
    this.db.run(
      "INSERT INTO auth_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }
}
