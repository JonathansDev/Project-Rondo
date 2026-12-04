"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Card,
  CodeBadge,
  ConnectionBanner,
  StatusPill,
  useToast,
} from "@/components";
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
import styles from "./kitchen.module.css";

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

export default function KitchenPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [kitchen, setKitchen] = useState<Kitchen>("A");
  const [orders, setOrders] = useState<readonly KitchenOrderView[]>([]);
  const [initialVersion, setInitialVersion] = useState<number>(-1);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [completingIds, setCompletingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [loggingOut, setLoggingOut] = useState(false);

  const actionIdsRef = useRef<Map<string, string>>(new Map());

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
        void fetchKitchenOrders();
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

  if (loading || !authorized) {
    return (
      <div className="surface-tool">
        <div className={styles.loadingCenter} role="status" aria-live="polite">
          {"載入廚房清單中..."}
        </div>
      </div>
    );
  }

  const kitchenTitle = kitchen === "A" ? "廚房 A" : "廚房 B";

  return (
    <div className={`surface-tool ${styles.page}`}>
      <ConnectionBanner status={realtime.status} onRetry={realtime.reconnect} />

      <header className={styles.header}>
        <div className={`container-tool ${styles.headerInner}`}>
          <div className={styles.headerTitleGroup}>
            <h1 className="text-headline-4">{kitchenTitle}</h1>
            <StatusPill
              tone={sortedOrders.length > 0 ? "info" : "neutral"}
              label={`待製作 ${sortedOrders.length} 單`}
              aria-live="polite"
            />
          </div>

          <Button
            variant="secondary"
            size="touch"
            loading={loggingOut}
            onClick={() => void handleLogout()}
          >
            {"登出"}
          </Button>
        </div>
      </header>

      <main className={`container-tool ${styles.main} stack-md`}>
        <section className={styles.summaryBar} aria-label="待做品項總量彙總">
          <span className={styles.summaryLabel}>{"待做總計："}</span>
          {pendingSummary.length === 0 ? (
            <span className={styles.summaryEmpty}>{"目前沒有待製作的品項"}</span>
          ) : (
            <div className={styles.summaryChips}>
              {pendingSummary.map((entry) => (
                <span key={entry.name} className={styles.summaryChip}>
                  <span>{entry.name}</span>
                  <span className={styles.summaryQty}>{`×${entry.qty}`}</span>
                </span>
              ))}
            </div>
          )}
        </section>

        {sortedOrders.length === 0 ? (
          <Card padding="lg" variant="subtle">
            <div className={styles.emptyState}>
              <p className={styles.emptyTitle}>{"目前沒有待製作訂單"}</p>
              <p className={styles.emptyHint}>{`櫃檯收款後，屬於${kitchenTitle}的品項會自動出現在這裡`}</p>
            </div>
          </Card>
        ) : (
          <div className={styles.ticketGrid}>
            {sortedOrders.map((order) => {
              const urgency = getWaitingUrgency(order.paidAt, nowMs);
              const elapsedText = formatElapsedMinutes(order.paidAt, nowMs);
              const pillTone =
                urgency === "urgent" ? "danger" : urgency === "warning" ? "warning" : "neutral";
              const cardUrgencyClass =
                urgency === "urgent"
                  ? styles.ticketUrgent
                  : urgency === "warning"
                    ? styles.ticketWarning
                    : "";
              const isCompleting = completingIds.has(order.id);

              return (
                <Card
                  key={order.id}
                  as="article"
                  padding="md"
                  variant="elevated"
                  className={`${styles.ticketCard}${cardUrgencyClass ? ` ${cardUrgencyClass}` : ""}`}
                >
                  <div className="stack-md">
                    <div className={styles.ticketTop}>
                      <CodeBadge kind="pickup" code={order.pickupCode} size="lg" showLabel />
                      <div className={styles.ticketMeta}>
                        <StatusPill tone={pillTone} label={elapsedText} />
                        <span className={styles.paidAtText}>
                          {`付款時間 ${formatTime(order.paidAt)}`}
                        </span>
                      </div>
                    </div>

                    {order.note.trim().length > 0 ? (
                      <div className="rondo-callout-note">{`整單備註：${order.note}`}</div>
                    ) : null}

                    <ul className={styles.itemList}>
                      {order.items.map((item, idx) => {
                        const optionLines = formatKitchenSelectedOptions(item);
                        const hasItemNote = item.note.trim().length > 0;
                        return (
                          <li
                            key={`${order.id}-${item.menuItemId}-${idx}`}
                            className={styles.itemRow}
                          >
                            <div className={styles.itemHeader}>
                              <span className={styles.itemName}>{item.name}</span>
                              <span className={styles.itemQty}>× {item.qty}</span>
                            </div>

                            {optionLines.length > 0 || hasItemNote ? (
                              <div className={styles.calloutStack}>
                                {optionLines.map((line, optIdx) => (
                                  <div
                                    key={`${order.id}-${idx}-opt-${optIdx}`}
                                    className="rondo-callout-modifier"
                                  >
                                    {line}
                                  </div>
                                ))}
                                {hasItemNote ? (
                                  <div className="rondo-callout-note">
                                    {`品項備註：${item.note}`}
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  </div>

                  <Button
                    variant="primary"
                    size="glove-lg"
                    fullWidth
                    loading={isCompleting}
                    onClick={() => void handleComplete(order)}
                  >
                    {"完成"}
                  </Button>
                </Card>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
