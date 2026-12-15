// Small guards and constants that every engine module uses.
import {
  type DomainError,
  type Kitchen,
  type OrderKitchenStatus,
  type StateChanges,
} from "../types.ts";

export const EMPTY_KITCHEN_STATUS: OrderKitchenStatus = {
  A: { required: false, done: false, doneAt: null },
  B: { required: false, done: false, doneAt: null },
};

export const EMPTY_STATE_CHANGES: StateChanges = {
  upsertedOrderIds: [],
  upsertedMenuItemIds: [],
  countersChanged: false,
  cashChanged: false,
  settingsChanged: false,
  idempotencyRecorded: false,
};

export function fail(
  code: DomainError["code"],
  message: string,
  details?: Readonly<Record<string, unknown>>,
): { readonly ok: false; readonly error: DomainError } {
  return {
    ok: false,
    error: details !== undefined ? { code, message, details } : { code, message },
  };
}

const RESERVED_OBJECT_KEYS = new Set<string>([
  "__proto__",
  "constructor",
  "prototype",
]);

export function isReservedKey(key: string): boolean {
  return RESERVED_OBJECT_KEYS.has(key);
}

export function getOwn<T>(
  record: Readonly<Record<string, T>>,
  key: unknown,
): T | undefined {
  if (typeof key !== "string" || !Object.hasOwn(record, key)) {
    return undefined;
  }
  return record[key];
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isKitchen(value: unknown): value is Kitchen {
  return value === "A" || value === "B";
}
