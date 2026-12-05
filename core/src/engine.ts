import {
  API_ERROR_CODES,
  COUNTER_DIRECT_DEVICE_ID,
  MAX_ACTION_ID_LENGTH,
  MAX_CATEGORY_LENGTH,
  MAX_ITEM_QTY,
  MAX_MENU_NAME_LENGTH,
  MAX_NEW_UNPAID_ORDERS_PER_WINDOW,
  MAX_NOTE_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  MAX_UNPAID_ORDERS_PER_DEVICE,
  MIN_ITEM_QTY,
  NEW_ORDER_WINDOW_MS,
  ORDER_RATE_LIMITED_MESSAGE,
  PAYMENT_CODE_MAX,
  PAYMENT_CODE_MIN,
  PICKUP_CODE_START,
  type AuditEvent,
  type CashState,
  type DomainActionType,
  type DomainError,
  type DomainSettings,
  type DomainState,
  type IdempotencyRecord,
  type InternalMenuItem,
  type InternalOrder,
  type Kitchen,
  type MenuOptionChoice,
  type MenuOptionGroup,
  type MutationContext,
  type MutationOutcome,
  type OrderItemSnapshot,
  type OrderKitchenStatus,
  type OrderStatus,
  type PriceMismatchItem,
  type SelectedOptionChoiceSnapshot,
  type SelectedOptionInput,
  type SelectedOptionSnapshot,
  type StateChanges,
} from "./types.ts";
import { getPublicMenu, getVoidableOrders } from "./views.ts";

export interface CreateOrderItemInput {
  readonly menuItemId: string;
  readonly qty: number;
  readonly expectedUnitPrice: number;
  readonly selectedOptions?: readonly SelectedOptionInput[];
  readonly note?: string;
}

export interface CreateOrderInput {
  readonly actionId: string;
  readonly deviceId: string;
  readonly items: readonly CreateOrderItemInput[];
  readonly note?: string;
  readonly orderId?: string;
}

export interface CreateDirectOrderInput {
  readonly actionId: string;
  readonly items: readonly CreateOrderItemInput[];
  readonly note?: string;
  readonly orderId?: string;
}

export interface PayOrderInput {
  readonly actionId: string;
  readonly orderId: string;
}

export interface VoidOverdueOrdersInput {
  readonly actionId: string;
}

export interface VoidOverdueOrdersResult {
  readonly voidedCount: number;
  readonly voidedOrderIds: readonly string[];
}

export interface KitchenCompleteInput {
  readonly actionId: string;
  readonly orderId: string;
  readonly kitchen: Kitchen;
}

export interface ConfirmOrderInput {
  readonly actionId: string;
  readonly orderId: string;
}

export interface CompleteOrderInput {
  readonly actionId: string;
  readonly orderId: string;
}

export interface UndoOrderInput {
  readonly actionId: string;
  readonly orderId: string;
  readonly targetKitchen?: Kitchen;
}

export interface CreateMenuItemInput {
  readonly actionId: string;
  readonly itemId?: string;
  readonly name: string;
  readonly price: number;
  readonly kitchen: Kitchen;
  readonly paused?: boolean;
  readonly category?: string | null;
  readonly optionGroups?: readonly MenuOptionGroup[];
}

export interface UpdateMenuItemInput {
  readonly actionId: string;
  readonly itemId: string;
  readonly name?: string;
  readonly price?: number;
  readonly kitchen?: Kitchen;
  readonly paused?: boolean;
  readonly category?: string | null;
  readonly optionGroups?: readonly MenuOptionGroup[];
}

export interface SetCategoriesEnabledInput {
  readonly actionId: string;
  readonly categoriesEnabled: boolean;
  readonly itemCategories?: Readonly<Record<string, string>>;
}

export interface UpdateMenuItemCostInput {
  readonly actionId: string;
  readonly itemId: string;
  readonly cost: number | null;
}

export interface SetOpeningCashInput {
  readonly actionId: string;
  readonly amount: number;
}

export interface SetActualCashInput {
  readonly actionId: string;
  readonly amount: number | null;
}

export interface OrderMutationResult {
  readonly order: InternalOrder;
}

export interface KitchenCompleteResult {
  readonly order: InternalOrder;
  readonly completedByKitchen: Kitchen;
  readonly movedToWaitingCounter: boolean;
}

export interface UndoOrderResult {
  readonly order: InternalOrder;
  readonly fromStatus: OrderStatus;
  readonly toStatus: OrderStatus;
  readonly undoneKitchen: Kitchen | null;
  readonly voidedPickupCode: string | null;
}

export interface MenuMutationResult {
  readonly item: InternalMenuItem;
}

export interface CashMutationResult {
  readonly cash: CashState;
}

export interface CategoriesSettingResult {
  readonly settings: DomainSettings;
  readonly updatedItemIds: readonly string[];
}

export type IdempotencyCheckResult =
  | { readonly status: "none" }
  | { readonly status: "match"; readonly record: IdempotencyRecord }
  | { readonly status: "conflict" };

const EMPTY_KITCHEN_STATUS: OrderKitchenStatus = {
  A: { required: false, done: false, doneAt: null },
  B: { required: false, done: false, doneAt: null },
};

const EMPTY_STATE_CHANGES: StateChanges = {
  upsertedOrderIds: [],
  upsertedMenuItemIds: [],
  countersChanged: false,
  cashChanged: false,
  settingsChanged: false,
  idempotencyRecorded: false,
};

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
    idempotency: {},
    auditLog: [],
  };
}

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

function fail(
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

function isReservedKey(key: string): boolean {
  return RESERVED_OBJECT_KEYS.has(key);
}

function getOwn<T>(
  record: Readonly<Record<string, T>>,
  key: unknown,
): T | undefined {
  if (typeof key !== "string" || !Object.hasOwn(record, key)) {
    return undefined;
  }
  return record[key];
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isKitchen(value: unknown): value is Kitchen {
  return value === "A" || value === "B";
}

function validateActionId(actionId: unknown): string | null {
  if (typeof actionId !== "string") {
    return null;
  }
  const trimmed = actionId.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_ACTION_ID_LENGTH ||
    isReservedKey(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function validateNote(
  raw: unknown,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: DomainError } {
  if (raw === undefined) {
    return { ok: true, value: "" };
  }
  if (typeof raw !== "string") {
    return fail(API_ERROR_CODES.INVALID_NOTE, "備註格式不正確");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_NOTE_LENGTH) {
    return fail(
      API_ERROR_CODES.INVALID_NOTE,
      `備註不可超過 ${MAX_NOTE_LENGTH} 個字`,
    );
  }
  return { ok: true, value: trimmed };
}

function validateCategory(
  raw: unknown,
  required: boolean,
):
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: DomainError } {
  if (raw === undefined || raw === null) {
    if (required) {
      return fail(API_ERROR_CODES.CATEGORY_REQUIRED, "已啟用菜單分類，請填寫品項分類");
    }
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return fail(API_ERROR_CODES.INVALID_CATEGORY, "分類格式不正確");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    if (required) {
      return fail(API_ERROR_CODES.CATEGORY_REQUIRED, "已啟用菜單分類，請填寫品項分類");
    }
    return { ok: true, value: null };
  }
  if (trimmed.length > MAX_CATEGORY_LENGTH) {
    return fail(
      API_ERROR_CODES.INVALID_CATEGORY,
      `分類名稱不可超過 ${MAX_CATEGORY_LENGTH} 個字`,
    );
  }
  return { ok: true, value: trimmed };
}

function validateOptionGroups(
  rawGroups: unknown,
):
  | { readonly ok: true; readonly groups: readonly MenuOptionGroup[] }
  | { readonly ok: false; readonly error: DomainError } {
  if (!Array.isArray(rawGroups)) {
    return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組格式不正確");
  }
  const seenGroupIds = new Set<string>();
  const normalizedGroups: MenuOptionGroup[] = [];

  for (const rawGroup of rawGroups) {
    if (rawGroup === null || typeof rawGroup !== "object") {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組格式不正確");
    }
    const groupObj = rawGroup as Record<string, unknown>;
    const rawId = groupObj["id"];
    const rawTitle = groupObj["title"];
    const rawSelectionType = groupObj["selectionType"];
    const rawRequired = groupObj["required"];
    const rawChoices = groupObj["choices"];

    if (typeof rawId !== "string" || rawId.trim().length === 0 || rawId.trim().length > 64) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組代碼不正確");
    }
    const groupId = rawId.trim();
    if (seenGroupIds.has(groupId)) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組代碼不可重複");
    }
    seenGroupIds.add(groupId);

    if (
      typeof rawTitle !== "string" ||
      rawTitle.trim().length === 0 ||
      rawTitle.trim().length > MAX_OPTION_LABEL_LENGTH
    ) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組名稱不正確");
    }
    const title = rawTitle.trim();

    if (rawSelectionType !== "single" && rawSelectionType !== "multi") {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項類型必須為單選或多選");
    }

    if (typeof rawRequired !== "boolean") {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "必填設定必須為布林值");
    }

    if (!Array.isArray(rawChoices) || rawChoices.length === 0) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組至少需有一個選項");
    }

    const seenChoiceIds = new Set<string>();
    const normalizedChoices: MenuOptionChoice[] = [];

    for (const rawChoice of rawChoices) {
      if (rawChoice === null || typeof rawChoice !== "object") {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項格式不正確");
      }
      const choiceObj = rawChoice as Record<string, unknown>;
      const rawChoiceId = choiceObj["id"];
      const rawLabel = choiceObj["label"];
      const rawPriceDelta = choiceObj["priceDelta"];

      if (
        typeof rawChoiceId !== "string" ||
        rawChoiceId.trim().length === 0 ||
        rawChoiceId.trim().length > 64
      ) {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項代碼不正確");
      }
      const choiceId = rawChoiceId.trim();
      if (seenChoiceIds.has(choiceId)) {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "同一群組內的選項代碼不可重複");
      }
      seenChoiceIds.add(choiceId);

      if (
        typeof rawLabel !== "string" ||
        rawLabel.trim().length === 0 ||
        rawLabel.trim().length > MAX_OPTION_LABEL_LENGTH
      ) {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項名稱不正確");
      }
      const label = rawLabel.trim();

      const priceDelta = rawPriceDelta === undefined ? 0 : rawPriceDelta;
      if (!isNonNegativeInt(priceDelta)) {
        return fail(API_ERROR_CODES.INVALID_PRICE, "選項加價必須為大於等於 0 的整數");
      }

      normalizedChoices.push({ id: choiceId, label, priceDelta });
    }

    normalizedGroups.push({
      id: groupId,
      title,
      selectionType: rawSelectionType,
      required: rawRequired,
      choices: normalizedChoices,
    });
  }

  return { ok: true, groups: normalizedGroups };
}

function validateAndSnapshotSelectedOptions(
  menuItem: InternalMenuItem,
  rawSelected: readonly SelectedOptionInput[] | undefined,
):
  | {
      readonly ok: true;
      readonly snapshots: readonly SelectedOptionSnapshot[];
      readonly priceDeltaSum: number;
    }
  | { readonly ok: false; readonly error: DomainError } {
  const inputList = rawSelected ?? [];
  if (!Array.isArray(inputList)) {
    return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "選項內容格式不正確");
  }

  const groupMap = new Map<string, MenuOptionGroup>();
  for (const group of menuItem.optionGroups) {
    groupMap.set(group.id, group);
  }

  const chosenByGroup = new Map<string, Set<string>>();

  for (const entry of inputList) {
    if (entry === null || typeof entry !== "object") {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "選項內容格式不正確");
    }
    const groupId = entry.groupId;
    const choiceIds = entry.choiceIds;
    if (typeof groupId !== "string" || !Array.isArray(choiceIds)) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "選項內容格式不正確");
    }
    const group = groupMap.get(groupId);
    if (!group) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "找不到指定的選項群組");
    }
    if (chosenByGroup.has(groupId)) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "同一選項群組不可重複送出");
    }

    const validChoiceIds = new Set<string>(group.choices.map((c) => c.id));
    const selectedSet = new Set<string>();

    for (const choiceId of choiceIds) {
      if (typeof choiceId !== "string" || !validChoiceIds.has(choiceId)) {
        return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "找不到指定的選項");
      }
      if (selectedSet.has(choiceId)) {
        return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "不可重複選擇相同選項");
      }
      selectedSet.add(choiceId);
    }

    if (group.selectionType === "single" && selectedSet.size > 1) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "單選群組只能選擇一個項目");
    }

    chosenByGroup.set(groupId, selectedSet);
  }

  const snapshots: SelectedOptionSnapshot[] = [];
  let priceDeltaSum = 0;

  for (const group of menuItem.optionGroups) {
    const selectedSet = chosenByGroup.get(group.id) ?? new Set<string>();
    if (group.required && selectedSet.size === 0) {
      return fail(
        API_ERROR_CODES.REQUIRED_OPTION_MISSING,
        `請選擇必選項目：${group.title}`,
        { menuItemId: menuItem.id, groupId: group.id, groupTitle: group.title },
      );
    }

    if (selectedSet.size === 0) {
      continue;
    }

    const choiceSnapshots: SelectedOptionChoiceSnapshot[] = [];
    for (const choice of group.choices) {
      if (selectedSet.has(choice.id)) {
        choiceSnapshots.push({
          choiceId: choice.id,
          label: choice.label,
          priceDelta: choice.priceDelta,
        });
        priceDeltaSum += choice.priceDelta;
        if (!Number.isSafeInteger(priceDeltaSum)) {
          return fail(API_ERROR_CODES.INVALID_PRICE, "金額超出安全整數範圍");
        }
      }
    }

    snapshots.push({
      groupId: group.id,
      groupTitle: group.title,
      choices: choiceSnapshots,
    });
  }

  return { ok: true, snapshots, priceDeltaSum };
}

function allocatePaymentCode(
  orders: Readonly<Record<string, InternalOrder>>,
  startNumber: number,
  excludeOrderId?: string,
): { readonly code: string; readonly nextNumber: number } | null {
  const activeUnpaidCodes = new Set<string>();
  for (const order of Object.values(orders)) {
    if (
      order.status === "waiting_payment" &&
      order.id !== excludeOrderId &&
      order.paymentCode !== null
    ) {
      activeUnpaidCodes.add(order.paymentCode);
    }
  }

  const totalSlots = PAYMENT_CODE_MAX - PAYMENT_CODE_MIN + 1;
  for (let offset = 0; offset < totalSlots; offset += 1) {
    const candidate = ((startNumber - PAYMENT_CODE_MIN + offset) % totalSlots) + PAYMENT_CODE_MIN;
    const formatted = String(candidate).padStart(3, "0");
    if (!activeUnpaidCodes.has(formatted)) {
      const nextNumber =
        ((candidate - PAYMENT_CODE_MIN + 1) % totalSlots) + PAYMENT_CODE_MIN;
      return { code: formatted, nextNumber };
    }
  }

  return null;
}

function buildAuditEvent(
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

function runIdempotentMutation<TResult>(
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

interface PreparedOrderItems {
  readonly snapshots: readonly OrderItemSnapshot[];
  readonly total: number;
  readonly hasA: boolean;
  readonly hasB: boolean;
}

function prepareOrderItems(
  state: DomainState,
  rawItems: readonly CreateOrderItemInput[],
  assignKitchen: boolean,
):
  | { readonly ok: true; readonly data: PreparedOrderItems }
  | { readonly ok: false; readonly error: DomainError } {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return fail(API_ERROR_CODES.EMPTY_ORDER, "每張訂單至少需選擇一個品項");
  }

  const qtyByMenuItem = new Map<string, number>();
  const priceChanges: PriceMismatchItem[] = [];
  const snapshots: OrderItemSnapshot[] = [];
  let total = 0;
  let hasA = false;
  let hasB = false;

  for (let lineIndex = 0; lineIndex < rawItems.length; lineIndex += 1) {
    const line = rawItems[lineIndex];
    if (!line || typeof line !== "object") {
      return fail(API_ERROR_CODES.INVALID_INPUT, "訂單品項格式不正確");
    }

    if (
      typeof line.qty !== "number" ||
      !Number.isSafeInteger(line.qty) ||
      line.qty < MIN_ITEM_QTY ||
      line.qty > MAX_ITEM_QTY
    ) {
      return fail(
        API_ERROR_CODES.INVALID_QUANTITY,
        `每個品項數量必須為 ${MIN_ITEM_QTY} 到 ${MAX_ITEM_QTY} 的整數`,
      );
    }

    const itemNoteResult = validateNote(line.note);
    if (!itemNoteResult.ok) {
      return itemNoteResult;
    }

    const menuItem = getOwn(state.menu, line.menuItemId);
    if (!menuItem) {
      return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
    }

    if (menuItem.paused) {
      return fail(
        API_ERROR_CODES.ITEM_PAUSED,
        `「${menuItem.name}」目前已暫停販售`,
        { menuItemId: menuItem.id, name: menuItem.name },
      );
    }

    const nextMenuQty = (qtyByMenuItem.get(menuItem.id) ?? 0) + line.qty;
    if (nextMenuQty > MAX_ITEM_QTY) {
      return fail(
        API_ERROR_CODES.INVALID_QUANTITY,
        `同品項每張訂單最多 ${MAX_ITEM_QTY} 份`,
        { menuItemId: menuItem.id, maxQty: MAX_ITEM_QTY },
      );
    }
    qtyByMenuItem.set(menuItem.id, nextMenuQty);

    const optionResult = validateAndSnapshotSelectedOptions(
      menuItem,
      line.selectedOptions,
    );
    if (!optionResult.ok) {
      return optionResult;
    }

    const serverUnitPrice = menuItem.price + optionResult.priceDeltaSum;
    if (!Number.isSafeInteger(serverUnitPrice)) {
      return fail(API_ERROR_CODES.INVALID_PRICE, "品項單價超出安全整數範圍");
    }
    if (
      typeof line.expectedUnitPrice !== "number" ||
      !Number.isSafeInteger(line.expectedUnitPrice) ||
      line.expectedUnitPrice !== serverUnitPrice
    ) {
      priceChanges.push({
        lineIndex,
        menuItemId: menuItem.id,
        name: menuItem.name,
        submittedPrice: line.expectedUnitPrice,
        currentPrice: serverUnitPrice,
      });
    }

    const subtotal = serverUnitPrice * line.qty;
    const nextTotal = total + subtotal;
    if (!Number.isSafeInteger(subtotal) || !Number.isSafeInteger(nextTotal)) {
      return fail(API_ERROR_CODES.INVALID_PRICE, "訂單金額超出安全整數範圍");
    }
    total = nextTotal;

    const assignedKitchen = assignKitchen ? menuItem.kitchen : null;
    if (assignedKitchen === "A") {
      hasA = true;
    } else if (assignedKitchen === "B") {
      hasB = true;
    }

    snapshots.push({
      menuItemId: menuItem.id,
      name: menuItem.name,
      qty: line.qty,
      unitPrice: serverUnitPrice,
      subtotal,
      kitchen: assignedKitchen,
      selectedOptions: optionResult.snapshots,
      note: itemNoteResult.value,
    });
  }

  if (priceChanges.length > 0) {
    return fail(
      API_ERROR_CODES.PRICE_MISMATCH,
      "菜單價格已更新，請確認最新價格後再送出",
      {
        priceChanges,
        menu: getPublicMenu(state),
      },
    );
  }

  return { ok: true, data: { snapshots, total, hasA, hasB } };
}

export function createOrder(
  state: DomainState,
  input: CreateOrderInput,
  ctx: MutationContext,
): MutationOutcome<OrderMutationResult> {
  return runIdempotentMutation(
    state,
    "create_order",
    input.actionId,
    {
      deviceId: input.deviceId,
      items: input.items,
      note: input.note,
      orderId: input.orderId,
    },
    ctx,
    () => {
      if (typeof input.deviceId !== "string" || input.deviceId.trim().length === 0) {
        return fail(API_ERROR_CODES.INVALID_INPUT, "裝置辨識碼無效");
      }

      const orderNoteResult = validateNote(input.note);
      if (!orderNoteResult.ok) {
        return orderNoteResult;
      }

      const prepared = prepareOrderItems(state, input.items, false);
      if (!prepared.ok) {
        return prepared;
      }

      let unpaidForDevice = 0;
      for (const existingOrder of Object.values(state.orders)) {
        if (
          existingOrder.deviceId === input.deviceId &&
          existingOrder.status === "waiting_payment"
        ) {
          unpaidForDevice += 1;
        }
      }

      if (unpaidForDevice >= MAX_UNPAID_ORDERS_PER_DEVICE) {
        return fail(
          API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED,
          `您目前已有 ${MAX_UNPAID_ORDERS_PER_DEVICE} 張未付款訂單，請先至櫃檯付款後再點餐`,
        );
      }

      let newOrdersInWindow = 0;
      let oldestInWindow = ctx.now;
      for (const existingOrder of Object.values(state.orders)) {
        if (
          existingOrder.deviceId !== COUNTER_DIRECT_DEVICE_ID &&
          ctx.now - existingOrder.createdAt < NEW_ORDER_WINDOW_MS
        ) {
          newOrdersInWindow += 1;
          oldestInWindow = Math.min(oldestInWindow, existingOrder.createdAt);
        }
      }

      if (newOrdersInWindow >= MAX_NEW_UNPAID_ORDERS_PER_WINDOW) {
        return fail(
          API_ERROR_CODES.ORDER_RATE_LIMITED,
          ORDER_RATE_LIMITED_MESSAGE,
          {
            retryAfterSeconds: Math.max(
              1,
              Math.ceil((oldestInWindow + NEW_ORDER_WINDOW_MS - ctx.now) / 1000),
            ),
          },
        );
      }

      const allocated = allocatePaymentCode(
        state.orders,
        state.counters.nextPaymentCode,
      );
      if (allocated === null) {
        return fail(
          API_ERROR_CODES.PAYMENT_CODE_EXHAUSTED,
          "目前待付款編號已滿，請稍後再試",
        );
      }

      const orderId =
        input.orderId !== undefined && input.orderId.trim().length > 0
          ? input.orderId.trim()
          : `ord_${String(state.counters.nextOrderSeq).padStart(6, "0")}`;

      if (isReservedKey(orderId) || getOwn(state.orders, orderId) !== undefined) {
        return fail(API_ERROR_CODES.INVALID_INPUT, "訂單編號不合法或重複");
      }

      const order: InternalOrder = {
        id: orderId,
        deviceId: input.deviceId,
        paymentCode: allocated.code,
        pickupCode: null,
        status: "waiting_payment",
        items: prepared.data.snapshots,
        note: orderNoteResult.value,
        total: prepared.data.total,
        kitchenStatus: EMPTY_KITCHEN_STATUS,
        createdAt: ctx.now,
        paidAt: null,
        waitingCounterAt: null,
        counterConfirmedAt: null,
        completedAt: null,
      };

      const nextCounters = {
        ...state.counters,
        nextPaymentCode: allocated.nextNumber,
        nextOrderSeq: state.counters.nextOrderSeq + 1,
        nextEventSeq: state.counters.nextEventSeq + 1,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "create_order",
        order.id,
        {
          orderId: order.id,
          paymentCode: order.paymentCode,
          total: order.total,
          itemCount: order.items.length,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [order.id]: order },
            counters: nextCounters,
          },
          result: { order },
          event,
          changes: {
            upsertedOrderIds: [order.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function createDirectOrder(
  state: DomainState,
  input: CreateDirectOrderInput,
  ctx: MutationContext,
): MutationOutcome<OrderMutationResult> {
  return runIdempotentMutation(
    state,
    "create_direct_order",
    input.actionId,
    {
      items: input.items,
      note: input.note,
      orderId: input.orderId,
    },
    ctx,
    () => {
      const orderNoteResult = validateNote(input.note);
      if (!orderNoteResult.ok) {
        return orderNoteResult;
      }

      const prepared = prepareOrderItems(state, input.items, true);
      if (!prepared.ok) {
        return prepared;
      }

      const orderId =
        input.orderId !== undefined && input.orderId.trim().length > 0
          ? input.orderId.trim()
          : `ord_${String(state.counters.nextOrderSeq).padStart(6, "0")}`;

      if (isReservedKey(orderId) || getOwn(state.orders, orderId) !== undefined) {
        return fail(API_ERROR_CODES.INVALID_INPUT, "訂單編號不合法或重複");
      }

      const pickupCode = String(state.counters.nextPickupCode);
      const order: InternalOrder = {
        id: orderId,
        deviceId: COUNTER_DIRECT_DEVICE_ID,
        paymentCode: null,
        pickupCode,
        status: "making",
        items: prepared.data.snapshots,
        note: orderNoteResult.value,
        total: prepared.data.total,
        kitchenStatus: {
          A: { required: prepared.data.hasA, done: false, doneAt: null },
          B: { required: prepared.data.hasB, done: false, doneAt: null },
        },
        createdAt: ctx.now,
        paidAt: ctx.now,
        waitingCounterAt: null,
        counterConfirmedAt: null,
        completedAt: null,
      };

      const requiredKitchens: Kitchen[] = [];
      if (prepared.data.hasA) {
        requiredKitchens.push("A");
      }
      if (prepared.data.hasB) {
        requiredKitchens.push("B");
      }

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "create_direct_order",
        order.id,
        {
          orderId: order.id,
          origin: "counter_direct",
          pickupCode,
          total: order.total,
          itemCount: order.items.length,
          requiredKitchens,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [order.id]: order },
            counters: {
              ...state.counters,
              nextPickupCode: state.counters.nextPickupCode + 1,
              nextOrderSeq: state.counters.nextOrderSeq + 1,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { order },
          event,
          changes: {
            upsertedOrderIds: [order.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function payOrder(
  state: DomainState,
  input: PayOrderInput,
  ctx: MutationContext,
): MutationOutcome<OrderMutationResult> {
  return runIdempotentMutation(
    state,
    "pay_order",
    input.actionId,
    { orderId: input.orderId },
    ctx,
    () => {
      const order = getOwn(state.orders, input.orderId);
      if (!order) {
        return fail(API_ERROR_CODES.ORDER_NOT_FOUND, "找不到這張訂單");
      }
      if (order.status !== "waiting_payment") {
        return fail(
          API_ERROR_CODES.INVALID_STATE_TRANSITION,
          "只有待付款的訂單可以執行收款",
        );
      }

      let hasA = false;
      let hasB = false;
      const routedItems: OrderItemSnapshot[] = [];

      for (const item of order.items) {
        const menuItem = getOwn(state.menu, item.menuItemId);
        if (!menuItem) {
          return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到訂單對應的菜單品項");
        }
        const kitchen = menuItem.kitchen;
        if (kitchen === "A") {
          hasA = true;
        } else {
          hasB = true;
        }
        routedItems.push({
          ...item,
          kitchen,
        });
      }

      const pickupCode = String(state.counters.nextPickupCode);
      const nextOrder: InternalOrder = {
        ...order,
        status: "making",
        pickupCode,
        paidAt: ctx.now,
        items: routedItems,
        kitchenStatus: {
          A: { required: hasA, done: false, doneAt: null },
          B: { required: hasB, done: false, doneAt: null },
        },
      };

      const requiredKitchens: Kitchen[] = [];
      if (hasA) {
        requiredKitchens.push("A");
      }
      if (hasB) {
        requiredKitchens.push("B");
      }

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "pay_order",
        order.id,
        {
          orderId: order.id,
          paymentCode: order.paymentCode,
          pickupCode,
          total: order.total,
          requiredKitchens,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [nextOrder.id]: nextOrder },
            counters: {
              ...state.counters,
              nextPickupCode: state.counters.nextPickupCode + 1,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { order: nextOrder },
          event,
          changes: {
            upsertedOrderIds: [nextOrder.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function kitchenComplete(
  state: DomainState,
  input: KitchenCompleteInput,
  ctx: MutationContext,
): MutationOutcome<KitchenCompleteResult> {
  return runIdempotentMutation(
    state,
    "kitchen_complete",
    input.actionId,
    { orderId: input.orderId, kitchen: input.kitchen },
    ctx,
    () => {
      if (!isKitchen(input.kitchen)) {
        return fail(API_ERROR_CODES.INVALID_KITCHEN, "廚房代號必須為 A 或 B");
      }

      const order = getOwn(state.orders, input.orderId);
      if (!order) {
        return fail(API_ERROR_CODES.ORDER_NOT_FOUND, "找不到這張訂單");
      }
      if (order.status !== "making") {
        return fail(
          API_ERROR_CODES.INVALID_STATE_TRANSITION,
          "只有製作中的訂單可以按完成",
        );
      }

      const progress = order.kitchenStatus[input.kitchen];
      if (!progress.required) {
        return fail(
          API_ERROR_CODES.KITCHEN_NOT_ASSIGNED,
          "這張訂單沒有分配給此廚房的品項",
        );
      }
      if (progress.done) {
        return fail(
          API_ERROR_CODES.KITCHEN_ALREADY_DONE,
          "此廚房已完成這張訂單的品項",
        );
      }

      const nextKitchenStatus: OrderKitchenStatus =
        input.kitchen === "A"
          ? {
              A: { required: true, done: true, doneAt: ctx.now },
              B: order.kitchenStatus.B,
            }
          : {
              A: order.kitchenStatus.A,
              B: { required: true, done: true, doneAt: ctx.now },
            };

      const allDone =
        (!nextKitchenStatus.A.required || nextKitchenStatus.A.done) &&
        (!nextKitchenStatus.B.required || nextKitchenStatus.B.done);

      const nextOrder: InternalOrder = {
        ...order,
        kitchenStatus: nextKitchenStatus,
        status: allDone ? "waiting_counter" : "making",
        waitingCounterAt: allDone ? ctx.now : order.waitingCounterAt,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "kitchen_complete",
        order.id,
        {
          orderId: order.id,
          pickupCode: order.pickupCode,
          kitchen: input.kitchen,
          movedToWaitingCounter: allDone,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [nextOrder.id]: nextOrder },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: {
            order: nextOrder,
            completedByKitchen: input.kitchen,
            movedToWaitingCounter: allDone,
          },
          event,
          changes: {
            upsertedOrderIds: [nextOrder.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function confirmOrder(
  state: DomainState,
  input: ConfirmOrderInput,
  ctx: MutationContext,
): MutationOutcome<OrderMutationResult> {
  return runIdempotentMutation(
    state,
    "confirm_order",
    input.actionId,
    { orderId: input.orderId },
    ctx,
    () => {
      const order = getOwn(state.orders, input.orderId);
      if (!order) {
        return fail(API_ERROR_CODES.ORDER_NOT_FOUND, "找不到這張訂單");
      }
      if (order.status !== "waiting_counter") {
        return fail(
          API_ERROR_CODES.INVALID_STATE_TRANSITION,
          "只有待櫃檯確認的訂單可以按確認",
        );
      }

      const nextOrder: InternalOrder = {
        ...order,
        status: "ready_pickup",
        counterConfirmedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "confirm_order",
        order.id,
        {
          orderId: order.id,
          pickupCode: order.pickupCode,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [nextOrder.id]: nextOrder },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { order: nextOrder },
          event,
          changes: {
            upsertedOrderIds: [nextOrder.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function completeOrder(
  state: DomainState,
  input: CompleteOrderInput,
  ctx: MutationContext,
): MutationOutcome<OrderMutationResult> {
  return runIdempotentMutation(
    state,
    "complete_order",
    input.actionId,
    { orderId: input.orderId },
    ctx,
    () => {
      const order = getOwn(state.orders, input.orderId);
      if (!order) {
        return fail(API_ERROR_CODES.ORDER_NOT_FOUND, "找不到這張訂單");
      }
      if (order.status !== "ready_pickup") {
        return fail(
          API_ERROR_CODES.INVALID_STATE_TRANSITION,
          "只有待取餐的訂單可以結束訂單",
        );
      }

      const nextOrder: InternalOrder = {
        ...order,
        status: "completed",
        completedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "complete_order",
        order.id,
        {
          orderId: order.id,
          pickupCode: order.pickupCode,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [nextOrder.id]: nextOrder },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { order: nextOrder },
          event,
          changes: {
            upsertedOrderIds: [nextOrder.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function voidOverdueOrders(
  state: DomainState,
  input: VoidOverdueOrdersInput,
  ctx: MutationContext,
): MutationOutcome<VoidOverdueOrdersResult> {
  return runIdempotentMutation(
    state,
    "void_overdue_orders",
    input.actionId,
    {},
    ctx,
    () => {
      const targets = getVoidableOrders(state, ctx.now);
      const voidedOrderIds = targets.map((order) => order.id);

      const nextOrders: Record<string, InternalOrder> = { ...state.orders };
      for (const order of targets) {
        nextOrders[order.id] = { ...order, status: "voided" };
      }

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "void_overdue_orders",
        null,
        { voidedCount: voidedOrderIds.length, voidedOrderIds },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: nextOrders,
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { voidedCount: voidedOrderIds.length, voidedOrderIds },
          event,
          changes: {
            upsertedOrderIds: voidedOrderIds,
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

function pickMostRecentDoneKitchen(status: OrderKitchenStatus): Kitchen | null {
  const aDone = status.A.required && status.A.done;
  const bDone = status.B.required && status.B.done;
  if (aDone && bDone) {
    const aAt = status.A.doneAt ?? 0;
    const bAt = status.B.doneAt ?? 0;
    return bAt >= aAt ? "B" : "A";
  }
  if (aDone) {
    return "A";
  }
  if (bDone) {
    return "B";
  }
  return null;
}

function undoKitchenFlag(
  status: OrderKitchenStatus,
  kitchen: Kitchen,
): OrderKitchenStatus {
  return kitchen === "A"
    ? {
        A: { required: status.A.required, done: false, doneAt: null },
        B: status.B,
      }
    : {
        A: status.A,
        B: { required: status.B.required, done: false, doneAt: null },
      };
}

export function undoOrder(
  state: DomainState,
  input: UndoOrderInput,
  ctx: MutationContext,
): MutationOutcome<UndoOrderResult> {
  return runIdempotentMutation(
    state,
    "undo_order",
    input.actionId,
    { orderId: input.orderId, targetKitchen: input.targetKitchen },
    ctx,
    () => {
      if (input.targetKitchen !== undefined && !isKitchen(input.targetKitchen)) {
        return fail(API_ERROR_CODES.INVALID_KITCHEN, "廚房代號必須為 A 或 B");
      }

      const order = getOwn(state.orders, input.orderId);
      if (!order) {
        return fail(API_ERROR_CODES.ORDER_NOT_FOUND, "找不到這張訂單");
      }

      const fromStatus = order.status;

      if (fromStatus === "waiting_payment") {
        return fail(
          API_ERROR_CODES.INVALID_STATE_TRANSITION,
          "訂單尚未付款，無法再往前復原",
        );
      }
      if (fromStatus === "voided") {
        return fail(
          API_ERROR_CODES.INVALID_STATE_TRANSITION,
          "已作廢的訂單無法復原，請客人重新點餐",
        );
      }

      let nextOrder: InternalOrder;
      let nextPaymentCodeCounter = state.counters.nextPaymentCode;
      let undoneKitchen: Kitchen | null = null;
      let voidedPickupCode: string | null = null;

      if (fromStatus === "completed") {
        if (input.targetKitchen !== undefined) {
          return fail(
            API_ERROR_CODES.INVALID_UNDO_TARGET,
            "已結束的訂單請先復原回待取餐",
          );
        }
        nextOrder = {
          ...order,
          status: "ready_pickup",
          completedAt: null,
        };
      } else if (fromStatus === "ready_pickup") {
        if (input.targetKitchen !== undefined) {
          return fail(
            API_ERROR_CODES.INVALID_UNDO_TARGET,
            "待取餐的訂單請先復原回待櫃檯確認",
          );
        }
        nextOrder = {
          ...order,
          status: "waiting_counter",
          counterConfirmedAt: null,
        };
      } else if (fromStatus === "waiting_counter") {
        const chosenKitchen =
          input.targetKitchen ?? pickMostRecentDoneKitchen(order.kitchenStatus);
        if (chosenKitchen === null) {
          return fail(
            API_ERROR_CODES.KITCHEN_NOT_DONE,
            "找不到可復原的廚房完成紀錄",
          );
        }
        const progress = order.kitchenStatus[chosenKitchen];
        if (!progress.required) {
          return fail(
            API_ERROR_CODES.KITCHEN_NOT_ASSIGNED,
            "這張訂單沒有分配給該廚房",
          );
        }
        if (!progress.done) {
          return fail(API_ERROR_CODES.KITCHEN_NOT_DONE, "該廚房尚未完成");
        }
        undoneKitchen = chosenKitchen;
        nextOrder = {
          ...order,
          status: "making",
          waitingCounterAt: null,
          kitchenStatus: undoKitchenFlag(order.kitchenStatus, chosenKitchen),
        };
      } else {
        // fromStatus === "making"
        if (input.targetKitchen !== undefined) {
          const progress = order.kitchenStatus[input.targetKitchen];
          if (!progress.required) {
            return fail(
              API_ERROR_CODES.KITCHEN_NOT_ASSIGNED,
              "這張訂單沒有分配給該廚房",
            );
          }
          if (!progress.done) {
            return fail(API_ERROR_CODES.KITCHEN_NOT_DONE, "該廚房尚未完成");
          }
          undoneKitchen = input.targetKitchen;
          nextOrder = {
            ...order,
            kitchenStatus: undoKitchenFlag(
              order.kitchenStatus,
              input.targetKitchen,
            ),
          };
        } else {
          const doneKitchen = pickMostRecentDoneKitchen(order.kitchenStatus);
          if (doneKitchen !== null) {
            undoneKitchen = doneKitchen;
            nextOrder = {
              ...order,
              kitchenStatus: undoKitchenFlag(order.kitchenStatus, doneKitchen),
            };
          } else {
            // Undo payment: void pickup code and return to waiting_payment.
            voidedPickupCode = order.pickupCode;

            let paymentCode = order.paymentCode;
            const needsNewPaymentCode =
              paymentCode === null ||
              Object.values(state.orders).some(
                (other) =>
                  other.id !== order.id &&
                  other.status === "waiting_payment" &&
                  other.paymentCode === paymentCode,
              );

            if (needsNewPaymentCode) {
              const allocated = allocatePaymentCode(
                state.orders,
                state.counters.nextPaymentCode,
                order.id,
              );
              if (allocated === null) {
                return fail(
                  API_ERROR_CODES.PAYMENT_CODE_EXHAUSTED,
                  "目前待付款編號已滿，無法復原收款",
                );
              }
              paymentCode = allocated.code;
              nextPaymentCodeCounter = allocated.nextNumber;
            }

            nextOrder = {
              ...order,
              status: "waiting_payment",
              paymentCode,
              pickupCode: null,
              paidAt: null,
              waitingCounterAt: null,
              counterConfirmedAt: null,
              completedAt: null,
              kitchenStatus: EMPTY_KITCHEN_STATUS,
              items: order.items.map((item) => ({ ...item, kitchen: null })),
            };
          }
        }
      }

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "undo_order",
        order.id,
        {
          orderId: order.id,
          fromStatus,
          toStatus: nextOrder.status,
          undoneKitchen,
          voidedPickupCode,
          paymentCode: nextOrder.paymentCode,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            orders: { ...state.orders, [nextOrder.id]: nextOrder },
            counters: {
              ...state.counters,
              nextPaymentCode: nextPaymentCodeCounter,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: {
            order: nextOrder,
            fromStatus,
            toStatus: nextOrder.status,
            undoneKitchen,
            voidedPickupCode,
          },
          event,
          changes: {
            upsertedOrderIds: [nextOrder.id],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function createMenuItem(
  state: DomainState,
  input: CreateMenuItemInput,
  ctx: MutationContext,
): MutationOutcome<MenuMutationResult> {
  return runIdempotentMutation(
    state,
    "create_menu_item",
    input.actionId,
    {
      itemId: input.itemId,
      name: input.name,
      price: input.price,
      kitchen: input.kitchen,
      paused: input.paused,
      category: input.category,
      optionGroups: input.optionGroups,
    },
    ctx,
    () => {
      if (typeof input.name !== "string") {
        return fail(API_ERROR_CODES.INVALID_MENU_NAME, "品項名稱不正確");
      }
      const name = input.name.trim();
      if (name.length === 0 || name.length > MAX_MENU_NAME_LENGTH) {
        return fail(
          API_ERROR_CODES.INVALID_MENU_NAME,
          `品項名稱需為 1 到 ${MAX_MENU_NAME_LENGTH} 個字`,
        );
      }

      if (!isNonNegativeInt(input.price)) {
        return fail(API_ERROR_CODES.INVALID_PRICE, "售價必須為大於等於 0 的整數");
      }

      if (!isKitchen(input.kitchen)) {
        return fail(API_ERROR_CODES.INVALID_KITCHEN, "所屬廚房必須為 A 或 B");
      }

      const paused = input.paused ?? false;
      if (typeof paused !== "boolean") {
        return fail(API_ERROR_CODES.INVALID_INPUT, "暫停販售必須為布林值");
      }

      const categoryResult = validateCategory(
        input.category,
        state.settings.categoriesEnabled,
      );
      if (!categoryResult.ok) {
        return categoryResult;
      }

      const optionGroupsResult =
        input.optionGroups === undefined
          ? { ok: true as const, groups: [] as readonly MenuOptionGroup[] }
          : validateOptionGroups(input.optionGroups);
      if (!optionGroupsResult.ok) {
        return optionGroupsResult;
      }

      const itemId =
        input.itemId !== undefined && input.itemId.trim().length > 0
          ? input.itemId.trim()
          : `item_${String(state.counters.nextMenuItemSeq).padStart(4, "0")}`;

      if (isReservedKey(itemId) || getOwn(state.menu, itemId) !== undefined) {
        return fail(API_ERROR_CODES.INVALID_INPUT, "品項編號不合法或已存在");
      }

      const item: InternalMenuItem = {
        id: itemId,
        name,
        price: input.price,
        kitchen: input.kitchen,
        paused,
        category: categoryResult.value,
        optionGroups: optionGroupsResult.groups,
        cost: null,
        sortOrder: state.counters.nextMenuItemSeq,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "create_menu_item",
        item.id,
        {
          itemId: item.id,
          name: item.name,
          price: item.price,
          kitchen: item.kitchen,
          paused: item.paused,
          category: item.category,
          optionGroupCount: item.optionGroups.length,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: { ...state.menu, [item.id]: item },
            counters: {
              ...state.counters,
              nextMenuItemSeq: state.counters.nextMenuItemSeq + 1,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { item },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [item.id],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function updateMenuItem(
  state: DomainState,
  input: UpdateMenuItemInput,
  ctx: MutationContext,
): MutationOutcome<MenuMutationResult> {
  return runIdempotentMutation(
    state,
    "update_menu_item",
    input.actionId,
    {
      itemId: input.itemId,
      name: input.name,
      price: input.price,
      kitchen: input.kitchen,
      paused: input.paused,
      category: input.category,
      optionGroups: input.optionGroups,
    },
    ctx,
    () => {
      const existing = getOwn(state.menu, input.itemId);
      if (!existing) {
        return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
      }

      let name = existing.name;
      if (input.name !== undefined) {
        if (typeof input.name !== "string") {
          return fail(API_ERROR_CODES.INVALID_MENU_NAME, "品項名稱不正確");
        }
        const trimmed = input.name.trim();
        if (trimmed.length === 0 || trimmed.length > MAX_MENU_NAME_LENGTH) {
          return fail(
            API_ERROR_CODES.INVALID_MENU_NAME,
            `品項名稱需為 1 到 ${MAX_MENU_NAME_LENGTH} 個字`,
          );
        }
        name = trimmed;
      }

      let price = existing.price;
      if (input.price !== undefined) {
        if (!isNonNegativeInt(input.price)) {
          return fail(API_ERROR_CODES.INVALID_PRICE, "售價必須為大於等於 0 的整數");
        }
        price = input.price;
      }

      let kitchen = existing.kitchen;
      if (input.kitchen !== undefined) {
        if (!isKitchen(input.kitchen)) {
          return fail(API_ERROR_CODES.INVALID_KITCHEN, "所屬廚房必須為 A 或 B");
        }
        kitchen = input.kitchen;
      }

      let paused = existing.paused;
      if (input.paused !== undefined) {
        if (typeof input.paused !== "boolean") {
          return fail(API_ERROR_CODES.INVALID_INPUT, "暫停販售必須為布林值");
        }
        paused = input.paused;
      }

      let category = existing.category;
      if (input.category !== undefined) {
        const categoryResult = validateCategory(
          input.category,
          state.settings.categoriesEnabled,
        );
        if (!categoryResult.ok) {
          return categoryResult;
        }
        category = categoryResult.value;
      } else if (
        state.settings.categoriesEnabled &&
        (category === null || category.trim().length === 0)
      ) {
        return fail(API_ERROR_CODES.CATEGORY_REQUIRED, "已啟用菜單分類，請填寫品項分類");
      }

      let optionGroups = existing.optionGroups;
      if (input.optionGroups !== undefined) {
        const optionGroupsResult = validateOptionGroups(input.optionGroups);
        if (!optionGroupsResult.ok) {
          return optionGroupsResult;
        }
        optionGroups = optionGroupsResult.groups;
      }

      const updated: InternalMenuItem = {
        ...existing,
        name,
        price,
        kitchen,
        paused,
        category,
        optionGroups,
        updatedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "update_menu_item",
        updated.id,
        {
          itemId: updated.id,
          name: updated.name,
          price: updated.price,
          kitchen: updated.kitchen,
          paused: updated.paused,
          category: updated.category,
          optionGroupCount: updated.optionGroups.length,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: { ...state.menu, [updated.id]: updated },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { item: updated },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [updated.id],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function updateMenuItemCost(
  state: DomainState,
  input: UpdateMenuItemCostInput,
  ctx: MutationContext,
): MutationOutcome<MenuMutationResult> {
  return runIdempotentMutation(
    state,
    "update_menu_item_cost",
    input.actionId,
    { itemId: input.itemId, cost: input.cost },
    ctx,
    () => {
      const existing = getOwn(state.menu, input.itemId);
      if (!existing) {
        return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
      }

      if (input.cost !== null && !isNonNegativeInt(input.cost)) {
        return fail(API_ERROR_CODES.INVALID_COST, "成本必須為大於等於 0 的整數或留空");
      }

      const updated: InternalMenuItem = {
        ...existing,
        cost: input.cost,
        updatedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "update_menu_item_cost",
        updated.id,
        {
          itemId: updated.id,
          cost: updated.cost,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: { ...state.menu, [updated.id]: updated },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { item: updated },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [updated.id],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function setOpeningCash(
  state: DomainState,
  input: SetOpeningCashInput,
  ctx: MutationContext,
): MutationOutcome<CashMutationResult> {
  return runIdempotentMutation(
    state,
    "set_opening_cash",
    input.actionId,
    { amount: input.amount },
    ctx,
    () => {
      if (!isNonNegativeInt(input.amount)) {
        return fail(API_ERROR_CODES.INVALID_CASH_AMOUNT, "開店金額必須為大於等於 0 的整數");
      }

      const nextCash: CashState = {
        ...state.cash,
        openingCash: input.amount,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "set_opening_cash",
        null,
        { openingCash: input.amount },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            cash: nextCash,
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { cash: nextCash },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: true,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function setActualCash(
  state: DomainState,
  input: SetActualCashInput,
  ctx: MutationContext,
): MutationOutcome<CashMutationResult> {
  return runIdempotentMutation(
    state,
    "set_actual_cash",
    input.actionId,
    { amount: input.amount },
    ctx,
    () => {
      if (input.amount !== null && !isNonNegativeInt(input.amount)) {
        return fail(API_ERROR_CODES.INVALID_CASH_AMOUNT, "實點現金必須為大於等於 0 的整數或留空");
      }

      const nextCash: CashState = {
        ...state.cash,
        actualCash: input.amount,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "set_actual_cash",
        null,
        { actualCash: input.amount },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            cash: nextCash,
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { cash: nextCash },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [],
            countersChanged: true,
            cashChanged: true,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function setCategoriesEnabled(
  state: DomainState,
  input: SetCategoriesEnabledInput,
  ctx: MutationContext,
): MutationOutcome<CategoriesSettingResult> {
  return runIdempotentMutation(
    state,
    "set_categories_enabled",
    input.actionId,
    {
      categoriesEnabled: input.categoriesEnabled,
      itemCategories: input.itemCategories,
    },
    ctx,
    () => {
      if (typeof input.categoriesEnabled !== "boolean") {
        return fail(API_ERROR_CODES.INVALID_INPUT, "菜單分類開關必須為布林值");
      }

      const nextMenu: Record<string, InternalMenuItem> = { ...state.menu };
      const updatedItemIds: string[] = [];

      if (input.itemCategories !== undefined) {
        if (
          input.itemCategories === null ||
          typeof input.itemCategories !== "object" ||
          Array.isArray(input.itemCategories)
        ) {
          return fail(API_ERROR_CODES.INVALID_CATEGORY, "品項分類資料格式不正確");
        }

        for (const itemId of Object.keys(input.itemCategories)) {
          const existing = getOwn(nextMenu, itemId);
          if (!existing) {
            return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
          }
          const rawCategory = getOwn(input.itemCategories, itemId);
          const categoryResult = validateCategory(
            rawCategory,
            input.categoriesEnabled,
          );
          if (!categoryResult.ok) {
            return categoryResult;
          }
          if (categoryResult.value !== existing.category) {
            nextMenu[itemId] = {
              ...existing,
              category: categoryResult.value,
              updatedAt: ctx.now,
            };
            updatedItemIds.push(itemId);
          }
        }
      }

      if (input.categoriesEnabled) {
        const missingItems = Object.values(nextMenu)
          .filter((item) => item.category === null || item.category.trim().length === 0)
          .sort((a, b) => {
            if (a.sortOrder !== b.sortOrder) {
              return a.sortOrder - b.sortOrder;
            }
            if (a.createdAt !== b.createdAt) {
              return a.createdAt - b.createdAt;
            }
            return a.id.localeCompare(b.id);
          });

        if (missingItems.length > 0) {
          return fail(
            API_ERROR_CODES.UNCATEGORIZED_ITEMS,
            "尚有品項未設定分類，請先為所有品項填寫分類",
            {
              missingItemIds: missingItems.map((item) => item.id),
              missingItems: missingItems.map((item) => ({
                id: item.id,
                name: item.name,
              })),
            },
          );
        }
      }

      const nextSettings: DomainSettings = {
        categoriesEnabled: input.categoriesEnabled,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "set_categories_enabled",
        null,
        {
          categoriesEnabled: input.categoriesEnabled,
          updatedItemIds,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: nextMenu,
            settings: nextSettings,
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: {
            settings: nextSettings,
            updatedItemIds,
          },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: updatedItemIds,
            countersChanged: true,
            cashChanged: false,
            settingsChanged: true,
          },
        },
      };
    },
  );
}
