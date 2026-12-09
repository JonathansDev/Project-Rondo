# Agent C Report

Nothing was built, typechecked, linted or run (brief rule). Every file was only re-read.

## Done

- Step 4 `/counter`: `web/src/app/counter/page.tsx`, `OrderCard.tsx`, new `overdue.ts`.
  Sections in the sample's order (待確認（廚房做好了）, 待收款, 待交餐, 製作中, 已結束 collapsed). One full-width button per card (已收款 $total clay, 確認收到，通知顧客, 已交給顧客; none for making). Undo is a small text control. 400 ms press lock via `useActionLock`, plus fade-in on cards that appear after the first load. 清除逾時未付款 chip with count check, Modal confirm, zero case, toast. 更早的訂單請用搜尋找 when `completedTotal` > 50. Voided search results show 已作廢 and no button.
  Navigation kept as requested: 訂單總覽 / 菜單設定 / 通行碼設定 (plus 代客點餐, 登出) as chips and bar link; 菜單設定 still renders `MenuManager`.
- Step 5 `/kitchen`: `web/src/app/kitchen/page.tsx`. Card per order, green code, 20px items and notes, 已完成製作 with the same lock.
- Step 6: `/staff` (`staff/page.tsx`), `/counter/order` (`counter/order/page.tsx`), `/admin` (`admin/page.tsx`, with the 已作廢訂單數 row). All fields, validation and API calls kept.
- Step 7: shared `StaffBar` (Bowl + Rondo lockup and a small role label), no large titles, no sound, no character counters added.
- Shared staff files: `staff/StaffBar.tsx`, `staff/useActionLock.ts`, `staff/staff-ui.css` (only `--c-*` tokens).

## Commits

See final message. Also: merged `antigravity` into `ui-staff` for `kitchenName`; Meat (A) and Soda (B) now used on /staff, /kitchen, counter cards, undo labels, MenuManager, /counter/order, admin table, setup and settings wording. API values, roles and stored data stay A and B.

## Differences from the sample and why

- Counter has a chip row (tabs, settings, clear-overdue, logout) under the bar because the sample has only one bar button and the coordinator asked to keep the tabs.
- 製作中 section is collapsible (was before); sample has none.
- Search box and kitchen pending-totals list are not in the sample; kept from the old pages as inset lists.
- 代客點餐 still opens in a new tab as before.

## Not done

- `MenuManager.tsx`, `SettingsModal.tsx`, `CounterSetup.tsx` were not restyled: they still use the old `counter.css` classes and shared Button/Card/Modal, now inside the `surface-customer` wrapper (CounterSetup still has `surface-tool`). Fields and calls unchanged.
- `counter.css` still holds now-unused order-card and header classes; not pruned.
- No `Retry-After` or other backend work (out of scope).

## Things I was unsure of

- `web/src/lib/api.ts` has no functions for `overdue-count` or `void-overdue`, and `requestJson` is not exported. I could not edit the shared lib, so `counter/overdue.ts` has its own small fetch. Suggest moving both into `lib/api.ts` later.
- The two response types are imported from `core/src/api.ts` by relative path (not re-exported by `lib/api.ts`).
- Shared `Button`, `Modal`, `StatusPill` rely on root token defaults inside `surface-customer`; looks fine from the CSS but not seen in a browser.
- On a laptop the staff screens use the 560px phone column (admin 880px).
- The lock disables buttons of all cards during an action plus 400 ms, not only the card that moves up; simpler and safer.
- Shared staff helper files went into the counter and login commits, not their own commit.
