// The domain engine, split by concern under engine/. This file keeps the
// original export list so core/src/index.ts and the Lean differential see the same surface.

export type {
  CreateOrderItemInput,
  CreateOrderInput,
  CreateDirectOrderInput,
  PayOrderInput,
  VoidOverdueOrdersInput,
  VoidOverdueOrdersResult,
  KitchenCompleteInput,
  ConfirmOrderInput,
  CompleteOrderInput,
  UndoOrderInput,
  CreateMenuItemInput,
  UpdateMenuItemInput,
  SetCategoriesEnabledInput,
  UpdateMenuItemCostInput,
  SetOpeningCashInput,
  SetActualCashInput,
  OrderMutationResult,
  KitchenCompleteResult,
  UndoOrderResult,
  MenuMutationResult,
  CashMutationResult,
  CategoriesSettingResult,
  IdempotencyCheckResult,
} from "./engine/inputs.ts";
export {
  createInitialState,
  clearRecords,
} from "./engine/state.ts";
export {
  canonicalizePayload,
  checkIdempotencyRecord,
  toClearedIdempotencyRecord,
} from "./engine/idempotency.ts";
export {
  createOrder,
  createDirectOrder,
  payOrder,
  voidOverdueOrders,
} from "./engine/orders.ts";
export {
  kitchenComplete,
  confirmOrder,
  completeOrder,
  undoOrder,
} from "./engine/progress.ts";
export {
  createMenuItem,
  updateMenuItem,
  updateMenuItemCost,
  setCategoriesEnabled,
} from "./engine/menu.ts";
export {
  setOpeningCash,
  setActualCash,
} from "./engine/cash.ts";
