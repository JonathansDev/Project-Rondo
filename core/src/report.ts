import {
  ORDER_STATUS_LABELS,
  type AdminReport,
  type AdminReportItem,
  type DomainState,
  type InternalMenuItem,
  type InternalOrder,
  type OrderItemSnapshot,
} from "./types.ts";

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const CSV_BOM = "\uFEFF";
const FORMULA_TRIGGER_PATTERN = /^[=+\-@\t\r]|^ +[=+\-@]/;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function compareMenuItems(a: InternalMenuItem, b: InternalMenuItem): number {
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.id.localeCompare(b.id);
}

function formatOrderItemForCsv(item: OrderItemSnapshot): string {
  const detailParts: string[] = [];
  if (item.selectedOptions.length > 0) {
    const optionSummary = item.selectedOptions
      .map((group) => {
        const labels = group.choices.map((choice) => choice.label).join("、");
        return `${group.groupTitle}:${labels}`;
      })
      .join(" / ");
    detailParts.push(optionSummary);
  }
  if (item.note.length > 0) {
    detailParts.push(`備註:${item.note}`);
  }
  const suffix = detailParts.length > 0 ? `(${detailParts.join("；")})` : "";
  return `${item.name}${suffix} x${item.qty}`;
}

export function formatTaipeiTimestamp(ms: number): string {
  const shifted = new Date(ms + TAIPEI_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  const hours = pad2(shifted.getUTCHours());
  const minutes = pad2(shifted.getUTCMinutes());
  const seconds = pad2(shifted.getUTCSeconds());
  return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
}

export function sanitizeCsvCell(raw: string): string {
  const safe = FORMULA_TRIGGER_PATTERN.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * A CSV cell: text, which may hold what someone typed and so gets the
 * formula guard, or a whole number the system calculated itself, which is
 * written as a plain number so Excel can add it up (a shortfall reads -40,
 * not '-40). A number cannot carry a formula.
 */
type CsvCell = string | number;

function formatCsvCell(cell: CsvCell): string {
  if (typeof cell === "number" && Number.isSafeInteger(cell)) {
    return String(cell);
  }
  return sanitizeCsvCell(String(cell));
}

function formatCsvRow(cells: readonly CsvCell[]): string {
  return cells.map((cell) => formatCsvCell(cell)).join(",");
}

export function generateAdminReport(state: DomainState): AdminReport {
  let paidOrderCount = 0;
  let unpaidOrderCount = 0;
  let voidedOrderCount = 0;
  let paidTotal = 0;

  const salesByMenuItem = new Map<string, { soldQty: number; revenue: number }>();

  for (const order of Object.values(state.orders)) {
    if (order.status === "waiting_payment") {
      unpaidOrderCount += 1;
      continue;
    }
    if (order.status === "voided") {
      voidedOrderCount += 1;
      continue;
    }

    paidOrderCount += 1;
    paidTotal += order.total;

    for (const item of order.items) {
      const current = salesByMenuItem.get(item.menuItemId);
      if (current) {
        current.soldQty += item.qty;
        current.revenue += item.subtotal;
      } else {
        salesByMenuItem.set(item.menuItemId, {
          soldQty: item.qty,
          revenue: item.subtotal,
        });
      }
    }
  }

  const sortedMenu = Object.values(state.menu).sort(compareMenuItems);
  const items: AdminReportItem[] = [];
  let totalCost = 0;
  let hasUnsetCosts = false;

  for (const menuItem of sortedMenu) {
    const sales = salesByMenuItem.get(menuItem.id);
    const soldQty = sales?.soldQty ?? 0;
    const revenue = sales?.revenue ?? 0;
    const unitCost = menuItem.cost;
    const costUnset = unitCost === null;
    if (costUnset) {
      hasUnsetCosts = true;
    }
    const effectiveUnitCost = unitCost ?? 0;
    const itemTotalCost = soldQty * effectiveUnitCost;
    const grossProfit = revenue - itemTotalCost;

    totalCost += itemTotalCost;
    items.push({
      menuItemId: menuItem.id,
      name: menuItem.name,
      kitchen: menuItem.kitchen,
      paused: menuItem.paused,
      soldQty,
      revenue,
      unitCost,
      effectiveUnitCost,
      costUnset,
      totalCost: itemTotalCost,
      grossProfit,
    });
  }

  const openingCash = state.cash.openingCash;
  const expectedCash = openingCash + paidTotal;
  const actualCash = state.cash.actualCash;
  const cashDifference = actualCash === null ? null : actualCash - expectedCash;
  const totalGrossProfit = paidTotal - totalCost;

  return {
    openingCash,
    paidOrderCount,
    paidTotal,
    expectedCash,
    actualCash,
    cashDifference,
    unpaidOrderCount,
    voidedOrderCount,
    totalCost,
    totalGrossProfit,
    hasUnsetCosts,
    items,
  };
}

export function generateReportCsv(state: DomainState): string {
  const report = generateAdminReport(state);
  const sortedOrders: InternalOrder[] = Object.values(state.orders).sort((a, b) => {
    if (a.createdAt !== b.createdAt) {
      return a.createdAt - b.createdAt;
    }
    return a.id.localeCompare(b.id);
  });

  const rows: string[] = [
    formatCsvRow([
      "付款碼",
      "取餐碼",
      "品項與數量",
      "訂單備註",
      "總額",
      "狀態",
      "下單時間",
      "付款時間",
    ]),
  ];

  for (const order of sortedOrders) {
    const itemsText = order.items.map(formatOrderItemForCsv).join("; ");
    rows.push(
      formatCsvRow([
        order.paymentCode ?? "",
        order.pickupCode ?? "",
        itemsText,
        order.note,
        order.total,
        ORDER_STATUS_LABELS[order.status],
        formatTaipeiTimestamp(order.createdAt),
        order.paidAt === null ? "" : formatTaipeiTimestamp(order.paidAt),
      ]),
    );
  }

  rows.push("");
  rows.push(formatCsvRow(["摘要項目", "數值"]));
  rows.push(formatCsvRow(["開店金額", report.openingCash]));
  rows.push(formatCsvRow(["已收款總額", report.paidTotal]));
  rows.push(formatCsvRow(["應有現金", report.expectedCash]));
  rows.push(
    formatCsvRow([
      "實點現金",
      report.actualCash === null ? "未填" : report.actualCash,
    ]),
  );
  rows.push(
    formatCsvRow([
      "現金差額",
      report.cashDifference === null ? "未填" : report.cashDifference,
    ]),
  );
  rows.push(formatCsvRow(["未付款訂單數", report.unpaidOrderCount]));
  rows.push(formatCsvRow(["已作廢訂單數", report.voidedOrderCount]));

  return `${CSV_BOM}${rows.join("\r\n")}\r\n`;
}
