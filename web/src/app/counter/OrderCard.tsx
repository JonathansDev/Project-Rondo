"use client";

import { Button, Card, CodeBadge, StatusPill } from "@/components";
import type { CounterOrderView } from "@/lib/api";
import {
  formatCurrency,
  formatElapsedMinutes,
  formatSelectedOptions,
  formatTime,
} from "@/lib/format";

export interface OrderCardProps {
  readonly order: CounterOrderView;
  readonly now: number;
  readonly busy: boolean;
  readonly showStatusPill?: boolean;
  readonly onPay?: (order: CounterOrderView) => void;
  readonly onConfirm?: (order: CounterOrderView) => void;
  readonly onComplete?: (order: CounterOrderView) => void;
  readonly onRequestUndo?: (order: CounterOrderView) => void;
}

/**
 * Displays one order card for the Counter dashboard and search results.
 * Renders all text strictly as plain React text and never includes cost fields (Rule 20).
 */
export function OrderCard({
  order,
  now,
  busy,
  showStatusPill = false,
  onPay,
  onConfirm,
  onComplete,
  onRequestUndo,
}: OrderCardProps) {
  const showSunkBadge = order.status === "waiting_payment" && order.isSunk;
  const showKitchenProgress =
    order.status === "making" ||
    (showStatusPill &&
      (order.kitchenStatus.A.required || order.kitchenStatus.B.required) &&
      order.status === "waiting_counter");

  return (
    <Card
      as="article"
      padding="md"
      className={`counter-order-card${showSunkBadge ? " counter-order-card--sunk" : ""}`}
    >
      <div className="counter-order-card__top">
        <div className="counter-order-card__codes">
          {order.paymentCode !== null &&
          (order.status === "waiting_payment" || showStatusPill) ? (
            <CodeBadge kind="payment" code={order.paymentCode} size="md" showLabel />
          ) : null}
          {order.pickupCode !== null ? (
            <CodeBadge kind="pickup" code={order.pickupCode} size="md" showLabel />
          ) : null}
          {order.paymentCode === null ? (
            <StatusPill tone="info" label="代客直點" />
          ) : null}
          {showStatusPill ? <StatusPill status={order.status} /> : null}
          {showSunkBadge ? <StatusPill tone="warning" label="已超過 15 分鐘" /> : null}
        </div>
        <div className="counter-order-card__total">{formatCurrency(order.total)}</div>
      </div>

      <div className="counter-order-card__meta">
        <span>
          {`下單 ${formatTime(order.createdAt)}（${formatElapsedMinutes(order.createdAt, now)}）`}
        </span>
        {order.paidAt !== null ? <span>{`・付款 ${formatTime(order.paidAt)}`}</span> : null}
      </div>

      {showKitchenProgress ? (
        <div className="row-wrap" aria-label="廚房製作進度">
          {order.kitchenStatus.A.required ? (
            <StatusPill
              tone={order.kitchenStatus.A.done ? "success" : "info"}
              label={order.kitchenStatus.A.done ? "廚房 A：已完成" : "廚房 A：製作中"}
            />
          ) : null}
          {order.kitchenStatus.B.required ? (
            <StatusPill
              tone={order.kitchenStatus.B.done ? "success" : "info"}
              label={order.kitchenStatus.B.done ? "廚房 B：已完成" : "廚房 B：製作中"}
            />
          ) : null}
        </div>
      ) : null}

      <ul className="counter-order-items">
        {order.items.map((item, index) => {
          const optionsText = formatSelectedOptions(item.selectedOptions);
          const trimmedNote = item.note.trim();
          return (
            <li key={`${order.id}-${item.menuItemId}-${index}`} className="counter-order-item">
              <div className="counter-order-item__head">
                <div className="row-wrap">
                  <span className="counter-order-item__name">{item.name}</span>
                  <span className="counter-order-item__qty">{`× ${item.qty}`}</span>
                  {item.kitchen !== null ? (
                    <span className="counter-kitchen-tag">{`廚房 ${item.kitchen}`}</span>
                  ) : null}
                </div>
                <span className="counter-order-item__price">
                  {formatCurrency(item.subtotal)}
                </span>
              </div>

              {optionsText.length > 0 ? (
                <div className="rondo-callout-modifier">{optionsText}</div>
              ) : null}

              {trimmedNote.length > 0 ? (
                <div className="rondo-callout-note">{`品項備註：${trimmedNote}`}</div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {order.note.trim().length > 0 ? (
        <div className="rondo-callout-note">{`整單備註：${order.note.trim()}`}</div>
      ) : null}

      <div className="counter-order-actions">
        {order.status === "waiting_payment" && onPay ? (
          <Button
            variant="clay"
            size="glove"
            loading={busy}
            className="counter-order-actions__primary"
            onClick={() => onPay(order)}
          >
            {`已收款 ${formatCurrency(order.total)}`}
          </Button>
        ) : null}

        {order.status === "waiting_counter" && onConfirm ? (
          <Button
            variant="primary"
            size="glove"
            loading={busy}
            className="counter-order-actions__primary"
            onClick={() => onConfirm(order)}
          >
            {"確認"}
          </Button>
        ) : null}

        {order.status === "ready_pickup" && onComplete ? (
          <Button
            variant="primary"
            size="glove"
            loading={busy}
            className="counter-order-actions__primary"
            onClick={() => onComplete(order)}
          >
            {"結束訂單"}
          </Button>
        ) : null}

        {order.status !== "waiting_payment" && onRequestUndo ? (
          <Button
            variant="secondary"
            size="glove"
            disabled={busy}
            onClick={() => onRequestUndo(order)}
          >
            {"復原"}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
