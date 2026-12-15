// Unit tests for the engine's internal helpers, which live in their own
// modules under core/src/engine/ since 12-15. The domain tests reach these
// only through whole actions; these pin each helper's edges directly.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API_ERROR_CODES,
  MAX_ACTION_ID_LENGTH,
  MAX_CATEGORY_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  PAYMENT_CODE_MAX,
  type InternalMenuItem,
  type InternalOrder,
  type OrderStatus,
} from "../core/src/types.ts";
import { canonicalizePayload, checkIdempotencyRecord } from "../core/src/engine/idempotency.ts";
import { allocatePaymentCode } from "../core/src/engine/orders.ts";
import { getOwn, isKitchen, isNonNegativeInt, isReservedKey } from "../core/src/engine/shared.ts";
import { clearRecords, createInitialState } from "../core/src/engine/state.ts";
import {
  validateActionId,
  validateAndSnapshotSelectedOptions,
  validateCategory,
  validateNote,
  validateOptionGroups,
} from "../core/src/engine/validation.ts";

function errorCode(result: { ok: boolean; error?: { code: string } }): string | undefined {
  return result.ok ? undefined : result.error?.code;
}

describe("shared guards", () => {
  it("getOwn reads only own string keys", () => {
    const record: Record<string, number> = { a: 1 };
    assert.equal(getOwn(record, "a"), 1);
    assert.equal(getOwn(record, "b"), undefined);
    assert.equal(getOwn(record, "toString"), undefined);
    assert.equal(getOwn(record, "__proto__"), undefined);
    assert.equal(getOwn(record, 1), undefined);
    assert.equal(getOwn(record, null), undefined);
  });

  it("isNonNegativeInt takes safe integers from 0 up", () => {
    for (const ok of [0, 1, 120, Number.MAX_SAFE_INTEGER]) assert.equal(isNonNegativeInt(ok), true, String(ok));
    for (const bad of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null, undefined]) {
      assert.equal(isNonNegativeInt(bad), false, String(bad));
    }
  });

  it("isKitchen takes A and B only", () => {
    assert.equal(isKitchen("A"), true);
    assert.equal(isKitchen("B"), true);
    for (const bad of ["a", "C", "", null, 0]) assert.equal(isKitchen(bad), false);
  });

  it("isReservedKey flags the prototype names", () => {
    for (const key of ["__proto__", "constructor", "prototype"]) assert.equal(isReservedKey(key), true);
    assert.equal(isReservedKey("proto"), false);
  });
});

describe("validateActionId", () => {
  it("trims and accepts up to the length limit", () => {
    assert.equal(validateActionId("  abc  "), "abc");
    assert.equal(validateActionId("x".repeat(MAX_ACTION_ID_LENGTH)), "x".repeat(MAX_ACTION_ID_LENGTH));
  });

  it("refuses empty, too long, reserved and non-string ids", () => {
    for (const bad of ["", "   ", "x".repeat(MAX_ACTION_ID_LENGTH + 1), "__proto__", " constructor ", 1, null, undefined, {}]) {
      assert.equal(validateActionId(bad), null, JSON.stringify(bad));
    }
  });
});

describe("validateNote", () => {
  it("treats a missing note as empty and trims the rest", () => {
    assert.deepEqual(validateNote(undefined), { ok: true, value: "" });
    assert.deepEqual(validateNote("  少辣 "), { ok: true, value: "少辣" });
  });

  it("allows exactly the limit after trimming and refuses one more", () => {
    assert.equal(validateNote(` ${"字".repeat(MAX_NOTE_LENGTH)} `).ok, true);
    assert.equal(errorCode(validateNote("字".repeat(MAX_NOTE_LENGTH + 1))), API_ERROR_CODES.INVALID_NOTE);
  });

  it("refuses a note that is not a string", () => {
    for (const bad of [null, 1, [], {}]) assert.equal(errorCode(validateNote(bad)), API_ERROR_CODES.INVALID_NOTE);
  });
});

describe("validateCategory", () => {
  it("treats null, undefined and blank as no category unless one is required", () => {
    for (const empty of [null, undefined, "   "]) {
      assert.deepEqual(validateCategory(empty, false), { ok: true, value: null });
      assert.equal(errorCode(validateCategory(empty, true)), API_ERROR_CODES.CATEGORY_REQUIRED);
    }
  });

  it("trims, keeps the limit and refuses longer or non-string values", () => {
    assert.deepEqual(validateCategory(" 飲料 ", true), { ok: true, value: "飲料" });
    assert.equal(validateCategory("x".repeat(MAX_CATEGORY_LENGTH), true).ok, true);
    assert.equal(errorCode(validateCategory("x".repeat(MAX_CATEGORY_LENGTH + 1), false)), API_ERROR_CODES.INVALID_CATEGORY);
    assert.equal(errorCode(validateCategory(3, false)), API_ERROR_CODES.INVALID_CATEGORY);
  });
});

const goodGroup = {
  id: " size ",
  title: " 大小 ",
  selectionType: "single",
  required: true,
  choices: [
    { id: " s ", label: " 小 " },
    { id: "l", label: "大", priceDelta: 10 },
  ],
};

describe("validateOptionGroups", () => {
  it("trims ids and labels and defaults a missing price delta to 0", () => {
    const result = validateOptionGroups([goodGroup]);
    assert.ok(result.ok);
    assert.deepEqual(result.groups, [
      {
        id: "size",
        title: "大小",
        selectionType: "single",
        required: true,
        choices: [
          { id: "s", label: "小", priceDelta: 0 },
          { id: "l", label: "大", priceDelta: 10 },
        ],
      },
    ]);
    assert.deepEqual(validateOptionGroups([]), { ok: true, groups: [] });
  });

  it("refuses each malformed part with the matching code", () => {
    const cases: [unknown, string][] = [
      [null, API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[null], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, id: "" }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, id: "x".repeat(65) }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[goodGroup, { ...goodGroup, id: "size" }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, title: "x".repeat(MAX_OPTION_LABEL_LENGTH + 1) }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, selectionType: "multiple" }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, required: "yes" }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, choices: [] }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, choices: [{ id: "a", label: "A" }, { id: " a", label: "B" }] }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, choices: [{ id: "a", label: "" }] }], API_ERROR_CODES.INVALID_OPTION_GROUP],
      [[{ ...goodGroup, choices: [{ id: "a", label: "A", priceDelta: -1 }] }], API_ERROR_CODES.INVALID_PRICE],
      [[{ ...goodGroup, choices: [{ id: "a", label: "A", priceDelta: 1.5 }] }], API_ERROR_CODES.INVALID_PRICE],
    ];
    for (const [input, code] of cases) assert.equal(errorCode(validateOptionGroups(input)), code, JSON.stringify(input));
  });
});

function menuItem(groups: unknown): InternalMenuItem {
  const result = validateOptionGroups(groups);
  assert.ok(result.ok);
  return {
    id: "item_0001", name: "烤肉", price: 60, kitchen: "A", paused: false, category: null,
    optionGroups: result.groups, cost: null, sortOrder: 1, createdAt: 0, updatedAt: 0,
  };
}

describe("validateAndSnapshotSelectedOptions", () => {
  const item = menuItem([
    goodGroup,
    { id: "sauce", title: "醬", selectionType: "multi", required: false, choices: [
      { id: "bbq", label: "烤肉醬", priceDelta: 5 },
      { id: "hot", label: "辣", priceDelta: 3 },
    ] },
  ]);

  it("snapshots choices in menu order and sums the price deltas", () => {
    const result = validateAndSnapshotSelectedOptions(item, [
      { groupId: "sauce", choiceIds: ["hot", "bbq"] },
      { groupId: "size", choiceIds: ["l"] },
    ]);
    assert.ok(result.ok);
    assert.equal(result.priceDeltaSum, 18);
    assert.deepEqual(result.snapshots.map((s) => [s.groupId, s.choices.map((c) => c.choiceId)]), [
      ["size", ["l"]],
      ["sauce", ["bbq", "hot"]],
    ]);
  });

  it("asks for a required group and skips an empty optional one", () => {
    assert.equal(errorCode(validateAndSnapshotSelectedOptions(item, undefined)), API_ERROR_CODES.REQUIRED_OPTION_MISSING);
    const result = validateAndSnapshotSelectedOptions(item, [{ groupId: "size", choiceIds: ["s"] }, { groupId: "sauce", choiceIds: [] }]);
    assert.ok(result.ok);
    assert.equal(result.snapshots.length, 1);
    assert.equal(result.priceDeltaSum, 0);
  });

  it("refuses unknown, repeated or over-chosen selections", () => {
    const bad: unknown[] = [
      "not a list",
      [null],
      [{ groupId: "nope", choiceIds: [] }],
      [{ groupId: "size", choiceIds: ["s"] }, { groupId: "size", choiceIds: ["l"] }],
      [{ groupId: "size", choiceIds: ["xl"] }],
      [{ groupId: "size", choiceIds: ["s", "s"] }],
      [{ groupId: "size", choiceIds: ["s", "l"] }],
      [{ groupId: "size", choiceIds: "s" }],
    ];
    for (const input of bad) {
      assert.equal(
        errorCode(validateAndSnapshotSelectedOptions(item, input as never)),
        API_ERROR_CODES.INVALID_OPTION_SELECTION,
        JSON.stringify(input),
      );
    }
  });
});

function unpaidOrder(id: string, paymentCode: string | null, status: OrderStatus = "waiting_payment"): InternalOrder {
  return {
    id, deviceId: "d", paymentCode, pickupCode: null, status, items: [], note: "", total: 0,
    kitchenStatus: { A: { required: false, done: false, doneAt: null }, B: { required: false, done: false, doneAt: null } },
    createdAt: 0, paidAt: null, waitingCounterAt: null, counterConfirmedAt: null, completedAt: null,
  };
}

describe("allocatePaymentCode", () => {
  it("pads to three digits and moves the next number on", () => {
    assert.deepEqual(allocatePaymentCode({}, 1), { code: "001", nextNumber: 2 });
    assert.deepEqual(allocatePaymentCode({}, 42), { code: "042", nextNumber: 43 });
  });

  it("skips codes held by unpaid orders but reuses paid ones and the excluded order's", () => {
    const orders = {
      o1: unpaidOrder("o1", "005"),
      o2: unpaidOrder("o2", "006", "making"),
    };
    assert.deepEqual(allocatePaymentCode(orders, 5), { code: "006", nextNumber: 7 });
    assert.deepEqual(allocatePaymentCode(orders, 5, "o1"), { code: "005", nextNumber: 6 });
  });

  it("wraps from the last code to the first", () => {
    assert.deepEqual(allocatePaymentCode({}, PAYMENT_CODE_MAX), { code: String(PAYMENT_CODE_MAX), nextNumber: 1 });
    const orders = { o: unpaidOrder("o", String(PAYMENT_CODE_MAX)) };
    assert.deepEqual(allocatePaymentCode(orders, PAYMENT_CODE_MAX), { code: "001", nextNumber: 2 });
  });

  it("returns null when every code is held", () => {
    const orders: Record<string, InternalOrder> = {};
    for (let n = 1; n <= PAYMENT_CODE_MAX; n += 1) orders[`o${n}`] = unpaidOrder(`o${n}`, String(n).padStart(3, "0"));
    assert.equal(allocatePaymentCode(orders, 1), null);
    assert.deepEqual(allocatePaymentCode(orders, 1, "o500"), { code: "500", nextNumber: 501 });
  });
});

describe("idempotency helpers", () => {
  it("canonicalizePayload sorts keys at every depth and drops undefined fields", () => {
    assert.equal(canonicalizePayload({ b: 1, a: { d: [2, { z: 1, y: undefined }], c: null } }), '{"a":{"c":null,"d":[2,{"z":1}]},"b":1}');
    assert.equal(canonicalizePayload({ x: 1, y: 2 }), canonicalizePayload({ y: 2, x: 1 }));
    assert.equal(canonicalizePayload(undefined), "null");
    assert.equal(canonicalizePayload([undefined]), "[null]");
    assert.equal(canonicalizePayload("字"), '"字"');
  });

  it("checkIdempotencyRecord tells none, match and conflict apart", () => {
    const record = { actionId: "a1", actionType: "pay_order", payloadFingerprint: "p", result: {}, createdAt: 0 } as never;
    assert.deepEqual(checkIdempotencyRecord(null, "pay_order", "p"), { status: "none" });
    assert.equal(checkIdempotencyRecord(record, "pay_order", "p").status, "match");
    assert.equal(checkIdempotencyRecord(record, "pay_order", "q").status, "conflict");
    assert.equal(checkIdempotencyRecord(record, "confirm_order", "p").status, "conflict");
  });
});

describe("state", () => {
  it("clearRecords restarts codes and cash but keeps menu, settings and sequence numbers", () => {
    const base = createInitialState();
    const busy = {
      ...base,
      menu: { item_0001: menuItem([]) },
      orders: { o1: unpaidOrder("o1", "007") },
      counters: { nextPaymentCode: 8, nextPickupCode: 1010, nextOrderSeq: 12, nextMenuItemSeq: 2, nextEventSeq: 40 },
      cash: { openingCash: 500, actualCash: 1200 },
      settings: { categoriesEnabled: true },
      idempotency: { a1: {} as never },
      auditLog: [{} as never],
    };
    const cleared = clearRecords(busy);
    assert.deepEqual(cleared.orders, {});
    assert.deepEqual(cleared.idempotency, {
      a1: { actionId: undefined, actionType: undefined, payloadFingerprint: undefined, result: null, createdAt: undefined, cleared: true },
    });
    assert.deepEqual(cleared.auditLog, []);
    assert.deepEqual(cleared.cash, base.cash);
    assert.deepEqual(cleared.counters, { ...busy.counters, nextPaymentCode: base.counters.nextPaymentCode, nextPickupCode: base.counters.nextPickupCode });
    assert.equal(cleared.menu, busy.menu);
    assert.equal(cleared.settings, busy.settings);
  });
});
