// An independent reference model of the order rules, written from the approved
// spec (Vega/Specs/Rondo.md, rules 1 to 12 and 18) rather than from core/src.
// The verifier suites drive the real engine and the HTTP API with the same
// random actions and check every answer against this model.

export type MKitchen = "A" | "B";
export type MStatus =
  | "waiting_payment"
  | "making"
  | "waiting_counter"
  | "ready_pickup"
  | "completed"
  | "voided";

export const PAID_STATUSES: readonly MStatus[] = ["making", "waiting_counter", "ready_pickup", "completed"];

export const WALK_IN_DEVICE = "counter_direct";
const MAX_QTY = 20;
const MAX_UNPAID_PER_DEVICE = 3;
const SITE_CAP = 60;
const WINDOW_MS = 60_000;
const SINK_MS = 15 * 60_000;
const CODE_SLOTS = 999;

export interface MItem {
  readonly id: string;
  price: number;
  kitchen: MKitchen;
  paused: boolean;
  /** Price deltas of a required single-choice group, when the item has one. */
  sizeDeltas: readonly number[] | null;
  readonly order: number;
}

export interface MLine {
  readonly menuId: string;
  readonly qty: number;
  readonly unitPrice: number;
  /** The size picked when the order was placed, or null for an item without sizes. */
  readonly choice: number | null;
  kitchen: MKitchen | null;
}

export interface MKitchenProgress {
  required: boolean;
  done: boolean;
  doneAt: number | null;
}

export interface MOrder {
  readonly id: string;
  readonly device: string;
  status: MStatus;
  paymentCode: string | null;
  pickupCode: string | null;
  readonly total: number;
  readonly lines: MLine[];
  A: MKitchenProgress;
  B: MKitchenProgress;
  readonly createdAt: number;
  paidAt: number | null;
  waitingCounterAt: number | null;
  counterConfirmedAt: number | null;
  completedAt: number | null;
}

/** One line a customer or the counter submits. `choice` picks a size, or none when null. */
export interface LineRequest {
  readonly menuId: string;
  readonly qty: number;
  readonly expectedUnitPrice: number;
  readonly choice: number | null;
}

export type Prediction =
  | { readonly ok: true }
  | { readonly ok: false; readonly codes: ReadonlySet<string> };

function refuse(...codes: string[]): Prediction {
  return { ok: false, codes: new Set(codes) };
}

const OK: Prediction = { ok: true };

function emptyProgress(): MKitchenProgress {
  return { required: false, done: false, doneAt: null };
}

export class ReferenceModel {
  readonly items = new Map<string, MItem>();
  readonly orders = new Map<string, MOrder>();
  nextPaymentNumber = 1;
  nextPickupNumber = 1000;
  nextOrderSeq = 1;
  openingCash = 0;
  actualCash: number | null = null;

  addItem(id: string, price: number, kitchen: MKitchen, sizeDeltas: readonly number[] | null): void {
    this.items.set(id, { id, price, kitchen, paused: false, sizeDeltas, order: this.items.size });
  }

  orderList(): MOrder[] {
    return [...this.orders.values()];
  }

  private unitPriceFor(item: MItem, choice: number | null): number | null {
    if (item.sizeDeltas === null) {
      return choice === null ? item.price : null;
    }
    if (choice === null) {
      return null;
    }
    const delta = item.sizeDeltas[choice];
    return delta === undefined ? null : item.price + delta;
  }

  /** Every reason the lines could be refused; empty when they are acceptable. */
  private lineProblems(lines: readonly LineRequest[]): Set<string> {
    const problems = new Set<string>();
    if (lines.length === 0) {
      problems.add("EMPTY_ORDER");
      return problems;
    }
    const perItem = new Map<string, number>();
    for (const line of lines) {
      if (!Number.isSafeInteger(line.qty) || line.qty < 1 || line.qty > MAX_QTY) {
        problems.add("INVALID_QUANTITY");
      }
      const item = this.items.get(line.menuId);
      if (item === undefined) {
        problems.add("ITEM_NOT_FOUND");
        continue;
      }
      if (item.paused) {
        problems.add("ITEM_PAUSED");
      }
      if (Number.isSafeInteger(line.qty) && line.qty >= 1) {
        const sum = (perItem.get(item.id) ?? 0) + line.qty;
        perItem.set(item.id, sum);
        if (sum > MAX_QTY) {
          problems.add("INVALID_QUANTITY");
        }
      }
      if (item.sizeDeltas !== null && line.choice === null) {
        problems.add("REQUIRED_OPTION_MISSING");
      } else if (item.sizeDeltas === null && line.choice !== null) {
        problems.add("INVALID_OPTION_SELECTION");
      } else {
        const unit = this.unitPriceFor(item, line.choice);
        if (unit === null) {
          problems.add("INVALID_OPTION_SELECTION");
        } else if (unit !== line.expectedUnitPrice) {
          problems.add("PRICE_MISMATCH");
        }
      }
    }
    return problems;
  }

  private buildLines(lines: readonly LineRequest[]): { lines: MLine[]; total: number } {
    const built: MLine[] = [];
    let total = 0;
    for (const line of lines) {
      const item = this.items.get(line.menuId)!;
      const unit = this.unitPriceFor(item, line.choice)!;
      built.push({ menuId: item.id, qty: line.qty, unitPrice: unit, choice: line.choice, kitchen: null });
      total += unit * line.qty;
    }
    return { lines: built, total };
  }

  private heldPaymentCodes(exceptId?: string): Set<string> {
    const held = new Set<string>();
    for (const order of this.orders.values()) {
      if (order.status === "waiting_payment" && order.paymentCode !== null && order.id !== exceptId) {
        held.add(order.paymentCode);
      }
    }
    return held;
  }

  /** Rule 5: codes go 001 upward, wrap after 999 and skip codes still held by unpaid orders. */
  private takePaymentCode(exceptId?: string): string | null {
    const held = this.heldPaymentCodes(exceptId);
    for (let step = 0; step < CODE_SLOTS; step += 1) {
      const number = ((this.nextPaymentNumber - 1 + step) % CODE_SLOTS) + 1;
      const code = String(number).padStart(3, "0");
      if (!held.has(code)) {
        this.nextPaymentNumber = (number % CODE_SLOTS) + 1;
        return code;
      }
    }
    return null;
  }

  private takePickupCode(): string {
    const code = String(this.nextPickupNumber);
    this.nextPickupNumber += 1;
    return code;
  }

  private newOrderId(): string {
    const id = `ord_${String(this.nextOrderSeq).padStart(6, "0")}`;
    this.nextOrderSeq += 1;
    return id;
  }

  private routeKitchens(order: MOrder): void {
    order.A = emptyProgress();
    order.B = emptyProgress();
    for (const line of order.lines) {
      const kitchen = this.items.get(line.menuId)!.kitchen;
      line.kitchen = kitchen;
      order[kitchen].required = true;
    }
  }

  createOrder(device: string, lines: readonly LineRequest[], now: number): Prediction {
    const problems = this.lineProblems(lines);
    let unpaid = 0;
    let recent = 0;
    for (const order of this.orders.values()) {
      if (order.device === device && order.status === "waiting_payment") {
        unpaid += 1;
      }
      if (order.device !== WALK_IN_DEVICE && now - order.createdAt < WINDOW_MS) {
        recent += 1;
      }
    }
    if (unpaid >= MAX_UNPAID_PER_DEVICE) {
      problems.add("MAX_UNPAID_ORDERS_REACHED");
    }
    if (recent >= SITE_CAP) {
      problems.add("ORDER_RATE_LIMITED");
    }
    if (this.heldPaymentCodes().size >= CODE_SLOTS) {
      problems.add("PAYMENT_CODE_EXHAUSTED");
    }
    if (problems.size > 0) {
      return { ok: false, codes: problems };
    }
    const built = this.buildLines(lines);
    const order: MOrder = {
      id: this.newOrderId(),
      device,
      status: "waiting_payment",
      paymentCode: this.takePaymentCode(),
      pickupCode: null,
      total: built.total,
      lines: built.lines,
      A: emptyProgress(),
      B: emptyProgress(),
      createdAt: now,
      paidAt: null,
      waitingCounterAt: null,
      counterConfirmedAt: null,
      completedAt: null,
    };
    this.orders.set(order.id, order);
    return OK;
  }

  createDirectOrder(lines: readonly LineRequest[], now: number): Prediction {
    const problems = this.lineProblems(lines);
    if (problems.size > 0) {
      return { ok: false, codes: problems };
    }
    const built = this.buildLines(lines);
    const order: MOrder = {
      id: this.newOrderId(),
      device: WALK_IN_DEVICE,
      status: "making",
      paymentCode: null,
      pickupCode: this.takePickupCode(),
      total: built.total,
      lines: built.lines,
      A: emptyProgress(),
      B: emptyProgress(),
      createdAt: now,
      paidAt: now,
      waitingCounterAt: null,
      counterConfirmedAt: null,
      completedAt: null,
    };
    this.routeKitchens(order);
    this.orders.set(order.id, order);
    return OK;
  }

  pay(orderId: string, now: number): Prediction {
    const order = this.orders.get(orderId);
    if (order === undefined) {
      return refuse("ORDER_NOT_FOUND");
    }
    if (order.status !== "waiting_payment") {
      return refuse("INVALID_STATE_TRANSITION");
    }
    // Decided 12-15: an unpaid order the menu no longer offers is refused at payment.
    // A paused item is looked for first, across every line, then a size that was deleted.
    if (order.lines.some((line) => this.items.get(line.menuId)?.paused === true)) {
      return refuse("ITEM_PAUSED");
    }
    for (const line of order.lines) {
      const item = this.items.get(line.menuId);
      if (item === undefined || line.choice === null) {
        continue;
      }
      if (item.sizeDeltas === null || line.choice >= item.sizeDeltas.length) {
        return refuse("INVALID_OPTION_SELECTION");
      }
    }
    order.status = "making";
    order.pickupCode = this.takePickupCode();
    order.paidAt = now;
    this.routeKitchens(order);
    return OK;
  }

  kitchenDone(orderId: string, kitchen: MKitchen, now: number): Prediction {
    const order = this.orders.get(orderId);
    if (order === undefined) {
      return refuse("ORDER_NOT_FOUND");
    }
    if (order.status !== "making") {
      return refuse("INVALID_STATE_TRANSITION");
    }
    const progress = order[kitchen];
    if (!progress.required) {
      return refuse("KITCHEN_NOT_ASSIGNED");
    }
    if (progress.done) {
      return refuse("KITCHEN_ALREADY_DONE");
    }
    progress.done = true;
    progress.doneAt = now;
    const allDone = (!order.A.required || order.A.done) && (!order.B.required || order.B.done);
    if (allDone) {
      order.status = "waiting_counter";
      order.waitingCounterAt = now;
    }
    return OK;
  }

  confirm(orderId: string, now: number): Prediction {
    const order = this.orders.get(orderId);
    if (order === undefined) {
      return refuse("ORDER_NOT_FOUND");
    }
    if (order.status !== "waiting_counter") {
      return refuse("INVALID_STATE_TRANSITION");
    }
    order.status = "ready_pickup";
    order.counterConfirmedAt = now;
    return OK;
  }

  complete(orderId: string, now: number): Prediction {
    const order = this.orders.get(orderId);
    if (order === undefined) {
      return refuse("ORDER_NOT_FOUND");
    }
    if (order.status !== "ready_pickup") {
      return refuse("INVALID_STATE_TRANSITION");
    }
    order.status = "completed";
    order.completedAt = now;
    return OK;
  }

  /** The kitchens whose completion was the latest one; two when both finished in the same millisecond. */
  latestDoneKitchens(order: MOrder): MKitchen[] {
    const done = (["A", "B"] as const).filter((k) => order[k].required && order[k].done);
    if (done.length === 0) {
      return [];
    }
    const latest = Math.max(...done.map((k) => order[k].doneAt ?? 0));
    return done.filter((k) => (order[k].doneAt ?? 0) === latest);
  }

  /**
   * Rule 1: undo walks one step back. `chosenKitchen` is the kitchen the engine
   * reports it undid, used only to settle a same-millisecond tie between kitchens.
   */
  undo(orderId: string, target: MKitchen | undefined, chosenKitchen?: MKitchen | null): Prediction {
    const order = this.orders.get(orderId);
    if (order === undefined) {
      return refuse("ORDER_NOT_FOUND");
    }
    switch (order.status) {
      case "waiting_payment":
      case "voided":
        return refuse("INVALID_STATE_TRANSITION");
      case "completed":
        if (target !== undefined) {
          return refuse("INVALID_UNDO_TARGET");
        }
        order.status = "ready_pickup";
        order.completedAt = null;
        return OK;
      case "ready_pickup":
        if (target !== undefined) {
          return refuse("INVALID_UNDO_TARGET");
        }
        order.status = "waiting_counter";
        order.counterConfirmedAt = null;
        return OK;
      case "waiting_counter":
      case "making": {
        let kitchen: MKitchen | undefined = target;
        if (kitchen === undefined) {
          const latest = this.latestDoneKitchens(order);
          if (latest.length > 0) {
            kitchen =
              latest.length > 1 && chosenKitchen !== undefined && chosenKitchen !== null
                ? chosenKitchen
                : latest[latest.length - 1];
          }
        }
        if (kitchen !== undefined) {
          if (!order[kitchen].required) {
            return refuse("KITCHEN_NOT_ASSIGNED");
          }
          if (!order[kitchen].done) {
            return refuse("KITCHEN_NOT_DONE");
          }
          order[kitchen].done = false;
          order[kitchen].doneAt = null;
          order.status = "making";
          order.waitingCounterAt = null;
          return OK;
        }
        if (order.status === "waiting_counter") {
          return refuse("KITCHEN_NOT_DONE");
        }
        // Back to unpaid: the pickup code is void; keep the payment code unless another unpaid order holds it.
        let paymentCode = order.paymentCode;
        if (paymentCode === null || this.heldPaymentCodes(order.id).has(paymentCode)) {
          const fresh = this.takePaymentCode(order.id);
          if (fresh === null) {
            return refuse("PAYMENT_CODE_EXHAUSTED");
          }
          paymentCode = fresh;
        }
        order.status = "waiting_payment";
        order.paymentCode = paymentCode;
        order.pickupCode = null;
        order.paidAt = null;
        order.waitingCounterAt = null;
        order.counterConfirmedAt = null;
        order.completedAt = null;
        order.A = emptyProgress();
        order.B = emptyProgress();
        for (const line of order.lines) {
          line.kitchen = null;
        }
        return OK;
      }
    }
  }

  voidOverdue(now: number): number {
    let count = 0;
    for (const order of this.orders.values()) {
      if (order.device !== WALK_IN_DEVICE && order.status === "waiting_payment" && now - order.createdAt > SINK_MS) {
        order.status = "voided";
        count += 1;
      }
    }
    return count;
  }

  updateItem(
    id: string,
    change: { price?: number; kitchen?: MKitchen; paused?: boolean; name?: string; sizes?: readonly number[] },
  ): Prediction {
    const item = this.items.get(id);
    if (item === undefined) {
      return refuse("ITEM_NOT_FOUND");
    }
    if (change.price !== undefined && (!Number.isSafeInteger(change.price) || change.price < 0)) {
      return refuse("INVALID_PRICE");
    }
    if (change.price !== undefined) {
      item.price = change.price;
    }
    if (change.kitchen !== undefined) {
      item.kitchen = change.kitchen;
    }
    if (change.paused !== undefined) {
      item.paused = change.paused;
    }
    // A new name changes nothing the model predicts: orders keep the name they were placed with.
    if (change.sizes !== undefined) {
      item.sizeDeltas = change.sizes;
    }
    return OK;
  }

  setOpeningCash(amount: number): Prediction {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      return refuse("INVALID_CASH_AMOUNT");
    }
    this.openingCash = amount;
    return OK;
  }

  setActualCash(amount: number | null): Prediction {
    if (amount !== null && (!Number.isSafeInteger(amount) || amount < 0)) {
      return refuse("INVALID_CASH_AMOUNT");
    }
    this.actualCash = amount;
    return OK;
  }

  // ---- What each screen should show (rules 9, 11, 13a, 18) ----

  /** Rule 18: paid total counts every order that has been paid and not undone. */
  report(): {
    paidOrderCount: number;
    paidTotal: number;
    expectedCash: number;
    unpaidOrderCount: number;
    voidedOrderCount: number;
    cashDifference: number | null;
    soldQty: Map<string, number>;
    revenue: Map<string, number>;
  } {
    let paidOrderCount = 0;
    let paidTotal = 0;
    let unpaidOrderCount = 0;
    let voidedOrderCount = 0;
    const soldQty = new Map<string, number>();
    const revenue = new Map<string, number>();
    for (const order of this.orders.values()) {
      if (order.status === "waiting_payment") {
        unpaidOrderCount += 1;
      } else if (order.status === "voided") {
        voidedOrderCount += 1;
      } else {
        paidOrderCount += 1;
        paidTotal += order.total;
        for (const line of order.lines) {
          soldQty.set(line.menuId, (soldQty.get(line.menuId) ?? 0) + line.qty);
          revenue.set(line.menuId, (revenue.get(line.menuId) ?? 0) + line.unitPrice * line.qty);
        }
      }
    }
    const expectedCash = this.openingCash + paidTotal;
    return {
      paidOrderCount,
      paidTotal,
      expectedCash,
      unpaidOrderCount,
      voidedOrderCount,
      cashDifference: this.actualCash === null ? null : this.actualCash - expectedCash,
      soldQty,
      revenue,
    };
  }

  private byPaidThenId(a: MOrder, b: MOrder): number {
    const ap = a.paidAt ?? a.createdAt;
    const bp = b.paidAt ?? b.createdAt;
    return ap !== bp ? ap - bp : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  /** Rule 13a: preparing holds making and waiting-for-counter codes; ready holds ready-for-pickup codes. */
  board(): { preparing: string[]; ready: string[] } {
    const list = this.orderList();
    const preparing = list
      .filter((o) => o.status === "making" || o.status === "waiting_counter")
      .sort((a, b) => this.byPaidThenId(a, b))
      .map((o) => o.pickupCode!);
    const ready = list
      .filter((o) => o.status === "ready_pickup")
      .sort((a, b) => this.byPaidThenId(a, b))
      .map((o) => o.pickupCode!);
    return { preparing, ready };
  }

  /** Rule 11: a kitchen sees only making orders with its own unfinished part, in order of payment. */
  kitchenQueue(kitchen: MKitchen): { id: string; menuIds: string[] }[] {
    return this.orderList()
      .filter((o) => o.status === "making" && o[kitchen].required && !o[kitchen].done)
      .sort((a, b) => this.byPaidThenId(a, b))
      .map((o) => ({ id: o.id, menuIds: o.lines.filter((l) => l.kitchen === kitchen).map((l) => l.menuId) }));
  }

  /** Rule 9: unpaid orders in order placed, with those over 15 minutes old sunk to the end. */
  counterWaitingPayment(now: number): string[] {
    return this.orderList()
      .filter((o) => o.status === "waiting_payment")
      .sort((a, b) => {
        const as = now - a.createdAt > SINK_MS ? 1 : 0;
        const bs = now - b.createdAt > SINK_MS ? 1 : 0;
        if (as !== bs) {
          return as - bs;
        }
        return a.createdAt !== b.createdAt ? a.createdAt - b.createdAt : a.id < b.id ? -1 : 1;
      })
      .map((o) => o.id);
  }
}
