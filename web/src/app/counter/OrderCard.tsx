"use client";

import { useState } from "react";
import { StatusPill } from "@/components";
import type { CounterOrderView } from "@/lib/api";
import {
  formatCurrency,
  formatElapsedMinutes,
  formatSelectedOptions,
  formatTime,
  kitchenName,
} from "@/lib/format";

export interface OrderCardProps {
  readonly order: CounterOrderView;
  readonly now: number;
  readonly busy: boolean;
  /** True while a previous action is settling; the next-step button stays disabled. */
  readonly locked: boolean;
  /** True when the card should fade in on first show. */
  readonly animate: boolean;
  readonly showStatusPill?: boolean;
  readonly onPay?: (order: CounterOrderView) => void;
  readonly onConfirm?: (order: CounterOrderView) => void;
  readonly onComplete?: (order: CounterOrderView) => void;
  readonly onRequestUndo?: (order: CounterOrderView) => void;
}

/**
 * One order card for the Counter lists and search results. It ends in at most
 * one full-width next-step button; undo is a small text control below it.
 * All text renders as plain React text and never includes cost fields.
 */
export function OrderCard({
  order,
  now,
  busy,
  locked,
  animate,
  showStatusPill = false,
  onPay,
  onConfirm,
  onComplete,
  onRequestUndo,
}: OrderCardProps) {
  const [enter] = useState(animate);
  const isUnpaid = order.status === "waiting_payment";
  const isSunk = isUnpaid && order.isSunk;
  const showKitchenProgress =
    order.status === "making" || (showStatusPill && order.status === "waiting_counter");
  const disabled = busy || locked;
  const canUndo = order.status !== "waiting_payment" && order.status !== "voided";

  return (
    <article className={`s-card${isSunk ? " s-card--sunk" : ""}${enter ? " enter" : ""}`}>
      <div className="s-card__top">
        <div>
          <div className="s-card__codes">
            {isUnpaid && order.paymentCode !== null ? (
              <span className="c-code c-code--pay" aria-label={`付款碼 ${order.paymentCode}`}>
                {order.paymentCode}
              </span>
            ) : null}
            {order.pickupCode !== null ? (
              <span className="c-code c-code--pick" aria-label={`取餐碼 ${order.pickupCode}`}>
                {order.pickupCode}
              </span>
            ) : null}
            {!isUnpaid && order.pickupCode === null && order.paymentCode !== null ? (
              <span className="c-code c-code--pay" aria-label={`付款碼 ${order.paymentCode}`}>
                {order.paymentCode}
              </span>
            ) : null}
          </div>
          <div className="s-card__tags">
            {showStatusPill ? <StatusPill status={order.status} /> : null}
            {order.paymentCode === null ? <span className="s-tag">{"代客直點"}</span> : null}
            {isSunk ? <span className="s-tag s-tag--pay">{"已超過 15 分鐘"}</span> : null}
            {showKitchenProgress && order.kitchenStatus.A.required ? (
              <span className={`s-tag${order.kitchenStatus.A.done ? " s-tag--pick" : ""}`}>
                {`${kitchenName("A")}：${order.kitchenStatus.A.done ? "已完成" : "製作中"}`}
              </span>
            ) : null}
            {showKitchenProgress && order.kitchenStatus.B.required ? (
              <span className={`s-tag${order.kitchenStatus.B.done ? " s-tag--pick" : ""}`}>
                {`${kitchenName("B")}：${order.kitchenStatus.B.done ? "已完成" : "製作中"}`}
              </span>
            ) : null}
          </div>
        </div>
        <div className="s-card__side">
          <div className="s-card__amt">{formatCurrency(order.total)}</div>
          <div className="s-card__time">
            {`${formatTime(order.createdAt)}（${formatElapsedMinutes(order.createdAt, now)}）`}
          </div>
          {order.paidAt !== null ? (
            <div className="s-card__time">{`付款 ${formatTime(order.paidAt)}`}</div>
          ) : null}
        </div>
      </div>

      <div className="s-card__lines">
        {order.items.map((item, index) => {
          const optionsText = formatSelectedOptions(item.selectedOptions);
          const trimmedNote = item.note.trim();
          return (
            <div key={`${order.id}-${item.menuItemId}-${index}`}>
              <div className="s-line__name">
                {item.name}
                {" "}
                <span className="s-line__qty">{`× ${item.qty}`}</span>
                {item.kitchen !== null ? ` · ${kitchenName(item.kitchen)}` : ""}
              </div>
              {optionsText.length > 0 ? <div className="s-line__opt">{optionsText}</div> : null}
              {trimmedNote.length > 0 ? (
                <div className="s-line__opt">{`備註：${trimmedNote}`}</div>
              ) : null}
            </div>
          );
        })}
      </div>

      {order.note.trim().length > 0 ? (
        <div className="s-memo">
          <b>{"整單備註："}</b>
          {order.note.trim()}
        </div>
      ) : null}

      {order.status === "waiting_payment" && onPay ? (
        <button
          type="button"
          className="c-btn c-btn--clay s-btn"
          disabled={disabled}
          onClick={() => onPay(order)}
        >
          {`已收款 ${formatCurrency(order.total)}`}
        </button>
      ) : null}

      {order.status === "waiting_counter" && onConfirm ? (
        <button
          type="button"
          className="c-btn c-btn--ink s-btn"
          disabled={disabled}
          onClick={() => onConfirm(order)}
        >
          {"確認收到，通知顧客"}
        </button>
      ) : null}

      {order.status === "ready_pickup" && onComplete ? (
        <button
          type="button"
          className="c-btn c-btn--ink s-btn"
          disabled={disabled}
          onClick={() => onComplete(order)}
        >
          {"已交給顧客"}
        </button>
      ) : null}

      {canUndo && onRequestUndo ? (
        <button
          type="button"
          className="s-undo"
          disabled={busy}
          onClick={() => onRequestUndo(order)}
        >
          {"復原"}
        </button>
      ) : null}
    </article>
  );
}
