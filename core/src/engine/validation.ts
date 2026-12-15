// Checks for action ids, notes, categories, option groups and the options a customer picks.
import {
  API_ERROR_CODES,
  MAX_ACTION_ID_LENGTH,
  MAX_CATEGORY_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_OPTION_LABEL_LENGTH,
  type DomainError,
  type InternalMenuItem,
  type MenuOptionChoice,
  type MenuOptionGroup,
  type SelectedOptionChoiceSnapshot,
  type SelectedOptionInput,
  type SelectedOptionSnapshot,
} from "../types.ts";
import {
  fail,
  isReservedKey,
  isNonNegativeInt,
} from "./shared.ts";

export function validateActionId(actionId: unknown): string | null {
  if (typeof actionId !== "string") {
    return null;
  }
  const trimmed = actionId.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_ACTION_ID_LENGTH ||
    isReservedKey(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

export function validateNote(
  raw: unknown,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: DomainError } {
  if (raw === undefined) {
    return { ok: true, value: "" };
  }
  if (typeof raw !== "string") {
    return fail(API_ERROR_CODES.INVALID_NOTE, "備註格式不正確");
  }
  const trimmed = raw.trim();
  if (trimmed.length > MAX_NOTE_LENGTH) {
    return fail(
      API_ERROR_CODES.INVALID_NOTE,
      `備註不可超過 ${MAX_NOTE_LENGTH} 個字`,
    );
  }
  return { ok: true, value: trimmed };
}

export function validateCategory(
  raw: unknown,
  required: boolean,
):
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: DomainError } {
  if (raw === undefined || raw === null) {
    if (required) {
      return fail(API_ERROR_CODES.CATEGORY_REQUIRED, "已啟用菜單分類，請填寫品項分類");
    }
    return { ok: true, value: null };
  }
  if (typeof raw !== "string") {
    return fail(API_ERROR_CODES.INVALID_CATEGORY, "分類格式不正確");
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    if (required) {
      return fail(API_ERROR_CODES.CATEGORY_REQUIRED, "已啟用菜單分類，請填寫品項分類");
    }
    return { ok: true, value: null };
  }
  if (trimmed.length > MAX_CATEGORY_LENGTH) {
    return fail(
      API_ERROR_CODES.INVALID_CATEGORY,
      `分類名稱不可超過 ${MAX_CATEGORY_LENGTH} 個字`,
    );
  }
  return { ok: true, value: trimmed };
}

export function validateOptionGroups(
  rawGroups: unknown,
):
  | { readonly ok: true; readonly groups: readonly MenuOptionGroup[] }
  | { readonly ok: false; readonly error: DomainError } {
  if (!Array.isArray(rawGroups)) {
    return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組格式不正確");
  }
  const seenGroupIds = new Set<string>();
  const normalizedGroups: MenuOptionGroup[] = [];

  for (const rawGroup of rawGroups) {
    if (rawGroup === null || typeof rawGroup !== "object") {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組格式不正確");
    }
    const groupObj = rawGroup as Record<string, unknown>;
    const rawId = groupObj["id"];
    const rawTitle = groupObj["title"];
    const rawSelectionType = groupObj["selectionType"];
    const rawRequired = groupObj["required"];
    const rawChoices = groupObj["choices"];

    if (typeof rawId !== "string" || rawId.trim().length === 0 || rawId.trim().length > 64) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組代碼不正確");
    }
    const groupId = rawId.trim();
    if (seenGroupIds.has(groupId)) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組代碼不可重複");
    }
    seenGroupIds.add(groupId);

    if (
      typeof rawTitle !== "string" ||
      rawTitle.trim().length === 0 ||
      rawTitle.trim().length > MAX_OPTION_LABEL_LENGTH
    ) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組名稱不正確");
    }
    const title = rawTitle.trim();

    if (rawSelectionType !== "single" && rawSelectionType !== "multi") {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項類型必須為單選或多選");
    }

    if (typeof rawRequired !== "boolean") {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "必填設定必須為布林值");
    }

    if (!Array.isArray(rawChoices) || rawChoices.length === 0) {
      return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項群組至少需有一個選項");
    }

    const seenChoiceIds = new Set<string>();
    const normalizedChoices: MenuOptionChoice[] = [];

    for (const rawChoice of rawChoices) {
      if (rawChoice === null || typeof rawChoice !== "object") {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項格式不正確");
      }
      const choiceObj = rawChoice as Record<string, unknown>;
      const rawChoiceId = choiceObj["id"];
      const rawLabel = choiceObj["label"];
      const rawPriceDelta = choiceObj["priceDelta"];

      if (
        typeof rawChoiceId !== "string" ||
        rawChoiceId.trim().length === 0 ||
        rawChoiceId.trim().length > 64
      ) {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項代碼不正確");
      }
      const choiceId = rawChoiceId.trim();
      if (seenChoiceIds.has(choiceId)) {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "同一群組內的選項代碼不可重複");
      }
      seenChoiceIds.add(choiceId);

      if (
        typeof rawLabel !== "string" ||
        rawLabel.trim().length === 0 ||
        rawLabel.trim().length > MAX_OPTION_LABEL_LENGTH
      ) {
        return fail(API_ERROR_CODES.INVALID_OPTION_GROUP, "選項名稱不正確");
      }
      const label = rawLabel.trim();

      const priceDelta = rawPriceDelta === undefined ? 0 : rawPriceDelta;
      if (!isNonNegativeInt(priceDelta)) {
        return fail(API_ERROR_CODES.INVALID_PRICE, "選項加價必須為大於等於 0 的整數");
      }

      normalizedChoices.push({ id: choiceId, label, priceDelta });
    }

    normalizedGroups.push({
      id: groupId,
      title,
      selectionType: rawSelectionType,
      required: rawRequired,
      choices: normalizedChoices,
    });
  }

  return { ok: true, groups: normalizedGroups };
}

export function validateAndSnapshotSelectedOptions(
  menuItem: InternalMenuItem,
  rawSelected: readonly SelectedOptionInput[] | undefined,
):
  | {
      readonly ok: true;
      readonly snapshots: readonly SelectedOptionSnapshot[];
      readonly priceDeltaSum: number;
    }
  | { readonly ok: false; readonly error: DomainError } {
  const inputList = rawSelected ?? [];
  if (!Array.isArray(inputList)) {
    return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "選項內容格式不正確");
  }

  const groupMap = new Map<string, MenuOptionGroup>();
  for (const group of menuItem.optionGroups) {
    groupMap.set(group.id, group);
  }

  const chosenByGroup = new Map<string, Set<string>>();

  for (const entry of inputList) {
    if (entry === null || typeof entry !== "object") {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "選項內容格式不正確");
    }
    const groupId = entry.groupId;
    const choiceIds = entry.choiceIds;
    if (typeof groupId !== "string" || !Array.isArray(choiceIds)) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "選項內容格式不正確");
    }
    const group = groupMap.get(groupId);
    if (!group) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "找不到指定的選項群組");
    }
    if (chosenByGroup.has(groupId)) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "同一選項群組不可重複送出");
    }

    const validChoiceIds = new Set<string>(group.choices.map((c) => c.id));
    const selectedSet = new Set<string>();

    for (const choiceId of choiceIds) {
      if (typeof choiceId !== "string" || !validChoiceIds.has(choiceId)) {
        return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "找不到指定的選項");
      }
      if (selectedSet.has(choiceId)) {
        return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "不可重複選擇相同選項");
      }
      selectedSet.add(choiceId);
    }

    if (group.selectionType === "single" && selectedSet.size > 1) {
      return fail(API_ERROR_CODES.INVALID_OPTION_SELECTION, "單選群組只能選擇一個項目");
    }

    chosenByGroup.set(groupId, selectedSet);
  }

  const snapshots: SelectedOptionSnapshot[] = [];
  let priceDeltaSum = 0;

  for (const group of menuItem.optionGroups) {
    const selectedSet = chosenByGroup.get(group.id) ?? new Set<string>();
    if (group.required && selectedSet.size === 0) {
      return fail(
        API_ERROR_CODES.REQUIRED_OPTION_MISSING,
        `請選擇必選項目：${group.title}`,
        { menuItemId: menuItem.id, groupId: group.id, groupTitle: group.title },
      );
    }

    if (selectedSet.size === 0) {
      continue;
    }

    const choiceSnapshots: SelectedOptionChoiceSnapshot[] = [];
    for (const choice of group.choices) {
      if (selectedSet.has(choice.id)) {
        choiceSnapshots.push({
          choiceId: choice.id,
          label: choice.label,
          priceDelta: choice.priceDelta,
        });
        priceDeltaSum += choice.priceDelta;
        if (!Number.isSafeInteger(priceDeltaSum)) {
          return fail(API_ERROR_CODES.INVALID_PRICE, "金額超出安全整數範圍");
        }
      }
    }

    snapshots.push({
      groupId: group.id,
      groupTitle: group.title,
      choices: choiceSnapshots,
    });
  }

  return { ok: true, snapshots, priceDeltaSum };
}
