"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { Button, Card, Modal, StatusPill, useToast } from "@/components";
import {
  API_ERROR_CODES,
  createActionId,
  createMenuItem,
  getMutationFeedback,
  MAX_CATEGORY_LENGTH,
  MAX_MENU_NAME_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  setCategoriesEnabled,
  updateMenuItem,
  type CounterMenuItem,
  type Kitchen,
  type MenuOptionChoice,
  type MenuOptionGroup,
  type OptionSelectionType,
  type UncategorizedItemSummary,
} from "@/lib/api";
import { formatCurrency, formatOptionChoice, kitchenName } from "@/lib/format";

export interface MenuManagerProps {
  readonly items: readonly CounterMenuItem[];
  readonly categoriesEnabled: boolean;
  readonly categories: readonly string[];
  readonly onMenuStateUpdated: (next: {
    readonly categoriesEnabled: boolean;
    readonly categories: readonly string[];
    readonly items: readonly CounterMenuItem[];
  }) => void;
  readonly onMenuRefresh: () => Promise<void>;
  readonly onUnauthorized: () => void;
}

interface EditableOptionChoice {
  readonly id: string;
  readonly label: string;
  readonly priceDeltaInput: string;
}

interface EditableOptionGroup {
  readonly id: string;
  readonly title: string;
  readonly selectionType: OptionSelectionType;
  readonly required: boolean;
  readonly choices: readonly EditableOptionChoice[];
}

type PendingOptionDelete =
  | { readonly kind: "group"; readonly groupIndex: number }
  | { readonly kind: "choice"; readonly groupIndex: number; readonly choiceIndex: number };

interface ItemFormState {
  readonly editingId: string | null;
  readonly name: string;
  readonly priceInput: string;
  readonly kitchen: Kitchen;
  readonly paused: boolean;
  readonly category: string;
  readonly optionGroups: readonly EditableOptionGroup[];
}

function generateLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function toEditableGroups(groups: readonly MenuOptionGroup[]): EditableOptionGroup[] {
  return groups.map((group) => ({
    id: group.id,
    title: group.title,
    selectionType: group.selectionType,
    required: group.required,
    choices: group.choices.map((choice) => ({
      id: choice.id,
      label: choice.label,
      priceDeltaInput: String(choice.priceDelta),
    })),
  }));
}

function createBlankForm(): ItemFormState {
  return {
    editingId: null,
    name: "",
    priceInput: "",
    kitchen: "A",
    paused: false,
    category: "",
    optionGroups: [],
  };
}

function createFormFromItem(item: CounterMenuItem): ItemFormState {
  return {
    editingId: item.id,
    name: item.name,
    priceInput: String(item.price),
    kitchen: item.kitchen,
    paused: item.paused,
    category: item.category ?? "",
    optionGroups: toEditableGroups(item.optionGroups),
  };
}

function createEmptyChoice(): EditableOptionChoice {
  return {
    id: generateLocalId("opt"),
    label: "",
    priceDeltaInput: "0",
  };
}

function createEmptyGroup(): EditableOptionGroup {
  return {
    id: generateLocalId("grp"),
    title: "",
    selectionType: "single",
    required: false,
    choices: [createEmptyChoice()],
  };
}

function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value;
}

/**
 * Counter menu & option-group manager (Rule 16 + option groups + category toggle).
 * Never displays or requests cost fields (Rules 17 & 20).
 */
export function MenuManager({
  items,
  categoriesEnabled,
  categories,
  onMenuStateUpdated,
  onMenuRefresh,
  onUnauthorized,
}: MenuManagerProps) {
  const { showToast } = useToast();

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ItemFormState>(createBlankForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingOptionDelete | null>(null);
  const [savingItem, setSavingItem] = useState(false);
  const [togglingItemId, setTogglingItemId] = useState<string | null>(null);

  const [togglingCategories, setTogglingCategories] = useState(false);
  const [blockingItems, setBlockingItems] = useState<readonly UncategorizedItemSummary[] | null>(
    null,
  );
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({});
  const [blockingError, setBlockingError] = useState<string | null>(null);
  const [savingCategories, setSavingCategories] = useState(false);

  const pendingActionIdsRef = useRef<Map<string, string>>(new Map());

  const getStableActionId = (key: string): string => {
    const existing = pendingActionIdsRef.current.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = createActionId();
    pendingActionIdsRef.current.set(key, created);
    return created;
  };

  const clearStableActionId = (key: string): void => {
    pendingActionIdsRef.current.delete(key);
  };

  const quickPickCategories = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const cat of categories) {
      const trimmed = cat.trim();
      if (trimmed.length > 0 && !seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
    for (const draft of Object.values(categoryDrafts)) {
      const trimmed = draft.trim();
      if (trimmed.length > 0 && !seen.has(trimmed)) {
        seen.add(trimmed);
        list.push(trimmed);
      }
    }
    return list;
  }, [categories, categoryDrafts]);

  const openBlockingModalFor = (missing: readonly UncategorizedItemSummary[]): void => {
    setBlockingItems(missing);
    setBlockingError(null);
    setCategoryDrafts((prev) => {
      const next: Record<string, string> = {};
      for (const item of missing) {
        next[item.id] = prev[item.id] ?? "";
      }
      return next;
    });
  };

  const handleToggleCategories = async (): Promise<void> => {
    if (togglingCategories || savingCategories) {
      return;
    }

    if (categoriesEnabled) {
      const actionKey = "categories:off";
      const actionId = getStableActionId(actionKey);
      setTogglingCategories(true);
      const res = await setCategoriesEnabled({ categoriesEnabled: false, actionId });
      setTogglingCategories(false);

      if (!res.ok) {
        if (res.error.status === 401) {
          onUnauthorized();
          return;
        }
        if (res.error.code !== "NETWORK_ERROR") {
          clearStableActionId(actionKey);
        }
        showToast({ message: res.error.message, tone: "danger" });
        return;
      }

      clearStableActionId(actionKey);
      onMenuStateUpdated({
        categoriesEnabled: res.data.categoriesEnabled,
        categories: res.data.categories,
        items: res.data.items,
      });
      showToast({
        message: getMutationFeedback(res.data, "已關閉菜單分類頁籤"),
        tone: "success",
      });
      return;
    }

    const uncategorized = items
      .filter((item) => item.category === null || item.category.trim().length === 0)
      .map((item) => ({ id: item.id, name: item.name }));

    if (uncategorized.length > 0) {
      openBlockingModalFor(uncategorized);
      return;
    }

    const actionKey = "categories:on";
    const actionId = getStableActionId(actionKey);
    setTogglingCategories(true);
    const res = await setCategoriesEnabled({ categoriesEnabled: true, actionId });
    setTogglingCategories(false);

    if (!res.ok) {
      if (res.error.status === 401) {
        onUnauthorized();
        return;
      }
      if (res.error.code !== "NETWORK_ERROR") {
        clearStableActionId(actionKey);
      }
      if (res.error.code === API_ERROR_CODES.UNCATEGORIZED_ITEMS) {
        const missingFromServer =
          res.error.uncategorizedItems ??
          (res.error.uncategorizedItemIds ?? []).map((id) => ({
            id,
            name: items.find((item) => item.id === id)?.name ?? id,
          }));
        if (missingFromServer.length > 0) {
          openBlockingModalFor(missingFromServer);
          return;
        }
      }
      showToast({ message: res.error.message, tone: "danger" });
      return;
    }

    clearStableActionId(actionKey);
    onMenuStateUpdated({
      categoriesEnabled: res.data.categoriesEnabled,
      categories: res.data.categories,
      items: res.data.items,
    });
    showToast({
      message: getMutationFeedback(res.data, "已啟用菜單分類頁籤"),
      tone: "success",
    });
  };

  const allBlockingFilled = useMemo(() => {
    if (blockingItems === null || blockingItems.length === 0) {
      return false;
    }
    return blockingItems.every((item) => {
      const value = (categoryDrafts[item.id] ?? "").trim();
      return value.length > 0 && value.length <= MAX_CATEGORY_LENGTH;
    });
  }, [blockingItems, categoryDrafts]);

  const handleSaveBlockingCategories = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (blockingItems === null || blockingItems.length === 0) {
      return;
    }

    const itemCategories: Record<string, string> = {};
    for (const item of blockingItems) {
      const value = (categoryDrafts[item.id] ?? "").trim();
      if (value.length === 0) {
        setBlockingError(`請為「${item.name}」填寫分類名稱`);
        return;
      }
      if (value.length > MAX_CATEGORY_LENGTH) {
        setBlockingError(`分類名稱最多 ${MAX_CATEGORY_LENGTH} 個字`);
        return;
      }
      itemCategories[item.id] = value;
    }

    setBlockingError(null);
    const actionKey = `categories:batch:${JSON.stringify(itemCategories)}`;
    const actionId = getStableActionId(actionKey);
    setSavingCategories(true);
    const res = await setCategoriesEnabled({
      categoriesEnabled: true,
      itemCategories,
      actionId,
    });
    setSavingCategories(false);

    if (!res.ok) {
      if (res.error.status === 401) {
        onUnauthorized();
        return;
      }
      if (res.error.code !== "NETWORK_ERROR") {
        clearStableActionId(actionKey);
      }
      if (res.error.code === API_ERROR_CODES.UNCATEGORIZED_ITEMS) {
        const missingFromServer =
          res.error.uncategorizedItems ??
          (res.error.uncategorizedItemIds ?? []).map((id) => ({
            id,
            name: items.find((item) => item.id === id)?.name ?? id,
          }));
        if (missingFromServer.length > 0) {
          openBlockingModalFor(missingFromServer);
          setBlockingError("仍有品項尚未設定分類，請全部填寫後再儲存");
          return;
        }
      }
      setBlockingError(res.error.message);
      return;
    }

    clearStableActionId(actionKey);
    setBlockingItems(null);
    setCategoryDrafts({});
    setBlockingError(null);
    onMenuStateUpdated({
      categoriesEnabled: res.data.categoriesEnabled,
      categories: res.data.categories,
      items: res.data.items,
    });
    showToast({
      message: getMutationFeedback(res.data, "已儲存品項分類並啟用分類頁籤"),
      tone: "success",
    });
  };

  const handleOpenCreate = (): void => {
    setForm(createBlankForm());
    setFormError(null);
    setFormOpen(true);
  };

  const handleOpenEdit = (item: CounterMenuItem): void => {
    setForm(createFormFromItem(item));
    setFormError(null);
    setFormOpen(true);
  };

  const handleQuickTogglePaused = async (item: CounterMenuItem): Promise<void> => {
    const nextPaused = !item.paused;
    const actionKey = `pause:${item.id}:${String(nextPaused)}`;
    const actionId = getStableActionId(actionKey);
    setTogglingItemId(item.id);

    const res = await updateMenuItem(item.id, {
      paused: nextPaused,
      actionId,
    });

    setTogglingItemId(null);

    if (!res.ok) {
      if (res.error.status === 401) {
        onUnauthorized();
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
        nextPaused ? `已暫停販售「${item.name}」` : `已恢復販售「${item.name}」`,
      ),
      tone: "success",
    });
    await onMenuRefresh();
  };

  const updateGroup = (
    groupIndex: number,
    updater: (group: EditableOptionGroup) => EditableOptionGroup,
  ): void => {
    setForm((prev) => ({
      ...prev,
      optionGroups: prev.optionGroups.map((group, idx) =>
        idx === groupIndex ? updater(group) : group,
      ),
    }));
  };

  const moveGroup = (groupIndex: number, direction: -1 | 1): void => {
    setForm((prev) => {
      const targetIndex = groupIndex + direction;
      if (targetIndex < 0 || targetIndex >= prev.optionGroups.length) {
        return prev;
      }
      const next = [...prev.optionGroups];
      const current = next[groupIndex];
      const target = next[targetIndex];
      if (current === undefined || target === undefined) {
        return prev;
      }
      next[groupIndex] = target;
      next[targetIndex] = current;
      return { ...prev, optionGroups: next };
    });
  };

  const removeGroup = (groupIndex: number): void => {
    setForm((prev) => ({
      ...prev,
      optionGroups: prev.optionGroups.filter((_, idx) => idx !== groupIndex),
    }));
  };

  const removeChoice = (groupIndex: number, choiceIndex: number): void => {
    updateGroup(groupIndex, (current) => ({
      ...current,
      choices: current.choices.filter((_, idx) => idx !== choiceIndex),
    }));
  };

  const confirmPendingDelete = (): void => {
    if (pendingDelete === null) {
      return;
    }
    if (pendingDelete.kind === "group") {
      removeGroup(pendingDelete.groupIndex);
    } else {
      removeChoice(pendingDelete.groupIndex, pendingDelete.choiceIndex);
    }
    setPendingDelete(null);
  };

  const pendingDeleteMessage = ((): string => {
    if (pendingDelete === null) {
      return "";
    }
    const group = form.optionGroups[pendingDelete.groupIndex];
    const groupName = group && group.title.trim().length > 0 ? group.title.trim() : "未命名群組";
    if (pendingDelete.kind === "group") {
      return `確定要刪除選項群組「${groupName}」與其中所有選項嗎？`;
    }
    const choiceName = group?.choices[pendingDelete.choiceIndex]?.label.trim() ?? "";
    return choiceName.length > 0
      ? `確定要刪除選項「${choiceName}」嗎？`
      : `確定要刪除群組「${groupName}」中的這個選項嗎？`;
  })();

  const handleSaveItem = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmedName = form.name.trim();
    if (trimmedName.length === 0 || trimmedName.length > MAX_MENU_NAME_LENGTH) {
      setFormError(`品項名稱需為 1 到 ${MAX_MENU_NAME_LENGTH} 個字`);
      return;
    }

    const parsedPrice = parseNonNegativeInt(form.priceInput);
    if (parsedPrice === null) {
      setFormError("售價必須為大於等於 0 的整數新台幣金額");
      return;
    }

    const trimmedCategory = form.category.trim();
    if (categoriesEnabled && trimmedCategory.length === 0) {
      setFormError("已啟用菜單分類頁籤，請填寫此品項的分類");
      return;
    }
    if (trimmedCategory.length > MAX_CATEGORY_LENGTH) {
      setFormError(`分類名稱最多 ${MAX_CATEGORY_LENGTH} 個字`);
      return;
    }

    const normalizedGroups: MenuOptionGroup[] = [];
    for (let gIdx = 0; gIdx < form.optionGroups.length; gIdx += 1) {
      const group = form.optionGroups[gIdx];
      if (group === undefined) {
        continue;
      }
      const groupTitle = group.title.trim();
      if (groupTitle.length === 0 || groupTitle.length > MAX_OPTION_LABEL_LENGTH) {
        setFormError(`第 ${gIdx + 1} 組選項群組名稱需為 1 到 ${MAX_OPTION_LABEL_LENGTH} 個字`);
        return;
      }
      if (group.choices.length === 0) {
        setFormError(`選項群組「${groupTitle}」至少需有 1 個選項`);
        return;
      }
      const normalizedChoices: MenuOptionChoice[] = [];
      for (let cIdx = 0; cIdx < group.choices.length; cIdx += 1) {
        const choice = group.choices[cIdx];
        if (choice === undefined) {
          continue;
        }
        const label = choice.label.trim();
        if (label.length === 0 || label.length > MAX_OPTION_LABEL_LENGTH) {
          setFormError(
            `「${groupTitle}」第 ${cIdx + 1} 個選項名稱需為 1 到 ${MAX_OPTION_LABEL_LENGTH} 個字`,
          );
          return;
        }
        const deltaRaw = choice.priceDeltaInput.trim();
        const priceDelta = deltaRaw.length === 0 ? 0 : parseNonNegativeInt(deltaRaw);
        if (priceDelta === null) {
          setFormError(`「${groupTitle}」選項「${label}」的加價必須為大於等於 0 的整數`);
          return;
        }
        normalizedChoices.push({
          id: choice.id,
          label,
          priceDelta,
        });
      }
      normalizedGroups.push({
        id: group.id,
        title: groupTitle,
        selectionType: group.selectionType,
        required: group.required,
        choices: normalizedChoices,
      });
    }

    setFormError(null);
    const payload = {
      name: trimmedName,
      price: parsedPrice,
      kitchen: form.kitchen,
      paused: form.paused,
      category: trimmedCategory.length > 0 ? trimmedCategory : null,
      optionGroups: normalizedGroups,
    };

    const actionKey = `${form.editingId ?? "create"}:${JSON.stringify(payload)}`;
    const actionId = getStableActionId(actionKey);
    setSavingItem(true);

    const res =
      form.editingId === null
        ? await createMenuItem({ ...payload, actionId })
        : await updateMenuItem(form.editingId, { ...payload, actionId });

    setSavingItem(false);

    if (!res.ok) {
      if (res.error.status === 401) {
        onUnauthorized();
        return;
      }
      if (res.error.code !== "NETWORK_ERROR") {
        clearStableActionId(actionKey);
      }
      setFormError(res.error.message);
      return;
    }

    clearStableActionId(actionKey);
    setFormOpen(false);
    showToast({
      message: getMutationFeedback(
        res.data,
        form.editingId === null
          ? `已新增品項「${trimmedName}」`
          : `已更新品項「${trimmedName}」`,
      ),
      tone: "success",
    });
    await onMenuRefresh();
  };

  return (
    <div className="stack-lg">
      <Card as="section" padding="md" className="stack-sm">
        <div className="menu-switch-row">
          <div className="stack-xs">
            <h2 className="text-headline-6">{"菜單分類頁籤"}</h2>
            <p className="text-caption text-secondary">
              {"開啟後，點餐頁上方會顯示分類頁籤（全部＋各分類），所有品項都必須設定分類。"}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={categoriesEnabled}
            className="rondo-switch"
            disabled={togglingCategories || savingCategories}
            onClick={() => void handleToggleCategories()}
          >
            <span className="rondo-switch__track" aria-hidden="true">
              <span className="rondo-switch__thumb" />
            </span>
            <span>{categoriesEnabled ? "已開啟" : "已關閉"}</span>
          </button>
        </div>

        {categories.length > 0 ? (
          <div className="row-wrap">
            <span className="text-small text-tertiary">{"目前分類："}</span>
            {categories.map((cat) => (
              <StatusPill key={cat} tone="neutral" label={cat} />
            ))}
          </div>
        ) : null}
      </Card>

      <div className="row-between counter-row-between-wrap">
        <div className="stack-xs">
          <h2 className="text-headline-5">{`品項列表（${items.length}）`}</h2>
          <p className="text-small text-tertiary">
            {"隨時可修改名稱、售價、所屬廚房、選項問題或暫停販售；不影響已送出的訂單。"}
          </p>
        </div>
        <Button variant="clay" size="glove" onClick={handleOpenCreate}>
          {"＋ 新增品項"}
        </Button>
      </div>

      {items.length === 0 ? (
        <div className="counter-empty-queue">
          {"尚未建立任何品項，請點擊右上角「＋ 新增品項」開始設定菜單。"}
        </div>
      ) : (
        <div className="menu-list-grid">
          {items.map((item) => (
            <Card
              key={item.id}
              as="article"
              padding="md"
              className={`stack-sm${item.paused ? " menu-item-card--paused" : ""}`}
            >
              <div className="row-between">
                <div className="stack-xs">
                  <div className="row-wrap">
                    <h3 className="text-headline-6">{item.name}</h3>
                    <span className="counter-kitchen-tag">{kitchenName(item.kitchen)}</span>
                    {item.category !== null && item.category.length > 0 ? (
                      <StatusPill tone="info" label={item.category} />
                    ) : null}
                    {item.paused ? <StatusPill tone="warning" label="暫停販售" /> : null}
                  </div>
                  <div className="text-small text-tertiary">
                    {item.optionGroups.length > 0
                      ? `已設定 ${item.optionGroups.length} 組自訂選項`
                      : "無自訂選項"}
                  </div>
                </div>
                <div className="counter-order-card__total">{formatCurrency(item.price)}</div>
              </div>

              {item.optionGroups.length > 0 ? (
                <div className="stack-xs">
                  {item.optionGroups.map((group) => {
                    const typeText = group.selectionType === "single" ? "單選" : "多選";
                    const reqText = group.required ? "・必選" : "";
                    const choicesText = group.choices
                      .map((choice) => formatOptionChoice(choice.label, choice.priceDelta))
                      .join("、");
                    return (
                      <div key={group.id} className="rondo-callout-modifier">
                        {`${group.title}（${typeText}${reqText}）：${choicesText}`}
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <div className="row-wrap">
                <Button
                  variant="secondary"
                  size="touch"
                  onClick={() => handleOpenEdit(item)}
                >
                  {"編輯品項"}
                </Button>
                <Button
                  variant={item.paused ? "primary" : "ghost"}
                  size="touch"
                  loading={togglingItemId === item.id}
                  onClick={() => void handleQuickTogglePaused(item)}
                >
                  {item.paused ? "恢復販售" : "暫停販售"}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Non-dismissible blocking modal when enabling categories while items lack a category */}
      <Modal
        open={blockingItems !== null}
        title="請先為所有品項設定分類"
        dismissible={false}
        wide
      >
        <form className="stack-md" onSubmit={handleSaveBlockingCategories} noValidate>
          <div className="counter-alert-box counter-alert-box--warning">
            {"開啟菜單分類頁籤前，以下尚未分類的品項都必須填寫分類名稱。完成儲存前無法關閉此視窗。"}
          </div>

          {blockingError !== null ? (
            <div className="counter-alert-box counter-alert-box--danger" role="alert">
              {blockingError}
            </div>
          ) : null}

          <div className="stack-md">
            {(blockingItems ?? []).map((item) => {
              const currentValue = categoryDrafts[item.id] ?? "";
              return (
                <div key={item.id} className="rondo-field">
                  <label htmlFor={`uncat-${item.id}`} className="rondo-field-label">
                    {`${item.name}（必填）`}
                  </label>
                  <input
                    id={`uncat-${item.id}`}
                    type="text"
                    className="rondo-input"
                    maxLength={MAX_CATEGORY_LENGTH}
                    placeholder="例如：主餐、飲料、點心"
                    value={currentValue}
                    onChange={(event) => {
                      const val = event.target.value;
                      setCategoryDrafts((prev) => ({ ...prev, [item.id]: val }));
                    }}
                    disabled={savingCategories}
                    required
                  />
                  {quickPickCategories.length > 0 ? (
                    <div className="menu-chip-group" aria-label="快速套用分類">
                      {quickPickCategories.map((cat) => (
                        <button
                          key={`${item.id}-${cat}`}
                          type="button"
                          className="menu-chip"
                          disabled={savingCategories}
                          onClick={() =>
                            setCategoryDrafts((prev) => ({ ...prev, [item.id]: cat }))
                          }
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <Button
            type="submit"
            variant="clay"
            size="glove"
            fullWidth
            disabled={!allBlockingFilled}
            loading={savingCategories}
          >
            {"儲存分類並啟用分類頁籤"}
          </Button>
        </form>
      </Modal>

      {/* Create / Edit Menu Item modal */}
      <Modal
        open={formOpen}
        title={form.editingId === null ? "新增品項" : "編輯品項"}
        onClose={() => {
          if (!savingItem) {
            setFormOpen(false);
          }
        }}
        dismissible={pendingDelete === null}
        wide
      >
        <form className="stack-md" onSubmit={handleSaveItem} noValidate>
          {formError !== null ? (
            <div className="counter-alert-box counter-alert-box--danger" role="alert">
              {formError}
            </div>
          ) : null}

          <div className="rondo-field">
            <label htmlFor="menu-item-name" className="rondo-field-label">
              {"品項名稱"}
            </label>
            <input
              id="menu-item-name"
              type="text"
              className="rondo-input"
              maxLength={MAX_MENU_NAME_LENGTH}
              placeholder="例如：脆皮雞排"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              disabled={savingItem}
              required
            />
          </div>

          <div className="rondo-field">
            <label htmlFor="menu-item-price" className="rondo-field-label">
              {"售價（新台幣整數）"}
            </label>
            <input
              id="menu-item-price"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              className="rondo-input font-mono"
              placeholder="0"
              value={form.priceInput}
              onChange={(event) => {
                const digits = event.target.value.replace(/\D/g, "");
                setForm((prev) => ({ ...prev, priceInput: digits }));
              }}
              disabled={savingItem}
              required
            />
          </div>

          <div className="rondo-field">
            <span className="rondo-field-label">{"所屬廚房"}</span>
            <div className="menu-segmented" role="radiogroup" aria-label="所屬廚房">
              {(["A", "B"] as const).map((kitchen) => (
                <button
                  key={kitchen}
                  type="button"
                  role="radio"
                  aria-checked={form.kitchen === kitchen}
                  className={`menu-segmented__btn${
                    form.kitchen === kitchen ? " menu-segmented__btn--active" : ""
                  }`}
                  disabled={savingItem}
                  onClick={() => setForm((prev) => ({ ...prev, kitchen }))}
                >
                  {kitchenName(kitchen)}
                </button>
              ))}
            </div>
          </div>

          <div className="rondo-field">
            <label htmlFor="menu-item-category" className="rondo-field-label">
              {`品項分類${categoriesEnabled ? "（必填）" : "（選填）"}`}
            </label>
            <input
              id="menu-item-category"
              type="text"
              className="rondo-input"
              maxLength={MAX_CATEGORY_LENGTH}
              placeholder="例如：主餐、飲料"
              value={form.category}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, category: event.target.value }))
              }
              disabled={savingItem}
              required={categoriesEnabled}
            />
            {categories.length > 0 ? (
              <div className="menu-chip-group">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className="menu-chip"
                    disabled={savingItem}
                    onClick={() => setForm((prev) => ({ ...prev, category: cat }))}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={form.paused}
              disabled={savingItem}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, paused: event.target.checked }))
              }
            />
            <span>{"暫停販售（暫停後客人菜單不顯示此品項）"}</span>
          </label>

          <hr style={{ border: 0, borderTop: "1px solid var(--border-tertiary)", margin: 0 }} />

          <div className="stack-sm">
            <div className="row-between counter-row-between-wrap">
              <div className="stack-xs">
                <h3 className="text-headline-6">{"自訂選項群組（選填）"}</h3>
                <span className="rondo-field-hint">
                  {"例如：甜度（單選必選）、加料（多選加價）。加價填 0 元時畫面不顯示 +0。"}
                </span>
              </div>
              <Button
                variant="secondary"
                size="touch"
                disabled={savingItem}
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    optionGroups: [...prev.optionGroups, createEmptyGroup()],
                  }))
                }
              >
                {"＋ 新增群組"}
              </Button>
            </div>

            {form.optionGroups.map((group, gIndex) => (
              <div key={group.id} className="option-group-box">
                <div className="row-between counter-row-between-wrap">
                  <span className="text-label text-secondary">{`選項群組 #${gIndex + 1}`}</span>
                  <div className="row-wrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={savingItem || gIndex === 0}
                      onClick={() => moveGroup(gIndex, -1)}
                    >
                      {"上移"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={savingItem || gIndex === form.optionGroups.length - 1}
                      onClick={() => moveGroup(gIndex, 1)}
                    >
                      {"下移"}
                    </Button>
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={savingItem}
                      onClick={() => setPendingDelete({ kind: "group", groupIndex: gIndex })}
                    >
                      {"刪除群組"}
                    </Button>
                  </div>
                </div>

                <div className="rondo-field">
                  <label htmlFor={`group-title-${group.id}`} className="rondo-field-label">
                    {"問題標題"}
                  </label>
                  <input
                    id={`group-title-${group.id}`}
                    type="text"
                    className="rondo-input"
                    maxLength={MAX_OPTION_LABEL_LENGTH}
                    placeholder="例如：甜度、冰塊、加料"
                    value={group.title}
                    disabled={savingItem}
                    onChange={(event) => {
                      const title = event.target.value;
                      updateGroup(gIndex, (current) => ({ ...current, title }));
                    }}
                  />
                </div>

                <div className="row-wrap">
                  <div className="menu-segmented" style={{ flex: "1 1 200px" }}>
                    <button
                      type="button"
                      className={`menu-segmented__btn${
                        group.selectionType === "single" ? " menu-segmented__btn--active" : ""
                      }`}
                      disabled={savingItem}
                      onClick={() =>
                        updateGroup(gIndex, (current) => ({
                          ...current,
                          selectionType: "single",
                        }))
                      }
                    >
                      {"單選"}
                    </button>
                    <button
                      type="button"
                      className={`menu-segmented__btn${
                        group.selectionType === "multi" ? " menu-segmented__btn--active" : ""
                      }`}
                      disabled={savingItem}
                      onClick={() =>
                        updateGroup(gIndex, (current) => ({
                          ...current,
                          selectionType: "multi",
                        }))
                      }
                    >
                      {"多選"}
                    </button>
                  </div>

                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={group.required}
                      disabled={savingItem}
                      onChange={(event) => {
                        const required = event.target.checked;
                        updateGroup(gIndex, (current) => ({ ...current, required }));
                      }}
                    />
                    <span>{"必選"}</span>
                  </label>
                </div>

                <div className="stack-xs">
                  <span className="rondo-field-label">
                    {"選項內容（0 元不加價，畫面不顯示 +0）"}
                  </span>
                  {group.choices.map((choice, cIndex) => {
                    const previewDelta = parseNonNegativeInt(choice.priceDeltaInput) ?? 0;
                    const previewText =
                      choice.label.trim().length > 0
                        ? formatOptionChoice(choice.label.trim(), previewDelta)
                        : "";
                    return (
                      <div key={choice.id} className="stack-xs">
                        <div className="option-choice-row">
                          <div className="rondo-field">
                            <label
                              htmlFor={`choice-label-${choice.id}`}
                              className="rondo-field-label"
                            >
                              {`選項 ${cIndex + 1}`}
                            </label>
                            <input
                              id={`choice-label-${choice.id}`}
                              type="text"
                              className="rondo-input"
                              maxLength={MAX_OPTION_LABEL_LENGTH}
                              placeholder="例如：半糖、加起司"
                              value={choice.label}
                              disabled={savingItem}
                              onChange={(event) => {
                                const label = event.target.value;
                                updateGroup(gIndex, (current) => ({
                                  ...current,
                                  choices: current.choices.map((item, idx) =>
                                    idx === cIndex ? { ...item, label } : item,
                                  ),
                                }));
                              }}
                            />
                          </div>

                          <div className="rondo-field">
                            <label
                              htmlFor={`choice-delta-${choice.id}`}
                              className="rondo-field-label"
                            >
                              {"加價（元）"}
                            </label>
                            <input
                              id={`choice-delta-${choice.id}`}
                              type="text"
                              inputMode="numeric"
                              pattern="[0-9]*"
                              className="rondo-input font-mono"
                              placeholder="0"
                              value={choice.priceDeltaInput}
                              disabled={savingItem}
                              onChange={(event) => {
                                const digits = event.target.value.replace(/\D/g, "");
                                updateGroup(gIndex, (current) => ({
                                  ...current,
                                  choices: current.choices.map((item, idx) =>
                                    idx === cIndex
                                      ? { ...item, priceDeltaInput: digits }
                                      : item,
                                  ),
                                }));
                              }}
                            />
                          </div>

                          <Button
                            variant="ghost"
                            size="touch"
                            disabled={savingItem || group.choices.length <= 1}
                            onClick={() =>
                              setPendingDelete({
                                kind: "choice",
                                groupIndex: gIndex,
                                choiceIndex: cIndex,
                              })
                            }
                          >
                            {"刪除"}
                          </Button>
                        </div>
                        {previewText.length > 0 ? (
                          <span className="rondo-field-hint">{`點餐畫面顯示：${previewText}`}</span>
                        ) : null}
                      </div>
                    );
                  })}

                  <div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={savingItem}
                      onClick={() =>
                        updateGroup(gIndex, (current) => ({
                          ...current,
                          choices: [...current.choices, createEmptyChoice()],
                        }))
                      }
                    >
                      {"＋ 新增選項"}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="row-wrap" style={{ justifyContent: "flex-end" }}>
            <Button
              variant="secondary"
              size="glove"
              disabled={savingItem}
              onClick={() => setFormOpen(false)}
            >
              {"取消"}
            </Button>
            <Button type="submit" variant="clay" size="glove" loading={savingItem}>
              {form.editingId === null ? "建立品項" : "儲存變更"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm before an option group or option is deleted from the item form */}
      <Modal
        open={pendingDelete !== null}
        title={pendingDelete?.kind === "group" ? "刪除選項群組" : "刪除選項"}
        onClose={() => setPendingDelete(null)}
        footer={
          <div className="row-wrap" style={{ justifyContent: "flex-end" }}>
            <Button variant="secondary" size="glove" onClick={() => setPendingDelete(null)}>
              {"取消"}
            </Button>
            <Button variant="danger" size="glove" onClick={confirmPendingDelete}>
              {"刪除"}
            </Button>
          </div>
        }
      >
        <p className="text-body-2">{pendingDeleteMessage}</p>
      </Modal>
    </div>
  );
}
