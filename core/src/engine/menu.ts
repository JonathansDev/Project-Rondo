// Menu items, their costs and the category setting.
import {
  API_ERROR_CODES,
  MAX_MENU_NAME_LENGTH,
  type DomainSettings,
  type DomainState,
  type InternalMenuItem,
  type MenuOptionGroup,
  type MutationContext,
  type MutationOutcome,
} from "../types.ts";
import {
  type CreateMenuItemInput,
  type UpdateMenuItemInput,
  type SetCategoriesEnabledInput,
  type UpdateMenuItemCostInput,
  type MenuMutationResult,
  type CategoriesSettingResult,
} from "./inputs.ts";
import {
  fail,
  isReservedKey,
  getOwn,
  isNonNegativeInt,
  isKitchen,
} from "./shared.ts";
import {
  buildAuditEvent,
  runIdempotentMutation,
} from "./idempotency.ts";
import {
  validateCategory,
  validateOptionGroups,
} from "./validation.ts";

export function createMenuItem(
  state: DomainState,
  input: CreateMenuItemInput,
  ctx: MutationContext,
): MutationOutcome<MenuMutationResult> {
  return runIdempotentMutation(
    state,
    "create_menu_item",
    input.actionId,
    {
      itemId: input.itemId,
      name: input.name,
      price: input.price,
      kitchen: input.kitchen,
      paused: input.paused,
      category: input.category,
      optionGroups: input.optionGroups,
    },
    ctx,
    () => {
      if (typeof input.name !== "string") {
        return fail(API_ERROR_CODES.INVALID_MENU_NAME, "品項名稱不正確");
      }
      const name = input.name.trim();
      if (name.length === 0 || name.length > MAX_MENU_NAME_LENGTH) {
        return fail(
          API_ERROR_CODES.INVALID_MENU_NAME,
          `品項名稱需為 1 到 ${MAX_MENU_NAME_LENGTH} 個字`,
        );
      }

      if (!isNonNegativeInt(input.price)) {
        return fail(API_ERROR_CODES.INVALID_PRICE, "售價必須為大於等於 0 的整數");
      }

      if (!isKitchen(input.kitchen)) {
        return fail(API_ERROR_CODES.INVALID_KITCHEN, "所屬廚房必須為 A 或 B");
      }

      const paused = input.paused ?? false;
      if (typeof paused !== "boolean") {
        return fail(API_ERROR_CODES.INVALID_INPUT, "暫停販售必須為布林值");
      }

      const categoryResult = validateCategory(
        input.category,
        state.settings.categoriesEnabled,
      );
      if (!categoryResult.ok) {
        return categoryResult;
      }

      const optionGroupsResult =
        input.optionGroups === undefined
          ? { ok: true as const, groups: [] as readonly MenuOptionGroup[] }
          : validateOptionGroups(input.optionGroups);
      if (!optionGroupsResult.ok) {
        return optionGroupsResult;
      }

      const itemId =
        input.itemId !== undefined && input.itemId.trim().length > 0
          ? input.itemId.trim()
          : `item_${String(state.counters.nextMenuItemSeq).padStart(4, "0")}`;

      if (isReservedKey(itemId) || getOwn(state.menu, itemId) !== undefined) {
        return fail(API_ERROR_CODES.INVALID_INPUT, "品項編號不合法或已存在");
      }

      const item: InternalMenuItem = {
        id: itemId,
        name,
        price: input.price,
        kitchen: input.kitchen,
        paused,
        category: categoryResult.value,
        optionGroups: optionGroupsResult.groups,
        cost: null,
        sortOrder: state.counters.nextMenuItemSeq,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "create_menu_item",
        item.id,
        {
          itemId: item.id,
          name: item.name,
          price: item.price,
          kitchen: item.kitchen,
          paused: item.paused,
          category: item.category,
          optionGroupCount: item.optionGroups.length,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: { ...state.menu, [item.id]: item },
            counters: {
              ...state.counters,
              nextMenuItemSeq: state.counters.nextMenuItemSeq + 1,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { item },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [item.id],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function updateMenuItem(
  state: DomainState,
  input: UpdateMenuItemInput,
  ctx: MutationContext,
): MutationOutcome<MenuMutationResult> {
  return runIdempotentMutation(
    state,
    "update_menu_item",
    input.actionId,
    {
      itemId: input.itemId,
      name: input.name,
      price: input.price,
      kitchen: input.kitchen,
      paused: input.paused,
      category: input.category,
      optionGroups: input.optionGroups,
    },
    ctx,
    () => {
      const existing = getOwn(state.menu, input.itemId);
      if (!existing) {
        return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
      }

      let name = existing.name;
      if (input.name !== undefined) {
        if (typeof input.name !== "string") {
          return fail(API_ERROR_CODES.INVALID_MENU_NAME, "品項名稱不正確");
        }
        const trimmed = input.name.trim();
        if (trimmed.length === 0 || trimmed.length > MAX_MENU_NAME_LENGTH) {
          return fail(
            API_ERROR_CODES.INVALID_MENU_NAME,
            `品項名稱需為 1 到 ${MAX_MENU_NAME_LENGTH} 個字`,
          );
        }
        name = trimmed;
      }

      let price = existing.price;
      if (input.price !== undefined) {
        if (!isNonNegativeInt(input.price)) {
          return fail(API_ERROR_CODES.INVALID_PRICE, "售價必須為大於等於 0 的整數");
        }
        price = input.price;
      }

      let kitchen = existing.kitchen;
      if (input.kitchen !== undefined) {
        if (!isKitchen(input.kitchen)) {
          return fail(API_ERROR_CODES.INVALID_KITCHEN, "所屬廚房必須為 A 或 B");
        }
        kitchen = input.kitchen;
      }

      let paused = existing.paused;
      if (input.paused !== undefined) {
        if (typeof input.paused !== "boolean") {
          return fail(API_ERROR_CODES.INVALID_INPUT, "暫停販售必須為布林值");
        }
        paused = input.paused;
      }

      let category = existing.category;
      if (input.category !== undefined) {
        const categoryResult = validateCategory(
          input.category,
          state.settings.categoriesEnabled,
        );
        if (!categoryResult.ok) {
          return categoryResult;
        }
        category = categoryResult.value;
      } else if (
        state.settings.categoriesEnabled &&
        (category === null || category.trim().length === 0)
      ) {
        return fail(API_ERROR_CODES.CATEGORY_REQUIRED, "已啟用菜單分類，請填寫品項分類");
      }

      let optionGroups = existing.optionGroups;
      if (input.optionGroups !== undefined) {
        const optionGroupsResult = validateOptionGroups(input.optionGroups);
        if (!optionGroupsResult.ok) {
          return optionGroupsResult;
        }
        optionGroups = optionGroupsResult.groups;
      }

      const updated: InternalMenuItem = {
        ...existing,
        name,
        price,
        kitchen,
        paused,
        category,
        optionGroups,
        updatedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "update_menu_item",
        updated.id,
        {
          itemId: updated.id,
          name: updated.name,
          price: updated.price,
          kitchen: updated.kitchen,
          paused: updated.paused,
          category: updated.category,
          optionGroupCount: updated.optionGroups.length,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: { ...state.menu, [updated.id]: updated },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { item: updated },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [updated.id],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function updateMenuItemCost(
  state: DomainState,
  input: UpdateMenuItemCostInput,
  ctx: MutationContext,
): MutationOutcome<MenuMutationResult> {
  return runIdempotentMutation(
    state,
    "update_menu_item_cost",
    input.actionId,
    { itemId: input.itemId, cost: input.cost },
    ctx,
    () => {
      const existing = getOwn(state.menu, input.itemId);
      if (!existing) {
        return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
      }

      if (input.cost !== null && !isNonNegativeInt(input.cost)) {
        return fail(API_ERROR_CODES.INVALID_COST, "成本必須為大於等於 0 的整數或留空");
      }

      const updated: InternalMenuItem = {
        ...existing,
        cost: input.cost,
        updatedAt: ctx.now,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "update_menu_item_cost",
        updated.id,
        {
          itemId: updated.id,
          cost: updated.cost,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: { ...state.menu, [updated.id]: updated },
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: { item: updated },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: [updated.id],
            countersChanged: true,
            cashChanged: false,
            settingsChanged: false,
          },
        },
      };
    },
  );
}

export function setCategoriesEnabled(
  state: DomainState,
  input: SetCategoriesEnabledInput,
  ctx: MutationContext,
): MutationOutcome<CategoriesSettingResult> {
  return runIdempotentMutation(
    state,
    "set_categories_enabled",
    input.actionId,
    {
      categoriesEnabled: input.categoriesEnabled,
      itemCategories: input.itemCategories,
    },
    ctx,
    () => {
      if (typeof input.categoriesEnabled !== "boolean") {
        return fail(API_ERROR_CODES.INVALID_INPUT, "菜單分類開關必須為布林值");
      }

      const nextMenu: Record<string, InternalMenuItem> = { ...state.menu };
      const updatedItemIds: string[] = [];

      if (input.itemCategories !== undefined) {
        if (
          input.itemCategories === null ||
          typeof input.itemCategories !== "object" ||
          Array.isArray(input.itemCategories)
        ) {
          return fail(API_ERROR_CODES.INVALID_CATEGORY, "品項分類資料格式不正確");
        }

        for (const itemId of Object.keys(input.itemCategories)) {
          const existing = getOwn(nextMenu, itemId);
          if (!existing) {
            return fail(API_ERROR_CODES.ITEM_NOT_FOUND, "找不到指定的品項");
          }
          const rawCategory = getOwn(input.itemCategories, itemId);
          const categoryResult = validateCategory(
            rawCategory,
            input.categoriesEnabled,
          );
          if (!categoryResult.ok) {
            return categoryResult;
          }
          if (categoryResult.value !== existing.category) {
            nextMenu[itemId] = {
              ...existing,
              category: categoryResult.value,
              updatedAt: ctx.now,
            };
            updatedItemIds.push(itemId);
          }
        }
      }

      if (input.categoriesEnabled) {
        const missingItems = Object.values(nextMenu)
          .filter((item) => item.category === null || item.category.trim().length === 0)
          .sort((a, b) => {
            if (a.sortOrder !== b.sortOrder) {
              return a.sortOrder - b.sortOrder;
            }
            if (a.createdAt !== b.createdAt) {
              return a.createdAt - b.createdAt;
            }
            return a.id.localeCompare(b.id);
          });

        if (missingItems.length > 0) {
          return fail(
            API_ERROR_CODES.UNCATEGORIZED_ITEMS,
            "尚有品項未設定分類，請先為所有品項填寫分類",
            {
              missingItemIds: missingItems.map((item) => item.id),
              missingItems: missingItems.map((item) => ({
                id: item.id,
                name: item.name,
              })),
            },
          );
        }
      }

      const nextSettings: DomainSettings = {
        categoriesEnabled: input.categoriesEnabled,
      };

      const event = buildAuditEvent(
        state.counters.nextEventSeq,
        ctx,
        "set_categories_enabled",
        null,
        {
          categoriesEnabled: input.categoriesEnabled,
          updatedItemIds,
        },
      );

      return {
        ok: true,
        data: {
          nextState: {
            ...state,
            menu: nextMenu,
            settings: nextSettings,
            counters: {
              ...state.counters,
              nextEventSeq: state.counters.nextEventSeq + 1,
            },
          },
          result: {
            settings: nextSettings,
            updatedItemIds,
          },
          event,
          changes: {
            upsertedOrderIds: [],
            upsertedMenuItemIds: updatedItemIds,
            countersChanged: true,
            cashChanged: false,
            settingsChanged: true,
          },
        },
      };
    },
  );
}
