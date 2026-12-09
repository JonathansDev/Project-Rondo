# Small fixes report (2026-12-04)

Worktree: `Vega/.tmp/wt-small-fixes`, branch `small-fixes` (from `antigravity`). Nothing built, tested or pushed (CI runs later). All changes read-checked only.

## 1 Icons [H2] - commit "Feat: Add the bowl tab icon and a distinct title for each screen"
- Added `web/public/icon.svg` (Bowl, viewBox `70 70 860 860`, only the two original paths, no background), `icon-32.png` (transparent, corner alpha 0 checked), `apple-touch-icon.png` (180px, bowl on `#faf9f5`). PNGs rendered with macOS NSImage via osascript, scratch in $TMPDIR; looked at both.
- `layout.tsx`: `metadata.icons` (svg + 32px png + apple). The SVG uses light ink only and has no dark-mode switching.
- Unsure: no `favicon.ico` made (modern browsers use the link tags).

## 2 Tab titles [H3] - same commit
- Root title `Rondo`; new `layout.tsx` with metadata in order (Rondo 點餐), board (叫號看板), counter (櫃檯), counter/order (代客點餐), kitchen (廚房), admin (管理頁), staff (員工登入).

## 3 Staff sign-in [S2, S3, S4] - commit "Fix: Hide setup state from visitors and ease staff passcode entry"
- Removed the "not yet set up" notice. Also merged the SETUP_REQUIRED login error into the generic wrong-passcode message so the page does not leak setup state either (judgment call; the API itself is untouched).
- `inputMode="numeric"` on every password field (staff sign-in, setup form, settings modal, admin password change); autoComplete kept (current-password / new-password).
- Role picker preselects the signed-in role once the session loads, unless the user already picked one.
- Unsure: numeric keypad assumes passcodes are digits only (spec says 6 位數); the API still accepts any characters.

## 4 Notes [O3, O7] - commit "Feat: Confirm before deleting, and give item notes a counter" (shared with item 6, same file)
- Item note is now a `rondo-textarea` with `n / 100` counter; `.rondo-textarea` is `resize: none` (it is the only textarea class).
- Unsure: the item note textarea has the 88px min-height, so the item sheet footer is taller; not visually checked.

## 5 Wording [A1, B12, L11, C11, F2] - commit "Fix: Use one name for each code and one name for the admin page"
- 管理後台 -> 管理頁 (only one occurrence existed).
- Board: 建議截圖保存取餐碼 / 付款碼 (by context), 目前無準備中的取餐碼, 目前無待取餐的取餐碼, 您的取餐碼.
- Walk-in title: 確認代客訂單 (customer keeps 確認訂單內容).
- Counter search placeholder: 付款碼 3 位或取餐碼 4 位 (the suggested 19-character version would still clip at 309px); its label now says 付款碼或取餐碼 instead of 號碼.
- Passcode wording: 至少 6 位數 in staff sign-in, setup, settings, admin password change.
- Not verified on screen that the placeholder fits at 309px.

## 6 Destructive confirms [C14, O6] - same commit as item 4
- Customer cart 移除 and menu editor 刪除群組 / 刪除 (option) now open the project's `Modal` with 取消/保留 and a confirm button. The item-form modal is made non-dismissible while the confirm is open so Escape closes only the confirm.
- Not verified in a browser.

## Commits
```
98fc9ca Fix: Use one name for each code and one name for the admin page
dd0b66f Feat: Confirm before deleting, and give item notes a counter
64e4301 Fix: Hide setup state from visitors and ease staff passcode entry
487f432 Feat: Add the bowl tab icon and a distinct title for each screen
```
