// Input and result shapes of every domain action.
import {
  type CashState,
  type DomainSettings,
  type IdempotencyRecord,
  type InternalMenuItem,
  type InternalOrder,
  type Kitchen,
  type MenuOptionGroup,
  type OrderStatus,
  type SelectedOptionInput,
} from "../types.ts";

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
