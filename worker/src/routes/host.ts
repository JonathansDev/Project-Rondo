import type {
  AuditActionType,
  AuditActor,
  AuditEvent,
  DomainError,
  DomainState,
  IdempotencyRecord,
  MutationContext,
  MutationOutcome,
  MutationSuccess,
  StaffRole,
  WsChannel,
} from "../../../core/src/index.ts";
import type { Auth, SecretChange, Session } from "../auth.ts";

/** What one request carries into the route modules. */
export interface RequestContext {
  readonly request: Request;
  readonly url: URL;
  readonly pathname: string;
  /** Upper-case HTTP method. */
  readonly method: string;
  /** Response headers collected so far, such as a new device cookie. */
  readonly headers: Headers;
  readonly cookieHeader: string | null;
  readonly session: Session | null;
}

export type DomainMutationResult<TResult> =
  | { ok: true; outcome: MutationSuccess<TResult>; version: number }
  | { ok: false; error: DomainError };

/**
 * The part of `RondoHub` the route modules may use. The hub builds it once
 * from its private members, so its storage and sockets stay private.
 */
export interface RouteHost {
  /** The current domain state; read it again after a mutation. */
  readonly state: DomainState;
  /** The current snapshot version. */
  readonly version: number;
  readonly auth: Auth;
  /** Key for signing device IDs and hashing network addresses. */
  readonly deviceKey: string;
  now(): number;
  ensureDevice(cookieHeader: string | null, headers: Headers): Promise<string>;
  requireStaff(session: Session | null, allowedRoles: readonly StaffRole[], headers: Headers): Response | null;
  runDomainMutation<TResult>(
    actionId: unknown,
    actor: AuditActor,
    mutate: (state: DomainState, ctx: MutationContext) => MutationOutcome<TResult>,
    notifyChannels: readonly WsChannel[],
    customerDeviceFilter?: string,
  ): DomainMutationResult<TResult>;
  lookupIdempotency(actionId: unknown, now: number): IdempotencyRecord | null;
  networkOrderRetryAfter(networkHash: string, now: number): number | null;
  /** Counts one accepted customer order against its network's per-minute limit. */
  recordNetworkOrder(networkHash: string, at: number): void;
  orderRateLimitedResponse(retryAfterSeconds: number, headers: Headers): Response;
  authFailureResponse(
    reason: "invalid" | "locked" | "rate_limited" | "setup_required",
    retryAfterSeconds: number | undefined,
    headers: Headers,
  ): Response;
  secretChangeErrorResponse(result: Exclude<SecretChange, { ok: true }>, headers: Headers): Response;
  recordAuthAudit(
    actor: AuditActor,
    action: AuditActionType,
    targetId: string | null,
    details: Readonly<Record<string, unknown>>,
  ): void;
  readAuditEvents(limit: number): AuditEvent[];
  clearAllRecords(): number;
  closeSocketsForRoles(roles: readonly StaffRole[]): void;
  closeSocketsForSession(tokenHash: string): void;
}
