"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConnectionBanner, CustomerBar, Icon } from "@/components";
import {
  getMyOrders,
  type CustomerOrderView,
  type OrderStatus,
  type PublicBoardView,
} from "@/lib/api";
import { formatOptionLabels, formatTime } from "@/lib/format";
import { useRondoRealtime, type SnapshotForChannel } from "@/lib/ws";

/** Vibration pattern in milliseconds (vibrate, pause, ...) for the pickup alert. */
const PICKUP_VIBRATION_PATTERN: readonly number[] = [300, 120, 300, 120, 600];

/**
 * Browser storage key for the order ids whose pickup alert the customer has
 * dismissed, so a reopened page alerts only for orders not yet acknowledged.
 */
const DISMISSED_ALERTS_KEY = "rondo.dismissedPickupAlerts";
const DISMISSED_ALERTS_KEPT = 50;

function readDismissedAlerts(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(DISMISSED_ALERTS_KEY) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

function rememberDismissedAlert(orderId: string): void {
  try {
    const ids = [...readDismissedAlerts()].filter((id) => id !== orderId);
    ids.push(orderId);
    window.localStorage.setItem(DISMISSED_ALERTS_KEY, JSON.stringify(ids.slice(-DISMISSED_ALERTS_KEPT)));
  } catch {
    // Storage is unavailable (private mode or full); the alert may show again after a reload.
  }
}

type CodeKind = "pay" | "pick";

interface TrackedCode {
  readonly code: string;
  readonly kind: CodeKind;
}

interface OwnOrderView {
  readonly what: string;
  readonly step: string;
  readonly cardClass: string;
  readonly code: TrackedCode | null;
}

/** Own orders are listed ready first, then cooking, then unpaid, then voided. */
const STATUS_RANK: Readonly<Record<OrderStatus, number>> = {
  ready_pickup: 0,
  waiting_counter: 1,
  making: 1,
  waiting_payment: 2,
  voided: 3,
  completed: 4,
};

function itemsText(order: CustomerOrderView): string {
  return order.items
    .map((item) => {
      const options = formatOptionLabels(item.selectedOptions);
      const suffix = options.length > 0 ? "（" + options + "）" : "";
      return item.name + suffix + " × " + item.qty;
    })
    .join(" · ");
}

/** Chooses the single code an order shows right now, and its wording. */
function describeOwnOrder(order: CustomerOrderView): OwnOrderView {
  const pick = (cardClass: string, step: string): OwnOrderView => ({
    what: "取餐碼",
    step,
    cardClass,
    code: order.pickupCode === null ? null : { code: order.pickupCode, kind: "pick" },
  });
  switch (order.status) {
    case "waiting_payment":
      return {
        what: "付款碼",
        step: `請到櫃檯付款 $${order.total}`,
        cardClass: "unpaid",
        code: order.paymentCode === null ? null : { code: order.paymentCode, kind: "pay" },
      };
    case "making":
      return pick("making", "製作中");
    case "waiting_counter":
      return pick("almost", "快要完成囉");
    case "ready_pickup":
      return pick("ready", "請到櫃檯取餐");
    case "voided":
      return { what: "已作廢", step: "", cardClass: "", code: null };
    case "completed":
      return pick("", "已取餐");
  }
}

/** Becomes true one commit after `ready` first turns true, so content that arrived with the first data does not animate. */
function useSettledAfter(ready: boolean): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (ready) {
      setSettled(true);
    }
  }, [ready]);
  return settled;
}

/** Shows a code; when the code changes, the old one leaves upward and the new one springs in. */
function CodeMorph({ code }: { readonly code: TrackedCode }) {
  const [tracked, setTracked] = useState<TrackedCode>(code);
  const [outgoing, setOutgoing] = useState<TrackedCode | null>(null);
  if (tracked.code !== code.code || tracked.kind !== code.kind) {
    setOutgoing(tracked);
    setTracked(code);
  }
  return (
    <div className="c-order__codebox">
      {outgoing !== null ? (
        <div className={`c-code c-code--${outgoing.kind} out`} aria-hidden="true">
          {outgoing.code}
        </div>
      ) : null}
      <div
        className={`c-code c-code--${code.kind}${outgoing !== null ? " in" : ""}`}
        aria-label={`${code.kind === "pay" ? "付款碼" : "取餐碼"} ${code.code}`}
        onAnimationEnd={() => setOutgoing(null)}
      >
        {code.code}
      </div>
    </div>
  );
}

function OwnOrderCard({
  order,
  animate,
}: {
  readonly order: CustomerOrderView;
  readonly animate: boolean;
}) {
  const [enter] = useState(animate);
  const view = describeOwnOrder(order);

  if (order.status === "voided") {
    return (
      <div className={`c-order c-order--voided${enter ? " enter" : ""}`}>
        <div className="c-order__top">
          <span className="c-order__what">{view.what}</span>
        </div>
        <p className="c-order__step">{"訂單已逾時作廢，請重新點餐"}</p>
        <Link href="/order" className="c-order__voided-link">
          <Icon name="restaurant" />
          {"重新點餐"}
        </Link>
      </div>
    );
  }

  return (
    <div className={`c-order ${view.cardClass}${enter ? " enter" : ""}`}>
      <div className="c-order__top">
        <span className="c-order__what">{view.what}</span>
        <span className="c-order__step">{view.step}</span>
      </div>
      {view.code !== null ? <CodeMorph code={view.code} /> : null}
      <div className="c-order__items">{itemsText(order)}</div>
      {view.code !== null ? <div className="c-order__hint">{"建議截圖保存號碼"}</div> : null}
    </div>
  );
}

function BoardTile({
  code,
  kind,
  own,
  animate,
}: {
  readonly code: string;
  readonly kind: "ready" | "making";
  readonly own: boolean;
  readonly animate: boolean;
}) {
  const [enter] = useState(animate);
  const label = kind === "ready" ? "請取餐取餐碼" : "準備中取餐碼";
  return (
    <div
      className={`c-tile c-tile--${kind}${own ? " me" : ""}${enter ? " enter" : ""}`}
      aria-label={own ? `${label} ${code}（您的訂單）` : `${label} ${code}`}
    >
      {code}
    </div>
  );
}

export default function CallBoardPage() {
  const [board, setBoard] = useState<PublicBoardView>({ preparing: [], ready: [] });
  const [boardSeen, setBoardSeen] = useState<boolean>(false);
  const [orders, setOrders] = useState<readonly CustomerOrderView[]>([]);
  const [deviceReady, setDeviceReady] = useState<boolean>(false);
  const [doneOpen, setDoneOpen] = useState<boolean>(false);
  const [alertQueue, setAlertQueue] = useState<readonly string[]>([]);
  const [lastAlert, setLastAlert] = useState<CustomerOrderView | null>(null);

  const customerVersionRef = useRef<number>(-1);
  const initializedOrdersRef = useRef<boolean>(false);
  const prevStatusByIdRef = useRef<Map<string, OrderStatus>>(new Map());
  const alertedOrderIdsRef = useRef<Set<string>>(new Set());
  const refreshInFlightRef = useRef<boolean>(false);

  const ordersSettled = useSettledAfter(deviceReady);
  const boardSettled = useSettledAfter(boardSeen);

  const applyOrders = useCallback(
    (nextOrders: readonly CustomerOrderView[], nextVersion: number) => {
      if (nextVersion < customerVersionRef.current) {
        return;
      }
      customerVersionRef.current = nextVersion;
      setOrders(nextOrders);

      const newlyReady: string[] = [];

      if (!initializedOrdersRef.current) {
        initializedOrdersRef.current = true;
        const dismissed = readDismissedAlerts();
        const initialMap = new Map<string, OrderStatus>();
        for (const order of nextOrders) {
          initialMap.set(order.id, order.status);
          if (order.status === "ready_pickup") {
            alertedOrderIdsRef.current.add(order.id);
            if (!dismissed.has(order.id)) {
              newlyReady.push(order.id);
            }
          }
        }
        prevStatusByIdRef.current = initialMap;
        if (newlyReady.length > 0) {
          setAlertQueue((prev) => [...prev, ...newlyReady]);
        }
        return;
      }

      const nextMap = new Map<string, OrderStatus>();
      for (const order of nextOrders) {
        const prevStatus = prevStatusByIdRef.current.get(order.id);
        nextMap.set(order.id, order.status);
        if (order.status !== "ready_pickup") {
          alertedOrderIdsRef.current.delete(order.id);
          continue;
        }
        if (prevStatus !== "ready_pickup" && !alertedOrderIdsRef.current.has(order.id)) {
          alertedOrderIdsRef.current.add(order.id);
          newlyReady.push(order.id);
        }
      }
      prevStatusByIdRef.current = nextMap;

      if (newlyReady.length > 0) {
        setAlertQueue((prev) => [...prev, ...newlyReady]);
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate([...PICKUP_VIBRATION_PATTERN]);
        }
      }
    },
    [],
  );

  const refreshFromHttp = useCallback(
    async (signal?: AbortSignal) => {
      if (refreshInFlightRef.current) {
        return;
      }
      refreshInFlightRef.current = true;
      try {
        const ordersRes = await getMyOrders(signal);
        if (signal?.aborted) {
          return;
        }
        if (ordersRes.ok) {
          applyOrders(ordersRes.data.orders, ordersRes.data.version);
        }
      } finally {
        refreshInFlightRef.current = false;
        if (!signal?.aborted) {
          setDeviceReady(true);
        }
      }
    },
    [applyOrders],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refreshFromHttp(controller.signal);

    const handleVisibilityOrFocus = (): void => {
      if (document.visibilityState === "visible") {
        void refreshFromHttp();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    };
  }, [refreshFromHttp]);

  const handleCustomerSnapshot = useCallback(
    (snapshot: SnapshotForChannel<"customer">, version: number) => {
      if (version >= customerVersionRef.current) {
        setBoard(snapshot.board);
        setBoardSeen(true);
      }
      applyOrders(snapshot.orders, version);
    },
    [applyOrders],
  );

  const customerWs = useRondoRealtime({
    channel: "customer",
    enabled: deviceReady,
    onSnapshot: handleCustomerSnapshot,
    onFallbackRefresh: refreshFromHttp,
  });

  const connectionStatus = deviceReady ? customerWs.status : "connecting";

  const handleRetryConnection = useCallback(() => {
    customerWs.reconnect();
    void refreshFromHttp();
  }, [customerWs, refreshFromHttp]);

  const shownOrders = useMemo(
    () =>
      orders
        .map((order, index) => ({ order, index }))
        .filter(({ order }) => order.status !== "completed")
        .sort((a, b) => STATUS_RANK[a.order.status] - STATUS_RANK[b.order.status] || a.index - b.index)
        .map(({ order }) => order),
    [orders],
  );

  const completedOrders = useMemo(
    () => orders.filter((order) => order.status === "completed"),
    [orders],
  );

  const ownPickupCodes = useMemo(() => {
    const set = new Set<string>();
    for (const order of shownOrders) {
      if (order.pickupCode !== null && order.status !== "voided") {
        set.add(order.pickupCode);
      }
    }
    return set;
  }, [shownOrders]);

  const alertOrder = useMemo(() => {
    for (const id of alertQueue) {
      const order = orders.find(
        (candidate) =>
          candidate.id === id && candidate.status === "ready_pickup" && candidate.pickupCode !== null,
      );
      if (order) {
        return order;
      }
    }
    return null;
  }, [alertQueue, orders]);

  // Keeps the last alert's content on screen while the alert slides away.
  if (alertOrder !== null && alertOrder !== lastAlert) {
    setLastAlert(alertOrder);
  }
  const alertOpen = alertOrder !== null;
  const alertContent = alertOrder ?? lastAlert;

  useEffect(() => {
    if (!alertOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [alertOpen]);

  const dismissAlert = (): void => {
    if (alertOrder === null) {
      return;
    }
    const dismissedId = alertOrder.id;
    rememberDismissedAlert(dismissedId);
    setAlertQueue((prev) => prev.filter((id) => id !== dismissedId));
  };

  return (
    <div className="surface-customer c-page">
      <ConnectionBanner status={connectionStatus} onRetry={handleRetryConnection} />
      <CustomerBar switchHref="/order" switchLabel="點餐" switchIcon="restaurant" />

      <main className="c-col" aria-label="叫號看板">
        <h2 className="c-head" style={{ marginTop: 8 }}>
          {"我的訂單"}
        </h2>
        <div className="c-mine">
          {shownOrders.length === 0 ? (
            <div className="c-empty">{"目前沒有進行中的訂單"}</div>
          ) : (
            shownOrders.map((order) => (
              <OwnOrderCard key={order.id} order={order} animate={ordersSettled} />
            ))
          )}
        </div>

        {completedOrders.length > 0 ? (
          <>
            <button
              type="button"
              className={`c-done-row${doneOpen ? " open" : ""}`}
              aria-expanded={doneOpen}
              onClick={() => setDoneOpen((prev) => !prev)}
            >
              <span>{`已取餐（${completedOrders.length}）`}</span>
              <Icon name="expand_more" />
            </button>
            <div className={`c-done-list${doneOpen ? " open" : ""}`}>
              {completedOrders.map((order) => (
                <div key={order.id}>
                  <span>{`${order.pickupCode ?? ""} · ${itemsText(order)}`}</span>
                  <span>{formatTime(order.completedAt ?? order.createdAt)}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}

        <h2 className="c-head">{"請取餐"}</h2>
        <div className="c-tiles">
          {board.ready.length === 0 ? (
            <div className="c-empty">{"目前沒有"}</div>
          ) : (
            board.ready.map((code) => (
              <BoardTile
                key={`ready-${code}`}
                code={code}
                kind="ready"
                own={ownPickupCodes.has(code)}
                animate={boardSettled}
              />
            ))
          )}
        </div>

        <h2 className="c-head">{"準備中"}</h2>
        <div className="c-tiles">
          {board.preparing.length === 0 ? (
            <div className="c-empty">{"目前沒有"}</div>
          ) : (
            board.preparing.map((code) => (
              <BoardTile
                key={`making-${code}`}
                code={code}
                kind="making"
                own={ownPickupCodes.has(code)}
                animate={boardSettled}
              />
            ))
          )}
        </div>
        <div className="c-board-end" />
      </main>

      <div
        className={`c-alert${alertOpen ? " on" : ""}`}
        role="alertdialog"
        aria-modal="true"
        aria-label="餐點好了"
        inert={!alertOpen}
      >
        <div className="c-alert__inner">
          <div className="c-alert__t1">{"餐點好了"}</div>
          <div className="c-alert__t2">{"請到櫃檯取餐"}</div>
          <div className="c-alert__mid">
            <div className="c-alert__what">{"取餐碼"}</div>
            <div className="c-code">{alertContent?.pickupCode ?? ""}</div>
            <div className="c-alert__items">{alertContent ? itemsText(alertContent) : ""}</div>
          </div>
          <button type="button" className="c-btn" onClick={dismissAlert}>
            {"我知道了"}
          </button>
        </div>
      </div>
    </div>
  );
}
