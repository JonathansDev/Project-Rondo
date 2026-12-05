"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { ConnectionBanner, Sheet, StatusPill, useToast } from "@/components";
import {
  clearRecords,
  createActionId,
  getAdminMenu,
  getAdminReport,
  getAdminReportCsvUrl,
  getMutationFeedback,
  getSession,
  logout,
  MIN_PASSCODE_LENGTH,
  setActualCash,
  setOpeningCash,
  updateAdminPassword,
  updateMenuItemCost,
  type AdminMenuItem,
  type AdminReport,
  type AdminReportItem,
  type Kitchen,
} from "@/lib/api";
import { formatCurrency, formatSignedCurrency, kitchenName } from "@/lib/format";
import { useRondoRealtime, type SnapshotForChannel } from "@/lib/ws";
import { StaffBar } from "../staff/StaffBar";

interface CombinedItemRow {
  readonly id: string;
  readonly name: string;
  readonly price: number | null;
  readonly kitchen: Kitchen;
  readonly paused: boolean;
  readonly cost: number | null;
  readonly costUnset: boolean;
  readonly soldQty: number;
  readonly revenue: number;
  readonly totalCost: number;
  readonly grossProfit: number;
}

function parseNonNegativeIntInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

function renderCashDifferencePill(diff: number | null) {
  if (diff === null) {
    return <StatusPill tone="neutral" label="尚未輸入實點現金" />;
  }
  if (diff === 0) {
    return <StatusPill tone="success" label="$0 相符" />;
  }
  if (diff > 0) {
    return <StatusPill tone="info" label={`${formatSignedCurrency(diff)} 溢收`} />;
  }
  return <StatusPill tone="danger" label={`${formatSignedCurrency(diff)} 短少`} />;
}

export default function AdminPage() {
  const router = useRouter();
  const { showToast } = useToast();

  const openingCashInputId = useId();
  const actualCashInputId = useId();
  const currentPasswordId = useId();
  const newPasswordId = useId();
  const confirmPasswordId = useId();
  const clearPasswordId = useId();
  const clearFormId = useId();

  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [wsReconnectCycle, setWsReconnectCycle] = useState(false);
  const [report, setReport] = useState<AdminReport | null>(null);
  const [menuItems, setMenuItems] = useState<readonly AdminMenuItem[]>([]);
  const [initialVersion, setInitialVersion] = useState<number>(-1);
  const [loggingOut, setLoggingOut] = useState(false);
  const [downloadingCsv, setDownloadingCsv] = useState(false);

  const changingPasswordRef = useRef(false);

  const [openingCashDraft, setOpeningCashDraft] = useState("");
  const openingCashDirtyRef = useRef(false);
  const [savingOpeningCash, setSavingOpeningCash] = useState(false);
  const openingCashActionIdRef = useRef<string | null>(null);

  const [actualCashDraft, setActualCashDraft] = useState("");
  const actualCashDirtyRef = useRef(false);
  const [savingActualCash, setSavingActualCash] = useState(false);
  const actualCashActionIdRef = useRef<string | null>(null);

  const [costDrafts, setCostDrafts] = useState<Readonly<Record<string, string>>>({});
  const dirtyCostIdsRef = useRef<Set<string>>(new Set());
  const costActionIdsRef = useRef<Map<string, string>>(new Map());
  const [savingCostIds, setSavingCostIds] = useState<ReadonlySet<string>>(() => new Set());

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const [clearOpen, setClearOpen] = useState(false);
  const [clearPassword, setClearPassword] = useState("");
  const [clearError, setClearError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const applyServerReportAndMenu = useCallback(
    (nextReport: AdminReport, nextMenu: readonly AdminMenuItem[]) => {
      setReport(nextReport);
      setMenuItems(nextMenu);

      if (!openingCashDirtyRef.current) {
        setOpeningCashDraft(String(nextReport.openingCash));
      }
      if (!actualCashDirtyRef.current) {
        setActualCashDraft(nextReport.actualCash === null ? "" : String(nextReport.actualCash));
      }

      setCostDrafts((prev) => {
        const next: Record<string, string> = {};
        for (const item of nextMenu) {
          if (dirtyCostIdsRef.current.has(item.id) && prev[item.id] !== undefined) {
            next[item.id] = prev[item.id] ?? "";
          } else {
            next[item.id] = item.cost === null ? "" : String(item.cost);
          }
        }
        return next;
      });
    },
    [],
  );

  const fetchAdminData = useCallback(async (): Promise<void> => {
    const [reportRes, menuRes] = await Promise.all([getAdminReport(), getAdminMenu()]);
    if (!reportRes.ok) {
      if (reportRes.error.status === 401 || reportRes.error.status === 403) {
        router.replace("/staff");
        return;
      }
      showToast({ message: reportRes.error.message, tone: "danger" });
      return;
    }
    if (!menuRes.ok) {
      if (menuRes.error.status === 401 || menuRes.error.status === 403) {
        router.replace("/staff");
        return;
      }
      showToast({ message: menuRes.error.message, tone: "danger" });
      return;
    }
    setInitialVersion(Math.max(reportRes.data.version, menuRes.data.version));
    applyServerReportAndMenu(reportRes.data.report, menuRes.data.items);
  }, [applyServerReportAndMenu, router, showToast]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function bootstrap(): Promise<void> {
      const sessionRes = await getSession(controller.signal);
      if (!active) {
        return;
      }
      if (!sessionRes.ok || sessionRes.data.role !== "admin") {
        router.replace("/staff");
        return;
      }

      const [reportRes, menuRes] = await Promise.all([
        getAdminReport(controller.signal),
        getAdminMenu(controller.signal),
      ]);
      if (!active) {
        return;
      }

      if (!reportRes.ok || !menuRes.ok) {
        const failed = !reportRes.ok ? reportRes : menuRes;
        if (!failed.ok && (failed.error.status === 401 || failed.error.status === 403)) {
          router.replace("/staff");
          return;
        }
        if (!failed.ok) {
          showToast({ message: failed.error.message, tone: "danger" });
        }
        setAuthorized(true);
        setLoading(false);
        return;
      }

      setInitialVersion(Math.max(reportRes.data.version, menuRes.data.version));
      applyServerReportAndMenu(reportRes.data.report, menuRes.data.items);
      setAuthorized(true);
      setLoading(false);
    }

    void bootstrap();

    return () => {
      active = false;
      controller.abort();
    };
  }, [applyServerReportAndMenu, router, showToast]);

  const handleSessionInvalidated = useCallback(() => {
    if (changingPasswordRef.current) {
      return;
    }
    void (async () => {
      const check = await getSession();
      if (check.ok && check.data.role === "admin") {
        setWsReconnectCycle(true);
        return;
      }
      showToast({ message: "管理密碼已變更或登入已失效，請重新登入", tone: "warning" });
      router.replace("/staff");
    })();
  }, [router, showToast]);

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
    channel: "admin",
    enabled: authorized && !wsReconnectCycle,
    initialVersion,
    onSnapshot: useCallback(
      (snapshot: SnapshotForChannel<"admin">) => {
        applyServerReportAndMenu(snapshot.report, snapshot.menu);
      },
      [applyServerReportAndMenu],
    ),
    onSessionInvalidated: handleSessionInvalidated,
    onFallbackRefresh: fetchAdminData,
  });

  const combinedRows = useMemo<readonly CombinedItemRow[]>(() => {
    const reportById = new Map<string, AdminReportItem>();
    if (report) {
      for (const rItem of report.items) {
        reportById.set(rItem.menuItemId, rItem);
      }
    }

    const rows: CombinedItemRow[] = [];
    const seen = new Set<string>();

    for (const mItem of menuItems) {
      seen.add(mItem.id);
      const rItem = reportById.get(mItem.id);
      rows.push({
        id: mItem.id,
        name: mItem.name,
        price: mItem.price,
        kitchen: mItem.kitchen,
        paused: mItem.paused,
        cost: mItem.cost,
        costUnset: mItem.costUnset,
        soldQty: rItem?.soldQty ?? 0,
        revenue: rItem?.revenue ?? 0,
        totalCost: rItem?.totalCost ?? 0,
        grossProfit: rItem?.grossProfit ?? 0,
      });
    }

    if (report) {
      for (const rItem of report.items) {
        if (seen.has(rItem.menuItemId)) {
          continue;
        }
        rows.push({
          id: rItem.menuItemId,
          name: rItem.name,
          price: null,
          kitchen: rItem.kitchen,
          paused: rItem.paused,
          cost: rItem.unitCost,
          costUnset: rItem.costUnset,
          soldQty: rItem.soldQty,
          revenue: rItem.revenue,
          totalCost: rItem.totalCost,
          grossProfit: rItem.grossProfit,
        });
      }
    }

    return rows;
  }, [menuItems, report]);

  const totalSoldQty = useMemo(
    () => combinedRows.reduce((sum, row) => sum + row.soldQty, 0),
    [combinedRows],
  );

  const handleSaveOpeningCash = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (savingOpeningCash) {
      return;
    }

    const parsed = parseNonNegativeIntInput(openingCashDraft);
    if (parsed === null) {
      showToast({ message: "開店金額必須為大於等於 0 的整數", tone: "danger" });
      return;
    }

    const actionId = openingCashActionIdRef.current ?? createActionId();
    openingCashActionIdRef.current = actionId;
    setSavingOpeningCash(true);

    const result = await setOpeningCash(parsed, actionId);
    setSavingOpeningCash(false);

    if (!result.ok) {
      if (result.error.status === 401 || result.error.status === 403) {
        router.replace("/staff");
        return;
      }
      showToast({ message: result.error.message, tone: "danger" });
      return;
    }

    openingCashActionIdRef.current = null;
    openingCashDirtyRef.current = false;
    setOpeningCashDraft(String(result.data.openingCash));
    showToast({
      message: getMutationFeedback(result.data, "已更新開店金額"),
      tone: "success",
    });
    void fetchAdminData();
  };

  const handleSaveActualCash = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (savingActualCash) {
      return;
    }

    const trimmed = actualCashDraft.trim();
    let parsed: number | null = null;
    if (trimmed.length > 0) {
      parsed = parseNonNegativeIntInput(trimmed);
      if (parsed === null) {
        showToast({ message: "實點現金必須為大於等於 0 的整數或留空", tone: "danger" });
        return;
      }
    }

    const actionId = actualCashActionIdRef.current ?? createActionId();
    actualCashActionIdRef.current = actionId;
    setSavingActualCash(true);

    const result = await setActualCash(parsed, actionId);
    setSavingActualCash(false);

    if (!result.ok) {
      if (result.error.status === 401 || result.error.status === 403) {
        router.replace("/staff");
        return;
      }
      showToast({ message: result.error.message, tone: "danger" });
      return;
    }

    actualCashActionIdRef.current = null;
    actualCashDirtyRef.current = false;
    setActualCashDraft(result.data.actualCash === null ? "" : String(result.data.actualCash));
    showToast({
      message: getMutationFeedback(result.data, "已更新實點現金"),
      tone: "success",
    });
    void fetchAdminData();
  };

  const handleSaveItemCost = async (itemId: string): Promise<void> => {
    if (savingCostIds.has(itemId)) {
      return;
    }

    const raw = (costDrafts[itemId] ?? "").trim();
    let parsedCost: number | null = null;
    if (raw.length > 0) {
      parsedCost = parseNonNegativeIntInput(raw);
      if (parsedCost === null) {
        showToast({ message: "成本必須為大於等於 0 的整數或留空", tone: "danger" });
        return;
      }
    }

    const actionId = costActionIdsRef.current.get(itemId) ?? createActionId();
    costActionIdsRef.current.set(itemId, actionId);

    setSavingCostIds((prev) => {
      const next = new Set(prev);
      next.add(itemId);
      return next;
    });

    const result = await updateMenuItemCost(itemId, parsedCost, actionId);

    setSavingCostIds((prev) => {
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });

    if (!result.ok) {
      if (result.error.status === 401 || result.error.status === 403) {
        router.replace("/staff");
        return;
      }
      showToast({ message: result.error.message, tone: "danger" });
      return;
    }

    costActionIdsRef.current.delete(itemId);
    dirtyCostIdsRef.current.delete(itemId);
    setCostDrafts((prev) => ({
      ...prev,
      [itemId]: result.data.item.cost === null ? "" : String(result.data.item.cost),
    }));
    showToast({
      message: getMutationFeedback(result.data, `已更新「${result.data.item.name}」成本`),
      tone: "success",
    });
    void fetchAdminData();
  };

  const handleDownloadCsv = async (): Promise<void> => {
    if (downloadingCsv) {
      return;
    }
    setDownloadingCsv(true);
    try {
      const response = await fetch(getAdminReportCsvUrl(), {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      if (response.status === 401 || response.status === 403) {
        router.replace("/staff");
        return;
      }
      if (!response.ok) {
        showToast({ message: "下載報表失敗，請稍後再試", tone: "danger" });
        return;
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "rondo-report.csv";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(url);
      showToast({ message: "已開始下載報表 CSV", tone: "success" });
    } catch {
      showToast({ message: "無法連線至伺服器，下載失敗", tone: "danger" });
    } finally {
      setDownloadingCsv(false);
    }
  };

  const handleChangePassword = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (savingPassword) {
      return;
    }

    if (currentPassword.length === 0) {
      setPasswordError("請輸入目前密碼");
      return;
    }
    if (newPassword.length < MIN_PASSCODE_LENGTH) {
      setPasswordError(`新密碼至少 ${MIN_PASSCODE_LENGTH} 位數`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("兩次輸入的新密碼不一致");
      return;
    }

    setSavingPassword(true);
    setPasswordError(null);
    changingPasswordRef.current = true;

    const result = await updateAdminPassword({
      currentPassword,
      newPassword,
    });

    changingPasswordRef.current = false;
    setSavingPassword(false);

    if (!result.ok) {
      if (result.error.status === 401 && result.error.code === "UNAUTHORIZED") {
        router.replace("/staff");
        return;
      }
      if (result.error.code === "RATE_LIMITED" && result.error.retryAfterSeconds !== undefined) {
        setPasswordError(`嘗試次數過多，請於 ${result.error.retryAfterSeconds} 秒後再試`);
        return;
      }
      setPasswordError(result.error.message);
      return;
    }

    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setWsReconnectCycle(true);
    showToast({ message: "管理密碼已更新", tone: "success" });
  };

  const closeClearSheet = useCallback(() => {
    if (clearing) {
      return;
    }
    setClearOpen(false);
    setClearPassword("");
    setClearError(null);
  }, [clearing]);

  const handleClearRecords = async (event?: FormEvent<HTMLFormElement>): Promise<void> => {
    event?.preventDefault();
    if (clearing) {
      return;
    }
    if (clearPassword.length === 0) {
      setClearError("請輸入管理密碼");
      return;
    }

    setClearing(true);
    setClearError(null);
    const result = await clearRecords(clearPassword);
    setClearing(false);

    if (!result.ok) {
      if (result.error.status === 401 && result.error.code === "UNAUTHORIZED") {
        router.replace("/staff");
        return;
      }
      if (result.error.code === "RATE_LIMITED" && result.error.retryAfterSeconds !== undefined) {
        setClearError(`嘗試次數過多，請於 ${result.error.retryAfterSeconds} 秒後再試`);
        return;
      }
      setClearError(result.error.message);
      return;
    }

    openingCashDirtyRef.current = false;
    actualCashDirtyRef.current = false;
    setClearOpen(false);
    setClearPassword("");
    showToast({ message: `已永久刪除 ${result.data.deletedOrders} 張訂單與操作紀錄`, tone: "success" });
    void fetchAdminData();
  };

  const handleLogout = async (): Promise<void> => {
    if (loggingOut) {
      return;
    }
    setLoggingOut(true);
    await logout();
    router.replace("/staff");
  };

  if (loading || !authorized || report === null) {
    return (
      <div className="surface-customer c-page">
        <StaffBar role="管理頁" />
        <div className="s-center" role="status" aria-live="polite">
          {"載入管理報表中..."}
        </div>
      </div>
    );
  }

  return (
    <div className="surface-customer c-page">
      <ConnectionBanner status={realtime.status} onRetry={realtime.reconnect} />

      <StaffBar role="管理頁" />

      <div className="s-toolbar">
        <button
          type="button"
          className="s-chip s-chip--on"
          disabled={downloadingCsv}
          onClick={() => void handleDownloadCsv()}
        >
          {"下載報表 CSV"}
        </button>
        <button
          type="button"
          className="s-chip"
          disabled={loggingOut}
          onClick={() => void handleLogout()}
        >
          {"登出"}
        </button>
      </div>

      <main className="s-main s-main--wide">
        {report.hasUnsetCosts ? (
          <div className="s-alert" role="status">
            {"尚有品項未填成本，報表中未填成本的品項暫以 $0 計算毛利。"}
          </div>
        ) : null}

        <section aria-label="現金與收店對帳摘要">
          <h2 className="c-head s-first">{"現金對帳"}</h2>
          <div className="c-list">
            <form className="s-stat-row" onSubmit={handleSaveOpeningCash}>
              <label htmlFor={openingCashInputId}>{"開店金額"}</label>
              <span className="s-stat-row__edit">
                <input
                  id={openingCashInputId}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  className="s-inline-input"
                  value={openingCashDraft}
                  onChange={(event) => {
                    openingCashActionIdRef.current = null;
                    openingCashDirtyRef.current = true;
                    setOpeningCashDraft(event.target.value);
                  }}
                  placeholder="輸入整數金額"
                />
                <button type="submit" className="c-btn c-btn--soft s-mini" disabled={savingOpeningCash}>
                  {"儲存"}
                </button>
              </span>
            </form>
            <div className="s-stat-row">
              <span>{`已收款總額（${report.paidOrderCount} 筆）`}</span>
              <span className="s-stat-row__val">{formatCurrency(report.paidTotal)}</span>
            </div>
            <div className="s-stat-row">
              <span>{"尚未付款訂單（不計入金額）"}</span>
              <span className="s-stat-row__val">{`${report.unpaidOrderCount} 筆`}</span>
            </div>
            <div className="s-stat-row">
              <span>{"已作廢訂單數"}</span>
              <span className="s-stat-row__val">{`${report.voidedOrderCount} 筆`}</span>
            </div>
            <div className="s-stat-row">
              <span>{"應有現金（開店金額＋已收款總額）"}</span>
              <span className="s-stat-row__val s-stat-row__val--strong">
                {formatCurrency(report.expectedCash)}
              </span>
            </div>
            <form className="s-stat-row" onSubmit={handleSaveActualCash}>
              <label htmlFor={actualCashInputId}>{"實點現金（留空可清除）"}</label>
              <span className="s-stat-row__edit">
                <input
                  id={actualCashInputId}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  className="s-inline-input"
                  value={actualCashDraft}
                  onChange={(event) => {
                    actualCashActionIdRef.current = null;
                    actualCashDirtyRef.current = true;
                    setActualCashDraft(event.target.value);
                  }}
                  placeholder="輸入金額"
                />
                <button type="submit" className="c-btn c-btn--soft s-mini" disabled={savingActualCash}>
                  {"儲存"}
                </button>
              </span>
            </form>
            <div className="s-stat-row">
              <span>{"現金差額"}</span>
              <span className="s-stat-row__val">{renderCashDifferencePill(report.cashDifference)}</span>
            </div>
            <div className="s-stat-row">
              <span>{"預估總毛利"}</span>
              <span className="s-stat-row__val">
                {`${formatCurrency(report.totalGrossProfit)}（總成本 ${formatCurrency(report.totalCost)}）`}
              </span>
            </div>
          </div>
        </section>

        <section aria-label="各品項成本與毛利報表">
          <h2 className="c-head">{"各品項成本與毛利"}</h2>
          <p className="c-sub">{"成本僅管理頁與報表可見；售價與品項設定由櫃檯管理"}</p>

          <div className="c-list">
            <div className="s-table-wrap">
              <table className="s-table">
                <thead>
                  <tr>
                    <th scope="col">{"品項"}</th>
                    <th scope="col">{"售價"}</th>
                    <th scope="col">{"廚房"}</th>
                    <th scope="col">{"單位成本"}</th>
                    <th scope="col">{"售出數量"}</th>
                    <th scope="col">{"營收"}</th>
                    <th scope="col">{"總成本"}</th>
                    <th scope="col">{"毛利"}</th>
                  </tr>
                </thead>
                <tbody>
                  {combinedRows.length === 0 ? (
                    <tr>
                      <td colSpan={8}>{"目前尚無菜單品項"}</td>
                    </tr>
                  ) : (
                    combinedRows.map((row) => {
                      const draftValue = costDrafts[row.id] ?? "";
                      const isSaving = savingCostIds.has(row.id);

                      return (
                        <tr key={row.id}>
                          <td>
                            {row.name}
                            {row.paused ? <StatusPill tone="neutral" label="已暫停" /> : null}
                          </td>
                          <td>{row.price === null ? "—" : formatCurrency(row.price)}</td>
                          <td>{kitchenName(row.kitchen)}</td>
                          <td>
                            <span className="s-stat-row__edit">
                              <label htmlFor={`cost-${row.id}`} className="sr-only">
                                {`${row.name} 單位成本`}
                              </label>
                              <input
                                id={`cost-${row.id}`}
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                className="s-inline-input"
                                value={draftValue}
                                onChange={(event) => {
                                  costActionIdsRef.current.delete(row.id);
                                  dirtyCostIdsRef.current.add(row.id);
                                  setCostDrafts((prev) => ({
                                    ...prev,
                                    [row.id]: event.target.value,
                                  }));
                                }}
                                placeholder="未填"
                              />
                              <button
                                type="button"
                                className="c-btn c-btn--soft s-mini"
                                disabled={isSaving}
                                onClick={() => void handleSaveItemCost(row.id)}
                              >
                                {"儲存"}
                              </button>
                            </span>
                            {row.costUnset ? <StatusPill tone="warning" label="未填成本" /> : null}
                          </td>
                          <td>{row.soldQty}</td>
                          <td>{formatCurrency(row.revenue)}</td>
                          <td>{formatCurrency(row.totalCost)}</td>
                          <td
                            className={
                              row.grossProfit > 0 ? "s-pos" : row.grossProfit < 0 ? "s-neg" : ""
                            }
                          >
                            {formatCurrency(row.grossProfit)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {combinedRows.length > 0 ? (
                  <tfoot>
                    <tr>
                      <td colSpan={4}>{"合計"}</td>
                      <td>{totalSoldQty}</td>
                      <td>{formatCurrency(report.paidTotal)}</td>
                      <td>{formatCurrency(report.totalCost)}</td>
                      <td>{formatCurrency(report.totalGrossProfit)}</td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          </div>
        </section>

        <section aria-label="變更管理密碼">
          <h2 className="c-head">{"變更管理密碼"}</h2>
          <p className="c-sub">{"更新後，其他已登入的管理頁裝置將會登出並需重新輸入新密碼"}</p>

          <div className="c-list">
            <form className="s-form" onSubmit={handleChangePassword} noValidate>
              <div className="s-field">
                <label htmlFor={currentPasswordId} className="s-field__label">
                  {"目前管理密碼"}
                </label>
                <input
                  id={currentPasswordId}
                  type="password"
                  inputMode="numeric"
                  className="s-field__input"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => {
                    setCurrentPassword(event.target.value);
                    if (passwordError !== null) {
                      setPasswordError(null);
                    }
                  }}
                  required
                />
              </div>

              <div className="s-field">
                <label htmlFor={newPasswordId} className="s-field__label">
                  {`新管理密碼（至少 ${MIN_PASSCODE_LENGTH} 位數）`}
                </label>
                <input
                  id={newPasswordId}
                  type="password"
                  inputMode="numeric"
                  className="s-field__input"
                  autoComplete="new-password"
                  minLength={MIN_PASSCODE_LENGTH}
                  value={newPassword}
                  onChange={(event) => {
                    setNewPassword(event.target.value);
                    if (passwordError !== null) {
                      setPasswordError(null);
                    }
                  }}
                  required
                />
              </div>

              <div className="s-field">
                <label htmlFor={confirmPasswordId} className="s-field__label">
                  {"確認新管理密碼"}
                </label>
                <input
                  id={confirmPasswordId}
                  type="password"
                  inputMode="numeric"
                  className="s-field__input"
                  autoComplete="new-password"
                  minLength={MIN_PASSCODE_LENGTH}
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    if (passwordError !== null) {
                      setPasswordError(null);
                    }
                  }}
                  required
                />
              </div>

              {passwordError !== null ? (
                <div className="s-field__error" role="alert">
                  {passwordError}
                </div>
              ) : null}

              <button type="submit" className="c-btn c-btn--ink" disabled={savingPassword}>
                {savingPassword ? "更新中…" : "更新管理密碼"}
              </button>
            </form>
          </div>
        </section>

        <section aria-label="永久刪除所有記錄">
          <h2 className="c-head">{"永久刪除所有記錄"}</h2>
          <p className="c-sub">{"刪除所有訂單、開店金額、實點現金與操作紀錄，付款碼與取餐碼從頭發；菜單、成本與密碼保留"}</p>
          <div className="s-submit">
            <button type="button" className="c-btn c-btn--danger" onClick={() => setClearOpen(true)}>
              {"永久刪除所有記錄"}
            </button>
          </div>
        </section>
      </main>

      <Sheet
        open={clearOpen}
        title="永久刪除所有記錄"
        onClose={closeClearSheet}
        footer={
          <>
            <button type="submit" form={clearFormId} className="c-btn c-btn--danger" disabled={clearing}>
              {clearing ? "刪除中…" : "永久刪除"}
            </button>
            <button type="button" className="c-btn c-btn--soft" disabled={clearing} onClick={closeClearSheet}>
              {"取消"}
            </button>
          </>
        }
      >
        <form id={clearFormId} className="c-list" onSubmit={(event) => void handleClearRecords(event)} noValidate>
          <div className="s-form">
            <p>
              {`將永久刪除 ${report.paidOrderCount + report.unpaidOrderCount + report.voidedOrderCount} 張訂單與所有操作紀錄，無法復原。需要的話請先下載 CSV。`}
            </p>
            <div className="s-field">
              <label htmlFor={clearPasswordId} className="s-field__label">
                {"管理密碼"}
              </label>
              <input
                id={clearPasswordId}
                type="password"
                inputMode="numeric"
                className="s-field__input"
                autoComplete="current-password"
                value={clearPassword}
                onChange={(event) => {
                  setClearPassword(event.target.value);
                  if (clearError !== null) {
                    setClearError(null);
                  }
                }}
                required
              />
            </div>
            {clearError !== null ? (
              <div className="s-field__error" role="alert">
                {clearError}
              </div>
            ) : null}
          </div>
        </form>
      </Sheet>
    </div>
  );
}
