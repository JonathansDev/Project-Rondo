"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card, CodeBadge, StatusPill } from "@/components";
import { OrderFlow } from "@/components/OrderFlow";
import { getSession, type CounterOrderView } from "@/lib/api";
import { formatCurrency, formatSelectedOptions } from "@/lib/format";
import "../counter.css";

type SessionGuardState =
  | { readonly phase: "loading" }
  | { readonly phase: "error"; readonly message: string }
  | { readonly phase: "ready" };

/**
 * Counter direct walk-in ordering page (/counter/order).
 * Submits directly via POST /api/counter/orders/direct into "making" status
 * without allocating a 3-digit payment code, immediately showing the giant green 4-digit pickup code.
 */
export default function CounterDirectOrderPage() {
  const router = useRouter();
  const [guard, setGuard] = useState<SessionGuardState>({ phase: "loading" });
  const [submittedOrder, setSubmittedOrder] = useState<CounterOrderView | null>(null);
  const [flowKey, setFlowKey] = useState(0);

  const verifyCounterSession = useCallback(async () => {
    setGuard({ phase: "loading" });
    const res = await getSession();
    if (!res.ok) {
      setGuard({ phase: "error", message: res.error.message });
      return;
    }
    if (res.data.role !== "counter") {
      router.replace("/staff");
      return;
    }
    if (res.data.needsSetup) {
      router.replace("/counter");
      return;
    }
    setGuard({ phase: "ready" });
  }, [router]);

  useEffect(() => {
    void verifyCounterSession();
  }, [verifyCounterSession]);

  const handleNextCustomer = (): void => {
    setSubmittedOrder(null);
    setFlowKey((prev) => prev + 1);
  };

  if (guard.phase === "loading") {
    return (
      <div className="surface-tool counter-setup-shell">
        <Card padding="lg" className="counter-setup-card stack-sm">
          <p className="text-body-2 text-secondary">{"驗證櫃檯登入狀態中…"}</p>
        </Card>
      </div>
    );
  }

  if (guard.phase === "error") {
    return (
      <div className="surface-tool counter-setup-shell">
        <Card padding="lg" className="counter-setup-card stack-md">
          <h1 className="text-headline-5">{"無法連線至伺服器"}</h1>
          <p className="text-body-3 text-secondary">{guard.message}</p>
          <Button variant="primary" size="glove" onClick={() => void verifyCounterSession()}>
            {"重新載入"}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="surface-tool">
      <header className="counter-header">
        <div className="container-tool counter-header__inner">
          <div className="counter-brand">
            <h1 className="counter-brand__title">{"代客點餐"}</h1>
            <StatusPill tone="pickup" label="直接出取餐碼（免付款碼）" />
          </div>
          <a href="/counter" className="rondo-btn rondo-btn--secondary rondo-btn--md">
            {"返回櫃檯總覽"}
          </a>
        </div>
      </header>

      <main className="container-tool counter-main">
        {submittedOrder !== null ? (
          <div className="direct-result-wrap">
            <Card as="section" padding="lg" className="stack-lg">
              <div className="direct-result-hero">
                <StatusPill tone="success" label="點餐完成・已收款並送往廚房" />
                {submittedOrder.pickupCode !== null ? (
                  <CodeBadge
                    kind="pickup"
                    code={submittedOrder.pickupCode}
                    size="hero"
                    solid
                    showLabel
                  />
                ) : null}
                <p className="text-headline-6">
                  {"請口頭告知客人此取餐碼（已直接送往廚房製作並計入收款）"}
                </p>
              </div>

              <div className="stack-sm">
                <div className="row-between">
                  <h2 className="text-headline-6">{"訂單明細"}</h2>
                  <span className="counter-order-card__total">
                    {formatCurrency(submittedOrder.total)}
                  </span>
                </div>

                <ul className="counter-order-items">
                  {submittedOrder.items.map((item, index) => {
                    const optionsText = formatSelectedOptions(item.selectedOptions);
                    const trimmedNote = item.note.trim();
                    return (
                      <li
                        key={`${submittedOrder.id}-${item.menuItemId}-${index}`}
                        className="counter-order-item"
                      >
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

                {submittedOrder.note.trim().length > 0 ? (
                  <div className="rondo-callout-note">
                    {`整單備註：${submittedOrder.note.trim()}`}
                  </div>
                ) : null}
              </div>

              <Button
                variant="clay"
                size="glove-lg"
                fullWidth
                onClick={handleNextCustomer}
              >
                {"繼續幫下一位點餐"}
              </Button>
            </Card>
          </div>
        ) : (
          <OrderFlow
            key={flowKey}
            mode="counter-direct"
            onDirectOrderSubmitted={(order) => setSubmittedOrder(order)}
          />
        )}
      </main>
    </div>
  );
}
