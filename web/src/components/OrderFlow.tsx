"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Icon, Modal, Sheet } from "@/components";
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
import { formatCurrency, formatOptionLabels, formatPriceDelta } from "@/lib/format";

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

interface MenuSection {
  readonly heading: string | null;
  readonly items: readonly PublicMenuItem[];
}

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

/** Splits the menu into one grouped list per category, or one list without headings. */
function buildMenuSections(menu: PublicMenuResponse): readonly MenuSection[] {
  if (!menu.categoriesEnabled || menu.categories.length === 0) {
    return [{ heading: null, items: menu.items }];
  }
  const sections: MenuSection[] = [];
  const uncategorized = menu.items.filter(
    (item) => item.category === null || !menu.categories.includes(item.category),
  );
  if (uncategorized.length > 0) {
    sections.push({ heading: null, items: uncategorized });
  }
  for (const category of menu.categories) {
    const items = menu.items.filter((item) => item.category === category);
    if (items.length > 0) {
      sections.push({ heading: category, items });
    }
  }
  return sections;
}

function describeGroup(group: MenuOptionGroup): string {
  const required = group.required ? "必選" : "選填";
  const kind = group.selectionType === "multi" ? "可複選" : "單選";
  return `${required}，${kind}`;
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

  const [cart, setCart] = useState<readonly CartLine[]>([]);
  const [orderNote, setOrderNote] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [cartBumping, setCartBumping] = useState(false);

  // Active item sheet state; the item stays set while the sheet slides away
  const [activeItem, setActiveItem] = useState<PublicMenuItem | null>(null);
  const [itemSheetOpen, setItemSheetOpen] = useState(false);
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
    if (cart.length === 0 && cartOpen) {
      setCartOpen(false);
    }
  }, [cart.length, cartOpen]);

  const closeCart = useCallback(() => setCartOpen(false), []);
  const closeItemSheet = useCallback(() => setItemSheetOpen(false), []);

  const menuSections = useMemo(() => (menuData ? buildMenuSections(menuData) : []), [menuData]);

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

  const openItemSheet = (item: PublicMenuItem): void => {
    setActiveItem(item);
    setDraftSelections({});
    setDraftQty(1);
    setDraftNote("");
    setItemSheetOpen(true);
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

  const addToCart = (
    item: PublicMenuItem,
    qty: number,
    unitPrice: number,
    inputs: readonly SelectedOptionInput[],
    snapshots: readonly SelectedOptionSnapshot[],
    note: string,
  ): void => {
    const newOptionsKey = canonicalOptionsKey(inputs);

    setCart((prev) => {
      const matchIndex = prev.findIndex(
        (line) =>
          line.menuItemId === item.id &&
          canonicalOptionsKey(line.selectedOptions) === newOptionsKey &&
          line.note === note,
      );
      if (matchIndex >= 0) {
        const existing = prev[matchIndex];
        if (existing) {
          const updated: CartLine = {
            ...existing,
            qty: existing.qty + qty,
            unitPrice,
            selectedOptionSnapshots: snapshots,
          };
          return prev.map((line, index) => (index === matchIndex ? updated : line));
        }
      }
      const nextLine: CartLine = {
        lineId: nextLineId(),
        menuItemId: item.id,
        name: item.name,
        qty,
        unitPrice,
        selectedOptions: inputs,
        selectedOptionSnapshots: snapshots,
        note,
      };
      return [...prev, nextLine];
    });

    resetSubmitActionId();
    setPriceChangeNotice(null);
    setSubmitError(null);
    setCartBumping(true);
  };

  /** Adds one of an item that has no options straight to the cart. */
  const handleQuickAdd = (item: PublicMenuItem): void => {
    if ((qtyByMenuItem.get(item.id) ?? 0) >= MAX_ITEM_QTY) {
      return;
    }
    addToCart(item, MIN_ITEM_QTY, item.price, [], [], "");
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
    addToCart(
      activeItem,
      clampedQty,
      draftUnitPrice,
      draftBuilt.inputs,
      draftBuilt.snapshots,
      trimmedNote,
    );
    closeItemSheet();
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

  /** The minus button asks before it takes the last portion of a line away. */
  const handleMinus = (line: CartLine): void => {
    if (line.qty <= MIN_ITEM_QTY) {
      setLineToRemoveId(line.lineId);
      return;
    }
    handleAdjustLineQty(line.lineId, -1);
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

      if (error.code === API_ERROR_CODES.ACTION_BEFORE_RECORDS_CLEARED) {
        // The records were deleted after this cart was first sent, so the
        // resend was refused. A fresh action id lets the next press be a new
        // order instead of being refused again.
        resetSubmitActionId();
        setSubmitError("系統記錄已清除，先前送出的訂單已不存在。請確認購物車後再送出一次。");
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
      setCartOpen(false);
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

  const cartVisible = cart.length > 0;

  return (
    <div className="surface-customer">
      {menuLoading && menuData === null ? (
        <div className="c-state">
          <p>{"正在載入菜單…"}</p>
        </div>
      ) : menuError !== null && menuData === null ? (
        <div className="c-state">
          <p role="alert">{menuError}</p>
          <button type="button" className="c-btn c-btn--soft" onClick={() => void loadMenu()}>
            {"重新載入菜單"}
          </button>
        </div>
      ) : menuData && menuData.items.length === 0 ? (
        <div className="c-state">
          <p>{"目前尚無可點購的品項。"}</p>
          <button type="button" className="c-btn c-btn--soft" onClick={() => void loadMenu()}>
            {"重新整理"}
          </button>
        </div>
      ) : (
        menuSections.map((section, sectionIndex) => (
          <div key={section.heading ?? `section-${sectionIndex}`} className="c-section">
            {section.heading !== null ? <div className="c-head">{section.heading}</div> : null}
            <div className="c-list" style={section.heading === null ? { marginTop: "var(--c-margin)" } : undefined}>
              {section.items.map((item) => {
                const selectedQty = qtyByMenuItem.get(item.id) ?? 0;
                const hasOptions = item.optionGroups.length > 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="c-row"
                    aria-label={`${item.name}，${hasOptions ? "選擇選項" : "加一份"}`}
                    onClick={() => (hasOptions ? openItemSheet(item) : handleQuickAdd(item))}
                  >
                    <span className="c-row__txt">
                      <span className="c-row__name">{item.name}</span>
                    </span>
                    <span key={selectedQty} className={`c-qty-badge${selectedQty > 0 ? " on" : ""}`}>
                      {selectedQty > 0 ? selectedQty : ""}
                    </span>
                    <span className="c-row__val">{formatCurrency(item.price)}</span>
                    <span className="c-slot">
                      <Icon name={hasOptions ? "expand_more" : "add"} className={hasOptions ? "c-chev" : undefined} />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))
      )}
      <div className="c-flow-end" />

      <button
        type="button"
        className={`c-cartbar c-glass${cartVisible ? " show" : ""}${cartBumping ? " bump" : ""}`}
        aria-label={`購物車，共 ${totalItemCount} 份，${formatCurrency(cartTotal)}，開啟確認訂單`}
        inert={!cartVisible}
        onClick={() => setCartOpen(true)}
        onAnimationEnd={() => setCartBumping(false)}
      >
        <span className="c-cartbar__icon">
          <Icon name="shopping_cart" />
          <span className="c-cartbar__badge">{totalItemCount}</span>
        </span>
        <span className="c-cartbar__total">{formatCurrency(cartTotal)}</span>
        <span className="c-btn c-btn--ink">{"確認訂單"}</span>
      </button>

      <Sheet
        open={itemSheetOpen}
        title={activeItem?.name ?? ""}
        onClose={closeItemSheet}
        footer={
          activeItem ? (
            <div className="c-foot-row">
              <div className="c-stepper">
                <button
                  type="button"
                  aria-label="減少數量"
                  disabled={draftQty <= MIN_ITEM_QTY || activeItemRemainingQty < MIN_ITEM_QTY}
                  onClick={() => setDraftQty((prev) => Math.max(MIN_ITEM_QTY, prev - 1))}
                >
                  <Icon name="remove" />
                </button>
                <span className="c-stepper__n">
                  {activeItemRemainingQty < MIN_ITEM_QTY ? 0 : draftQty}
                </span>
                <button
                  type="button"
                  aria-label="增加數量"
                  disabled={draftQty >= activeItemRemainingQty}
                  onClick={() =>
                    setDraftQty((prev) => Math.min(activeItemRemainingQty, prev + 1))
                  }
                >
                  <Icon name="add" />
                </button>
              </div>
              <button
                type="button"
                className="c-btn c-btn--clay"
                disabled={missingRequiredGroupCount > 0 || activeItemRemainingQty < MIN_ITEM_QTY}
                onClick={handleAddToCart}
              >
                {activeItemRemainingQty < MIN_ITEM_QTY
                  ? `已達此品項上限（${MAX_ITEM_QTY} 份）`
                  : missingRequiredGroupCount > 0
                    ? "請先選擇必選項目"
                    : `加入購物車 ${formatCurrency(draftSubtotal)}`}
              </button>
            </div>
          ) : null
        }
      >
        {activeItem ? (
          <>
            {activeItem.optionGroups.map((group) => {
              const selectedIds = draftSelections[group.id] ?? [];
              const isMulti = group.selectionType === "multi";
              return (
                <div key={group.id}>
                  <div className="c-head c-head--sheet">{group.title}</div>
                  <div className="c-sub">{describeGroup(group)}</div>
                  <div
                    className="c-list"
                    role={isMulti ? "group" : "radiogroup"}
                    aria-label={group.title}
                  >
                    {group.choices.map((choice) => {
                      const isSelected = selectedIds.includes(choice.id);
                      return (
                        <button
                          key={choice.id}
                          type="button"
                          role={isMulti ? "checkbox" : "radio"}
                          aria-checked={isSelected}
                          className={`c-opt${isSelected ? " on" : ""}`}
                          onClick={() => toggleChoice(group, choice.id)}
                        >
                          <span className="l">{choice.label}</span>
                          <span className="p">{formatPriceDelta(choice.priceDelta)}</span>
                          <Icon name="check" className="ic" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <label className="c-head c-head--sheet" htmlFor="rondo-item-note" style={{ display: "block" }}>
              {"備註"}
            </label>
            <textarea
              id="rondo-item-note"
              className="c-note"
              maxLength={MAX_NOTE_LENGTH}
              value={draftNote}
              onChange={(event) => setDraftNote(event.target.value)}
              placeholder="例如：不要香菜、少冰"
            />
            {activeItemExistingQty > 0 ? (
              <div className="c-sub" style={{ marginTop: 12 }}>
                {`購物車已有 ${activeItemExistingQty} 份，最多可再加 ${activeItemRemainingQty} 份`}
              </div>
            ) : null}
          </>
        ) : null}
      </Sheet>

      <Sheet
        open={cartOpen}
        title={mode === "counter-direct" ? "確認代客訂單" : "確認訂單"}
        onClose={closeCart}
        footer={
          <>
            <div className="c-next-step">
              <Icon name="payments" />
              <span>
                {mode === "counter-direct"
                  ? "送出後會直接開始製作，並拿到取餐碼。"
                  : "送出後會拿到付款碼，請到櫃檯付現金；付完會換成取餐碼。"}
              </span>
            </div>
            <button
              type="button"
              className="c-btn c-btn--clay"
              disabled={cart.length === 0 || submitting}
              aria-busy={submitting || undefined}
              onClick={() => void handleSubmitOrder()}
            >
              {submitting ? "送出中…" : `送出訂單 ${formatCurrency(cartTotal)}`}
            </button>
          </>
        }
      >
        {priceChangeNotice ? (
          <div className="c-banner c-banner--warning" role="alert">
            <p>{priceChangeNotice.message}</p>
            {priceChangeNotice.changes.length > 0 ? (
              <ul>
                {priceChangeNotice.changes.map((change) => (
                  <li key={`${change.lineIndex}-${change.menuItemId}`}>
                    {`${change.name}：${formatCurrency(change.submittedPrice)} → ${formatCurrency(change.currentPrice)}`}
                  </li>
                ))}
              </ul>
            ) : null}
            {priceChangeNotice.unavailableNames.length > 0 ? (
              <p>{`目前已暫停販售：${priceChangeNotice.unavailableNames.join("、")}（請先移除）`}</p>
            ) : null}
          </div>
        ) : null}

        {submitError ? (
          <div className="c-banner c-banner--alert" role="alert">
            {submitError}
          </div>
        ) : null}

        <div className="c-list" style={{ marginTop: 6 }}>
          {cart.map((line) => {
            const optionSummary = formatOptionLabels(line.selectedOptionSnapshots);
            const totalForMenuItem = qtyByMenuItem.get(line.menuItemId) ?? line.qty;
            return (
              <div key={line.lineId} className="c-row c-row--line">
                <div className="c-row__txt">
                  <div className="c-row__name">{line.name}</div>
                  {optionSummary.length > 0 ? <div className="c-row__opts">{optionSummary}</div> : null}
                  {line.note.length > 0 ? <div className="c-row__note">{`備註：${line.note}`}</div> : null}
                  <div className="c-row__meta">{formatCurrency(line.unitPrice * line.qty)}</div>
                </div>
                <div className="c-stepper">
                  <button
                    type="button"
                    aria-label={`減少 ${line.name} 數量`}
                    disabled={submitting}
                    onClick={() => handleMinus(line)}
                  >
                    <Icon name="remove" />
                  </button>
                  <span className="c-stepper__n">{line.qty}</span>
                  <button
                    type="button"
                    aria-label={`增加 ${line.name} 數量`}
                    disabled={submitting || totalForMenuItem >= MAX_ITEM_QTY}
                    onClick={() => handleAdjustLineQty(line.lineId, 1)}
                  >
                    <Icon name="add" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <label className="c-head c-head--sheet" htmlFor="rondo-order-note" style={{ display: "block", marginTop: 22 }}>
          {"整張訂單備註"}
        </label>
        <textarea
          id="rondo-order-note"
          className="c-note"
          maxLength={MAX_NOTE_LENGTH}
          value={orderNote}
          onChange={(event) => handleOrderNoteChange(event.target.value)}
          placeholder="例如：餐具不用、晚點來拿"
          disabled={submitting}
        />
      </Sheet>

      <Modal
        open={lineToRemoveLine !== null}
        title="從購物車移除"
        onClose={() => setLineToRemoveId(null)}
        footer={
          <>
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
          </>
        }
      >
        {lineToRemoveLine ? (
          <p className="text-body-2">
            {`確定要移除「${lineToRemoveLine.name}」× ${lineToRemoveLine.qty} 嗎？`}
          </p>
        ) : null}
      </Modal>
    </div>
  );
}
