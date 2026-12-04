"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button, Card, Modal } from "@/components";
import {
  API_ERROR_CODES,
  MAX_ITEM_QTY,
  MAX_NOTE_LENGTH,
  MIN_ITEM_QTY,
  createActionId,
  createDirectOrder,
  createOrder,
  getPublicMenu,
  type ApiClientError,
  type CounterOrderView,
  type CreateOrderItemRequest,
  type CustomerOrderView,
  type MenuOptionGroup,
  type PriceMismatchItem,
  type PublicMenuItem,
  type PublicMenuResponse,
  type SelectedOptionInput,
  type SelectedOptionSnapshot,
} from "@/lib/api";
import { formatCurrency, formatPriceDelta, formatSelectedOptions } from "@/lib/format";
import { unlockAudio } from "@/lib/sound";

export interface OrderFlowProps {
  mode: "customer" | "counter-direct";
  onCustomerOrderSubmitted?: (order: CustomerOrderView) => void;
  onDirectOrderSubmitted?: (order: CounterOrderView) => void;
}

interface CartLine {
  readonly lineId: string;
  readonly menuItemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
  readonly selectedOptions: readonly SelectedOptionInput[];
  readonly selectedOptionSnapshots: readonly SelectedOptionSnapshot[];
  readonly note: string;
}

interface PriceChangeNotice {
  readonly message: string;
  readonly changes: readonly PriceMismatchItem[];
  readonly unavailableNames: readonly string[];
}

const ALL_CATEGORY_KEY = "__ALL__";

const ORDER_FLOW_STYLES = `
.rondo-orderflow {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.rondo-orderflow--with-bar {
  padding-bottom: calc(var(--space-24) + env(safe-area-inset-bottom));
}

.rondo-cat-tabs {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow-x: auto;
  padding-block: var(--space-1);
  scrollbar-width: none;
}

.rondo-cat-tabs::-webkit-scrollbar {
  display: none;
}

.rondo-cat-tab {
  flex-shrink: 0;
  min-height: var(--target-min);
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-full);
  border: 1px solid var(--border-secondary);
  background-color: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: var(--text-body-3);
  font-weight: var(--weight-medium);
  cursor: pointer;
  white-space: nowrap;
  transition:
    background-color var(--duration-hover) ease-in-out,
    border-color var(--duration-hover) ease-in-out,
    color var(--duration-hover) ease-in-out;
}

.rondo-cat-tab:hover {
  border-color: var(--border-primary);
  color: var(--text-primary);
}

.rondo-cat-tab--active {
  background-color: var(--button-primary-bg);
  border-color: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font-weight: var(--weight-semibold);
}

.rondo-menu-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--space-3);
}

@media (min-width: 640px) {
  .rondo-menu-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-4);
  }
}

.rondo-menu-item-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  width: 100%;
  min-height: var(--target-glove-lg);
  padding: var(--space-4);
  text-align: left;
  background-color: var(--bg-secondary);
  border: 1px solid var(--border-secondary);
  border-radius: var(--radius-lg);
  cursor: pointer;
  transition:
    border-color var(--duration-hover) ease-in-out,
    background-color var(--duration-hover) ease-in-out;
}

.rondo-menu-item-btn:hover {
  border-color: var(--border-primary);
}

.rondo-menu-item-btn:active {
  background-color: var(--fill-hover);
}

.rondo-menu-item-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
  flex: 1 1 auto;
}

.rondo-menu-item-title {
  font-size: var(--text-body-2);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
  word-break: break-word;
}

.rondo-menu-item-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-label);
  color: var(--text-tertiary);
}

.rondo-menu-item-right {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-shrink: 0;
}

.rondo-menu-item-price {
  font-size: var(--text-body-2);
  font-weight: var(--weight-bold);
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}

.rondo-menu-item-add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--target-min);
  min-height: var(--target-min);
  padding-inline: var(--space-3);
  border-radius: var(--radius-button);
  background-color: var(--bg-tertiary);
  color: var(--text-primary);
  font-size: var(--text-label);
  font-weight: var(--weight-semibold);
}

.rondo-item-qty-pill {
  display: inline-flex;
  align-items: center;
  padding: var(--space-0-5) var(--space-2);
  border-radius: var(--radius-full);
  background-color: var(--info-bg);
  border: 1px solid var(--info-border);
  color: var(--info);
  font-size: var(--text-small);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
}

.rondo-option-group {
  border: 0;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.rondo-option-group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.rondo-option-group-title {
  font-size: var(--text-body-3);
  font-weight: var(--weight-semibold);
  color: var(--text-primary);
}

.rondo-option-badges {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.rondo-badge-required {
  padding: var(--space-0-5) var(--space-2);
  border-radius: var(--radius-full);
  background-color: var(--warning-bg);
  border: 1px solid var(--warning-border);
  color: var(--warning);
  font-size: var(--text-small);
  font-weight: var(--weight-semibold);
}

.rondo-badge-hint {
  padding: var(--space-0-5) var(--space-2);
  border-radius: var(--radius-full);
  background-color: var(--bg-tertiary);
  color: var(--text-tertiary);
  font-size: var(--text-small);
  font-weight: var(--weight-medium);
}

.rondo-choice-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.rondo-choice-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  min-height: var(--target-min);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-secondary);
  background-color: var(--bg-secondary);
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--duration-fast) ease-in-out,
    background-color var(--duration-fast) ease-in-out;
}

.rondo-choice-row:hover {
  border-color: var(--border-primary);
}

.rondo-choice-row--selected {
  border-color: var(--focus-ring);
  background-color: var(--info-bg);
}

.rondo-choice-left {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  flex: 1 1 auto;
}

.rondo-choice-indicator {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--border-primary);
  background-color: var(--bg-raised);
  color: var(--button-primary-fg);
  font-size: var(--text-small);
  font-weight: var(--weight-bold);
}

.rondo-choice-indicator--single {
  border-radius: var(--radius-full);
}

.rondo-choice-indicator--multi {
  border-radius: var(--radius-xs);
}

.rondo-choice-indicator--checked {
  border-color: var(--fill-accent);
  background-color: var(--fill-accent);
  color: #ffffff;
}

.rondo-choice-delta {
  flex-shrink: 0;
  font-size: var(--text-caption);
  font-weight: var(--weight-semibold);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.rondo-stepper {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.rondo-stepper-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: var(--target-min);
  min-height: var(--target-min);
  padding: 0;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-primary);
  background-color: var(--bg-secondary);
  color: var(--text-primary);
  font-size: var(--text-body-2);
  font-weight: var(--weight-bold);
  cursor: pointer;
}

.rondo-stepper-btn:hover:not(:disabled) {
  background-color: var(--bg-tertiary);
}

.rondo-stepper-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.rondo-stepper-val {
  min-width: var(--space-8);
  text-align: center;
  font-size: var(--text-body-2);
  font-weight: var(--weight-bold);
  font-variant-numeric: tabular-nums;
}

.rondo-modal-footer-stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  width: 100%;
}

.rondo-sticky-cart-wrap {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: var(--z-sticky);
  padding: var(--space-3) var(--space-4);
  padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom));
  background-color: var(--bg-raised);
  border-top: 1px solid var(--border-secondary);
  box-shadow: var(--shadow-float);
}

.rondo-sticky-cart-inner {
  max-width: var(--width-public-max);
  margin-inline: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}

.rondo-sticky-cart-summary {
  display: flex;
  flex-direction: column;
  gap: var(--space-0-5);
}

.rondo-sticky-cart-count {
  font-size: var(--text-label);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.rondo-sticky-cart-total {
  font-size: var(--text-headline-5);
  font-weight: var(--weight-bold);
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}

.rondo-banner-alert {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  border: 1px solid var(--danger-border);
  background-color: var(--danger-bg);
  color: var(--danger);
  font-size: var(--text-body-3);
}

.rondo-banner-warning {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  border: 1px solid var(--warning-border);
  background-color: var(--warning-bg);
  color: var(--warning);
  font-size: var(--text-body-3);
}

.rondo-confirm-line {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding-block: var(--space-4);
  border-bottom: 1px solid var(--border-tertiary);
}

.rondo-confirm-line:last-child {
  border-bottom: 0;
}

.rondo-confirm-actions {
  display: flex;
  flex-direction: column-reverse;
  gap: var(--space-3);
}

@media (min-width: 640px) {
  .rondo-confirm-actions {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
  }
}
`;

function nextLineId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function deriveCategories(items: readonly PublicMenuItem[]): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const item of items) {
    if (item.category !== null && item.category.length > 0 && !seen.has(item.category)) {
      seen.add(item.category);
      categories.push(item.category);
    }
  }
  return categories;
}

function buildSelectedOptions(
  optionGroups: readonly MenuOptionGroup[],
  selections: Readonly<Record<string, readonly string[]>>,
): {
  readonly inputs: readonly SelectedOptionInput[];
  readonly snapshots: readonly SelectedOptionSnapshot[];
  readonly priceDeltaSum: number;
} {
  const inputs: SelectedOptionInput[] = [];
  const snapshots: SelectedOptionSnapshot[] = [];
  let priceDeltaSum = 0;

  for (const group of optionGroups) {
    const rawSelectedIds = selections[group.id] ?? [];
    if (rawSelectedIds.length === 0) {
      continue;
    }
    const selectedSet = new Set(rawSelectedIds);
    const orderedChoices = group.choices.filter((choice) => selectedSet.has(choice.id));
    if (orderedChoices.length === 0) {
      continue;
    }

    inputs.push({
      groupId: group.id,
      choiceIds: orderedChoices.map((choice) => choice.id),
    });
    snapshots.push({
      groupId: group.id,
      groupTitle: group.title,
      choices: orderedChoices.map((choice) => {
        priceDeltaSum += choice.priceDelta;
        return {
          choiceId: choice.id,
          label: choice.label,
          priceDelta: choice.priceDelta,
        };
      }),
    });
  }

  return { inputs, snapshots, priceDeltaSum };
}

function canonicalOptionsKey(options: readonly SelectedOptionInput[]): string {
  return options
    .map((group) => `${group.groupId}:${group.choiceIds.join(",")}`)
    .join("|");
}

function reconcileCartLineWithMenu(
  line: CartLine,
  freshItem: PublicMenuItem,
): CartLine {
  const selectionMap: Record<string, readonly string[]> = {};
  for (const opt of line.selectedOptions) {
    selectionMap[opt.groupId] = opt.choiceIds;
  }
  const built = buildSelectedOptions(freshItem.optionGroups, selectionMap);
  return {
    ...line,
    name: freshItem.name,
    unitPrice: freshItem.price + built.priceDeltaSum,
    selectedOptions: built.inputs,
    selectedOptionSnapshots: built.snapshots,
  };
}

export function OrderFlow({
  mode,
  onCustomerOrderSubmitted,
  onDirectOrderSubmitted,
}: OrderFlowProps) {
  const [menuData, setMenuData] = useState<PublicMenuResponse | null>(null);
  const [menuLoading, setMenuLoading] = useState(true);
  const [menuError, setMenuError] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<string>(ALL_CATEGORY_KEY);
  const [cart, setCart] = useState<readonly CartLine[]>([]);
  const [orderNote, setOrderNote] = useState("");
  const [step, setStep] = useState<"menu" | "confirm">("menu");

  // Active item customization modal state
  const [activeItem, setActiveItem] = useState<PublicMenuItem | null>(null);
  const [draftSelections, setDraftSelections] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [draftQty, setDraftQty] = useState<number>(1);
  const [draftNote, setDraftNote] = useState<string>("");

  // Cart line waiting for the remove confirmation
  const [lineToRemoveId, setLineToRemoveId] = useState<string | null>(null);

  // Submission state with stable actionId across retries for the same cart payload
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [priceChangeNotice, setPriceChangeNotice] = useState<PriceChangeNotice | null>(null);
  const submitActionIdRef = useRef<string>(createActionId());

  const resetSubmitActionId = useCallback(() => {
    submitActionIdRef.current = createActionId();
  }, []);

  const loadMenu = useCallback(async (signal?: AbortSignal) => {
    setMenuLoading(true);
    setMenuError(null);
    const res = await getPublicMenu(signal);
    if (signal?.aborted) {
      return;
    }
    if (!res.ok) {
      setMenuError(res.error.message);
      setMenuLoading(false);
      return;
    }
    setMenuData(res.data);
    setMenuLoading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadMenu(controller.signal);
    return () => controller.abort();
  }, [loadMenu]);

  useEffect(() => {
    if (!menuData?.categoriesEnabled || menuData.categories.length === 0) {
      setSelectedCategory(ALL_CATEGORY_KEY);
      return;
    }
    if (
      selectedCategory !== ALL_CATEGORY_KEY &&
      !menuData.categories.includes(selectedCategory)
    ) {
      setSelectedCategory(ALL_CATEGORY_KEY);
    }
  }, [menuData, selectedCategory]);

  useEffect(() => {
    if (cart.length === 0 && step === "confirm") {
      setStep("menu");
    }
  }, [cart.length, step]);

  const showCategoryTabs = Boolean(
    menuData?.categoriesEnabled && menuData.categories.length > 0,
  );

  const visibleItems = useMemo(() => {
    if (!menuData) {
      return [];
    }
    if (!showCategoryTabs || selectedCategory === ALL_CATEGORY_KEY) {
      return menuData.items;
    }
    return menuData.items.filter((item) => item.category === selectedCategory);
  }, [menuData, selectedCategory, showCategoryTabs]);

  const qtyByMenuItem = useMemo(() => {
    const counts = new Map<string, number>();
    for (const line of cart) {
      counts.set(line.menuItemId, (counts.get(line.menuItemId) ?? 0) + line.qty);
    }
    return counts;
  }, [cart]);

  const totalItemCount = useMemo(
    () => cart.reduce((sum, line) => sum + line.qty, 0),
    [cart],
  );

  const cartTotal = useMemo(
    () => cart.reduce((sum, line) => sum + line.unitPrice * line.qty, 0),
    [cart],
  );

  const openItemModal = (item: PublicMenuItem): void => {
    setActiveItem(item);
    setDraftSelections({});
    setDraftQty(1);
    setDraftNote("");
  };

  const closeItemModal = (): void => {
    setActiveItem(null);
  };

  const activeItemExistingQty = activeItem ? (qtyByMenuItem.get(activeItem.id) ?? 0) : 0;
  const activeItemRemainingQty = Math.max(0, MAX_ITEM_QTY - activeItemExistingQty);

  const draftBuilt = useMemo(() => {
    if (!activeItem) {
      return { inputs: [] as readonly SelectedOptionInput[], snapshots: [] as readonly SelectedOptionSnapshot[], priceDeltaSum: 0 };
    }
    return buildSelectedOptions(activeItem.optionGroups, draftSelections);
  }, [activeItem, draftSelections]);

  const draftUnitPrice = activeItem ? activeItem.price + draftBuilt.priceDeltaSum : 0;
  const draftSubtotal = draftUnitPrice * draftQty;

  const missingRequiredGroupCount = useMemo(() => {
    if (!activeItem) {
      return 0;
    }
    let missing = 0;
    for (const group of activeItem.optionGroups) {
      if (group.required && (draftSelections[group.id]?.length ?? 0) === 0) {
        missing += 1;
      }
    }
    return missing;
  }, [activeItem, draftSelections]);

  const toggleChoice = (group: MenuOptionGroup, choiceId: string): void => {
    setDraftSelections((prev) => {
      const current = prev[group.id] ?? [];
      if (group.selectionType === "single") {
        if (!group.required && current.length === 1 && current[0] === choiceId) {
          return { ...prev, [group.id]: [] };
        }
        return { ...prev, [group.id]: [choiceId] };
      }
      const exists = current.includes(choiceId);
      const next = exists ? current.filter((id) => id !== choiceId) : [...current, choiceId];
      return { ...prev, [group.id]: next };
    });
  };

  const handleAddToCart = (): void => {
    if (!activeItem) {
      return;
    }
    if (missingRequiredGroupCount > 0 || activeItemRemainingQty < MIN_ITEM_QTY) {
      return;
    }
    const clampedQty = Math.min(Math.max(draftQty, MIN_ITEM_QTY), activeItemRemainingQty);
    const trimmedNote = draftNote.trim().slice(0, MAX_NOTE_LENGTH);
    const newOptionsKey = canonicalOptionsKey(draftBuilt.inputs);

    setCart((prev) => {
      const matchIndex = prev.findIndex(
        (line) =>
          line.menuItemId === activeItem.id &&
          canonicalOptionsKey(line.selectedOptions) === newOptionsKey &&
          line.note === trimmedNote,
      );
      if (matchIndex >= 0) {
        const existing = prev[matchIndex];
        if (existing) {
          const updated: CartLine = {
            ...existing,
            qty: existing.qty + clampedQty,
            unitPrice: draftUnitPrice,
            selectedOptionSnapshots: draftBuilt.snapshots,
          };
          return prev.map((line, index) => (index === matchIndex ? updated : line));
        }
      }
      const nextLine: CartLine = {
        lineId: nextLineId(),
        menuItemId: activeItem.id,
        name: activeItem.name,
        qty: clampedQty,
        unitPrice: draftUnitPrice,
        selectedOptions: draftBuilt.inputs,
        selectedOptionSnapshots: draftBuilt.snapshots,
        note: trimmedNote,
      };
      return [...prev, nextLine];
    });

    resetSubmitActionId();
    setPriceChangeNotice(null);
    setSubmitError(null);
    closeItemModal();
  };

  const handleAdjustLineQty = (lineId: string, delta: number): void => {
    setCart((prev) => {
      const target = prev.find((line) => line.lineId === lineId);
      if (!target) {
        return prev;
      }
      if (delta > 0) {
        const totalForItem = prev
          .filter((line) => line.menuItemId === target.menuItemId)
          .reduce((sum, line) => sum + line.qty, 0);
        if (totalForItem >= MAX_ITEM_QTY) {
          return prev;
        }
      }
      const nextQty = target.qty + delta;
      return nextQty < MIN_ITEM_QTY
        ? prev.filter((line) => line.lineId !== lineId)
        : prev.map((line) => (line.lineId === lineId ? { ...line, qty: nextQty } : line));
    });
    resetSubmitActionId();
    setPriceChangeNotice(null);
    setSubmitError(null);
  };

  const handleRemoveLine = (lineId: string): void => {
    setLineToRemoveId(null);
    setCart((prev) => prev.filter((line) => line.lineId !== lineId));
    resetSubmitActionId();
    setPriceChangeNotice(null);
    setSubmitError(null);
  };

  const lineToRemoveLine = cart.find((line) => line.lineId === lineToRemoveId) ?? null;

  const handleOrderNoteChange = (value: string): void => {
    setOrderNote(value);
    resetSubmitActionId();
    setSubmitError(null);
  };

  const handleSubmitOrder = async (): Promise<void> => {
    if (submitting || cart.length === 0) {
      return;
    }

    if (mode === "customer") {
      // Unlock Web Audio synchronously inside the user gesture for iOS Safari (Rule 13).
      void unlockAudio();
    }

    setSubmitting(true);
    setSubmitError(null);
    setPriceChangeNotice(null);

    const requestItems: CreateOrderItemRequest[] = cart.map((line) => ({
      menuItemId: line.menuItemId,
      qty: line.qty,
      expectedUnitPrice: line.unitPrice,
      ...(line.selectedOptions.length > 0 ? { selectedOptions: line.selectedOptions } : {}),
      ...(line.note.length > 0 ? { note: line.note } : {}),
    }));

    const trimmedOrderNote = orderNote.trim();
    const payload = {
      actionId: submitActionIdRef.current,
      items: requestItems,
      ...(trimmedOrderNote.length > 0 ? { note: trimmedOrderNote } : {}),
    };

    const handleFailure = (error: ApiClientError): void => {
      if (error.code === API_ERROR_CODES.PRICE_MISMATCH && error.priceMismatch) {
        const freshItems = error.priceMismatch.menu;
        const freshById = new Map(freshItems.map((item) => [item.id, item]));
        const unavailableNames = cart
          .filter((line) => !freshById.has(line.menuItemId))
          .map((line) => line.name);

        setMenuData((prev) => ({
          version: prev?.version ?? 0,
          categoriesEnabled: prev?.categoriesEnabled ?? false,
          categories: deriveCategories(freshItems),
          items: freshItems,
        }));

        setCart((prev) =>
          prev.map((line) => {
            const fresh = freshById.get(line.menuItemId);
            return fresh ? reconcileCartLineWithMenu(line, fresh) : line;
          }),
        );

        resetSubmitActionId();
        setPriceChangeNotice({
          message: "菜單價格已更新，已為您換成最新金額，請確認後再送出訂單。",
          changes: error.priceMismatch.priceChanges,
          unavailableNames,
        });
        return;
      }

      if (
        error.code === API_ERROR_CODES.ITEM_PAUSED ||
        error.code === API_ERROR_CODES.ITEM_NOT_FOUND
      ) {
        resetSubmitActionId();
        void loadMenu();
      }

      setSubmitError(
        error.code === "NETWORK_ERROR"
          ? "網路連線異常，請再試一次（系統會保留同一筆送出紀錄，不會重複下單）。"
          : error.message,
      );
    };

    const resetAfterSuccess = (): void => {
      setCart([]);
      setOrderNote("");
      setStep("menu");
      setPriceChangeNotice(null);
      setSubmitError(null);
      resetSubmitActionId();
    };

    if (mode === "customer") {
      const res = await createOrder(payload);
      setSubmitting(false);
      if (res.ok) {
        resetAfterSuccess();
        onCustomerOrderSubmitted?.(res.data.order);
        return;
      }
      handleFailure(res.error);
      return;
    }

    const res = await createDirectOrder(payload);
    setSubmitting(false);
    if (res.ok) {
      resetAfterSuccess();
      onDirectOrderSubmitted?.(res.data.order);
      return;
    }
    handleFailure(res.error);
  };

  const footerStackStyle: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "var(--space-3)",
    width: "100%",
  };

  return (
    <div
      className={`rondo-orderflow${
        step === "menu" && cart.length > 0 ? " rondo-orderflow--with-bar" : ""
      }`}
    >
      <style>{ORDER_FLOW_STYLES}</style>

      {step === "menu" ? (
        <>
          {menuLoading && menuData === null ? (
            <Card padding="lg">
              <p className="text-body-2 text-secondary">{"正在載入菜單…"}</p>
            </Card>
          ) : menuError !== null && menuData === null ? (
            <Card padding="lg" className="stack-md">
              <p className="text-body-2" role="alert">
                {menuError}
              </p>
              <div>
                <Button variant="secondary" onClick={() => void loadMenu()}>
                  {"重新載入菜單"}
                </Button>
              </div>
            </Card>
          ) : menuData && menuData.items.length === 0 ? (
            <Card padding="lg" className="stack-sm">
              <p className="text-body-2 text-secondary">{"目前尚無可點購的品項。"}</p>
              <div>
                <Button variant="secondary" onClick={() => void loadMenu()}>
                  {"重新整理"}
                </Button>
              </div>
            </Card>
          ) : menuData ? (
            <>
              {showCategoryTabs ? (
                <div className="rondo-cat-tabs" role="tablist" aria-label="菜單分類">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedCategory === ALL_CATEGORY_KEY}
                    className={`rondo-cat-tab${
                      selectedCategory === ALL_CATEGORY_KEY ? " rondo-cat-tab--active" : ""
                    }`}
                    onClick={() => setSelectedCategory(ALL_CATEGORY_KEY)}
                  >
                    {"全部"}
                  </button>
                  {menuData.categories.map((category) => (
                    <button
                      key={category}
                      type="button"
                      role="tab"
                      aria-selected={selectedCategory === category}
                      className={`rondo-cat-tab${
                        selectedCategory === category ? " rondo-cat-tab--active" : ""
                      }`}
                      onClick={() => setSelectedCategory(category)}
                    >
                      {category}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="rondo-menu-grid">
                {visibleItems.map((item) => {
                  const selectedQty = qtyByMenuItem.get(item.id) ?? 0;
                  const hasRequiredOptions = item.optionGroups.some((g) => g.required);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="rondo-menu-item-btn"
                      onClick={() => openItemModal(item)}
                    >
                      <div className="rondo-menu-item-main">
                        <span className="rondo-menu-item-title">{item.name}</span>
                        <div className="rondo-menu-item-meta">
                          {showCategoryTabs &&
                          selectedCategory === ALL_CATEGORY_KEY &&
                          item.category ? (
                            <span>{item.category}</span>
                          ) : null}
                          {item.optionGroups.length > 0 ? (
                            <span>{hasRequiredOptions ? "含必選選項" : "可選配料／客製"}</span>
                          ) : null}
                          {selectedQty > 0 ? (
                            <span className="rondo-item-qty-pill">{`購物車 ${selectedQty} 份`}</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="rondo-menu-item-right">
                        <span className="rondo-menu-item-price">
                          {formatCurrency(item.price)}
                        </span>
                        <span className="rondo-menu-item-add" aria-hidden="true">
                          {"選擇"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}

          {cart.length > 0 ? (
            <div className="rondo-sticky-cart-wrap" role="region" aria-label="購物車摘要">
              <div className="rondo-sticky-cart-inner">
                <div className="rondo-sticky-cart-summary">
                  <span className="rondo-sticky-cart-count">{`共 ${totalItemCount} 份餐點`}</span>
                  <span className="rondo-sticky-cart-total">{formatCurrency(cartTotal)}</span>
                </div>
                <Button
                  variant="clay"
                  size="lg"
                  onClick={() => {
                    setStep("confirm");
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                >
                  {"查看購物車／結帳"}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <section className="stack-lg" aria-label="確認訂單">
          <div className="row-between">
            <h2 className="text-headline-5">{mode === "counter-direct" ? "確認代客訂單" : "確認訂單內容"}</h2>
            <span className="text-caption text-secondary tabular-nums">
              {`共 ${totalItemCount} 份`}
            </span>
          </div>

          {priceChangeNotice ? (
            <div className="rondo-banner-warning stack-xs" role="alert">
              <p className="text-body-3">{priceChangeNotice.message}</p>
              {priceChangeNotice.changes.length > 0 ? (
                <ul className="stack-xs" style={{ margin: 0, paddingLeft: "var(--space-5)" }}>
                  {priceChangeNotice.changes.map((change) => (
                    <li key={`${change.lineIndex}-${change.menuItemId}`}>
                      {`${change.name}：${formatCurrency(change.submittedPrice)} → ${formatCurrency(change.currentPrice)}`}
                    </li>
                  ))}
                </ul>
              ) : null}
              {priceChangeNotice.unavailableNames.length > 0 ? (
                <p className="text-caption">
                  {`目前已暫停販售：${priceChangeNotice.unavailableNames.join("、")}（請先移除）`}
                </p>
              ) : null}
            </div>
          ) : null}

          {submitError ? (
            <div className="rondo-banner-alert" role="alert">
              {submitError}
            </div>
          ) : null}

          <Card padding="md" variant="elevated">
            {cart.map((line) => {
              const optionSummary = formatSelectedOptions(line.selectedOptionSnapshots);
              const totalForMenuItem = qtyByMenuItem.get(line.menuItemId) ?? line.qty;
              const lineSubtotal = line.unitPrice * line.qty;
              return (
                <div key={line.lineId} className="rondo-confirm-line">
                  <div className="row-between">
                    <div className="stack-xs" style={{ minWidth: 0, flex: "1 1 auto" }}>
                      <span className="text-body-2" style={{ fontWeight: "var(--weight-semibold)" }}>
                        {line.name}
                      </span>
                      <span className="text-caption text-tertiary tabular-nums">
                        {`單價 ${formatCurrency(line.unitPrice)}`}
                      </span>
                    </div>
                    <span
                      className="text-body-2 tabular-nums"
                      style={{ fontWeight: "var(--weight-bold)" }}
                    >
                      {formatCurrency(lineSubtotal)}
                    </span>
                  </div>

                  {optionSummary.length > 0 ? (
                    <div className="rondo-callout-modifier">{optionSummary}</div>
                  ) : null}

                  {line.note.length > 0 ? (
                    <div className="rondo-callout-note">{`備註：${line.note}`}</div>
                  ) : null}

                  <div className="row-between">
                    <div className="rondo-stepper">
                      <button
                        type="button"
                        className="rondo-stepper-btn"
                        aria-label={`減少 ${line.name} 數量`}
                        disabled={submitting}
                        onClick={() => handleAdjustLineQty(line.lineId, -1)}
                      >
                        −
                      </button>
                      <span className="rondo-stepper-val">{line.qty}</span>
                      <button
                        type="button"
                        className="rondo-stepper-btn"
                        aria-label={`增加 ${line.name} 數量`}
                        disabled={submitting || totalForMenuItem >= MAX_ITEM_QTY}
                        onClick={() => handleAdjustLineQty(line.lineId, 1)}
                      >
                        +
                      </button>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={submitting}
                      onClick={() => setLineToRemoveId(line.lineId)}
                    >
                      {"移除"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </Card>

          <Card padding="md">
            <div className="row-between">
              <span className="text-body-1" style={{ fontWeight: "var(--weight-semibold)" }}>
                {"訂單總計"}
              </span>
              <span
                className="text-headline-4 tabular-nums"
                style={{ fontWeight: "var(--weight-bold)" }}
              >
                {formatCurrency(cartTotal)}
              </span>
            </div>
          </Card>

          <div className="rondo-field">
            <label htmlFor="rondo-order-note" className="rondo-field-label">
              {`整筆訂單備註（選填，最多 ${MAX_NOTE_LENGTH} 字）`}
            </label>
            <textarea
              id="rondo-order-note"
              className="rondo-textarea"
              maxLength={MAX_NOTE_LENGTH}
              value={orderNote}
              onChange={(event) => handleOrderNoteChange(event.target.value)}
              placeholder="例如：餐具需求、一起打包或過敏提醒"
              disabled={submitting}
            />
            <span className="rondo-field-hint tabular-nums">
              {orderNote.length} / {MAX_NOTE_LENGTH}
            </span>
          </div>

          <div className="rondo-confirm-actions">
            <Button
              variant="secondary"
              size="lg"
              disabled={submitting}
              onClick={() => {
                setSubmitError(null);
                setStep("menu");
              }}
            >
              {"返回加點"}
            </Button>
            <Button
              variant="clay"
              size="lg"
              loading={submitting}
              disabled={cart.length === 0}
              onClick={() => void handleSubmitOrder()}
            >
              {mode === "counter-direct" ? "送出並取得取餐碼" : "送出訂單"}
            </Button>
          </div>
        </section>
      )}

      <Modal
        open={lineToRemoveLine !== null}
        title="從購物車移除"
        onClose={() => setLineToRemoveId(null)}
        footer={
          <div className="rondo-confirm-actions">
            <Button variant="secondary" size="lg" onClick={() => setLineToRemoveId(null)}>
              {"保留"}
            </Button>
            <Button
              variant="clay"
              size="lg"
              onClick={() => {
                if (lineToRemoveLine) {
                  handleRemoveLine(lineToRemoveLine.lineId);
                }
              }}
            >
              {"移除"}
            </Button>
          </div>
        }
      >
        {lineToRemoveLine ? (
          <p className="text-body-2">
            {`確定要移除「${lineToRemoveLine.name}」× ${lineToRemoveLine.qty} 嗎？`}
          </p>
        ) : null}
      </Modal>

      <Modal
        open={activeItem !== null}
        title={activeItem?.name ?? ""}
        onClose={closeItemModal}
        footer={
          activeItem ? (
            <div style={footerStackStyle}>
              <div className="rondo-field">
                <label htmlFor="rondo-item-note" className="rondo-field-label">
                  {`品項備註（選填，最多 ${MAX_NOTE_LENGTH} 字）`}
                </label>
                <textarea
                  id="rondo-item-note"
                  className="rondo-textarea"
                  maxLength={MAX_NOTE_LENGTH}
                  value={draftNote}
                  onChange={(event) => setDraftNote(event.target.value)}
                  placeholder="例如：不要香菜、少冰"
                />
                <span className="rondo-field-hint tabular-nums">
                  {draftNote.length} / {MAX_NOTE_LENGTH}
                </span>
              </div>
              <Button
                variant="clay"
                size="lg"
                fullWidth
                disabled={missingRequiredGroupCount > 0 || activeItemRemainingQty < MIN_ITEM_QTY}
                onClick={handleAddToCart}
              >
                {activeItemRemainingQty < MIN_ITEM_QTY
                  ? `已達此品項上限（${MAX_ITEM_QTY} 份）`
                  : missingRequiredGroupCount > 0
                    ? `請先選擇必選項目 • ${formatCurrency(draftSubtotal)}`
                    : `放入購物車 • ${formatCurrency(draftSubtotal)}`}
              </Button>
            </div>
          ) : null
        }
      >
        {activeItem ? (
          <div className="stack-lg">
            <div className="row-between">
              <span className="text-caption text-secondary">{"基本單價"}</span>
              <span className="text-body-2 tabular-nums" style={{ fontWeight: "var(--weight-semibold)" }}>
                {formatCurrency(activeItem.price)}
              </span>
            </div>

            {activeItem.optionGroups.map((group) => {
              const selectedIds = draftSelections[group.id] ?? [];
              const isMulti = group.selectionType === "multi";
              return (
                <fieldset key={group.id} className="rondo-option-group">
                  <div className="rondo-option-group-head">
                    <legend className="rondo-option-group-title">{group.title}</legend>
                    <div className="rondo-option-badges">
                      {group.required ? (
                        <span className="rondo-badge-required">{"必選"}</span>
                      ) : null}
                      {isMulti ? (
                        <span className="rondo-badge-hint">{"可複選"}</span>
                      ) : !group.required ? (
                        <span className="rondo-badge-hint">{"選填單選"}</span>
                      ) : null}
                    </div>
                  </div>
                  <div
                    className="rondo-choice-list"
                    role={isMulti ? "group" : "radiogroup"}
                    aria-label={group.title}
                  >
                    {group.choices.map((choice) => {
                      const isSelected = selectedIds.includes(choice.id);
                      const deltaText = formatPriceDelta(choice.priceDelta);
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          role={isMulti ? "checkbox" : "radio"}
                          aria-checked={isSelected}
                          className={`rondo-choice-row${
                            isSelected ? " rondo-choice-row--selected" : ""
                          }`}
                          onClick={() => toggleChoice(group, choice.id)}
                        >
                          <span className="rondo-choice-left">
                            <span
                              className={`rondo-choice-indicator ${
                                isMulti
                                  ? "rondo-choice-indicator--multi"
                                  : "rondo-choice-indicator--single"
                              }${isSelected ? " rondo-choice-indicator--checked" : ""}`}
                              aria-hidden="true"
                            >
                              {isSelected ? "✓" : ""}
                            </span>
                            <span>{choice.label}</span>
                          </span>
                          {deltaText.length > 0 ? (
                            <span className="rondo-choice-delta">{deltaText}</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}

            <div className="row-between">
              <div className="stack-xs">
                <span className="text-body-3" style={{ fontWeight: "var(--weight-semibold)" }}>
                  {"數量"}
                </span>
                {activeItemExistingQty > 0 ? (
                  <span className="text-small text-tertiary tabular-nums">
                    {`購物車已有 ${activeItemExistingQty} 份，最多可再加 ${activeItemRemainingQty} 份`}
                  </span>
                ) : null}
              </div>
              <div className="rondo-stepper">
                <button
                  type="button"
                  className="rondo-stepper-btn"
                  aria-label="減少數量"
                  disabled={draftQty <= MIN_ITEM_QTY || activeItemRemainingQty < MIN_ITEM_QTY}
                  onClick={() => setDraftQty((prev) => Math.max(MIN_ITEM_QTY, prev - 1))}
                >
                  −
                </button>
                <span className="rondo-stepper-val">
                  {activeItemRemainingQty < MIN_ITEM_QTY ? 0 : draftQty}
                </span>
                <button
                  type="button"
                  className="rondo-stepper-btn"
                  aria-label="增加數量"
                  disabled={draftQty >= activeItemRemainingQty}
                  onClick={() =>
                    setDraftQty((prev) => Math.min(activeItemRemainingQty, prev + 1))
                  }
                >
                  +
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
