// Idempotency by actionId, payload fingerprints, audit events and the wrapper every action runs through.
import {
  API_ERROR_CODES,
  type AuditEvent,
  type DomainActionType,
  type DomainError,
  type DomainState,
  type IdempotencyRecord,
  type MutationContext,
  type MutationOutcome,
  type StateChanges,
} from "../types.ts";
import {
  type IdempotencyCheckResult,
} from "./inputs.ts";
import {
  fail,
  getOwn,
  EMPTY_STATE_CHANGES,
} from "./shared.ts";
import {
  validateActionId,
} from "./validation.ts";

export function canonicalizePayload(value: unknown): string {
  if (value === undefined) {
    return "null";
  }
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalizePayload(entry)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (val === undefined) {
      continue;
    }
    parts.push(`${JSON.stringify(key)}:${canonicalizePayload(val)}`);
  }
  return `{${parts.join(",")}}`;
}

export function checkIdempotencyRecord(
  existing: IdempotencyRecord | null,
  actionType: DomainActionType,
  payloadFingerprint: string,
): IdempotencyCheckResult {
  if (existing === null) {
    return { status: "none" };
  }
  if (
    existing.actionType === actionType &&
    existing.payloadFingerprint === payloadFingerprint
  ) {
    return { status: "match", record: existing };
  }
  return { status: "conflict" };
}

/**
 * What remains of an action's record after every record is permanently
 * deleted: its id, type and fingerprint, so a resend is still recognized, and
 * no result, since the result holds the orders that were deleted.
 */
export function toClearedIdempotencyRecord(record: IdempotencyRecord): IdempotencyRecord {
  return {
    actionId: record.actionId,
    actionType: record.actionType,
    payloadFingerprint: record.payloadFingerprint,
    result: null,
    createdAt: record.createdAt,
    cleared: true,
  };
}

export function buildAuditEvent(
  eventSeq: number,
  ctx: MutationContext,
  action: DomainActionType,
  targetId: string | null,
  details: Readonly<Record<string, unknown>>,
): AuditEvent {
  return {
    id: `evt_${String(eventSeq).padStart(6, "0")}`,
    timestamp: ctx.now,
    actor: ctx.actor,
    action,
    targetId,
    details,
  };
}

interface ExecutedMutation<TResult> {
  readonly nextState: DomainState;
  readonly result: TResult;
  readonly event: AuditEvent;
  readonly changes: Omit<StateChanges, "idempotencyRecorded">;
}

export function runIdempotentMutation<TResult>(
  state: DomainState,
  actionType: DomainActionType,
  rawActionId: unknown,
  canonicalInput: unknown,
  ctx: MutationContext,
  execute: () =>
    | { readonly ok: true; readonly data: ExecutedMutation<TResult> }
    | { readonly ok: false; readonly error: DomainError },
): MutationOutcome<TResult> {
  const actionId = validateActionId(rawActionId);
  if (actionId === null) {
    return fail(API_ERROR_CODES.INVALID_ACTION_ID, "動作編號不正確");
  }

  const payloadFingerprint = canonicalizePayload({
    actionType,
    payload: canonicalInput,
  });

  const existing =
    ctx.existingIdempotency !== undefined
      ? ctx.existingIdempotency
      : (getOwn(state.idempotency, actionId) ?? null);

  const idempotencyCheck = checkIdempotencyRecord(
    existing,
    actionType,
    payloadFingerprint,
  );

  if (idempotencyCheck.status === "conflict") {
    return fail(
      API_ERROR_CODES.ACTION_ID_CONFLICT,
      "動作編號已使用於不同的操作內容",
    );
  }

  if (idempotencyCheck.status === "match" && idempotencyCheck.record.cleared === true) {
    return fail(
      API_ERROR_CODES.ACTION_BEFORE_RECORDS_CLEARED,
      "這個請求在記錄刪除前已處理過，請重新整理頁面",
    );
  }

  if (idempotencyCheck.status === "match") {
    return {
      ok: true,
      state,
      result: idempotencyCheck.record.result as TResult,
      events: [],
      deduplicated: true,
      changes: EMPTY_STATE_CHANGES,
      idempotencyRecord: idempotencyCheck.record as IdempotencyRecord<TResult>,
    };
  }

  const executed = execute();
  if (!executed.ok) {
    return executed;
  }

  const record: IdempotencyRecord<TResult> = {
    actionId,
    actionType,
    payloadFingerprint,
    result: executed.data.result,
    createdAt: ctx.now,
  };

  const recordInState = ctx.recordIdempotencyInState !== false;
  const recordAudit = ctx.recordAuditInState !== false;
  const finalState: DomainState = {
    ...executed.data.nextState,
    idempotency: recordInState
      ? {
          ...executed.data.nextState.idempotency,
          [actionId]: record,
        }
      : executed.data.nextState.idempotency,
    auditLog: recordAudit
      ? [...executed.data.nextState.auditLog, executed.data.event]
      : executed.data.nextState.auditLog,
  };

  return {
    ok: true,
    state: finalState,
    result: executed.data.result,
    events: [executed.data.event],
    deduplicated: false,
    changes: {
      ...executed.data.changes,
      idempotencyRecorded: true,
    },
    idempotencyRecord: record,
  };
}
