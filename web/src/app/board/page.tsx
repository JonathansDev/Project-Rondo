"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, CodeBadge, ConnectionBanner, Modal, StatusPill } from "@/components";
import {
  getBoard,
  getMyOrders,
  type CustomerOrderView,
  type OrderStatus,
  type PublicBoardView,
} from "@/lib/api";
import { formatCurrency, formatSelectedOptions, formatTime } from "@/lib/format";
import { isAudioUnlocked, playPickupAlert, unlockAudio } from "@/lib/sound";
import { useRondoRealtime, type ConnectionStatus, type SnapshotForChannel } from "@/lib/ws";

const BOARD_PAGE_STYLES = `
.rondo-board-shell {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}

.rondo-pickup-alert-banner {
  width: 100%;
  background-color: var(--color-pickup-alert-bg);
  color: var(--color-pickup-alert-fg);
  padding: var(--space-5) var(--space-4);
  border-bottom: 2px solid var(--color-code-pickup-border);
}

@media (min-width: 768px) {
  .rondo-pickup-alert-banner {
    padding: var(--space-6) var(--space-8);
  }
}

.rondo-pickup-alert-inner {
  width: 100%;
  max-width: var(--width-public-max);
  margin-inline: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.rondo-pickup-alert-headline {
  font-size: var(--text-headline-4);
  font-weight: var(--weight-bold);
  color: var(--color-pickup-alert-fg);
}

.rondo-pickup-alert-sub {
  font-size: var(--text-body-3);
  color: var(--color-pickup-alert-muted);
}

.rondo-pickup-alert-items {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background-color: rgb(0 0 0 / 18%);
  color: var(--color-pickup-alert-fg);
}

.rondo-board-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-block: var(--space-4);
  border-bottom: 1px solid var(--border-secondary);
}

.rondo-board-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.rondo-nav-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--target-min);
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-full);
  border: 1px solid var(--button-tertiary-border);
  background-color: var(--button-tertiary-bg);
  color: var(--button-tertiary-fg);
  font-size: var(--text-label);
  font-weight: var(--weight-medium);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--duration-hover) ease-in-out;
}

.rondo-nav-pill:hover {
  background-color: var(--button-tertiary-hover);
}

.rondo-my-orders-section {
  padding-block: var(--space-5) var(--space-3);
}

.rondo-my-orders-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-4);
}

@media (min-width: 768px) {
  .rondo-my-orders-grid--multi {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.rondo-own-order-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.rondo-own-order-items {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border-tertiary);
}

.rondo-own-order-item-meta {
  font-size: var(--text-caption);
  color: var(--text-secondary);
}

.rondo-board-main {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  padding-block: var(--space-5) var(--space-8);
}

.rondo-board-main--fullscreen {
  padding-block: var(--space-5) var(--space-6);
}

.rondo-board-columns {
  flex: 1 1 auto;
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-5);
}

@media (min-width: 768px) {
  .rondo-board-columns {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-6);
  }
}

.rondo-tray-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-5);
  border-radius: var(--radius-lg);
  background-color: var(--bg-secondary);
  border: 1px solid var(--border-secondary);
}

.rondo-tray-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--border-tertiary);
}

.rondo-tray-count {
  font-size: var(--text-label);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
  color: var(--text-tertiary);
}

.rondo-ice-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  grid-auto-flow: row;
  gap: var(--space-3);
  align-content: start;
}

.rondo-ice-grid--fullscreen {
  grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
  gap: var(--space-4);
}

.rondo-ice-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-height: 76px;
  padding: var(--space-3) var(--space-2);
  border-radius: var(--radius-md);
  border: 1.5px solid var(--color-code-pickup-border);
  background-color: var(--color-code-pickup-bg);
  color: var(--color-code-pickup);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: var(--weight-bold);
  font-size: var(--text-headline-4);
  line-height: 1.1;
  text-align: center;
}

.rondo-ice-grid--fullscreen .rondo-ice-cell {
  min-height: 92px;
  font-size: var(--text-headline-3);
}

.rondo-ice-cell--ready {
  border-color: var(--color-code-pickup-solid-bg);
}

.rondo-ice-cell--own {
  background-color: var(--color-board-own-bg);
  color: var(--color-board-own-fg);
  border-color: var(--color-board-own-ring);
  box-shadow: 0 0 0 3px var(--color-board-own-ring);
}

.rondo-ice-cell-own-tag {
  font-family: var(--font-sans);
  font-size: var(--text-small);
  font-weight: var(--weight-bold);
  line-height: 1;
}

.rondo-tray-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 140px;
  color: var(--text-tertiary);
  font-size: var(--text-body-3);
}
`;

function combineStatuses(a: ConnectionStatus, b: ConnectionStatus): ConnectionStatus {
  if (a === "disconnected" || b === "disconnected") {
    return "disconnected";
  }
  if (a === "reconnecting" || b === "reconnecting") {
    return "reconnecting";
  }
  if (a === "connected" && b === "connected") {
    return "connected";
  }
  return "connecting";
}

function isPickupAlertStatus(status: OrderStatus): boolean {
  return status === "waiting_counter" || status === "ready_pickup";
}

function renderOrderItemsList(order: CustomerOrderView, invertForAlert = false) {
  return (
    <div className={invertForAlert ? "rondo-pickup-alert-items" : "rondo-own-order-items"}>
      {order.items.map((item, idx) => {
        const optionText = formatSelectedOptions(item.selectedOptions);
        return (
          <div key={`${order.id}-${item.menuItemId}-${idx}`} className="stack-xs">
            <div className="row-between">
              <span className="text-body-3" style={{ fontWeight: "var(--weight-medium)" }}>
                {item.name} × {item.qty}
              </span>
              <span className="text-body-3 tabular-nums">{formatCurrency(item.subtotal)}</span>
            </div>
            {optionText.length > 0 ? (
              <div
                className={invertForAlert ? "text-caption" : "rondo-own-order-item-meta"}
                style={invertForAlert ? { color: "var(--color-pickup-alert-muted)" } : undefined}
              >
                {optionText}
              </div>
            ) : null}
            {item.note.length > 0 ? (
              <div
                className={invertForAlert ? "text-caption" : "rondo-callout-note"}
                style={invertForAlert ? { color: "var(--color-pickup-alert-fg)" } : undefined}
              >
                {`品項備註：${item.note}`}
              </div>
            ) : null}
          </div>
        );
      })}
      {order.note.length > 0 ? (
        <div
          className={invertForAlert ? "text-caption" : "rondo-callout-note"}
          style={invertForAlert ? { color: "var(--color-pickup-alert-fg)" } : undefined}
        >
          {`訂單備註：${order.note}`}
        </div>
      ) : null}
    </div>
  );
}

export default function CallBoardPage() {
  const [board, setBoard] = useState<PublicBoardView>({ preparing: [], ready: [] });
  const [orders, setOrders] = useState<readonly CustomerOrderView[]>([]);
  const [boardVersion, setBoardVersion] = useState<number>(-1);
  const [customerVersion, setCustomerVersion] = useState<number>(-1);
  const [audioReady, setAudioReady] = useState<boolean>(false);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);

  const boardVersionRef = useRef<number>(-1);
  const customerVersionRef = useRef<number>(-1);
  const initializedOrdersRef = useRef<boolean>(false);
  const prevStatusByIdRef = useRef<Map<string, OrderStatus>>(new Map());
  const alertedOrderIdsRef = useRef<Set<string>>(new Set());
  const refreshInFlightRef = useRef<boolean>(false);

  const applyBoard = useCallback((nextBoard: PublicBoardView, nextVersion: number) => {
    if (nextVersion >= boardVersionRef.current) {
      boardVersionRef.current = nextVersion;
      setBoardVersion(nextVersion);
      setBoard(nextBoard);
    }
  }, []);

  const applyOrders = useCallback(
    (nextOrders: readonly CustomerOrderView[], nextVersion: number) => {
      if (nextVersion < customerVersionRef.current) {
        return;
      }
      customerVersionRef.current = nextVersion;
      setCustomerVersion(nextVersion);
      setOrders(nextOrders);

      if (!initializedOrdersRef.current) {
        initializedOrdersRef.current = true;
        const initialMap = new Map<string, OrderStatus>();
        for (const order of nextOrders) {
          initialMap.set(order.id, order.status);
          if (isPickupAlertStatus(order.status)) {
            alertedOrderIdsRef.current.add(order.id);
          }
        }
        prevStatusByIdRef.current = initialMap;
        return;
      }

      let shouldRing = false;
      const nextMap = new Map<string, OrderStatus>();
      for (const order of nextOrders) {
        const prevStatus = prevStatusByIdRef.current.get(order.id);
        nextMap.set(order.id, order.status);
        if (
          isPickupAlertStatus(order.status) &&
          (prevStatus === undefined || !isPickupAlertStatus(prevStatus)) &&
          !alertedOrderIdsRef.current.has(order.id)
        ) {
          alertedOrderIdsRef.current.add(order.id);
          shouldRing = true;
        }
      }
      prevStatusByIdRef.current = nextMap;

      if (shouldRing) {
        playPickupAlert();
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
        const [boardRes, ordersRes] = await Promise.all([
          getBoard(signal),
          getMyOrders(signal),
        ]);
        if (signal?.aborted) {
          return;
        }
        if (boardRes.ok) {
          applyBoard(
            { preparing: boardRes.data.preparing, ready: boardRes.data.ready },
            boardRes.data.version,
          );
        }
        if (ordersRes.ok) {
          applyOrders(ordersRes.data.orders, ordersRes.data.version);
        }
      } finally {
        refreshInFlightRef.current = false;
      }
    },
    [applyBoard, applyOrders],
  );

  useEffect(() => {
    setAudioReady(isAudioUnlocked());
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

  const handleBoardSnapshot = useCallback(
    (snapshot: SnapshotForChannel<"board">, version: number) => {
      applyBoard(snapshot.board, version);
    },
    [applyBoard],
  );

  const handleCustomerSnapshot = useCallback(
    (snapshot: SnapshotForChannel<"customer">, version: number) => {
      applyBoard(snapshot.board, version);
      applyOrders(snapshot.orders, version);
    },
    [applyBoard, applyOrders],
  );

  const boardWs = useRondoRealtime({
    channel: "board",
    initialVersion: boardVersion,
    onSnapshot: handleBoardSnapshot,
    onFallbackRefresh: refreshFromHttp,
  });

  const customerWs = useRondoRealtime({
    channel: "customer",
    initialVersion: customerVersion,
    onSnapshot: handleCustomerSnapshot,
    onFallbackRefresh: refreshFromHttp,
  });

  const connectionStatus = combineStatuses(boardWs.status, customerWs.status);

  const handleRetryConnection = useCallback(() => {
    boardWs.reconnect();
    customerWs.reconnect();
    void refreshFromHttp();
  }, [boardWs, customerWs, refreshFromHttp]);

  const handleUnlockAudio = async (): Promise<void> => {
    const unlocked = await unlockAudio();
    setAudioReady(unlocked || isAudioUnlocked());
  };

  const activeOrders = useMemo(
    () => orders.filter((order) => order.status !== "completed"),
    [orders],
  );

  const completedOrders = useMemo(
    () => orders.filter((order) => order.status === "completed"),
    [orders],
  );

  const pickupAlertOrders = useMemo(
    () => activeOrders.filter((order) => isPickupAlertStatus(order.status)),
    [activeOrders],
  );

  const regularActiveOrders = useMemo(
    () => activeOrders.filter((order) => !isPickupAlertStatus(order.status)),
    [activeOrders],
  );

  const ownPickupCodes = useMemo(() => {
    const set = new Set<string>();
    for (const order of activeOrders) {
      if (order.pickupCode !== null) {
        set.add(order.pickupCode);
      }
    }
    return set;
  }, [activeOrders]);

  const hasActiveOrders = activeOrders.length > 0;

  return (
    <div className="surface-public rondo-board-shell">
      <style>{BOARD_PAGE_STYLES}</style>
      <ConnectionBanner status={connectionStatus} onRetry={handleRetryConnection} />

      {pickupAlertOrders.map((order) => (
        <section
          key={order.id}
          className="rondo-pickup-alert-banner"
          role="alert"
          aria-live="assertive"
        >
          <div className="rondo-pickup-alert-inner">
            <div className="row-between" style={{ flexWrap: "wrap" }}>
              <div className="stack-xs">
                <span className="rondo-pickup-alert-headline">
                  {"您的訂單即將完成，請前往現場取餐"}
                </span>
                <span className="rondo-pickup-alert-sub">
                  {`狀態：${order.status === "ready_pickup" ? "待取餐" : "待櫃檯確認"} • 總金額 ${formatCurrency(order.total)}`}
                </span>
              </div>
              {order.pickupCode ? (
                <div className="stack-xs" style={{ alignItems: "flex-start" }}>
                  <CodeBadge kind="pickup" code={order.pickupCode} size="hero" showLabel />
                  <span className="rondo-pickup-alert-sub">{"建議截圖保存號碼"}</span>
                </div>
              ) : null}
            </div>
            {renderOrderItemsList(order, true)}
          </div>
        </section>
      ))}

      <div className="container-public">
        <header className="rondo-board-topbar">
          <div className="row-wrap">
            <h1 className="text-headline-4">{"叫號看板"}</h1>
            {hasActiveOrders && !audioReady ? (
              <Button variant="secondary" size="sm" onClick={() => void handleUnlockAudio()}>
                {"開啟取餐提示音"}
              </Button>
            ) : null}
          </div>
          <nav className="rondo-board-nav" aria-label="頁面導覽">
            <Link href="/order" className="rondo-nav-pill">
              {hasActiveOrders ? "繼續點餐" : "開始點餐"}
            </Link>
            <Link href="/" className="rondo-nav-pill">
              {"首頁"}
            </Link>
            {completedOrders.length > 0 ? (
              <button
                type="button"
                className="rondo-nav-pill"
                onClick={() => setHistoryOpen(true)}
              >
                {`已完成 (${completedOrders.length})`}
              </button>
            ) : null}
          </nav>
        </header>
      </div>

      {regularActiveOrders.length > 0 ? (
        <section
          className="container-public rondo-my-orders-section"
          aria-label="我的進行中訂單"
        >
          <div className="stack-sm">
            <h2 className="text-headline-6">{"我的訂單"}</h2>
            <div
              className={`rondo-my-orders-grid${
                regularActiveOrders.length > 1 ? " rondo-my-orders-grid--multi" : ""
              }`}
            >
              {regularActiveOrders.map((order) => (
                <Card key={order.id} padding="md" variant="elevated" className="rondo-own-order-card">
                  <div className="row-between" style={{ flexWrap: "wrap" }}>
                    <StatusPill status={order.status} />
                    <span className="text-caption text-tertiary tabular-nums">
                      {formatTime(order.createdAt)} • {formatCurrency(order.total)}
                    </span>
                  </div>

                  {order.status === "waiting_payment" && order.paymentCode !== null ? (
                    <div className="stack-sm" style={{ alignItems: "flex-start" }}>
                      <CodeBadge kind="payment" code={order.paymentCode} size="hero" showLabel />
                      <p className="text-body-2" style={{ fontWeight: "var(--weight-semibold)" }}>
                        {"請至櫃檯付款"}
                      </p>
                      <p className="text-caption text-tertiary">{"建議截圖保存號碼"}</p>
                    </div>
                  ) : null}

                  {order.status === "making" && order.pickupCode !== null ? (
                    <div className="stack-sm" style={{ alignItems: "flex-start" }}>
                      <CodeBadge kind="pickup" code={order.pickupCode} size="hero" showLabel />
                      <p className="text-body-2" style={{ fontWeight: "var(--weight-semibold)" }}>
                        {"正在準備中"}
                      </p>
                      <p className="text-caption text-tertiary">{"建議截圖保存號碼"}</p>
                    </div>
                  ) : null}

                  {renderOrderItemsList(order)}
                </Card>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <main
        className={`container-public rondo-board-main${
          hasActiveOrders ? "" : " rondo-board-main--fullscreen"
        }`}
        aria-label="現場叫號看板"
      >
        <div className="rondo-board-columns">
          <section className="rondo-tray-panel" aria-labelledby="tray-preparing-heading">
            <div className="rondo-tray-header">
              <h2 id="tray-preparing-heading" className="text-headline-5">
                {"準備中"}
              </h2>
              <span className="rondo-tray-count">{`${board.preparing.length} 筆`}</span>
            </div>

            {board.preparing.length === 0 ? (
              <div className="rondo-tray-empty">{"目前無準備中號碼"}</div>
            ) : (
              <div
                className={`rondo-ice-grid${
                  hasActiveOrders ? "" : " rondo-ice-grid--fullscreen"
                }`}
              >
                {board.preparing.map((code) => {
                  const isOwn = ownPickupCodes.has(code);
                  return (
                    <div
                      key={`prep-${code}`}
                      className={`rondo-ice-cell${isOwn ? " rondo-ice-cell--own" : ""}`}
                      aria-label={isOwn ? `準備中取餐碼 ${code}（您的訂單）` : `準備中取餐碼 ${code}`}
                    >
                      <span>{code}</span>
                      {isOwn ? <span className="rondo-ice-cell-own-tag">{"您的號碼"}</span> : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rondo-tray-panel" aria-labelledby="tray-ready-heading">
            <div className="rondo-tray-header">
              <h2 id="tray-ready-heading" className="text-headline-5">
                {"請取餐"}
              </h2>
              <span className="rondo-tray-count">{`${board.ready.length} 筆`}</span>
            </div>

            {board.ready.length === 0 ? (
              <div className="rondo-tray-empty">{"目前無待取餐號碼"}</div>
            ) : (
              <div
                className={`rondo-ice-grid${
                  hasActiveOrders ? "" : " rondo-ice-grid--fullscreen"
                }`}
              >
                {board.ready.map((code) => {
                  const isOwn = ownPickupCodes.has(code);
                  return (
                    <div
                      key={`ready-${code}`}
                      className={`rondo-ice-cell rondo-ice-cell--ready${
                        isOwn ? " rondo-ice-cell--own" : ""
                      }`}
                      aria-label={isOwn ? `請取餐取餐碼 ${code}（您的訂單）` : `請取餐取餐碼 ${code}`}
                    >
                      <span>{code}</span>
                      {isOwn ? <span className="rondo-ice-cell-own-tag">{"您的號碼"}</span> : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>

      <Modal
        open={historyOpen}
        title="今日已完成訂單"
        onClose={() => setHistoryOpen(false)}
      >
        <div className="stack-md">
          {completedOrders.map((order) => (
            <Card key={order.id} padding="sm" className="stack-sm">
              <div className="row-between">
                {order.pickupCode ? (
                  <CodeBadge kind="pickup" code={order.pickupCode} size="sm" showLabel />
                ) : (
                  <StatusPill status={order.status} />
                )}
                <span className="text-caption text-tertiary tabular-nums">
                  {formatTime(order.completedAt ?? order.createdAt)} • {formatCurrency(order.total)}
                </span>
              </div>
              {renderOrderItemsList(order)}
            </Card>
          ))}
        </div>
      </Modal>
    </div>
  );
}
