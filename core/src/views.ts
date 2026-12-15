import {
  COUNTER_COMPLETED_LIMIT,
  COUNTER_DIRECT_DEVICE_ID,
  UNPAID_SINK_MS,
  type AdminMenuItem,
  type AdminOrderView,
  type CounterMenuItem,
  type CounterOrderItemView,
  type CounterOrderView,
  type CounterOrdersView,
  type CounterSearchQuery,
  type CounterSearchResult,
  type CustomerOrderItemView,
  type CustomerOrderView,
  type DomainState,
  type InternalMenuItem,
  type InternalOrder,
  type Kitchen,
  type KitchenOrderItemView,
  type KitchenOrderView,
  type MenuOptionGroup,
  type OrderItemSnapshot,
  type OrderKitchenStatus,
  type PublicBoardView,
  type PublicMenuItem,
  type SelectedOptionSnapshot,
} from "./types.ts";

function cloneOptionGroups(groups: readonly MenuOptionGroup[]): MenuOptionGroup[] {
  return groups.map((group) => ({
    id: group.id,
    title: group.title,
    selectionType: group.selectionType,
    required: group.required,
    choices: group.choices.map((choice) => ({
      id: choice.id,
      label: choice.label,
      priceDelta: choice.priceDelta,
    })),
  }));
}

function cloneSelectedOptions(
  selected: readonly SelectedOptionSnapshot[],
): SelectedOptionSnapshot[] {
  return selected.map((group) => ({
    groupId: group.groupId,
    groupTitle: group.groupTitle,
    choices: group.choices.map((choice) => ({
      choiceId: choice.choiceId,
      label: choice.label,
      priceDelta: choice.priceDelta,
    })),
  }));
}

function cloneKitchenStatus(status: OrderKitchenStatus): OrderKitchenStatus {
  return {
    A: {
      required: status.A.required,
      done: status.A.done,
      doneAt: status.A.doneAt,
    },
    B: {
      required: status.B.required,
      done: status.B.done,
      doneAt: status.B.doneAt,
    },
  };
}

function toCustomerOrderItem(item: OrderItemSnapshot): CustomerOrderItemView {
  return {
    menuItemId: item.menuItemId,
    name: item.name,
    qty: item.qty,
    unitPrice: item.unitPrice,
    subtotal: item.subtotal,
    selectedOptions: cloneSelectedOptions(item.selectedOptions),
    note: item.note,
  };
}

function toCounterOrderItem(item: OrderItemSnapshot): CounterOrderItemView {
  return {
    menuItemId: item.menuItemId,
    name: item.name,
    qty: item.qty,
    unitPrice: item.unitPrice,
    subtotal: item.subtotal,
    kitchen: item.kitchen,
    selectedOptions: cloneSelectedOptions(item.selectedOptions),
    note: item.note,
  };
}

function toKitchenOrderItem(item: OrderItemSnapshot): KitchenOrderItemView {
  return {
    menuItemId: item.menuItemId,
    name: item.name,
    qty: item.qty,
    selectedOptions: cloneSelectedOptions(item.selectedOptions),
    note: item.note,
  };
}

function compareMenuItems(a: InternalMenuItem, b: InternalMenuItem): number {
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.id.localeCompare(b.id);
}

function comparePaidFifo(a: InternalOrder, b: InternalOrder): number {
  const aPaid = a.paidAt ?? a.createdAt;
  const bPaid = b.paidAt ?? b.createdAt;
  if (aPaid !== bPaid) {
    return aPaid - bPaid;
  }
  return a.id.localeCompare(b.id);
}

function isUnpaidOverdue(order: InternalOrder, now: number): boolean {
  return order.status === "waiting_payment" && now - order.createdAt > UNPAID_SINK_MS;
}

/** Customer orders unpaid for longer than the sink threshold; walk-in orders are never included. */
export function getVoidableOrders(state: DomainState, now: number): InternalOrder[] {
  return Object.values(state.orders).filter(
    (order) => order.deviceId !== COUNTER_DIRECT_DEVICE_ID && isUnpaidOverdue(order, now),
  );
}

export function toPublicMenuItem(item: InternalMenuItem): PublicMenuItem {
  return {
    id: item.id,
    name: item.name,
    price: item.price,
    kitchen: item.kitchen,
    category: item.category,
    optionGroups: cloneOptionGroups(item.optionGroups),
    sortOrder: item.sortOrder,
  };
}

export function toCounterMenuItem(item: InternalMenuItem): CounterMenuItem {
  return {
    id: item.id,
    name: item.name,
    price: item.price,
    kitchen: item.kitchen,
    paused: item.paused,
    category: item.category,
    optionGroups: cloneOptionGroups(item.optionGroups),
    sortOrder: item.sortOrder,
  };
}

export function toAdminMenuItem(item: InternalMenuItem): AdminMenuItem {
  return {
    id: item.id,
    name: item.name,
    price: item.price,
    kitchen: item.kitchen,
    paused: item.paused,
    category: item.category,
    optionGroups: cloneOptionGroups(item.optionGroups),
    cost: item.cost,
    costUnset: item.cost === null,
    sortOrder: item.sortOrder,
  };
}

export function toCustomerOrder(order: InternalOrder): CustomerOrderView {
  return {
    id: order.id,
    paymentCode: order.status === "waiting_payment" ? order.paymentCode : null,
    pickupCode: order.pickupCode,
    status: order.status,
    total: order.total,
    note: order.note,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    waitingCounterAt: order.waitingCounterAt,
    counterConfirmedAt: order.counterConfirmedAt,
    completedAt: order.completedAt,
    items: order.items.map(toCustomerOrderItem),
  };
}

export function toCounterOrder(order: InternalOrder, now: number): CounterOrderView {
  const isSunk = isUnpaidOverdue(order, now);
  return {
    id: order.id,
    paymentCode: order.paymentCode,
    pickupCode: order.pickupCode,
    status: order.status,
    total: order.total,
    note: order.note,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    waitingCounterAt: order.waitingCounterAt,
    counterConfirmedAt: order.counterConfirmedAt,
    completedAt: order.completedAt,
    isSunk,
    kitchenStatus: cloneKitchenStatus(order.kitchenStatus),
    items: order.items.map(toCounterOrderItem),
  };
}

export function toKitchenOrder(
  order: InternalOrder,
  kitchen: Kitchen,
): KitchenOrderView | null {
  if (
    order.status !== "making" ||
    order.pickupCode === null ||
    order.paidAt === null ||
    !order.kitchenStatus[kitchen].required ||
    order.kitchenStatus[kitchen].done
  ) {
    return null;
  }

  const kitchenItems = order.items
    .filter((item) => item.kitchen === kitchen)
    .map(toKitchenOrderItem);

  if (kitchenItems.length === 0) {
    return null;
  }

  return {
    id: order.id,
    pickupCode: order.pickupCode,
    status: order.status,
    note: order.note,
    paidAt: order.paidAt,
    items: kitchenItems,
  };
}

export function toAdminOrder(order: InternalOrder): AdminOrderView {
  return {
    id: order.id,
    deviceId: order.deviceId,
    paymentCode: order.paymentCode,
    pickupCode: order.pickupCode,
    status: order.status,
    total: order.total,
    note: order.note,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    waitingCounterAt: order.waitingCounterAt,
    counterConfirmedAt: order.counterConfirmedAt,
    completedAt: order.completedAt,
    kitchenStatus: cloneKitchenStatus(order.kitchenStatus),
    items: order.items.map(toCounterOrderItem),
  };
}

export function getPublicMenu(state: DomainState): PublicMenuItem[] {
  return Object.values(state.menu)
    .filter((item) => !item.paused)
    .sort(compareMenuItems)
    .map(toPublicMenuItem);
}

export function getCounterMenu(state: DomainState): CounterMenuItem[] {
  return Object.values(state.menu)
    .sort(compareMenuItems)
    .map(toCounterMenuItem);
}

export function getAdminMenu(state: DomainState): AdminMenuItem[] {
  return Object.values(state.menu)
    .sort(compareMenuItems)
    .map(toAdminMenuItem);
}

export function getMenuCategories(
  items: readonly { readonly category: string | null }[],
): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const item of items) {
    if (item.category !== null && item.category.length > 0 && !seen.has(item.category)) {
      seen.add(item.category);
      categories.push(item.category);
    }
  }
  return categories;
}

export function getCustomerOrders(
  state: DomainState,
  deviceId: string,
): CustomerOrderView[] {
  return Object.values(state.orders)
    .filter((order) => order.deviceId === deviceId)
    .sort((a, b) => {
      const aActive = a.status !== "completed" && a.status !== "voided" ? 0 : 1;
      const bActive = b.status !== "completed" && b.status !== "voided" ? 0 : 1;
      if (aActive !== bActive) {
        return aActive - bActive;
      }
      if (a.createdAt !== b.createdAt) {
        return b.createdAt - a.createdAt;
      }
      return b.id.localeCompare(a.id);
    })
    .map(toCustomerOrder);
}

export function getCounterOrders(
  state: DomainState,
  now: number,
): CounterOrdersView {
  const waitingPayment: InternalOrder[] = [];
  const making: InternalOrder[] = [];
  const waitingCounter: InternalOrder[] = [];
  const readyPickup: InternalOrder[] = [];
  const completed: InternalOrder[] = [];

  for (const order of Object.values(state.orders)) {
    switch (order.status) {
      case "waiting_payment":
        waitingPayment.push(order);
        break;
      case "making":
        making.push(order);
        break;
      case "waiting_counter":
        waitingCounter.push(order);
        break;
      case "ready_pickup":
        readyPickup.push(order);
        break;
      case "completed":
        completed.push(order);
        break;
      case "voided":
        break;
    }
  }

  waitingPayment.sort((a, b) => {
    const aSunk = isUnpaidOverdue(a, now) ? 1 : 0;
    const bSunk = isUnpaidOverdue(b, now) ? 1 : 0;
    if (aSunk !== bSunk) {
      return aSunk - bSunk;
    }
    if (a.createdAt !== b.createdAt) {
      return a.createdAt - b.createdAt;
    }
    return a.id.localeCompare(b.id);
  });

  making.sort(comparePaidFifo);

  waitingCounter.sort((a, b) => {
    const aTime = a.waitingCounterAt ?? a.paidAt ?? a.createdAt;
    const bTime = b.waitingCounterAt ?? b.paidAt ?? b.createdAt;
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    return a.id.localeCompare(b.id);
  });

  readyPickup.sort((a, b) => {
    const aTime = a.counterConfirmedAt ?? a.paidAt ?? a.createdAt;
    const bTime = b.counterConfirmedAt ?? b.paidAt ?? b.createdAt;
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    return a.id.localeCompare(b.id);
  });

  completed.sort((a, b) => {
    const aTime = a.completedAt ?? a.paidAt ?? a.createdAt;
    const bTime = b.completedAt ?? b.paidAt ?? b.createdAt;
    if (aTime !== bTime) {
      return bTime - aTime;
    }
    return b.id.localeCompare(a.id);
  });

  return {
    waitingPayment: waitingPayment.map((order) => toCounterOrder(order, now)),
    making: making.map((order) => toCounterOrder(order, now)),
    waitingCounter: waitingCounter.map((order) => toCounterOrder(order, now)),
    readyPickup: readyPickup.map((order) => toCounterOrder(order, now)),
    completed: completed
      .slice(0, COUNTER_COMPLETED_LIMIT)
      .map((order) => toCounterOrder(order, now)),
    completedTotal: completed.length,
  };
}

export function getKitchenOrders(
  state: DomainState,
  kitchen: Kitchen,
): KitchenOrderView[] {
  const candidates = Object.values(state.orders)
    .filter(
      (order) =>
        order.status === "making" &&
        order.kitchenStatus[kitchen].required &&
        !order.kitchenStatus[kitchen].done,
    )
    .sort(comparePaidFifo);

  const views: KitchenOrderView[] = [];
  for (const order of candidates) {
    const projected = toKitchenOrder(order, kitchen);
    if (projected !== null) {
      views.push(projected);
    }
  }
  return views;
}

export function getPublicBoardView(state: DomainState): PublicBoardView {
  const preparingOrders: InternalOrder[] = [];
  const readyOrders: InternalOrder[] = [];

  for (const order of Object.values(state.orders)) {
    if (order.pickupCode === null) {
      continue;
    }
    if (order.status === "making") {
      preparingOrders.push(order);
    } else if (order.status === "waiting_counter") {
      preparingOrders.push(order);
    } else if (order.status === "ready_pickup") {
      readyOrders.push(order);
    }
  }

  preparingOrders.sort(comparePaidFifo);
  readyOrders.sort(comparePaidFifo);

  const preparing: string[] = [];
  for (const order of preparingOrders) {
    if (order.pickupCode !== null) {
      preparing.push(order.pickupCode);
    }
  }

  const ready: string[] = [];
  for (const order of readyOrders) {
    if (order.pickupCode !== null) {
      ready.push(order.pickupCode);
    }
  }

  return { preparing, ready };
}

/** Longest query read as a pickup code; far beyond any one event's orders. */
export const MAX_PICKUP_CODE_DIGITS = 9;

export function parseCounterSearchQuery(rawQuery: string): CounterSearchQuery {
  const trimmed = rawQuery.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { kind: "invalid", query: trimmed };
  }
  if (trimmed.length === 3) {
    return { kind: "payment_code", code: trimmed };
  }
  // Pickup codes count up from 1000 with no upper bound, so after 9,000
  // paid orders they grow past four digits; every longer code is one too.
  if (trimmed.length >= 4 && trimmed.length <= MAX_PICKUP_CODE_DIGITS) {
    return { kind: "pickup_code", code: trimmed };
  }
  return { kind: "invalid", query: trimmed };
}

export function searchCounterOrders(
  state: DomainState,
  rawQuery: string,
  now: number,
): CounterSearchResult {
  const parsed = parseCounterSearchQuery(rawQuery);
  if (parsed.kind === "invalid") {
    return { kind: "invalid", query: parsed.query, matches: [] };
  }

  if (parsed.kind === "payment_code") {
    const matches = Object.values(state.orders)
      .filter((order) => order.paymentCode === parsed.code)
      .sort((a, b) => {
        const aUnpaid = a.status === "waiting_payment" ? 0 : 1;
        const bUnpaid = b.status === "waiting_payment" ? 0 : 1;
        if (aUnpaid !== bUnpaid) {
          return aUnpaid - bUnpaid;
        }
        if (a.createdAt !== b.createdAt) {
          return b.createdAt - a.createdAt;
        }
        return b.id.localeCompare(a.id);
      })
      .map((order) => toCounterOrder(order, now));

    return { kind: "payment_code", query: parsed.code, matches };
  }

  const matches = Object.values(state.orders)
    .filter((order) => order.pickupCode === parsed.code)
    .sort((a, b) => {
      const aPaid = a.paidAt ?? a.createdAt;
      const bPaid = b.paidAt ?? b.createdAt;
      if (aPaid !== bPaid) {
        return bPaid - aPaid;
      }
      return b.id.localeCompare(a.id);
    })
    .map((order) => toCounterOrder(order, now));

  return { kind: "pickup_code", query: parsed.code, matches };
}
