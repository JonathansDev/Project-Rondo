"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  CodeBadge,
  ConnectionBanner,
  Icon,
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
  getOverdueCount,
  logout,
  payOrder,
  searchCounterOrders,
  undoOrder,
  voidOverdueOrders,
  type CounterMenuItem,
  type CounterOrderView,
  type CounterOrdersView,
  type Kitchen,
} from "@/lib/api";
import { formatCurrency, kitchenName } from "@/lib/format";
import { useRondoRealtime } from "@/lib/ws";
import { StaffBar } from "../staff/StaffBar";
import { useActionLock } from "../staff/useActionLock";
import { CounterSetup } from "./CounterSetup";
import { MenuManager } from "./MenuManager";
import { OrderCard } from "./OrderCard";
import { SettingsModal } from "./SettingsModal";
import "./counter.css";

type CounterTab = "orders" | "menu";

/** The Worker sends at most this many completed orders. */
const COMPLETED_SHOWN_MAX = 50;

/** Minutes after which an unpaid order counts as overdue; shown in the clear-overdue dialog. */
const OVERDUE_MINUTES = 15;

interface OverdueDialog {
  readonly count: number;
}

interface SectionProps {
  readonly title: string;
  readonly count: number;
  readonly emptyText: string;
  readonly expanded?: boolean;
  readonly onToggle?: () => void;
  readonly children: ReactNode;
}

/** One headed group of order cards; collapsible when `onToggle` is given. */
function Section({ title, count, emptyText, expanded = true, onToggle, children }: SectionProps) {
  return (
    <section>
      <h2 className="c-head">
        {onToggle !== undefined ? (
          <button
            type="button"
            className="s-head-btn"
            aria-expanded={expanded}
            onClick={onToggle}
          >
            <span>
              {title}
              <span className="s-hc">{count}</span>
            </span>
            <Icon name="expand_more" />
          </button>
        ) : (
          <>
            {title}
            <span className="s-hc">{count}</span>
          </>
        )}
      </h2>
      {expanded ? (count === 0 ? <div className="c-empty">{emptyText}</div> : children) : null}
    </section>
  );
}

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
  completedTotal: 0,
};

const INITIAL_SEARCH: SearchState = {
  query: "",
  loading: false,
  submitted: false,
  kind: null,
  matches: [],
  error: null,
};

/**
 * Longest search the box takes. Payment codes have 3 digits; pickup codes start
 * at 4 and grow past 9999 after 9,000 paid orders (matches the core's limit).
 */
const MAX_SEARCH_DIGITS = 9;

function sanitizeDigits(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, MAX_SEARCH_DIGITS);
}

/** A 3-digit payment code or a pickup code of 4 digits or more. */
function isSearchableQuery(digits: string): boolean {
  return digits.length >= 3;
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

  const { locked, runLocked } = useActionLock();
  const [firstDataSeen, setFirstDataSeen] = useState(false);
  const [animateCards, setAnimateCards] = useState(false);
  const [overdueDialog, setOverdueDialog] = useState<OverdueDialog | null>(null);
  const [overdueChecking, setOverdueChecking] = useState(false);
  const [overdueBusy, setOverdueBusy] = useState(false);

  useEffect(() => {
    if (firstDataSeen) {
      setAnimateCards(true);
    }
  }, [firstDataSeen]);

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
        completedTotal: ordersRes.data.completedTotal,
      });
      setFirstDataSeen(true);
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

      if (!isSearchableQuery(digits)) {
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
      setFirstDataSeen(true);
      setMenuItems(snapshot.menu);
      setCategoriesEnabled(snapshot.categoriesEnabled);
      setCategories(snapshot.categories);
      setDataVersion(version);
      setNow(Date.now());
      const activeQuery = searchQueryRef.current;
      if (isSearchableQuery(activeQuery)) {
        void executeSearch(activeQuery);
      }
    },
    onSessionInvalidated: handleSessionInvalidated,
    onFallbackRefresh: loadCounterData,
  });

  const refreshActiveSearchIfAny = useCallback(() => {
    const activeQuery = searchQueryRef.current;
    if (isSearchableQuery(activeQuery)) {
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
        defaultMsg = `已復原 ${kitchenName(targetKitchen)} 完成狀態`;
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

  const handleOpenOverdue = async (): Promise<void> => {
    if (overdueChecking) {
      return;
    }
    setOverdueChecking(true);
    const res = await getOverdueCount();
    setOverdueChecking(false);
    if (!res.ok) {
      if (res.error.status === 401) {
        redirectToStaff();
        return;
      }
      showToast({ message: res.error.message, tone: "danger" });
      return;
    }
    setOverdueDialog({ count: res.data.count });
  };

  const handleConfirmOverdue = async (): Promise<void> => {
    if (overdueBusy) {
      return;
    }
    const actionKey = "void-overdue";
    const actionId = getStableActionId(actionKey);
    setOverdueBusy(true);
    const res = await voidOverdueOrders(actionId);
    setOverdueBusy(false);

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
    setOverdueDialog(null);
    showToast({
      message: getMutationFeedback(res.data, `已作廢 ${res.data.voidedCount} 張`),
      tone: "success",
    });
    await loadCounterData();
    refreshActiveSearchIfAny();
  };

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
    if (isSearchableQuery(digits)) {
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
    if (isSearchableQuery(digits)) {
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
      <div className="surface-customer c-page">
        <StaffBar role="櫃檯" />
        <div className="s-center" role="status">
          {"載入櫃檯資訊中…"}
        </div>
      </div>
    );
  }

  if (auth.phase === "error") {
    return (
      <div className="surface-customer c-page">
        <StaffBar role="櫃檯" />
        <div className="c-state">
          <div>{`無法連線至伺服器：${auth.message}`}</div>
          <button type="button" className="c-btn c-btn--ink" onClick={() => void checkSession()}>
            {"重新載入"}
          </button>
        </div>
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
                {`復原 ${kitchenName(kitchen)} 完成（退回製作中）`}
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
                  {`復原 ${kitchenName(kitchen)} 完成`}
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
    <div className="surface-customer c-page">
      <ConnectionBanner status={realtime.status} onRetry={realtime.reconnect} />

      <StaffBar role="櫃檯">
        <a
          href="/counter/order"
          target="_blank"
          rel="noopener noreferrer"
          className="c-navbtn"
        >
          <Icon name="restaurant" />
          {"代客點餐"}
        </a>
      </StaffBar>

      <nav className="s-toolbar" aria-label="櫃檯功能選單">
        <button
          type="button"
          className={`s-chip${activeTab === "orders" ? " s-chip--on" : ""}`}
          aria-current={activeTab === "orders" ? "page" : undefined}
          onClick={() => setActiveTab("orders")}
        >
          {"訂單總覽"}
        </button>
        <button
          type="button"
          className={`s-chip${activeTab === "menu" ? " s-chip--on" : ""}`}
          aria-current={activeTab === "menu" ? "page" : undefined}
          onClick={() => setActiveTab("menu")}
        >
          {"菜單設定"}
        </button>
        <button type="button" className="s-chip" onClick={() => setSettingsOpen(true)}>
          {"通行碼設定"}
        </button>
        {activeTab === "orders" ? (
          <button
            type="button"
            className="s-chip"
            disabled={overdueChecking}
            onClick={() => void handleOpenOverdue()}
          >
            {"清除逾時未付款"}
          </button>
        ) : null}
        <button
          type="button"
          className="s-chip"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
        >
          {"登出"}
        </button>
      </nav>

      <main className="s-main">
        {activeTab === "orders" ? (
          <>
            {/* Rule 9: Single numeric search box */}
            <section aria-label="搜尋付款碼或取餐碼">
              <form onSubmit={handleSearchSubmit}>
                <div className="c-list s-search">
                  <div className="s-search__field">
                    <input
                      id="counter-code-search"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      maxLength={MAX_SEARCH_DIGITS}
                      className="s-search__input"
                      placeholder="付款碼 3 位或取餐碼 4 位"
                      aria-label="搜尋付款碼或取餐碼，僅接受數字"
                      value={search.query}
                      onChange={(event) => handleSearchInputChange(event.target.value)}
                    />
                    {search.query.length > 0 ? (
                      <button
                        type="button"
                        className="s-search__clear"
                        aria-label="清除搜尋"
                        onClick={() => {
                          searchAbortRef.current?.abort();
                          setSearch(INITIAL_SEARCH);
                        }}
                      >
                        <Icon name="close" />
                      </button>
                    ) : null}
                  </div>
                  <button type="submit" className="c-btn c-btn--ink" disabled={search.loading}>
                    {"搜尋"}
                  </button>
                </div>
                <p className="s-search-hint">
                  {search.query.length === 0
                    ? "輸入 3 位數查橙色付款碼，輸入 4 位數查綠色取餐碼"
                    : search.query.length === 3
                      ? "正在查詢 3 位數付款碼（收款）"
                      : search.query.length >= 4
                        ? `正在查詢 ${search.query.length} 位數取餐碼（交餐）`
                        : "請繼續輸入至 3 位數（付款碼）或 4 位數（取餐碼）"}
                </p>
              </form>

              {search.submitted ? (
                <div aria-live="polite">
                  {search.error !== null ? (
                    <div className="s-alert" role="alert">
                      {search.error}
                    </div>
                  ) : search.loading ? (
                    <div className="c-empty">{"搜尋中…"}</div>
                  ) : search.matches.length === 0 ? (
                    <div className="c-empty">{"找不到"}</div>
                  ) : (
                    <>
                      <h2 className="c-head">
                        {"搜尋結果"}
                        <span className="s-hc">{search.matches.length}</span>
                      </h2>
                      <div className="s-cards">
                        {search.matches.map((order) => (
                          <OrderCard
                            key={`search-${order.id}`}
                            order={order}
                            now={now}
                            busy={busyOrderIds.has(order.id)}
                            locked={locked}
                            animate={animateCards}
                            showStatusPill
                            onPay={(target) => void runLocked(() => handlePayOrder(target))}
                            onConfirm={(target) => void runLocked(() => handleConfirmOrder(target))}
                            onComplete={(target) => void runLocked(() => handleCompleteOrder(target))}
                            onRequestUndo={(target) => setUndoTarget(target)}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              ) : null}
            </section>

            <Section
              title="待確認（廚房做好了）"
              count={orders.waitingCounter.length}
              emptyText="目前沒有"
            >
              <div className="s-cards">
                {orders.waitingCounter.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    now={now}
                    busy={busyOrderIds.has(order.id)}
                    locked={locked}
                    animate={animateCards}
                    onConfirm={(target) => void runLocked(() => handleConfirmOrder(target))}
                    onRequestUndo={(target) => setUndoTarget(target)}
                  />
                ))}
              </div>
            </Section>

            <Section title="待收款" count={orders.waitingPayment.length} emptyText="目前沒有">
              <div className="s-cards">
                {freshWaitingPayment.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    now={now}
                    busy={busyOrderIds.has(order.id)}
                    locked={locked}
                    animate={animateCards}
                    onPay={(target) => void runLocked(() => handlePayOrder(target))}
                  />
                ))}
              </div>
              {sunkWaitingPayment.length > 0 ? (
                <>
                  <p className="s-note-line">
                    {`已超過 ${OVERDUE_MINUTES} 分鐘未付款（${sunkWaitingPayment.length}）`}
                  </p>
                  <div className="s-cards">
                    {sunkWaitingPayment.map((order) => (
                      <OrderCard
                        key={order.id}
                        order={order}
                        now={now}
                        busy={busyOrderIds.has(order.id)}
                        locked={locked}
                        animate={animateCards}
                        onPay={(target) => void runLocked(() => handlePayOrder(target))}
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </Section>

            <Section title="待交餐" count={orders.readyPickup.length} emptyText="目前沒有">
              <div className="s-cards">
                {orders.readyPickup.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    now={now}
                    busy={busyOrderIds.has(order.id)}
                    locked={locked}
                    animate={animateCards}
                    onComplete={(target) => void runLocked(() => handleCompleteOrder(target))}
                    onRequestUndo={(target) => setUndoTarget(target)}
                  />
                ))}
              </div>
            </Section>

            <Section
              title="製作中"
              count={orders.making.length}
              emptyText="目前沒有"
              expanded={makingExpanded}
              onToggle={() => setMakingExpanded((prev) => !prev)}
            >
              <div className="s-cards">
                {orders.making.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    now={now}
                    busy={busyOrderIds.has(order.id)}
                    locked={locked}
                    animate={animateCards}
                    onRequestUndo={(target) => setUndoTarget(target)}
                  />
                ))}
              </div>
            </Section>

            <Section
              title="已結束"
              count={orders.completedTotal}
              emptyText="尚無已結束的訂單"
              expanded={completedExpanded}
              onToggle={() => setCompletedExpanded((prev) => !prev)}
            >
              <div className="s-cards">
                {orders.completed.map((order) => (
                  <OrderCard
                    key={order.id}
                    order={order}
                    now={now}
                    busy={busyOrderIds.has(order.id)}
                    locked={locked}
                    animate={animateCards}
                    onRequestUndo={(target) => setUndoTarget(target)}
                  />
                ))}
              </div>
              {orders.completedTotal > COMPLETED_SHOWN_MAX ? (
                <p className="s-note-line">{"更早的訂單請用搜尋找"}</p>
              ) : null}
            </Section>
          </>
        ) : (
          <div className="s-inset">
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
          </div>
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

      <Modal
        open={overdueDialog !== null}
        title="清除逾時未付款"
        onClose={() => {
          if (!overdueBusy) {
            setOverdueDialog(null);
          }
        }}
      >
        {overdueDialog !== null ? (
          <div className="stack-md">
            {overdueDialog.count === 0 ? (
              <p className="text-body-3 text-secondary">
                {`目前沒有下單超過 ${OVERDUE_MINUTES} 分鐘仍未付款的訂單，不需要清除。`}
              </p>
            ) : (
              <>
                <p className="text-body-3 text-secondary">
                  {`有 ${overdueDialog.count} 張訂單下單超過 ${OVERDUE_MINUTES} 分鐘仍未付款。作廢後無法復原，付款碼會空出來再發。要作廢嗎？`}
                </p>
                <Button
                  variant="danger"
                  size="glove"
                  fullWidth
                  loading={overdueBusy}
                  onClick={() => void handleConfirmOverdue()}
                >
                  {`作廢 ${overdueDialog.count} 張`}
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              size="touch"
              fullWidth
              disabled={overdueBusy}
              onClick={() => setOverdueDialog(null)}
            >
              {overdueDialog.count === 0 ? "關閉" : "取消"}
            </Button>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
