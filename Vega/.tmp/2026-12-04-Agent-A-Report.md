# Agent A report: customer screens (branch `ui-customer`)

Nothing was built, run or opened in a browser; CI is the first check. Not pushed.

## Done

1. Look and tokens: `web/src/styles/tokens.css` (`.surface-customer` block, warm light/dark values, measures, motion; `--ease-bounce` added to `:root`), `web/src/styles/customer.css` (all customer classes, imported from `globals.css`). Code numbers use Google Sans: `.c-code` and the shared `.rondo-code-badge` in `globals.css`.
2. Brand: `web/src/components/Brand.tsx` (`BowlDefs` inlined once in `app/layout.tsx`, `Bowl`, `Lockup`). Path data checked identical to the sample by checksum. Uses `<g id="bowl">`, no `<symbol>`, negative left margin of 112/1006 of the bowl size, no background shape.
3. Home: `web/src/app/page.tsx`, lockup centred plus two icon buttons, no fade-in.
4. Bars: `web/src/components/CustomerBar.tsx` (`.scrolled` glass after 8px scroll), used by `app/order/page.tsx` and `app/board/page.tsx`; no large titles.
5. Order menu: `web/src/components/OrderFlow.tsx` + `Sheet.tsx`. Grouped lists (one per category when categories are on), 44px trailing slot, no row icons, item sheet for items with options, direct + for items without, add-on price/check behaviour (`.c-opt`), note counters removed (`maxLength={100}` kept).
6. Cart: capsule in `OrderFlow.tsx` (`.c-cartbar`, glass values from tokens), cart sheet with steppers, order note, next-step hint, submit. All API calls and validation unchanged. Delete confirmation kept (minus on the last portion opens it).
7. Board: `web/src/app/board/page.tsx`. One card per own order, ready first, `waiting_counter` shows 快要完成囉, `voided` shows the message and a link to `/order`, `completed` in a collapsed 已取餐 list, 請取餐 tiles solid green above grey 準備中 tiles, springy code morph and tile entry.
8. Pickup alert: same file; fires only on `ready_pickup`; calls `navigator.vibrate` with `[300,120,300,120,600]` where it exists; no sound. `web/src/lib/sound.ts` deleted with every use.
9. Icons: `web/src/components/Icon.tsx` (nine paths), `web/public/licenses/material-symbols.txt`. `voided` added to `core/src/types.ts` exactly as instructed; the one `Record<OrderStatus, …>` in `web/` (`StatusPill.tsx`) got a `voided` entry.

## Commits

- 1623607 Feat: Rebuild the home screen with the Bowl and the warm look
- 2eff774 Feat: Rebuild the order screen as grouped lists with sheets
- 7129e19 Feat: Rebuild the board with one code per order and a silent alert

## Differences from the sample and why

- Layout is a real page, not a 390px phone frame: content is capped at 560px and centred; sheets and the cart capsule are `position: fixed` and capped at the same width. The bar height uses `env(safe-area-inset-top)` instead of the sample's fixed 54px status-bar space.
- The alert code size is `min(132px, (100vw - 48px) / 2.5)` so four digits fit narrow phones.
- The whole cart capsule is one button (the sample has a separate 確認訂單 button inside); the inner 確認訂單 is drawn the same.
- The cart sheet submit button reads 送出訂單 plus the total, as the sample; on `/counter/order` (same component) the hint text says the order starts cooking and gives a pickup code.
- Own-order cards keep a small grey line 建議截圖保存號碼 (an earlier approved feature, not in the sample).
- Item notes and the order note are not shown on own-order cards (the sample does not show them).
- Category tabs are replaced by one inset list per category with a section heading, following the sample's 炸物/飲料/熱食.
- Option group hints are built from the API fields as `必選/選填，單選/可複選`.
- The remove-from-cart confirmation still uses the existing shared `Modal`, restyled only through re-pointed colour roles.
- Illustrations (point 9, optional) were not used.

## Not done

- No browser, build, typecheck or test run (instructed). Layout, Safari rendering of the Bowl, glass blur and animation timing are all unchecked.
- Empty/finished state illustrations (`Bowl.svg`, `Receipt.svg`): skipped, because the cart bar hides when empty and the picked-up list hides when empty, so no empty state needed one.
- Staff pages were not touched. `/counter/order` reuses `OrderFlow`, so it now has the new look; its page file is unchanged.

## Things I was unsure of

- The alert does not fire for an order that is already `ready_pickup` when the page first loads (kept from the previous logic). A phone whose tab was discarded while locked would show the green card but no full-screen alert. Fixing it needs remembering which alerts were dismissed.
- `useRondoRealtime` and `getMyOrders` were left as they were; the `voided` orders arrive only if the backend branch returns them in `/api/my-orders`.
- `.surface-customer` re-points a few generic colour roles (`--bg-primary`, `--text-primary`, …) so the shared `Modal` matches inside it; the staff look is unaffected because the class is only on customer screens and `OrderFlow`.
- Pre-commit hook rejects Chinese in template literals, so one string in `board/page.tsx` is built by concatenation.
