// The empty starting state and the permanent deletion of every record.
import {
  PAYMENT_CODE_MIN,
  PICKUP_CODE_START,
  type DomainState,
  type IdempotencyRecord,
} from "../types.ts";
import { toClearedIdempotencyRecord } from "./idempotency.ts";

export function createInitialState(): DomainState {
  return {
    menu: {},
    orders: {},
    counters: {
      nextPaymentCode: PAYMENT_CODE_MIN,
      nextPickupCode: PICKUP_CODE_START,
      nextOrderSeq: 1,
      nextMenuItemSeq: 1,
      nextEventSeq: 1,
    },
    cash: {
      openingCash: 0,
      actualCash: null,
    },
    settings: {
      categoriesEnabled: false,
    },
    idempotency: {},
    auditLog: [],
  };
}

/**
 * The state after every record is permanently deleted: no orders, both cash
 * amounts back to their initial values, and payment and pickup codes issued
 * from the start again. Menu, costs and settings stay. Order, menu and audit
 * sequence numbers keep counting so an internal id is never issued twice.
 * Each remembered action keeps only its id, type and fingerprint, so a resend
 * from before the deletion is refused rather than run again.
 */
export function clearRecords(state: DomainState): DomainState {
  const initial = createInitialState();
  return {
    ...state,
    orders: {},
    counters: {
      ...state.counters,
      nextPaymentCode: initial.counters.nextPaymentCode,
      nextPickupCode: initial.counters.nextPickupCode,
    },
    cash: initial.cash,
    idempotency: clearIdempotency(state.idempotency),
    auditLog: [],
  };
}

function clearIdempotency(
  records: DomainState["idempotency"],
): Record<string, IdempotencyRecord> {
  // fromEntries keeps every action id an own key, "__proto__" included.
  return Object.fromEntries(
    Object.entries(records).map(([actionId, record]) => [actionId, toClearedIdempotencyRecord(record)]),
  );
}
