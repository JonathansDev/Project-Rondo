"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Button,
  Card,
  ConnectionBanner,
  StatusPill,
  useToast,
} from "@/components";
import {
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
import { formatCurrency, formatSignedCurrency } from "@/lib/format";
import { useRondoRealtime, type SnapshotForChannel } from "@/lib/ws";
import styles from "./admin.module.css";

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
      setPasswordError(`新密碼至少需 ${MIN_PASSCODE_LENGTH} 個字元`);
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
      <div className="surface-tool">
        <div className={styles.loadingCenter} role="status" aria-live="polite">
          {"載入管理報表中..."}
        </div>
      </div>
    );
  }

  return (
    <div className={`surface-tool ${styles.page}`}>
      <ConnectionBanner status={realtime.status} onRetry={realtime.reconnect} />

      <header className={styles.header}>
        <div className={`container-tool ${styles.headerInner}`}>
          <div>
            <h1 className="text-headline-4">{"管理後台"}</h1>
            <p className={styles.sectionSub}>{"成本設定、現金對帳與營業報表"}</p>
          </div>

          <div className={styles.headerActions}>
            <Button
              variant="primary"
              size="touch"
              loading={downloadingCsv}
              onClick={() => void handleDownloadCsv()}
            >
              {"下載報表 CSV"}
            </Button>
            <Button
              variant="secondary"
              size="touch"
              loading={loggingOut}
              onClick={() => void handleLogout()}
            >
              {"登出"}
            </Button>
          </div>
        </div>
      </header>

      <main className={`container-tool ${styles.main} stack-lg`}>
        {report.hasUnsetCosts ? (
          <div className={styles.warningBanner} role="status">
            {"尚有品項未填成本，報表中未填成本的品項暫以 $0 計算毛利。"}
          </div>
        ) : null}

        <section aria-label="現金與收店對帳摘要" className={styles.summaryGrid}>
          <Card padding="md" variant="elevated" className={styles.metricCard}>
            <div>
              <p className={styles.metricLabel}>{"開店金額"}</p>
              <p className={styles.metricValue}>{formatCurrency(report.openingCash)}</p>
              <p className={styles.metricCaption}>{"收銀台初始零用金（整數新台幣）"}</p>
            </div>
            <form className={styles.inlineForm} onSubmit={handleSaveOpeningCash}>
              <label htmlFor={openingCashInputId} className="sr-only">
                {"開店金額"}
              </label>
              <input
                id={openingCashInputId}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className={`rondo-input ${styles.inlineInput}`}
                value={openingCashDraft}
                onChange={(event) => {
                  openingCashActionIdRef.current = null;
                  openingCashDirtyRef.current = true;
                  setOpeningCashDraft(event.target.value);
                }}
                placeholder="輸入整數金額"
              />
              <Button type="submit" variant="secondary" size="touch" loading={savingOpeningCash}>
                {"儲存"}
              </Button>
            </form>
          </Card>

          <Card padding="md" variant="elevated" className={styles.metricCard}>
            <div>
              <p className={styles.metricLabel}>{"已收款總額"}</p>
              <p className={styles.metricValue}>{formatCurrency(report.paidTotal)}</p>
              <p className={styles.metricCaption}>
                {`共 ${report.paidOrderCount} 筆已付款訂單（不含未付款）`}
              </p>
            </div>
            <div className={styles.diffRow}>
              <span className={styles.metricCaption}>{"尚未付款訂單"}</span>
              <StatusPill
                tone={report.unpaidOrderCount > 0 ? "payment" : "neutral"}
                label={`${report.unpaidOrderCount} 筆（不計入金額）`}
              />
            </div>
          </Card>

          <Card
            padding="md"
            variant="elevated"
            className={`${styles.metricCard} ${styles.metricCardEmphasized}`}
          >
            <div>
              <p className={styles.metricLabel}>{"應有現金"}</p>
              <p className={`${styles.metricValue} ${styles.metricValueHero}`}>
                {formatCurrency(report.expectedCash)}
              </p>
              <p className={styles.metricCaption}>{"開店金額＋已收款總額"}</p>
            </div>
            <div className={styles.diffRow}>
              <span className={styles.metricCaption}>{"預估總毛利"}</span>
              <span className="tabular-nums text-body-3">
                {`${formatCurrency(report.totalGrossProfit)}（總成本 ${formatCurrency(report.totalCost)}）`}
              </span>
            </div>
          </Card>

          <Card padding="md" variant="elevated" className={styles.metricCard}>
            <div>
              <p className={styles.metricLabel}>{"實點現金與現金差額"}</p>
              <div className={styles.diffRow}>
                <p className={styles.metricValue}>
                  {report.actualCash === null ? "—" : formatCurrency(report.actualCash)}
                </p>
                {renderCashDifferencePill(report.cashDifference)}
              </div>
              <p className={styles.metricCaption}>{"輸入收店後點算的實際現金，可留空清除"}</p>
            </div>
            <form className={styles.inlineForm} onSubmit={handleSaveActualCash}>
              <label htmlFor={actualCashInputId} className="sr-only">
                {"實點現金"}
              </label>
              <input
                id={actualCashInputId}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className={`rondo-input ${styles.inlineInput}`}
                value={actualCashDraft}
                onChange={(event) => {
                  actualCashActionIdRef.current = null;
                  actualCashDirtyRef.current = true;
                  setActualCashDraft(event.target.value);
                }}
                placeholder="輸入實點現金（留空可清除）"
              />
              <Button type="submit" variant="secondary" size="touch" loading={savingActualCash}>
                {"儲存"}
              </Button>
            </form>
          </Card>
        </section>

        <section aria-label="各品項成本與毛利報表" className="stack-md">
          <div className={styles.sectionHeader}>
            <div>
              <h2 className="text-headline-5">{"各品項成本與毛利"}</h2>
              <p className={styles.sectionSub}>
                {"成本僅管理頁與報表可見；售價與品項設定由櫃檯管理"}
              </p>
            </div>
          </div>

          <Card padding="none" variant="elevated">
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th scope="col">{"品項"}</th>
                    <th scope="col" className={styles.numCol}>
                      {"售價"}
                    </th>
                    <th scope="col">{"廚房"}</th>
                    <th scope="col">{"單位成本"}</th>
                    <th scope="col" className={styles.numCol}>
                      {"售出數量"}
                    </th>
                    <th scope="col" className={styles.numCol}>
                      {"營收"}
                    </th>
                    <th scope="col" className={styles.numCol}>
                      {"總成本"}
                    </th>
                    <th scope="col" className={styles.numCol}>
                      {"毛利"}
                    </th>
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
                            <div className={styles.itemNameCell}>
                              <span className={styles.itemNameText}>{row.name}</span>
                              {row.paused ? <StatusPill tone="neutral" label="已暫停" /> : null}
                            </div>
                          </td>
                          <td className={styles.numCol}>
                            {row.price === null ? "—" : formatCurrency(row.price)}
                          </td>
                          <td>{`廚房 ${row.kitchen}`}</td>
                          <td>
                            <div className={styles.costCell}>
                              <div className={styles.costInputRow}>
                                <label htmlFor={`cost-${row.id}`} className="sr-only">
                                  {`${row.name} 單位成本`}
                                </label>
                                <input
                                  id={`cost-${row.id}`}
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  className={`rondo-input ${styles.costInput}`}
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
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  loading={isSaving}
                                  onClick={() => void handleSaveItemCost(row.id)}
                                >
                                  {"儲存"}
                                </Button>
                              </div>
                              {row.costUnset ? (
                                <div>
                                  <StatusPill tone="warning" label="未填成本" />
                                </div>
                              ) : null}
                            </div>
                          </td>
                          <td className={styles.numCol}>{row.soldQty}</td>
                          <td className={styles.numCol}>{formatCurrency(row.revenue)}</td>
                          <td className={styles.numCol}>{formatCurrency(row.totalCost)}</td>
                          <td
                            className={`${styles.numCol} ${
                              row.grossProfit > 0
                                ? styles.profitPositive
                                : row.grossProfit < 0
                                  ? styles.profitNegative
                                  : ""
                            }`}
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
                      <td className={styles.numCol}>{totalSoldQty}</td>
                      <td className={styles.numCol}>{formatCurrency(report.paidTotal)}</td>
                      <td className={styles.numCol}>{formatCurrency(report.totalCost)}</td>
                      <td className={styles.numCol}>{formatCurrency(report.totalGrossProfit)}</td>
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          </Card>
        </section>

        <section aria-label="變更管理密碼" className="stack-md">
          <div>
            <h2 className="text-headline-5">{"變更管理密碼"}</h2>
            <p className={styles.sectionSub}>
              {"更新後，其他已登入的管理頁裝置將會登出並需重新輸入新密碼"}
            </p>
          </div>

          <Card padding="lg" variant="elevated">
            <form className={styles.passwordForm} onSubmit={handleChangePassword} noValidate>
              <div className="rondo-field">
                <label htmlFor={currentPasswordId} className="rondo-field-label">
                  {"目前管理密碼"}
                </label>
                <input
                  id={currentPasswordId}
                  type="password"
                  inputMode="numeric"
                  className="rondo-input"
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

              <div className="rondo-field">
                <label htmlFor={newPasswordId} className="rondo-field-label">
                  {`新管理密碼（至少 ${MIN_PASSCODE_LENGTH} 碼）`}
                </label>
                <input
                  id={newPasswordId}
                  type="password"
                  inputMode="numeric"
                  className="rondo-input"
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

              <div className="rondo-field">
                <label htmlFor={confirmPasswordId} className="rondo-field-label">
                  {"確認新管理密碼"}
                </label>
                <input
                  id={confirmPasswordId}
                  type="password"
                  inputMode="numeric"
                  className="rondo-input"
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
                <div className={styles.errorBox} role="alert">
                  {passwordError}
                </div>
              ) : null}

              <div>
                <Button type="submit" variant="primary" size="touch" loading={savingPassword}>
                  {"更新管理密碼"}
                </Button>
              </div>
            </form>
          </Card>
        </section>
      </main>
    </div>
  );
}
