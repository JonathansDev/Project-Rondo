"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConnectionBanner, useToast } from "@/components";
import {
  API_ERROR_CODES,
  completeKitchenOrder,
  createActionId,
  getKitchenOrders,
  getMutationFeedback,
  getSession,
  logout,
  type Kitchen,
  type KitchenOrderView,
} from "@/lib/api";
import { formatElapsedMinutes, formatTime } from "@/lib/format";
import { useRondoRealtime, type SnapshotForChannel } from "@/lib/ws";
import { StaffBar } from "../staff/StaffBar";
import { useActionLock } from "../staff/useActionLock";

interface PendingItemTotal {
  readonly name: string;
  readonly qty: number;
}

function getWaitingUrgency(paidAt: number, nowMs: number): "normal" | "warning" | "urgent" {
  const diffMin = Math.floor(Math.max(0, nowMs - paidAt) / 60_000);
  if (diffMin >= 10) {
    return "urgent";
  }
  if (diffMin >= 5) {
    return "warning";
  }
  return "normal";
}

function formatKitchenSelectedOptions(orderItem: KitchenOrderView["items"][number]): string[] {
  const lines: string[] = [];
  for (const group of orderItem.selectedOptions) {
    if (group.choices.length === 0) {
      continue;
    }
    const choiceLabels = group.choices.map((choice) => choice.label);
    lines.push(`${group.groupTitle}：${choiceLabels.join("、")}`);
  }
  return lines;
}

interface KitchenCardProps {
  readonly order: KitchenOrderView;
  readonly nowMs: number;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly animate: boolean;
  readonly onComplete: (order: KitchenOrderView) => void;
}

function KitchenCard({ order, nowMs, busy, locked, animate, onComplete }: KitchenCardProps) {
  const [enter] = useState(animate);
  const urgency = getWaitingUrgency(order.paidAt, nowMs);

  return (
    <article className={`s-card s-card--k${enter ? " enter" : ""}`}>
      <div className="s-card__top">
        <span className="c-code c-code--pick" aria-label={`取餐碼 ${order.pickupCode}`}>
          {order.pickupCode}
        </span>
        <div className="s-card__side">
          <div className={`s-tag${urgency === "normal" ? "" : " s-tag--pay"}`}>
            {formatElapsedMinutes(order.paidAt, nowMs)}
          </div>
          <div className="s-card__time">{`付款 ${formatTime(order.paidAt)}`}</div>
        </div>
      </div>

      <div className="s-card__lines">
        {order.items.map((item, idx) => {
          const optionLines = formatKitchenSelectedOptions(item);
          const itemNote = item.note.trim();
          return (
            <div key={`${order.id}-${item.menuItemId}-${idx}`}>
              <div className="s-line__name">
                {item.name}
                {" "}
                <span className="s-line__qty">{`× ${item.qty}`}</span>
              </div>
              {optionLines.map((line, optIdx) => (
                <div key={`${order.id}-${idx}-opt-${optIdx}`} className="s-line__opt">
                  {line}
                </div>
              ))}
              {itemNote.length > 0 ? (
                <div className="s-line__opt">{`備註：${itemNote}`}</div>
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

      <button
        type="button"
        className="c-btn c-btn--ink s-btn"
        disabled={busy || locked}
        onClick={() => onComplete(order)}
      >
        {"已完成製作"}
      </button>
    </article>
  );
}

export default function KitchenPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { locked, runLocked } = useActionLock();

  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [kitchen, setKitchen] = useState<Kitchen>("A");
  const [orders, setOrders] = useState<readonly KitchenOrderView[]>([]);
  const [initialVersion, setInitialVersion] = useState<number>(-1);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [completingIds, setCompletingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [loggingOut, setLoggingOut] = useState(false);
  const [animateCards, setAnimateCards] = useState(false);

  const actionIdsRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    if (authorized) {
      setAnimateCards(true);
    }
  }, [authorized]);

  const fetchKitchenOrders = useCallback(async (): Promise<void> => {
    const result = await getKitchenOrders();
    if (!result.ok) {
      if (result.error.status === 401 || result.error.status === 403) {
        router.replace("/staff");
        return;
      }
      showToast({ message: result.error.message, tone: "danger" });
      return;
    }
    setKitchen(result.data.kitchen);
    setOrders(result.data.orders);
    setInitialVersion(result.data.version);
    setNowMs(Date.now());
  }, [router, showToast]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function bootstrap(): Promise<void> {
      const sessionResult = await getSession(controller.signal);
      if (!active) {
        return;
      }
      if (!sessionResult.ok) {
        router.replace("/staff");
        return;
      }
      const role = sessionResult.data.role;
      if (role !== "kitchen_a" && role !== "kitchen_b") {
        router.replace("/staff");
        return;
      }

      setKitchen(role === "kitchen_a" ? "A" : "B");

      const ordersResult = await getKitchenOrders(controller.signal);
      if (!active) {
        return;
      }
      if (!ordersResult.ok) {
        if (ordersResult.error.status === 401 || ordersResult.error.status === 403) {
          router.replace("/staff");
          return;
        }
        showToast({ message: ordersResult.error.message, tone: "danger" });
        setAuthorized(true);
        setLoading(false);
        return;
      }

      setKitchen(ordersResult.data.kitchen);
      setOrders(ordersResult.data.orders);
      setInitialVersion(ordersResult.data.version);
      setNowMs(Date.now());
      setAuthorized(true);
      setLoading(false);
    }

    void bootstrap();

    return () => {
      active = false;
      controller.abort();
    };
  }, [router, showToast]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const realtime = useRondoRealtime({
    channel: "kitchen",
    enabled: authorized,
    initialVersion,
    onSnapshot: useCallback((snapshot: SnapshotForChannel<"kitchen">) => {
      setKitchen(snapshot.kitchen);
      setOrders(snapshot.orders);
      setNowMs(Date.now());
    }, []),
    onSessionInvalidated: useCallback(() => {
      router.replace("/staff");
    }, [router]),
    onFallbackRefresh: fetchKitchenOrders,
  });

  const sortedOrders = useMemo(() => {
    return [...orders].sort((a, b) =>
      a.paidAt !== b.paidAt ? a.paidAt - b.paidAt : a.id.localeCompare(b.id),
    );
  }, [orders]);

  const pendingSummary = useMemo<readonly PendingItemTotal[]>(() => {
    const totals = new Map<string, number>();
    for (const order of sortedOrders) {
      for (const item of order.items) {
        totals.set(item.name, (totals.get(item.name) ?? 0) + item.qty);
      }
    }
    return Array.from(totals.entries()).map(([name, qty]) => ({ name, qty }));
  }, [sortedOrders]);

  const handleComplete = async (order: KitchenOrderView): Promise<void> => {
    if (completingIds.has(order.id)) {
      return;
    }

    const actionId = actionIdsRef.current.get(order.id) ?? createActionId();
    actionIdsRef.current.set(order.id, actionId);

    setCompletingIds((prev) => {
      const next = new Set(prev);
      next.add(order.id);
      return next;
    });

    const result = await completeKitchenOrder(order.id, actionId);

    setCompletingIds((prev) => {
      const next = new Set(prev);
      next.delete(order.id);
      return next;
    });

    if (!result.ok) {
      if (result.error.status === 401 || result.error.status === 403) {
        router.replace("/staff");
        return;
      }
      if (
        result.error.code === API_ERROR_CODES.KITCHEN_ALREADY_DONE ||
        result.error.code === API_ERROR_CODES.ORDER_NOT_FOUND ||
        result.error.code === API_ERROR_CODES.INVALID_STATE_TRANSITION
      ) {
        actionIdsRef.current.delete(order.id);
        showToast({ message: "已完成", tone: "info" });
        await fetchKitchenOrders();
        return;
      }
      showToast({ message: result.error.message, tone: "danger" });
      return;
    }

    actionIdsRef.current.delete(order.id);
    setOrders((prev) => prev.filter((item) => item.id !== order.id));
    showToast({
      message: getMutationFeedback(result.data, `#${order.pickupCode} 已完成`),
      tone: "success",
    });
  };

  const handleLogout = async (): Promise<void> => {
    if (loggingOut) {
      return;
    }
    setLoggingOut(true);
    await logout();
    router.replace("/staff");
  };

  const kitchenTitle = kitchen === "A" ? "廚房 A" : "廚房 B";

  if (loading || !authorized) {
    return (
      <div className="surface-customer c-page">
        <StaffBar role="廚房" />
        <div className="s-center" role="status" aria-live="polite">
          {"載入廚房清單中..."}
        </div>
      </div>
    );
  }

  return (
    <div className="surface-customer c-page">
      <ConnectionBanner status={realtime.status} onRetry={realtime.reconnect} />

      <StaffBar role={kitchenTitle}>
        <button
          type="button"
          className="c-navbtn"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
        >
          {"登出"}
        </button>
      </StaffBar>

      <main className="s-main">
        {pendingSummary.length > 0 ? (
          <>
            <h2 className="c-head" style={{ marginTop: 8 }}>
              {"待做總計"}
            </h2>
            <div className="c-list" aria-label="待做品項總量彙總">
              {pendingSummary.map((entry) => (
                <div key={entry.name} className="c-row">
                  <span className="c-row__txt">
                    <span className="c-row__name">{entry.name}</span>
                  </span>
                  <span className="c-row__val">{`× ${entry.qty}`}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}

        <h2 className="c-head">
          {"製作中"}
          <span className="s-hc" aria-live="polite">
            {sortedOrders.length}
          </span>
        </h2>
        {sortedOrders.length === 0 ? (
          <div className="c-empty">{`目前沒有。櫃檯收款後，屬於${kitchenTitle}的品項會自動出現在這裡`}</div>
        ) : (
          <div className="s-cards">
            {sortedOrders.map((order) => (
              <KitchenCard
                key={order.id}
                order={order}
                nowMs={nowMs}
                busy={completingIds.has(order.id)}
                locked={locked}
                animate={animateCards}
                onComplete={(target) => void runLocked(() => handleComplete(target))}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
