import type {
  AdminMenuItem,
  AdminOrderView,
  AdminReport,
  ApiErrorCode,
  AuditEvent,
  CounterMenuItem,
  CounterOrderView,
  CounterOrdersView,
  CounterSearchResult,
  CustomerOrderView,
  Kitchen,
  KitchenOrderView,
  MenuOptionGroup,
  PriceMismatchItem,
  PublicBoardView,
  PublicMenuItem,
  SelectedOptionInput,
  StaffRole,
} from "./types.ts";

export const API_ROUTES = {
  menu: "/api/menu",
  myOrders: "/api/me/orders",
  orders: "/api/orders",
  board: "/api/board",
  ws: "/api/ws",
  login: "/api/login",
  logout: "/api/logout",
  session: "/api/session",
  setup: "/api/setup",
  counterPasscode: "/api/settings/counter-passcode",
  kitchenPasscode: "/api/settings/kitchen-passcode",
  adminAuth: "/api/settings/admin-password",
  counterOrders: "/api/counter/orders",
  counterDirectOrder: "/api/counter/orders/direct",
  counterOverdueCount: "/api/counter/orders/overdue-count",
  counterVoidOverdue: "/api/counter/orders/void-overdue",
  counterSearch: "/api/counter/search",
  counterMenu: "/api/counter/menu",
  counterCategories: "/api/counter/settings/categories",
  kitchenOrders: "/api/kitchen/orders",
  adminMenu: "/api/admin/menu",
  adminOpeningCash: "/api/admin/opening-cash",
  adminActualCash: "/api/admin/actual-cash",
  adminReport: "/api/admin/report",
  adminReportCsv: "/api/admin/report.csv",
  adminEvents: "/api/admin/events",
  adminClearRecords: "/api/admin/clear-records",
} as const;

export const WS_CHANNELS = ["board", "customer", "counter", "kitchen", "admin"] as const;

export type WsChannel = (typeof WS_CHANNELS)[number];

export interface ApiErrorResponse {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    readonly details?: Readonly<Record<string, unknown>>;
  };
}

export interface PriceMismatchDetails {
  readonly priceChanges: readonly PriceMismatchItem[];
  readonly menu: readonly PublicMenuItem[];
}

export interface CreateOrderItemRequest {
  readonly menuItemId: string;
  readonly qty: number;
  readonly expectedUnitPrice: number;
  readonly selectedOptions?: readonly SelectedOptionInput[];
  readonly note?: string;
}

export interface CreateOrderRequest {
  readonly actionId: string;
  readonly items: readonly CreateOrderItemRequest[];
  readonly note?: string;
}

export interface CreateOrderResponse {
  readonly version: number;
  readonly order: CustomerOrderView;
  readonly deduplicated: boolean;
}

export interface PublicMenuResponse {
  readonly version: number;
  readonly categoriesEnabled: boolean;
  readonly categories: readonly string[];
  readonly items: readonly PublicMenuItem[];
}

export interface MyOrdersResponse {
  readonly version: number;
  readonly orders: readonly CustomerOrderView[];
}

export interface BoardResponse extends PublicBoardView {
  readonly version: number;
}

export interface SessionResponse {
  readonly setupCompleted: boolean;
  readonly role: StaffRole | null;
  readonly needsSetup: boolean;
  readonly expiresAt: number | null;
}

export interface LoginRequest {
  readonly role: StaffRole;
  readonly passcode: string;
}

export interface LoginResponse {
  readonly role: StaffRole;
  readonly needsSetup: boolean;
  readonly expiresAt: number;
}

export interface LogoutResponse {
  readonly ok: true;
}

export interface SetupRequest {
  readonly initialCounterPasscode?: string;
  readonly counterPasscode: string;
  readonly kitchenPasscode: string;
  readonly adminPassword: string;
}

export interface SetupResponse {
  readonly ok: true;
  readonly role: "counter";
  readonly expiresAt: number;
}

export interface UpdatePasscodeRequest {
  readonly passcode: string;
}

export interface UpdateAdminPasswordRequest {
  readonly currentPassword: string;
  readonly newPassword: string;
}

/** Permanently deletes every order, both cash amounts and the audit log; the admin password is asked again. */
export interface ClearRecordsRequest {
  readonly password: string;
}

export interface ClearRecordsResponse {
  readonly version: number;
  readonly deletedOrders: number;
}

export interface UpdatePasscodeResponse {
  readonly ok: true;
}

export interface OrderActionRequest {
  readonly actionId: string;
}

export interface UndoOrderRequest {
  readonly actionId: string;
  readonly targetKitchen?: Kitchen;
}

export interface CounterOrdersResponse extends CounterOrdersView {
  readonly version: number;
}

export interface CounterOrderMutationResponse {
  readonly version: number;
  readonly order: CounterOrderView;
  readonly deduplicated: boolean;
}

export interface CounterOverdueCountResponse {
  readonly version: number;
  readonly count: number;
  readonly thresholdMs: number;
}

export interface VoidOverdueOrdersResponse {
  readonly version: number;
  readonly voidedCount: number;
  readonly deduplicated: boolean;
}

export interface CounterSearchResponse extends CounterSearchResult {
  readonly version: number;
}

export interface CounterMenuResponse {
  readonly version: number;
  readonly categoriesEnabled: boolean;
  readonly categories: readonly string[];
  readonly items: readonly CounterMenuItem[];
}

export interface CreateMenuItemRequest {
  readonly actionId: string;
  readonly name: string;
  readonly price: number;
  readonly kitchen: Kitchen;
  readonly paused?: boolean;
  readonly category?: string | null;
  readonly optionGroups?: readonly MenuOptionGroup[];
}

export interface UpdateMenuItemRequest {
  readonly actionId: string;
  readonly name?: string;
  readonly price?: number;
  readonly kitchen?: Kitchen;
  readonly paused?: boolean;
  readonly category?: string | null;
  readonly optionGroups?: readonly MenuOptionGroup[];
}

export interface SetCategoriesEnabledRequest {
  readonly actionId: string;
  readonly categoriesEnabled: boolean;
  readonly itemCategories?: Readonly<Record<string, string>>;
}

export interface SetCategoriesEnabledResponse {
  readonly version: number;
  readonly categoriesEnabled: boolean;
  readonly categories: readonly string[];
  readonly items: readonly CounterMenuItem[];
  readonly deduplicated: boolean;
}

export type CreateDirectOrderRequest = CreateOrderRequest;

export interface CreateDirectOrderResponse {
  readonly version: number;
  readonly order: CounterOrderView;
  readonly deduplicated: boolean;
}

export interface CounterMenuMutationResponse {
  readonly version: number;
  readonly item: CounterMenuItem;
  readonly deduplicated: boolean;
}

export interface KitchenOrdersResponse {
  readonly version: number;
  readonly kitchen: Kitchen;
  readonly orders: readonly KitchenOrderView[];
}

export interface KitchenCompleteResponse {
  readonly version: number;
  readonly orderId: string;
  readonly pickupCode: string;
  readonly completedByKitchen: Kitchen;
  readonly movedToWaitingCounter: boolean;
  readonly deduplicated: boolean;
}

export interface AdminMenuResponse {
  readonly version: number;
  readonly categoriesEnabled: boolean;
  readonly categories: readonly string[];
  readonly items: readonly AdminMenuItem[];
}

export interface UpdateMenuItemCostRequest {
  readonly actionId: string;
  readonly cost: number | null;
}

export interface AdminMenuMutationResponse {
  readonly version: number;
  readonly item: AdminMenuItem;
  readonly deduplicated: boolean;
}

export interface SetOpeningCashRequest {
  readonly actionId: string;
  readonly amount: number;
}

export interface SetOpeningCashResponse {
  readonly version: number;
  readonly openingCash: number;
  readonly deduplicated: boolean;
}

export interface SetActualCashRequest {
  readonly actionId: string;
  readonly amount: number | null;
}

export interface SetActualCashResponse {
  readonly version: number;
  readonly actualCash: number | null;
  readonly deduplicated: boolean;
}

export interface AdminReportResponse {
  readonly version: number;
  readonly report: AdminReport;
  readonly orders: readonly AdminOrderView[];
}

export interface AdminEventsResponse {
  readonly version: number;
  readonly events: readonly AuditEvent[];
}

export type WsSnapshotPayload =
  | { readonly channel: "board"; readonly board: PublicBoardView }
  | { readonly channel: "customer"; readonly board: PublicBoardView; readonly orders: readonly CustomerOrderView[] }
  | {
      readonly channel: "counter";
      readonly orders: CounterOrdersView;
      readonly menu: readonly CounterMenuItem[];
      readonly categoriesEnabled: boolean;
      readonly categories: readonly string[];
    }
  | { readonly channel: "kitchen"; readonly kitchen: Kitchen; readonly orders: readonly KitchenOrderView[] }
  | { readonly channel: "admin"; readonly report: AdminReport; readonly menu: readonly AdminMenuItem[] };

export type WsServerMessage =
  | { readonly type: "snapshot"; readonly version: number; readonly payload: WsSnapshotPayload }
  | { readonly type: "pong"; readonly now: number }
  | { readonly type: "error"; readonly code: ApiErrorCode; readonly message: string };

export type WsClientMessage =
  | { readonly type: "ping" }
  | { readonly type: "sync"; readonly sinceVersion: number };
