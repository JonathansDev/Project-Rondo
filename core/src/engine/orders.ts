// Creating, paying and voiding orders, and handing out payment codes.
import {
  API_ERROR_CODES,
  COUNTER_DIRECT_DEVICE_ID,
  MAX_ITEM_QTY,
  MAX_NEW_UNPAID_ORDERS_PER_WINDOW,
  MAX_UNPAID_ORDERS_PER_DEVICE,
  MIN_ITEM_QTY,
  NEW_ORDER_WINDOW_MS,
  ORDER_RATE_LIMITED_MESSAGE,
  PAYMENT_CODE_MAX,
  PAYMENT_CODE_MIN,
  type DomainError,
  type DomainState,
  type InternalOrder,
  type Kitchen,
  type MutationContext,
  type MutationOutcome,
  type OrderItemSnapshot,
  type PriceMismatchItem,
} from "../types.ts";
import { getPublicMenu, getVoidableOrders } from "../views.ts";
import {
  type CreateOrderItemInput,
  type CreateOrderInput,
  type CreateDirectOrderInput,
  type PayOrderInput,
  type VoidOverdueOrdersInput,
  type VoidOverdueOrdersResult,
  type OrderMutationResult,
} from "./inputs.ts";
import {
  fail,
  isReservedKey,
  getOwn,
  EMPTY_KITCHEN_STATUS,
} from "./shared.ts";
import {
  buildAuditEvent,
  runIdempotentMutation,
} from "./idempotency.ts";
import {
  validateNote,
  validateAndSnapshotSelectedOptions,
} from "./validation.ts";

export function allocatePaymentCode(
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
  return pickPaymentCode(activeUnpaidCodes, startNumber);
}

/** The first payment code from startNumber on, wrapping round, that no unpaid order holds. */
function pickPaymentCode(
  activeUnpaidCodes: ReadonlySet<string>,
  startNumber: number,
): { readonly code: string; readonly nextNumber: number } | null {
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

      // One pass over the orders gathers everything the three limits below
      // need; they are still checked in the same order as before.
      let unpaidForDevice = 0;
      let newOrdersInWindow = 0;
      let oldestInWindow = ctx.now;
      const activeUnpaidCodes = new Set<string>();
      for (const existingOrder of Object.values(state.orders)) {
        if (existingOrder.status === "waiting_payment") {
          if (existingOrder.deviceId === input.deviceId) {
            unpaidForDevice += 1;
          }
          if (existingOrder.paymentCode !== null) {
            activeUnpaidCodes.add(existingOrder.paymentCode);
          }
        }
        if (
          existingOrder.deviceId !== COUNTER_DIRECT_DEVICE_ID &&
          ctx.now - existingOrder.createdAt < NEW_ORDER_WINDOW_MS
        ) {
          newOrdersInWindow += 1;
          oldestInWindow = Math.min(oldestInWindow, existingOrder.createdAt);
        }
      }

      if (unpaidForDevice >= MAX_UNPAID_ORDERS_PER_DEVICE) {
        return fail(
          API_ERROR_CODES.MAX_UNPAID_ORDERS_REACHED,
          `您目前已有 ${MAX_UNPAID_ORDERS_PER_DEVICE} 張未付款訂單，請先至櫃檯付款後再點餐`,
        );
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

      const allocated = pickPaymentCode(
        activeUnpaidCodes,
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

      const unavailable = findUnavailableLine(state, order.items);
      if (unavailable !== null) {
        return unavailable;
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

/**
 * Why an unpaid order can no longer be paid: one of its items was paused, or
 * a choice it was ordered with (a size, say) was removed from the menu after
 * it was placed. Paused items are looked for first, across every line, then
 * removed choices; an item missing from the menu is left to the routing that
 * follows. Returns null when every line can still be made (his call, 12-15).
 */
function findUnavailableLine(
  state: DomainState,
  items: readonly OrderItemSnapshot[],
): { readonly ok: false; readonly error: DomainError } | null {
  for (const item of items) {
    const menuItem = getOwn(state.menu, item.menuItemId);
    if (menuItem !== undefined && menuItem.paused) {
      return fail(
        API_ERROR_CODES.ITEM_PAUSED,
        `「${item.name}」已暫停販售，這張單不能收款，請客人重新點餐`,
      );
    }
  }
  for (const item of items) {
    const menuItem = getOwn(state.menu, item.menuItemId);
    if (menuItem === undefined) {
      continue;
    }
    for (const selected of item.selectedOptions) {
      const group = menuItem.optionGroups.find((g) => g.id === selected.groupId);
      for (const choice of selected.choices) {
        if (group === undefined || !group.choices.some((c) => c.id === choice.choiceId)) {
          return fail(
            API_ERROR_CODES.INVALID_OPTION_SELECTION,
            `「${item.name}」的選項「${choice.label}」已從菜單刪除，這張單不能收款，請客人重新點餐`,
          );
        }
      }
    }
  }
  return null;
}
