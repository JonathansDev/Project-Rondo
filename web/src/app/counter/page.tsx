"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  Card,
  CodeBadge,
  ConnectionBanner,
  Modal,
  StatusPill,
  useToast,
} from "@/components";
import {
  completeOrder,
  confirmOrder,
  createActionId,
  getCounterMenu,
  getCounterOrders,
  getMutationFeedback,
  getSession,
  logout,
  payOrder,
  searchCounterOrders,
  undoOrder,
  type CounterMenuItem,
  type CounterOrderView,
  type CounterOrdersView,
  type Kitchen,
} from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import { useRondoRealtime } from "@/lib/ws";
import { CounterSetup } from "./CounterSetup";
import { MenuManager } from "./MenuManager";
import { OrderCard } from "./OrderCard";
import { SettingsModal } from "./SettingsModal";
import "./counter.css";

type CounterTab = "orders" | "menu";

type AuthState =
  | { readonly phase: "loading" }
  | { readonly phase: "error"; readonly message: string }
  | { readonly phase: "needs_setup" }
  | { readonly phase: "ready" };

interface SearchState {
  readonly query: string;
  readonly loading: boolean;
  readonly submitted: boolean;
  readonly kind: "payment_code" | "pickup_code" | "invalid" | null;
  readonly matches: readonly CounterOrderView[];
  readonly error: string | null;
}

const EMPTY_ORDERS: CounterOrdersView = {
  waitingPayment: [],
  making: [],
  waitingCounter: [],
  readyPickup: [],
  completed: [],
};

const INITIAL_SEARCH: SearchState = {
  query: "",
  loading: false,
  submitted: false,
  kind: null,
  matches: [],
  error: null,
};

function sanitizeDigits(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 4);
}

/**
 * Main Counter dashboard (/counter).
 * Handles mandatory first-login setup, live order queues, single numeric search (Rule 9),
 * menu & category management, passcode settings, and undo flows.
 */
export default function CounterPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const [auth, setAuth] = useState<AuthState>({ phase: "loading" });
  const [activeTab, setActiveTab] = useState<CounterTab>("orders");
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [orders, setOrders] = useState<CounterOrdersView>(EMPTY_ORDERS);
  const [menuItems, setMenuItems] = useState<readonly CounterMenuItem[]>([]);
  const [categoriesEnabled, setCategoriesEnabled] = useState(false);
  const [categories, setCategories] = useState<readonly string[]>([]);
  const [dataVersion, setDataVersion] = useState(-1);
  const [wsReconnectCycle, setWsReconnectCycle] = useState(false);

  const [makingExpanded, setMakingExpanded] = useState(true);
  const [completedExpanded, setCompletedExpanded] = useState(false);

  const [search, setSearch] = useState<SearchState>(INITIAL_SEARCH);
  const searchSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  const [busyOrderIds, setBusyOrderIds] = useState<ReadonlySet<string>>(new Set());
  const [undoTarget, setUndoTarget] = useState<CounterOrderView | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [now, setNow] = useState<number>(() => Date.now());

  const pendingActionIdsRef = useRef<Map<string, string>>(new Map());

  const redirectToStaff = useCallback(() => {
    router.replace("/staff");
  }, [router]);

  const getStableActionId = useCallback((key: string): string => {
    const existing = pendingActionIdsRef.current.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = createActionId();
    pendingActionIdsRef.current.set(key, created);
    return created;
  }, []);

  const clearStableActionId = useCallback((key: string): void => {
    pendingActionIdsRef.current.delete(key);
  }, []);

  const setOrderBusy = useCallback((orderId: string, busy: boolean) => {
    setBusyOrderIds((prev) => {
      const next = new Set(prev);
      if (busy) {
        next.add(orderId);
      } else {
        next.delete(orderId);
      }
      return next;
    });
  }, []);

  const loadCounterData = useCallback(async () => {
    const [ordersRes, menuRes] = await Promise.all([getCounterOrders(), getCounterMenu()]);

    if (!ordersRes.ok) {
      if (ordersRes.error.status === 401) {
        redirectToStaff();
        return;
      }
      showToast({ message: ordersRes.error.message, tone: "danger" });
    } else {
      setOrders({
        waitingPayment: ordersRes.data.waitingPayment,
        making: ordersRes.data.making,
        waitingCounter: ordersRes.data.waitingCounter,
        readyPickup: ordersRes.data.readyPickup,
        completed: ordersRes.data.completed,
      });
      setDataVersion((prev) => Math.max(prev, ordersRes.data.version));
    }

    if (!menuRes.ok) {
      if (menuRes.error.status === 401) {
        redirectToStaff();
        return;
      }
      showToast({ message: menuRes.error.message, tone: "danger" });
    } else {
      setMenuItems(menuRes.data.items);
      setCategoriesEnabled(menuRes.data.categoriesEnabled);
      setCategories(menuRes.data.categories);
      setDataVersion((prev) => Math.max(prev, menuRes.data.version));
    }
  }, [redirectToStaff, showToast]);

  const refreshMenuOnly = useCallback(async () => {
    const menuRes = await getCounterMenu();
    if (!menuRes.ok) {
      if (menuRes.error.status === 401) {
        redirectToStaff();
        return;
      }
      showToast({ message: menuRes.error.message, tone: "danger" });
      return;
    }
    setMenuItems(menuRes.data.items);
    setCategoriesEnabled(menuRes.data.categoriesEnabled);
    setCategories(menuRes.data.categories);
    setDataVersion((prev) => Math.max(prev, menuRes.data.version));
  }, [redirectToStaff, showToast]);

  const checkSession = useCallback(async () => {
    setAuth({ phase: "loading" });
    const res = await getSession();
    if (!res.ok) {
      setAuth({ phase: "error", message: res.error.message });
      return;
    }
    if (res.data.role !== "counter") {
      redirectToStaff();
      return;
    }
    if (res.data.needsSetup) {
      setAuth({ phase: "needs_setup" });
      return;
    }
    setAuth({ phase: "ready" });
    await loadCounterData();
  }, [loadCounterData, redirectToStaff]);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (auth.phase !== "ready") {
      return;
    }
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [auth.phase]);

  const executeSearch = useCallback(
    async (digits: string) => {
      searchAbortRef.current?.abort();

      if (digits.length !== 3 && digits.length !== 4) {
        setSearch((prev) => ({
          ...prev,
          loading: false,
          kind: digits.length > 0 ? "invalid" : null,
          matches: [],
          error: null,
        }));
        return;
      }

      const controller = new AbortController();
      searchAbortRef.current = controller;
      const seq = searchSeqRef.current + 1;
      searchSeqRef.current = seq;

      setSearch((prev) => ({
        ...prev,
        query: digits,
        loading: true,
        submitted: true,
        error: null,
      }));

      const res = await searchCounterOrders(digits, controller.signal);
      if (controller.signal.aborted || seq !== searchSeqRef.current) {
        return;
      }

      if (!res.ok) {
        if (res.error.status === 401) {
          redirectToStaff();
          return;
        }
        setSearch((prev) => ({
          ...prev,
          loading: false,
          error: res.error.message,
        }));
        return;
      }

      setSearch({
        query: digits,
        loading: false,
        submitted: true,
        kind: res.data.kind,
        matches: res.data.matches,
        error: null,
      });
    },
    [redirectToStaff],
  );

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
    };
  }, []);

  const searchQueryRef = useRef(search.query);
  searchQueryRef.current = search.query;

  const savingCounterPasscodeRef = useRef(false);

  const handleSessionInvalidated = useCallback(() => {
    if (savingCounterPasscodeRef.current) {
      return;
    }
    void (async () => {
      const check = await getSession();
      if (check.ok && check.data.role === "counter" && !check.data.needsSetup) {
        setWsReconnectCycle(true);
        return;
      }
      showToast({ message: "通行碼已變更或登入已失效，請重新登入", tone: "warning" });
      redirectToStaff();
    })();
  }, [redirectToStaff, showToast]);

  useEffect(() => {
    if (!wsReconnectCycle) {
      return;
    }
    const timer = window.setTimeout(() => {
      setWsReconnectCycle(false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [wsReconnectCycle]);

  const realtime = useRondoRealtime({
    channel: "counter",
    enabled: auth.phase === "ready" && !wsReconnectCycle,
    initialVersion: dataVersion,
    onSnapshot: (snapshot, version) => {
      setOrders(snapshot.orders);
      setMenuItems(snapshot.menu);
      setCategoriesEnabled(snapshot.categoriesEnabled);
      setCategories(snapshot.categories);
      setDataVersion(version);
      setNow(Date.now());
      const activeQuery = searchQueryRef.current;
      if (activeQuery.length === 3 || activeQuery.length === 4) {
        void executeSearch(activeQuery);
      }
    },
    onSessionInvalidated: handleSessionInvalidated,
    onFallbackRefresh: loadCounterData,
  });

  const refreshActiveSearchIfAny = useCallback(() => {
    const activeQuery = searchQueryRef.current;
    if (activeQuery.length === 3 || activeQuery.length === 4) {
      void executeSearch(activeQuery);
    }
  }, [executeSearch]);

  const handlePayOrder = useCallback(
    async (order: CounterOrderView) => {
      if (busyOrderIds.has(order.id)) {
        return;
      }
      const actionKey = `pay:${order.id}`;
      const actionId = getStableActionId(actionKey);
      setOrderBusy(order.id, true);

      const res = await payOrder(order.id, actionId);
      setOrderBusy(order.id, false);

      if (!res.ok) {
        if (res.error.status === 401) {
          redirectToStaff();
          return;
        }
        if (res.error.code !== "NETWORK_ERROR") {
          clearStableActionId(actionKey);
        }
        showToast({ message: res.error.message, tone: "danger" });
        return;
      }

      clearStableActionId(actionKey);
      const pickupNote =
        res.data.order.pickupCode !== null
          ? `已收款，取餐碼 ${res.data.order.pickupCode}`
          : "已收款";
      showToast({
        message: getMutationFeedback(res.data, pickupNote),
        tone: "success",
      });
      await loadCounterData();
      refreshActiveSearchIfAny();
    },
    [
      busyOrderIds,
      clearStableActionId,
      getStableActionId,
      loadCounterData,
      redirectToStaff,
      refreshActiveSearchIfAny,
      setOrderBusy,
      showToast,
    ],
  );

  const handleConfirmOrder = useCallback(
    async (order: CounterOrderView) => {
      if (busyOrderIds.has(order.id)) {
        return;
      }
      const actionKey = `confirm:${order.id}`;
      const actionId = getStableActionId(actionKey);
      setOrderBusy(order.id, true);

      const res = await confirmOrder(order.id, actionId);
      setOrderBusy(order.id, false);

      if (!res.ok) {
        if (res.error.status === 401) {
          redirectToStaff();
          return;
        }
        if (res.error.code !== "NETWORK_ERROR") {
          clearStableActionId(actionKey);
        }
        showToast({ message: res.error.message, tone: "danger" });
        return;
      }

      clearStableActionId(actionKey);
      showToast({
        message: getMutationFeedback(
          res.data,
          `已確認取餐碼 ${res.data.order.pickupCode ?? ""}，移至待取餐`,
        ),
        tone: "success",
      });
      await loadCounterData();
      refreshActiveSearchIfAny();
    },
    [
      busyOrderIds,
      clearStableActionId,
      getStableActionId,
      loadCounterData,
      redirectToStaff,
      refreshActiveSearchIfAny,
      setOrderBusy,
      showToast,
    ],
  );

  const handleCompleteOrder = useCallback(
    async (order: CounterOrderView) => {
      if (busyOrderIds.has(order.id)) {
        return;
      }
      const actionKey = `complete:${order.id}`;
      const actionId = getStableActionId(actionKey);
      setOrderBusy(order.id, true);

      const res = await completeOrder(order.id, actionId);
      setOrderBusy(order.id, false);

      if (!res.ok) {
        if (res.error.status === 401) {
          redirectToStaff();
          return;
        }
        if (res.error.code !== "NETWORK_ERROR") {
          clearStableActionId(actionKey);
        }
        showToast({ message: res.error.message, tone: "danger" });
        return;
      }

      clearStableActionId(actionKey);
      showToast({
        message: getMutationFeedback(
          res.data,
          `已結束取餐碼 ${res.data.order.pickupCode ?? ""} 的訂單`,
        ),
        tone: "success",
      });
      await loadCounterData();
      refreshActiveSearchIfAny();
    },
    [
      busyOrderIds,
      clearStableActionId,
      getStableActionId,
      loadCounterData,
      redirectToStaff,
      refreshActiveSearchIfAny,
      setOrderBusy,
      showToast,
    ],
  );

  const handleExecuteUndo = useCallback(
    async (order: CounterOrderView, targetKitchen?: Kitchen) => {
      if (undoBusy) {
        return;
      }
      const actionKey = `undo:${order.id}:${order.status}:${targetKitchen ?? "auto"}`;
      const actionId = getStableActionId(actionKey);
      setUndoBusy(true);
      setOrderBusy(order.id, true);

      const res = await undoOrder(order.id, {
        ...(targetKitchen !== undefined ? { targetKitchen } : {}),
        actionId,
      });

      setUndoBusy(false);
      setOrderBusy(order.id, false);

      if (!res.ok) {
        if (res.error.status === 401) {
          redirectToStaff();
          return;
        }
        if (res.error.code !== "NETWORK_ERROR") {
          clearStableActionId(actionKey);
        }
        showToast({ message: res.error.message, tone: "danger" });
        return;
      }

      clearStableActionId(actionKey);
      setUndoTarget(null);

      let defaultMsg = "已復原訂單狀態";
      if (res.data.order.status === "waiting_payment") {
        defaultMsg =
          res.data.order.paymentCode !== null
            ? `已復原回待付款（付款碼 ${res.data.order.paymentCode}，原取餐碼已作廢）`
            : "已復原回待付款（原取餐碼已作廢）";
      } else if (targetKitchen !== undefined) {
        defaultMsg = `已復原廚房 ${targetKitchen} 完成狀態`;
      } else if (res.data.order.status === "waiting_counter") {
        defaultMsg = "已復原回待櫃檯確認";
      } else if (res.data.order.status === "ready_pickup") {
        defaultMsg = "已復原回待取餐";
      } else if (res.data.order.status === "making") {
        defaultMsg = "已復原回製作中";
      }

      showToast({
        message: getMutationFeedback(res.data, defaultMsg),
        tone: "success",
      });
      await loadCounterData();
      refreshActiveSearchIfAny();
    },
    [
      clearStableActionId,
      getStableActionId,
      loadCounterData,
      redirectToStaff,
      refreshActiveSearchIfAny,
      setOrderBusy,
      showToast,
      undoBusy,
    ],
  );

  const handleLogout = async (): Promise<void> => {
    setLoggingOut(true);
    await logout();
    setLoggingOut(false);
    redirectToStaff();
  };

  const handleSearchInputChange = (raw: string): void => {
    const digits = sanitizeDigits(raw);
    if (digits.length === 0) {
      searchAbortRef.current?.abort();
      setSearch(INITIAL_SEARCH);
      return;
    }
    if (digits.length === 3 || digits.length === 4) {
      void executeSearch(digits);
    } else {
      searchAbortRef.current?.abort();
      setSearch({
        query: digits,
        loading: false,
        submitted: false,
        kind: null,
        matches: [],
        error: null,
      });
    }
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const digits = sanitizeDigits(search.query);
    if (digits.length === 3 || digits.length === 4) {
      void executeSearch(digits);
    } else if (digits.length > 0) {
      setSearch((prev) => ({
        ...prev,
        submitted: true,
        kind: "invalid",
        matches: [],
        error: null,
      }));
    }
  };

  const { freshWaitingPayment, sunkWaitingPayment } = useMemo(() => {
    const fresh: CounterOrderView[] = [];
    const sunk: CounterOrderView[] = [];
    for (const order of orders.waitingPayment) {
      if (order.isSunk) {
        sunk.push(order);
      } else {
        fresh.push(order);
      }
    }
    return { freshWaitingPayment: fresh, sunkWaitingPayment: sunk };
  }, [orders.waitingPayment]);

  if (auth.phase === "loading") {
    return (
      <div className="surface-tool counter-setup-shell">
        <Card padding="lg" className="counter-setup-card stack-sm">
          <p className="text-body-2 text-secondary">{"載入櫃檯資訊中…"}</p>
        </Card>
      </div>
    );
  }

  if (auth.phase === "error") {
    return (
      <div className="surface-tool counter-setup-shell">
        <Card padding="lg" className="counter-setup-card stack-md">
          <h1 className="text-headline-5">{"無法連線至伺服器"}</h1>
          <p className="text-body-3 text-secondary">{auth.message}</p>
          <Button variant="primary" size="glove" onClick={() => void checkSession()}>
            {"重新載入"}
          </Button>
        </Card>
      </div>
    );
  }

  if (auth.phase === "needs_setup") {
    return <CounterSetup onSetupComplete={checkSession} />;
  }

  const renderUndoModalBody = (order: CounterOrderView) => {
    const doneKitchens: Kitchen[] = [];
    if (order.kitchenStatus.A.required && order.kitchenStatus.A.done) {
      doneKitchens.push("A");
    }
    if (order.kitchenStatus.B.required && order.kitchenStatus.B.done) {
      doneKitchens.push("B");
    }

    if (order.status === "waiting_counter") {
      return (
        <div className="stack-md">
          <p className="text-body-3 text-secondary">
            {"請選擇要復原回「製作中」的廚房，該廚房畫面會立即重新出現此張訂單。"}
          </p>
          <div className="stack-sm">
            {doneKitchens.map((kitchen) => (
              <Button
                key={kitchen}
                variant="primary"
                size="glove"
                fullWidth
                loading={undoBusy}
                onClick={() => void handleExecuteUndo(order, kitchen)}
              >
                {`復原廚房 ${kitchen} 完成（退回製作中）`}
              </Button>
            ))}
            {doneKitchens.length > 1 ? (
              <Button
                variant="secondary"
                size="glove"
                fullWidth
                loading={undoBusy}
                onClick={() => void handleExecuteUndo(order)}
              >
                {"復原最近完成的廚房"}
              </Button>
            ) : null}
          </div>
        </div>
      );
    }

    if (order.status === "making") {
      if (doneKitchens.length > 0) {
        return (
          <div className="stack-md">
            <p className="text-body-3 text-secondary">
              {"此訂單已有廚房按完成。請先復原已完成的廚房；若所有廚房都回到製作中，即可再復原收款回待付款。"}
            </p>
            <div className="stack-sm">
              {doneKitchens.map((kitchen) => (
                <Button
                  key={kitchen}
                  variant="primary"
                  size="glove"
                  fullWidth
                  loading={undoBusy}
                  onClick={() => void handleExecuteUndo(order, kitchen)}
                >
                  {`復原廚房 ${kitchen} 完成`}
                </Button>
              ))}
            </div>
          </div>
        );
      }

      return (
        <div className="stack-md">
          <div className="counter-alert-box counter-alert-box--danger">
            {`復原收款後，這張訂單將退回「待付款」，取餐碼 ${order.pickupCode ?? ""} 會立即作廢、從廚房與叫號看板移除，且不再計入已收款金額（${formatCurrency(order.total)}）。`}
          </div>
          <Button
            variant="danger"
            size="glove"
            fullWidth
            loading={undoBusy}
            onClick={() => void handleExecuteUndo(order)}
          >
            {"確定復原回待付款並作廢取餐碼"}
          </Button>
        </div>
      );
    }

    if (order.status === "ready_pickup") {
      return (
        <div className="stack-md">
          <p className="text-body-3 text-secondary">
            {`確定要將取餐碼 ${order.pickupCode ?? ""} 從「待取餐」復原回「待櫃檯確認」？`}
          </p>
          <Button
            variant="primary"
            size="glove"
            fullWidth
            loading={undoBusy}
            onClick={() => void handleExecuteUndo(order)}
          >
            {"確定復原回待櫃檯確認"}
          </Button>
        </div>
      );
    }

    return (
      <div className="stack-md">
        <p className="text-body-3 text-secondary">
          {`確定要將取餐碼 ${order.pickupCode ?? ""} 從「已結束」復原回「待取餐」？`}
        </p>
        <Button
          variant="primary"
          size="glove"
          fullWidth
          loading={undoBusy}
          onClick={() => void handleExecuteUndo(order)}
        >
          {"確定復原回待取餐"}
        </Button>
      </div>
    );
  };

  return (
    <div className="surface-tool">
      <ConnectionBanner status={realtime.status} onRetry={realtime.reconnect} />

      <header className="counter-header">
        <div className="container-tool counter-header__inner">
          <div className="counter-brand">
            <h1 className="counter-brand__title">{"Rondo 櫃檯"}</h1>
            <StatusPill
              tone={realtime.status === "connected" ? "success" : "warning"}
              label={realtime.status === "connected" ? "即時連線中" : "重新連線中"}
            />
          </div>

          <nav className="counter-nav" aria-label="櫃檯功能選單">
            <button
              type="button"
              className={`counter-tab${activeTab === "orders" ? " counter-tab--active" : ""}`}
              aria-current={activeTab === "orders" ? "page" : undefined}
              onClick={() => setActiveTab("orders")}
            >
              {"訂單總覽"}
            </button>
            <button
              type="button"
              className={`counter-tab${activeTab === "menu" ? " counter-tab--active" : ""}`}
              aria-current={activeTab === "menu" ? "page" : undefined}
              onClick={() => setActiveTab("menu")}
            >
              {"菜單設定"}
            </button>
            <button
              type="button"
              className="counter-tab"
              onClick={() => setSettingsOpen(true)}
            >
              {"通行碼設定"}
            </button>
            <a
              href="/counter/order"
              target="_blank"
              rel="noopener noreferrer"
              className="rondo-btn rondo-btn--clay rondo-btn--md"
            >
              {"代客點餐"}
            </a>
            <Button
              variant="ghost"
              size="md"
              loading={loggingOut}
              onClick={() => void handleLogout()}
            >
              {"登出"}
            </Button>
          </nav>
        </div>
      </header>

      <main className="container-tool counter-main">
        {activeTab === "orders" ? (
          <>
            {/* Rule 9: Single numeric search box */}
            <Card as="section" padding="md" className="counter-search-card">
              <form className="stack-xs" onSubmit={handleSearchSubmit}>
                <label htmlFor="counter-code-search" className="rondo-field-label">
                  {"快速搜尋號碼（僅接受數字：3 位數找付款碼收款，4 位數找取餐碼交餐）"}
                </label>
                <div className="counter-search-bar">
                  <div className="counter-search-input-wrap">
                    <input
                      id="counter-code-search"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      maxLength={4}
                      className="counter-search-input"
                      placeholder="輸入 3 位數付款碼（如 001）或 4 位數取餐碼（如 1000）"
                      value={search.query}
                      onChange={(event) => handleSearchInputChange(event.target.value)}
                    />
                    {search.query.length > 0 ? (
                      <button
                        type="button"
                        className="counter-search-clear"
                        aria-label="清除搜尋"
                        onClick={() => {
                          searchAbortRef.current?.abort();
                          setSearch(INITIAL_SEARCH);
                        }}
                      >
                        {"×"}
                      </button>
                    ) : null}
                  </div>
                  <Button type="submit" variant="primary" size="glove" loading={search.loading}>
                    {"搜尋"}
                  </Button>
                </div>

                <div className="counter-search-meta">
                  <span>
                    {search.query.length === 0
                      ? "輸入 3 位數查橙色付款碼，輸入 4 位數查綠色取餐碼"
                      : search.query.length === 3
                        ? "正在查詢 3 位數付款碼（收款）"
                        : search.query.length === 4
                          ? "正在查詢 4 位數取餐碼（交餐）"
                          : "請繼續輸入至 3 位數（付款碼）或 4 位數（取餐碼）"}
                  </span>
                </div>
              </form>

              {search.submitted ? (
                <div className="counter-search-results stack-sm" aria-live="polite">
                  {search.error !== null ? (
                    <div className="counter-alert-box counter-alert-box--danger" role="alert">
                      {search.error}
                    </div>
                  ) : search.loading ? (
                    <p className="text-body-3 text-secondary">{"搜尋中…"}</p>
                  ) : search.matches.length === 0 ? (
                    <div className="counter-search-empty">{"找不到"}</div>
                  ) : (
                    <div className="stack-sm">
                      <div className="row-between">
                        <span className="text-label text-secondary">
                          {`搜尋結果（共 ${search.matches.length} 筆）`}
                        </span>
                      </div>
                      {search.matches.map((order) => (
                        <OrderCard
                          key={`search-${order.id}`}
                          order={order}
                          now={now}
                          busy={busyOrderIds.has(order.id)}
                          showStatusPill
                          onPay={(target) => void handlePayOrder(target)}
                          onConfirm={(target) => void handleConfirmOrder(target)}
                          onComplete={(target) => void handleCompleteOrder(target)}
                          onRequestUndo={(target) => setUndoTarget(target)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </Card>

            {/* Queue summary & quick jump strip */}
            <div className="counter-jump-bar" aria-label="各狀態訂單數量">
              <a href="#queue-waiting-payment" className="counter-jump-pill">
                <span>{"待付款"}</span>
                <span className="counter-count-badge counter-count-badge--payment">
                  {orders.waitingPayment.length}
                </span>
              </a>
              <a href="#queue-waiting-counter" className="counter-jump-pill">
                <span>{"待櫃檯確認"}</span>
                <span className="counter-count-badge counter-count-badge--warning">
                  {orders.waitingCounter.length}
                </span>
              </a>
              <a href="#queue-ready-pickup" className="counter-jump-pill">
                <span>{"待取餐"}</span>
                <span className="counter-count-badge counter-count-badge--pickup">
                  {orders.readyPickup.length}
                </span>
              </a>
              <a href="#queue-making" className="counter-jump-pill">
                <span>{"製作中"}</span>
                <span className="counter-count-badge counter-count-badge--info">
                  {orders.making.length}
                </span>
              </a>
            </div>

            {/* Primary 3 action queues */}
            <div className="counter-queues-grid">
              {/* 1. Waiting Payment */}
              <section id="queue-waiting-payment" className="counter-queue-column">
                <div className="counter-section-header">
                  <h2 className="counter-section-title">
                    <span>{"待付款"}</span>
                    <span className="counter-count-badge counter-count-badge--payment">
                      {orders.waitingPayment.length}
                    </span>
                  </h2>
                  <span className="text-small text-tertiary">{"依下單先後"}</span>
                </div>

                {orders.waitingPayment.length === 0 ? (
                  <div className="counter-empty-queue">{"目前沒有待付款訂單"}</div>
                ) : (
                  <>
                    {freshWaitingPayment.map((order) => (
                      <OrderCard
                        key={order.id}
                        order={order}
                        now={now}
                        busy={busyOrderIds.has(order.id)}
                        onPay={(target) => void handlePayOrder(target)}
                      />
                    ))}

                    {sunkWaitingPayment.length > 0 ? (
                      <>
                        <div className="counter-sunk-divider">
                          <span>{`已超過 15 分鐘未付款（${sunkWaitingPayment.length}）`}</span>
                        </div>
                        {sunkWaitingPayment.map((order) => (
                          <OrderCard
                            key={order.id}
                            order={order}
                            now={now}
                            busy={busyOrderIds.has(order.id)}
                            onPay={(target) => void handlePayOrder(target)}
                          />
                        ))}
                      </>
                    ) : null}
                  </>
                )}
              </section>

              {/* 2. Waiting Counter Confirmation */}
              <section id="queue-waiting-counter" className="counter-queue-column">
                <div className="counter-section-header">
                  <h2 className="counter-section-title">
                    <span>{"待櫃檯確認"}</span>
                    <span className="counter-count-badge counter-count-badge--warning">
                      {orders.waitingCounter.length}
                    </span>
                  </h2>
                  <span className="text-small text-tertiary">{"廚房皆已完成"}</span>
                </div>

                {orders.waitingCounter.length === 0 ? (
                  <div className="counter-empty-queue">{"目前沒有待確認出餐的訂單"}</div>
                ) : (
                  orders.waitingCounter.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      now={now}
                      busy={busyOrderIds.has(order.id)}
                      onConfirm={(target) => void handleConfirmOrder(target)}
                      onRequestUndo={(target) => setUndoTarget(target)}
                    />
                  ))
                )}
              </section>

              {/* 3. Ready for Pickup */}
              <section id="queue-ready-pickup" className="counter-queue-column">
                <div className="counter-section-header">
                  <h2 className="counter-section-title">
                    <span>{"待取餐"}</span>
                    <span className="counter-count-badge counter-count-badge--pickup">
                      {orders.readyPickup.length}
                    </span>
                  </h2>
                  <span className="text-small text-tertiary">{"核對取餐碼交餐"}</span>
                </div>

                {orders.readyPickup.length === 0 ? (
                  <div className="counter-empty-queue">{"目前沒有待取餐訂單"}</div>
                ) : (
                  orders.readyPickup.map((order) => (
                    <OrderCard
                      key={order.id}
                      order={order}
                      now={now}
                      busy={busyOrderIds.has(order.id)}
                      onComplete={(target) => void handleCompleteOrder(target)}
                      onRequestUndo={(target) => setUndoTarget(target)}
                    />
                  ))
                )}
              </section>
            </div>

            {/* 4. Making (Rule 12 live Kitchen A/B visibility) */}
            <section id="queue-making" className="counter-secondary-section">
              <button
                type="button"
                className="counter-collapse-toggle"
                aria-expanded={makingExpanded}
                onClick={() => setMakingExpanded((prev) => !prev)}
              >
                <span className="counter-section-title">
                  <span>{"製作中（廚房進度）"}</span>
                  <span className="counter-count-badge counter-count-badge--info">
                    {orders.making.length}
                  </span>
                </span>
                <span className="text-caption text-secondary">
                  {makingExpanded ? "收合" : "展開"}
                </span>
              </button>

              {makingExpanded ? (
                orders.making.length === 0 ? (
                  <div className="counter-empty-queue" style={{ marginTop: "var(--space-3)" }}>
                    {"目前沒有製作中的訂單"}
                  </div>
                ) : (
                  <div className="counter-making-grid">
                    {orders.making.map((order) => (
                      <OrderCard
                        key={order.id}
                        order={order}
                        now={now}
                        busy={busyOrderIds.has(order.id)}
                        onRequestUndo={(target) => setUndoTarget(target)}
                      />
                    ))}
                  </div>
                )
              ) : null}
            </section>

            {/* 5. Completed (collapsed by default) */}
            <section className="counter-secondary-section">
              <button
                type="button"
                className="counter-collapse-toggle"
                aria-expanded={completedExpanded}
                onClick={() => setCompletedExpanded((prev) => !prev)}
              >
                <span className="counter-section-title">
                  <span>{"已結束"}</span>
                  <span className="counter-count-badge">{orders.completed.length}</span>
                </span>
                <span className="text-caption text-secondary">
                  {completedExpanded ? "收合" : "展開"}
                </span>
              </button>

              {completedExpanded ? (
                orders.completed.length === 0 ? (
                  <div className="counter-empty-queue" style={{ marginTop: "var(--space-3)" }}>
                    {"尚無已結束的訂單"}
                  </div>
                ) : (
                  <div className="counter-making-grid">
                    {orders.completed.map((order) => (
                      <OrderCard
                        key={order.id}
                        order={order}
                        now={now}
                        busy={busyOrderIds.has(order.id)}
                        onRequestUndo={(target) => setUndoTarget(target)}
                      />
                    ))}
                  </div>
                )
              ) : null}
            </section>
          </>
        ) : (
          <MenuManager
            items={menuItems}
            categoriesEnabled={categoriesEnabled}
            categories={categories}
            onMenuStateUpdated={(next) => {
              setCategoriesEnabled(next.categoriesEnabled);
              setCategories(next.categories);
              setMenuItems(next.items);
            }}
            onMenuRefresh={refreshMenuOnly}
            onUnauthorized={redirectToStaff}
          />
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onCounterPasscodeSavingChange={(saving) => {
          savingCounterPasscodeRef.current = saving;
        }}
        onCounterPasscodeUpdated={() => setWsReconnectCycle(true)}
        onUnauthorized={redirectToStaff}
      />

      <Modal
        open={undoTarget !== null}
        title="復原訂單狀態"
        onClose={() => {
          if (!undoBusy) {
            setUndoTarget(null);
          }
        }}
      >
        {undoTarget !== null ? (
          <div className="stack-md">
            <div className="row-wrap">
              {undoTarget.pickupCode !== null ? (
                <CodeBadge kind="pickup" code={undoTarget.pickupCode} size="md" showLabel />
              ) : null}
              <StatusPill status={undoTarget.status} />
            </div>
            {renderUndoModalBody(undoTarget)}
            <Button
              variant="ghost"
              size="touch"
              fullWidth
              disabled={undoBusy}
              onClick={() => setUndoTarget(null)}
            >
              {"取消"}
            </Button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
