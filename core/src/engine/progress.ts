// An order's progress after payment: kitchens finishing, the counter confirming and handing over, and undo.
import {
  API_ERROR_CODES,
  type DomainState,
  type InternalOrder,
  type Kitchen,
  type MutationContext,
  type MutationOutcome,
  type OrderKitchenStatus,
} from "../types.ts";
import {
  type KitchenCompleteInput,
  type ConfirmOrderInput,
  type CompleteOrderInput,
  type UndoOrderInput,
  type OrderMutationResult,
  type KitchenCompleteResult,
  type UndoOrderResult,
} from "./inputs.ts";
import {
  fail,
  getOwn,
  isKitchen,
  EMPTY_KITCHEN_STATUS,
} from "./shared.ts";
import {
  buildAuditEvent,
  runIdempotentMutation,
} from "./idempotency.ts";
import {
  allocatePaymentCode,
} from "./orders.ts";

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
