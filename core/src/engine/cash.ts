// Opening cash and the counted cash at closing.
import {
  API_ERROR_CODES,
  type CashState,
  type DomainState,
  type MutationContext,
  type MutationOutcome,
} from "../types.ts";
import {
  type SetOpeningCashInput,
  type SetActualCashInput,
  type CashMutationResult,
} from "./inputs.ts";
import {
  fail,
  isNonNegativeInt,
} from "./shared.ts";
import {
  buildAuditEvent,
  runIdempotentMutation,
} from "./idempotency.ts";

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
