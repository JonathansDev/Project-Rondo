"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { OrderFlow } from "@/components/OrderFlow";
import { getSession, type CounterOrderView } from "@/lib/api";
import { formatCurrency, formatSelectedOptions, kitchenName } from "@/lib/format";
import { StaffBar } from "../../staff/StaffBar";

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
      <div className="surface-customer c-page">
        <StaffBar role="代客點餐" />
        <div className="s-center" role="status">
          {"驗證櫃檯登入狀態中…"}
        </div>
      </div>
    );
  }

  if (guard.phase === "error") {
    return (
      <div className="surface-customer c-page">
        <StaffBar role="代客點餐" />
        <div className="c-state">
          <div>{`無法連線至伺服器：${guard.message}`}</div>
          <button
            type="button"
            className="c-btn c-btn--ink"
            onClick={() => void verifyCounterSession()}
          >
            {"重新載入"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="surface-customer c-page">
      <StaffBar role="代客點餐">
        <a href="/counter" className="c-navbtn">
          {"返回櫃檯"}
        </a>
      </StaffBar>

      <main className="s-main">
        {submittedOrder !== null ? (
          <div>
            <div className="s-result">
              <div className="s-result__what">{"點餐完成，已收款並送往廚房"}</div>
              {submittedOrder.pickupCode !== null ? (
                <div
                  className="c-code c-code--pick"
                  aria-label={`取餐碼 ${submittedOrder.pickupCode}`}
                >
                  {submittedOrder.pickupCode}
                </div>
              ) : null}
              <div className="s-result__hint">{"請口頭告知客人此取餐碼"}</div>
            </div>

            <h2 className="c-head">
              {"訂單明細"}
              <span className="s-hc">{formatCurrency(submittedOrder.total)}</span>
            </h2>
            <div className="c-list">
              {submittedOrder.items.map((item, index) => {
                const optionsText = formatSelectedOptions(item.selectedOptions);
                const trimmedNote = item.note.trim();
                return (
                  <div
                    key={`${submittedOrder.id}-${item.menuItemId}-${index}`}
                    className="c-row c-row--line"
                  >
                    <div className="c-row__txt">
                      <span className="c-row__name">
                        {`${item.name} × ${item.qty}`}
                        {item.kitchen !== null ? ` · ${kitchenName(item.kitchen)}` : ""}
                      </span>
                      {optionsText.length > 0 ? (
                        <div className="c-row__opts">{optionsText}</div>
                      ) : null}
                      {trimmedNote.length > 0 ? (
                        <div className="c-row__note">{`備註：${trimmedNote}`}</div>
                      ) : null}
                    </div>
                    <span className="c-row__val">{formatCurrency(item.subtotal)}</span>
                  </div>
                );
              })}
            </div>

            {submittedOrder.note.trim().length > 0 ? (
              <div className="s-cards">
                <div className="s-memo">
                  <b>{"整單備註："}</b>
                  {submittedOrder.note.trim()}
                </div>
              </div>
            ) : null}

            <div className="s-submit">
              <button type="button" className="c-btn c-btn--clay" onClick={handleNextCustomer}>
                {"繼續幫下一位點餐"}
              </button>
            </div>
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
