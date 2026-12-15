export const ORDER_STATUSES = [
  "waiting_payment",
  "making",
  "waiting_counter",
  "ready_pickup",
  "completed",
  "voided",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Readonly<Record<OrderStatus, string>> = {
  waiting_payment: "待付款",
  making: "製作中",
  waiting_counter: "待櫃檯確認",
  ready_pickup: "待取餐",
  completed: "已結束",
  voided: "已作廢",
};

export const KITCHENS = ["A", "B"] as const;

export type Kitchen = (typeof KITCHENS)[number];

export const OPTION_SELECTION_TYPES = ["single", "multi"] as const;

export type OptionSelectionType = (typeof OPTION_SELECTION_TYPES)[number];

export const STAFF_ROLES = ["counter", "kitchen_a", "kitchen_b", "admin"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export const ALL_ROLES = ["customer", ...STAFF_ROLES] as const;

export type Role = (typeof ALL_ROLES)[number];

export type AuditActor = Role | "system";

export const MIN_ITEM_QTY = 1;
export const MAX_ITEM_QTY = 20;
export const MAX_UNPAID_ORDERS_PER_DEVICE = 3;
export const UNPAID_SINK_MS = 15 * 60 * 1000;
export const MAX_NEW_UNPAID_ORDERS_PER_WINDOW = 60;
export const NEW_ORDER_WINDOW_MS = 60 * 1000;
/** Customer orders one network address may place within `NEW_ORDER_WINDOW_MS`. */
export const MAX_ORDERS_PER_IP_PER_WINDOW = 30;
/** What a customer sees when either order limit refuses an order. */
export const ORDER_RATE_LIMITED_MESSAGE = "目前點餐人數較多，請稍候再試";
export const COUNTER_COMPLETED_LIMIT = 50;
export const COUNTER_DIRECT_DEVICE_ID = "counter_direct";
export const PAYMENT_CODE_MIN = 1;
export const PAYMENT_CODE_MAX = 999;
export const PICKUP_CODE_START = 1000;
export const MIN_PASSCODE_LENGTH = 6;
export const MAX_PASSCODE_LENGTH = 128;
export const MAX_LOGIN_FAILURES = 10;
export const LOCKOUT_MS = 5 * 60 * 1000;
export const SITE_WIDE_LOGIN_FAILURES_PER_MIN = 60;
export const MAX_MENU_NAME_LENGTH = 80;
export const MAX_CATEGORY_LENGTH = 30;
export const MAX_OPTION_LABEL_LENGTH = 80;
export const MAX_NOTE_LENGTH = 100;
export const MAX_ACTION_ID_LENGTH = 128;

export const API_ERROR_CODES = {
  INVALID_INPUT: "INVALID_INPUT",
  INVALID_ACTION_ID: "INVALID_ACTION_ID",
  ACTION_ID_CONFLICT: "ACTION_ID_CONFLICT",
  ACTION_BEFORE_RECORDS_CLEARED: "ACTION_BEFORE_RECORDS_CLEARED",
  EMPTY_ORDER: "EMPTY_ORDER",
  INVALID_QUANTITY: "INVALID_QUANTITY",
  INVALID_NOTE: "INVALID_NOTE",
  INVALID_OPTION_GROUP: "INVALID_OPTION_GROUP",
  INVALID_OPTION_SELECTION: "INVALID_OPTION_SELECTION",
  REQUIRED_OPTION_MISSING: "REQUIRED_OPTION_MISSING",
  ITEM_NOT_FOUND: "ITEM_NOT_FOUND",
  ITEM_PAUSED: "ITEM_PAUSED",
  PRICE_MISMATCH: "PRICE_MISMATCH",
  MAX_UNPAID_ORDERS_REACHED: "MAX_UNPAID_ORDERS_REACHED",
  ORDER_RATE_LIMITED: "ORDER_RATE_LIMITED",
  PAYMENT_CODE_EXHAUSTED: "PAYMENT_CODE_EXHAUSTED",
  ORDER_NOT_FOUND: "ORDER_NOT_FOUND",
  INVALID_STATE_TRANSITION: "INVALID_STATE_TRANSITION",
  KITCHEN_NOT_ASSIGNED: "KITCHEN_NOT_ASSIGNED",
  KITCHEN_ALREADY_DONE: "KITCHEN_ALREADY_DONE",
  KITCHEN_NOT_DONE: "KITCHEN_NOT_DONE",
  INVALID_UNDO_TARGET: "INVALID_UNDO_TARGET",
  INVALID_PRICE: "INVALID_PRICE",
  INVALID_COST: "INVALID_COST",
  INVALID_CASH_AMOUNT: "INVALID_CASH_AMOUNT",
  INVALID_MENU_NAME: "INVALID_MENU_NAME",
  INVALID_CATEGORY: "INVALID_CATEGORY",
  CATEGORY_REQUIRED: "CATEGORY_REQUIRED",
  UNCATEGORIZED_ITEMS: "UNCATEGORIZED_ITEMS",
  INVALID_KITCHEN: "INVALID_KITCHEN",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  SETUP_REQUIRED: "SETUP_REQUIRED",
  SETUP_ALREADY_COMPLETED: "SETUP_ALREADY_COMPLETED",
  INVALID_PASSCODE: "INVALID_PASSCODE",
  WEAK_PASSCODE: "WEAK_PASSCODE",
  RATE_LIMITED: "RATE_LIMITED",
  INVALID_ORIGIN: "INVALID_ORIGIN",
  NOT_FOUND: "NOT_FOUND",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

export interface PriceMismatchItem {
  readonly lineIndex: number;
  readonly menuItemId: string;
  readonly name: string;
  readonly submittedPrice: number;
  readonly currentPrice: number;
}

export interface DomainError {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export interface MenuOptionChoice {
  readonly id: string;
  readonly label: string;
  readonly priceDelta: number;
}

export interface MenuOptionGroup {
  readonly id: string;
  readonly title: string;
  readonly selectionType: OptionSelectionType;
  readonly required: boolean;
  readonly choices: readonly MenuOptionChoice[];
}

export interface SelectedOptionInput {
  readonly groupId: string;
  readonly choiceIds: readonly string[];
}

export interface SelectedOptionChoiceSnapshot {
  readonly choiceId: string;
  readonly label: string;
  readonly priceDelta: number;
}

export interface SelectedOptionSnapshot {
  readonly groupId: string;
  readonly groupTitle: string;
  readonly choices: readonly SelectedOptionChoiceSnapshot[];
}

export interface InternalMenuItem {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly kitchen: Kitchen;
  readonly paused: boolean;
  readonly category: string | null;
  readonly optionGroups: readonly MenuOptionGroup[];
  readonly cost: number | null;
  readonly sortOrder: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface OrderItemSnapshot {
  readonly menuItemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly kitchen: Kitchen | null;
  readonly selectedOptions: readonly SelectedOptionSnapshot[];
  readonly note: string;
}

export interface KitchenProgress {
  readonly required: boolean;
  readonly done: boolean;
  readonly doneAt: number | null;
}

export interface OrderKitchenStatus {
  readonly A: KitchenProgress;
  readonly B: KitchenProgress;
}

export interface InternalOrder {
  readonly id: string;
  readonly deviceId: string;
  readonly paymentCode: string | null;
  readonly pickupCode: string | null;
  readonly status: OrderStatus;
  readonly items: readonly OrderItemSnapshot[];
  readonly note: string;
  readonly total: number;
  readonly kitchenStatus: OrderKitchenStatus;
  readonly createdAt: number;
  readonly paidAt: number | null;
  readonly waitingCounterAt: number | null;
  readonly counterConfirmedAt: number | null;
  readonly completedAt: number | null;
}

export type DomainActionType =
  | "create_order"
  | "create_direct_order"
  | "pay_order"
  | "kitchen_complete"
  | "confirm_order"
  | "complete_order"
  | "undo_order"
  | "void_overdue_orders"
  | "create_menu_item"
  | "update_menu_item"
  | "update_menu_item_cost"
  | "set_categories_enabled"
  | "set_opening_cash"
  | "set_actual_cash";

export type AuditActionType =
  | DomainActionType
  | "first_setup"
  | "login_success"
  | "login_failed"
  | "logout"
  | "update_counter_passcode"
  | "update_kitchen_passcode"
  | "update_admin_password"
  | "clear_records";

export interface AuditEvent {
  readonly id: string;
  readonly timestamp: number;
  readonly actor: AuditActor;
  readonly action: AuditActionType;
  readonly targetId: string | null;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface IdempotencyRecord<TResult = unknown> {
  readonly actionId: string;
  readonly actionType: DomainActionType;
  readonly payloadFingerprint: string;
  readonly result: TResult;
  readonly createdAt: number;
  /**
   * Set when every record was permanently deleted after this action ran
   * (spec rule 17a). The result, which held the deleted records, is dropped
   * then, but the action id stays known, so a resend from before the deletion
   * is refused instead of running again in the emptied state.
   */
  readonly cleared?: true;
}

export interface StateCounters {
  readonly nextPaymentCode: number;
  readonly nextPickupCode: number;
  readonly nextOrderSeq: number;
  readonly nextMenuItemSeq: number;
  readonly nextEventSeq: number;
}

export interface CashState {
  readonly openingCash: number;
  readonly actualCash: number | null;
}

export interface DomainSettings {
  readonly categoriesEnabled: boolean;
}

export interface DomainState {
  readonly menu: Readonly<Record<string, InternalMenuItem>>;
  readonly orders: Readonly<Record<string, InternalOrder>>;
  readonly counters: StateCounters;
  readonly cash: CashState;
  readonly settings: DomainSettings;
  readonly idempotency: Readonly<Record<string, IdempotencyRecord>>;
  readonly auditLog: readonly AuditEvent[];
}

export interface StateChanges {
  readonly upsertedOrderIds: readonly string[];
  readonly upsertedMenuItemIds: readonly string[];
  readonly countersChanged: boolean;
  readonly cashChanged: boolean;
  readonly settingsChanged: boolean;
  readonly idempotencyRecorded: boolean;
}

export interface MutationContext {
  readonly now: number;
  readonly actor: AuditActor;
  readonly existingIdempotency?: IdempotencyRecord | null;
  readonly recordIdempotencyInState?: boolean;
  readonly recordAuditInState?: boolean;
}

export interface MutationSuccess<TResult> {
  readonly ok: true;
  readonly state: DomainState;
  readonly result: TResult;
  readonly events: readonly AuditEvent[];
  readonly deduplicated: boolean;
  readonly changes: StateChanges;
  readonly idempotencyRecord: IdempotencyRecord<TResult>;
}

export interface MutationFailure {
  readonly ok: false;
  readonly error: DomainError;
}

export type MutationOutcome<TResult> = MutationSuccess<TResult> | MutationFailure;

export interface PublicMenuItem {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly kitchen: Kitchen;
  readonly category: string | null;
  readonly optionGroups: readonly MenuOptionGroup[];
  readonly sortOrder: number;
}

export interface CounterMenuItem {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly kitchen: Kitchen;
  readonly paused: boolean;
  readonly category: string | null;
  readonly optionGroups: readonly MenuOptionGroup[];
  readonly sortOrder: number;
}

export interface AdminMenuItem {
  readonly id: string;
  readonly name: string;
  readonly price: number;
  readonly kitchen: Kitchen;
  readonly paused: boolean;
  readonly category: string | null;
  readonly optionGroups: readonly MenuOptionGroup[];
  readonly cost: number | null;
  readonly costUnset: boolean;
  readonly sortOrder: number;
}

export interface CustomerOrderItemView {
  readonly menuItemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly selectedOptions: readonly SelectedOptionSnapshot[];
  readonly note: string;
}

export interface CustomerOrderView {
  readonly id: string;
  readonly paymentCode: string | null;
  readonly pickupCode: string | null;
  readonly status: OrderStatus;
  readonly total: number;
  readonly note: string;
  readonly createdAt: number;
  readonly paidAt: number | null;
  readonly waitingCounterAt: number | null;
  readonly counterConfirmedAt: number | null;
  readonly completedAt: number | null;
  readonly items: readonly CustomerOrderItemView[];
}

export interface CounterOrderItemView {
  readonly menuItemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  readonly subtotal: number;
  readonly kitchen: Kitchen | null;
  readonly selectedOptions: readonly SelectedOptionSnapshot[];
  readonly note: string;
}

export interface CounterOrderView {
  readonly id: string;
  readonly paymentCode: string | null;
  readonly pickupCode: string | null;
  readonly status: OrderStatus;
  readonly total: number;
  readonly note: string;
  readonly createdAt: number;
  readonly paidAt: number | null;
  readonly waitingCounterAt: number | null;
  readonly counterConfirmedAt: number | null;
  readonly completedAt: number | null;
  readonly isSunk: boolean;
  readonly kitchenStatus: OrderKitchenStatus;
  readonly items: readonly CounterOrderItemView[];
}

export interface KitchenOrderItemView {
  readonly menuItemId: string;
  readonly name: string;
  readonly qty: number;
  readonly selectedOptions: readonly SelectedOptionSnapshot[];
  readonly note: string;
}

export interface KitchenOrderView {
  readonly id: string;
  readonly pickupCode: string;
  readonly status: OrderStatus;
  readonly note: string;
  readonly paidAt: number;
  readonly items: readonly KitchenOrderItemView[];
}

export interface AdminOrderView {
  readonly id: string;
  readonly deviceId: string;
  readonly paymentCode: string | null;
  readonly pickupCode: string | null;
  readonly status: OrderStatus;
  readonly total: number;
  readonly note: string;
  readonly createdAt: number;
  readonly paidAt: number | null;
  readonly waitingCounterAt: number | null;
  readonly counterConfirmedAt: number | null;
  readonly completedAt: number | null;
  readonly kitchenStatus: OrderKitchenStatus;
  readonly items: readonly CounterOrderItemView[];
}

export interface PublicBoardView {
  readonly preparing: readonly string[];
  readonly ready: readonly string[];
}

export interface CounterOrdersView {
  readonly waitingPayment: readonly CounterOrderView[];
  readonly making: readonly CounterOrderView[];
  readonly waitingCounter: readonly CounterOrderView[];
  readonly readyPickup: readonly CounterOrderView[];
  readonly completed: readonly CounterOrderView[];
  readonly completedTotal: number;
}

export type CounterSearchQuery =
  | { readonly kind: "payment_code"; readonly code: string }
  | { readonly kind: "pickup_code"; readonly code: string }
  | { readonly kind: "invalid"; readonly query: string };

export interface CounterSearchResult {
  readonly kind: "payment_code" | "pickup_code" | "invalid";
  readonly query: string;
  readonly matches: readonly CounterOrderView[];
}

export interface AdminReportItem {
  readonly menuItemId: string;
  readonly name: string;
  readonly kitchen: Kitchen;
  readonly paused: boolean;
  readonly soldQty: number;
  readonly revenue: number;
  readonly unitCost: number | null;
  readonly effectiveUnitCost: number;
  readonly costUnset: boolean;
  readonly totalCost: number;
  readonly grossProfit: number;
}

export interface AdminReport {
  readonly openingCash: number;
  readonly paidOrderCount: number;
  readonly paidTotal: number;
  readonly expectedCash: number;
  readonly actualCash: number | null;
  readonly cashDifference: number | null;
  readonly unpaidOrderCount: number;
  readonly voidedOrderCount: number;
  readonly totalCost: number;
  readonly totalGrossProfit: number;
  readonly hasUnsetCosts: boolean;
  readonly items: readonly AdminReportItem[];
}
