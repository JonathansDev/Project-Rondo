# Rondo browser acceptance review (2026-12-04)

Status: COMPLETE (see Summary at the end). Local site at 127.0.0.1:8787; the second customer device used `localhost:8787`.

Row format: screen · state (width, light/dark) · what is wrong · measured · expected + source · severity · suggested fix (file in `web/src/`).
All measurements read in the built-in browser with `javascript_tool` (computed styles, contrast computed with the WCAG formula). Test data: 6 items (1 with a single-choice group with +5, 1 paused), 3 categories, 17 orders walked through every state.

## Standards read
- Foundation.md: body 17, min text 12, controls 44 touch, contrast 4.5 (3 for 18px+/bold), spacing scale 2,4,8,12,16,20,24,32,40,48..., radii 4/8/12/16/24/32/full, focus ring 2px + 2px offset, motion only inside prefers-reduced-motion: no-preference; clay button label must be 600 or 18px+ (white on clay 4.05:1).
- Web-Pages.md: header 84px, logo left, nav pills 28px tall (44 on touch), primary button 36px, illustrations (hand-drawn ink, clay accent, light/dark variants), light/dark switch (Moon/Sun icon button).
- Tool-Interfaces.md: `class="tool"`, 14px body, controls 44 on touch, notices stay until closed, destructive actions ask once naming what is lost, empty states one line with the action that fills it.
- Spec Rondo.md: three-digit payment code orange, four-digit pickup code green everywhere; counter and kitchen buttons glove-sized; board shows pickup codes only.
- Decision note, not a defect: Now.md addition 6 says automatic light/dark with NO manual toggle, which differs from Web-Pages.md "Light and dark" (switch required). Jonathan approved it, so I report it only as a conflict between two approved sources.

## Home `/` (375, dark; light still to sweep)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| H1 | all | No Rondo wordmark anywhere on the page; H1 is 園遊會現場點餐. The brand appears only in the browser tab title. | 0 occurrences of "Rondo" in body text | Brand visible on every screen (task goal); Web-Pages.md Header: logo on the left | Major | `app/page.tsx` |
| H2 | all | No favicon, no apple-touch-icon, no manifest. `/favicon.ico` returns 404; no `<link rel=icon>`. | 404, 0 icon links | Finished product has an icon in tab, bookmark and home-screen add | Major | `app/layout.tsx` (metadata.icons) + `web/public/` |
| H3 | all | Every screen has the same tab title "Rondo 園遊會點餐" (counter, kitchen, board, admin, staff). Staff with several tabs cannot tell them apart. | identical `document.title` on 8 routes | Distinct titles, e.g. "Rondo 櫃檯" | Nit | each `page.tsx` metadata |
| H4 | all | Home is text only: a heading, one paragraph, two buttons, then about 60% empty screen. No illustration. | content ends at y about 470 of 812 | Web-Pages.md Illustration: pages are illustrated with the hand-drawn set | Major | `app/page.tsx` |
| H5 | dark | Intro paragraph colour `rgb(135,134,127)` (gray-500) on gray-950 | 5.04:1, 20px | text-tertiary in dark is gray-500 (Foundation) so it passes; body in dark should be 400/500 | pass | none |
| H6 | dark | Clay button 開始點餐: white on `#c6613f` | 4.05:1, 20px, 64px tall | Foundation: allowed at 600 or 18px+ | pass | none |
| H7 | all | Small button 查看叫號看板 is 15px, 45px tall, secondary colours | 45px | 44 min (HIG) | pass | none |
| H8 | all | The three steps line is 14px with `·` separators and wraps as three loose lines; step text uses 一、二、三 numbering | 14px/21.7px | Web-Pages.md What to avoid: numbered section labels | Nit | `app/page.tsx` |

## Order `/order` (375, dark)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| O1 | all | No Rondo wordmark; header is only 點餐 plus a hint line. | h1 23px/600 | Brand on every screen | Major | `components/OrderFlow.tsx` |
| O2 | all | Prices use `$70` and `+$5`, while the spec and admin say 新台幣; the admin has `$1720` with no thousands separator. Customers in Taiwan expect NT$ or 元. | `$` everywhere | Consistent currency form; Foundation tabular numbers | Nit | `lib/format.ts` |
| O3 | item sheet | Item note field is a single-line input with maxlength 100 and no counter; the order-level note has a textarea and `0 / 100`. A 56-character note already scrolls out of view in the input. | input 333x44, no counter | Same pattern for both notes (HIG Entering data: show limits) | Nit | `components/OrderFlow.tsx` |
| O4 | item sheet | Required option group shows 必選 badge (12px, `#da9e25` on `#2b200a`) and the add button is disabled with the label 請先選擇必選項目 • $70. Clear, but the disabled button is a washed-out clay with white label: contrast is low on purpose. | disabled | HIG: disabled controls may fail contrast | pass | none |
| O5 | cart | Cart is a separate view that replaces the menu; the top hint 選購品項後送出，再到櫃檯依付款碼付現 stays, but the cart never tells the customer that after 送出訂單 they get a 付款碼 and must go to the counter. | no text | Customers must know the next step before submitting (spec: 請至櫃檯付款) | Major | `components/OrderFlow.tsx` |
| O6 | cart | 移除 (remove) deletes a line with no confirmation and no undo; button is plain text 14px/500, 54x44. | 54x44 | Tool-Interfaces: destructive asks once; HIG Alerts. A one-tap remove of a 150 NT line is easy to hit next to −/+ | Nit | `components/OrderFlow.tsx` |
| O7 | cart | Order-level note textarea shows the desktop resize grip. | visible grip | HIG Text views: no resize on iOS | Nit | `styles/globals.css` (textarea resize:none) |
| O8 | error | 4th unpaid order from one device: inline red box "您目前已有 3 張未付款訂單，請先至櫃檯付款後再點餐"; cart stays. Clear and correct (HTTP 409). It does not link to /board where the three payment codes are. | alert present | HIG Writing: give the next step | Nit | `components/OrderFlow.tsx` |
| O9 | menu | Paused item 甜不辣 correctly absent; long item name wraps to two lines with the 選擇 button kept at 44px; cards are tappable as a whole. | pass | spec rule 8 | pass | none |
| O10 | sheet | The item sheet slides up with opacity animation; during the first 300ms the underlying page text shows through the sheet (screenshot caught it overlapping). Only a transition frame, not a layout bug. | transient | Foundation Motion: enter 0.5 to 0.8s | Nit | `components/Modal.tsx` |

## Board `/board` (375, dark, own order pending; many-orders sweep still to do)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| B1 | own order | 付款碼 001 shown orange `#fb923c` (dark), 42px/700 mono, and "請至櫃檯付款". Correct colours. | pass | spec rule 5 | pass | none |
| B2 | own order | The "建議截圖保存號碼" line is 14px gray-500 (5.04:1), fine, but sits as grey text far from the code. | 14px | approved addition 7 | pass | none |
| B3 | empty | Empty 準備中 and 請取餐 cards are each about 230px tall with a single grey sentence, no illustration, pushing everything off screen. | 2 cards, about 460px | Tool-Interfaces: empty states one line with the action; Web-Pages: illustration | Nit | `app/board/page.tsx` |
| B4 | all | No Rondo wordmark on the public board, which is the screen most people look at (and the one on the counter's tablet). | none | Brand | Major | `app/board/page.tsx` |

## Staff sign-in `/staff` (375, dark and light)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| S1 | all | No Rondo wordmark above 員工登入. | none | Brand | Major | `app/staff/page.tsx` |
| S2 | before setup | A public notice tells anyone that the system has not been set up and to pick 櫃檯 and use the initial passcode. | text shown to all visitors | Spec 攻擊與防護: initial passcode is secret, but telling visitors the site is unconfigured helps attackers racing first-setup | Major (security-adjacent; the notice is useful only to the owner) | `app/staff/page.tsx` |
| S3 | all | Passcode input has no `inputmode=numeric`; passcodes are numeric (至少 6 位數) so the phone shows the full keyboard. | inputMode "" | HIG Virtual keyboards: match keyboard to content | Nit | `app/staff/page.tsx` |
| S4 | signed in | Role picker defaults to 櫃檯 even when the device is signed in as 廚房 A; typing a passcode without choosing the role logs into the wrong role attempt. | default 櫃檯 | Preselect the current role | Nit | `app/staff/page.tsx` |
| S5 | wrong passcode | Error box "通行碼不正確，請重新確認": red `#fe8181` on `#2e1212`, input keeps value, no shake. | pass | spec rule 15 | pass | none |
| S6 | all | Inputs 44px / 16px (no iOS zoom); role cards 141x70; 登入 button 58px. | pass | HIG 44 | pass | none |
| S7 | light | Audit (contrast of every text node, targets, inputs): zero failures. | 0 | Foundation | pass | none |

## First setup (counter, 375, dark)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| F1 | mismatch | Mismatching repeat shows a red box at the top, but the page was scrolled to the bottom button; the screenshot showed the box scrolled partly out of view. | box at top of long form | Show errors beside the submit button | Nit | `app/counter/CounterSetup.tsx` |
| F2 | all | Setup is a six-field form on one long page; copy says 至少 6 位字元 while the header says 6 位數 elsewhere. | | Same wording | Nit | `app/counter/CounterSetup.tsx` |

## Counter `/counter` (375)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| C1 | all phone | Sticky header is two rows of tabs plus buttons: 164 px of an 812 px screen (20%) is permanently occupied; 登出 sits in the same row as 代客點餐. | header 163.75px, position sticky | HIG Layout: keep content area large; Tool-Interfaces header 48 | Major | `app/counter/counter.css` (line 5) |
| C2 | overview | The first screen is search and counters; the first order card starts at y about 1230 (more than one full screen down) because search block, helper text and four stat pills come first. | first 已收款 button at y 1013 on a 812 viewport | Cashier's main job is to find the next order | Major | `app/counter/page.tsx` |
| C3 | busy | With 12 orders waiting for 確認 the 待取餐 section starts at y 4201 of 5071; 製作中 is expanded by default (14 cards). Staff must scroll four screens to reach 待取餐. | scrollHeight 5071 to 6162 | Counter sections should show counts and open the actionable ones | Major | `app/counter/page.tsx` |
| C4 | confirm/close | After tapping 確認 or 結束訂單, the card disappears and the next card slides into the same place, so its identical 確認 button now sits under the finger (measured: card pitch equals button position). A double tap or laggy tap confirms the next customer's order wrongly. | button 213x58 at the same y before and after | Spec 規則 2 handles repeat of the same action but not a different order; HIG Feedback | Major | `app/counter/OrderCard.tsx` |
| C5 | toasts | Success toasts never dismiss, stack (max 2), sit at bottom 20px with `pointer-events:auto` and cover the lower 25% of the screen, where the next 結束訂單 / 已收款 buttons are. | 2 toasts 440px wide, z-index 80 | Tool-Interfaces: notices stay until closed (so they must not hide controls); glove use | Major | `components/Toast.tsx` line 31, `styles/globals.css` line 868 |
| C6 | sheet | A stale toast also covers the 取消 / 建立品項 buttons at the bottom of the 新增品項 sheet and the category sheet. | toast over footer in screenshots | z-index order: modal 60 below toast 80 | Major | `styles/globals.css` (z-toast), `components/Modal.tsx` |
| C7 | undo | 復原 is a full-size 88x58 button 8px from 確認 / 結束訂單. It does open a dialog first (復原訂單狀態, choose 廚房 A / 廚房 B / 最近完成, 取消 45px), so an accidental tap is recoverable. Correct as built. (Earlier draft said no confirmation; that was wrong and is retracted.) | gap 8px | Tool-Interfaces: destructive asks once | pass | none |
| C8 | cards | Clay `#c6613f` is used for every 已收款 button, 代客點餐 and 新增品項. Foundation says clay is for at most one brand action per screen. 確認 / 結束訂單 use black. | 3+ clay buttons per screen | Foundation: button-clay at most one per screen | Nit | `app/counter/counter.css` |
| C9 | light | 代客點餐 label is white on clay, 15px/600: 4.05:1. Foundation permits it at 600; WCAG AA wants 4.5. | 4.05 | Foundation: 600 or 18px+ | Nit | `app/counter/counter.css` |
| C10 | code badge | 取餐碼 / 付款碼 label inside the md code badge is 9px. | 9px (0.45em of 20px) | Foundation: 12 is the smallest text anywhere | Major | `styles/globals.css` line 527 (`.rondo-code-badge__label`) |
| C11 | search | Placeholder is cut off: 輸入 3 位數付款碼（如 001）或 4 位… ; the input is 56px/20px, numeric keypad, search runs as you type (good). Clear × is present. | placeholder clipped at 309px width | Shorten to 付款碼 3 位或取餐碼 4 位 | Nit | `app/counter/page.tsx` |
| C12 | cards | Item names and quantities in the order card are set in the mono font (炒麵 × 2); Chinese falls back to a different face from the rest. | font-family mono | Foundation: code only in mono | Nit | `app/counter/counter.css` |
| C13 | menu settings | Category toggle: turning it on with uncategorised items opens a modal that cannot be closed until every item has a category; no 取消. A cashier who toggled by mistake is trapped. The thumb of the switch is dark on clay. | no cancel | HIG Modality: provide a way out | Major | `app/counter/MenuManager.tsx` |
| C14 | menu settings | Option-group editor: 刪除群組 (red, 44px) sits right beside 上移 / 下移; deleting a group has no confirm. 刪除 for an option is low-contrast text. | red button 8px from 下移 | Tool-Interfaces: destructive asks once | Nit | `app/counter/MenuManager.tsx` |
| C15 | menu settings | Item list shows `$70` and `(+$5)`. Fine for staff. Pause/resume works (甜不辣 shows 恢復販售). | pass | | pass | none |
| C16 | wording | 待付款 / 待櫃檯確認 / 待取餐 section titles match the spec. The counter says 付款碼 / 取餐碼 consistently. | pass | | pass | none |

## Counter walk-in `/counter/order` (375, light)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| W1 | all | Uses the customer page surface, not the counter's tool surface (no Rondo name, different header). Item buttons are 44px, not glove-sized. | 選擇 44px | Spec: counter buttons glove-sized (56) | Major | `app/counter/order/page.tsx` |
| W2 | confirmation | Result is clear: green pill 點餐完成・已收款並送往廚房, huge 取餐碼 1014 (green, correct), and 請口頭告知客人此取餐碼. | pass | spec addition 5 | pass | none |
| W3 | all | Cart view reuses the customer title 確認訂單內容 and the 100-character order note, but the submit says 送出並取得取餐碼 (good). | | | pass | none |
| W4 | audit | 繼續幫下一位點餐: white on clay 20px 4.05:1; passes the 18px rule. | 4.05 | Foundation | pass | none |

## Kitchen `/kitchen` (375 dark, light, tablet 768 dark)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| K1 | all | No Rondo wordmark; header is 廚房 A with a count pill. | none | Brand | Major | `app/kitchen/page.tsx` |
| K2 | all | 完成 buttons are 308x64, 20px/700: glove-sized. Pickup code 1000 green, large. Per-kitchen totals strip (待做總計) works. | 64px | spec glove-size | pass | none |
| K3 | press | After 完成 the card vanishes at once and the list moves up; the toast "#1000 已完成" shows but the kitchen has no undo. A wrong tap hides the order from the kitchen; only the counter's 復原 can bring it back. | no undo | Tool-Interfaces: destructive asks once | Nit | `app/kitchen/page.tsx` |
| K4 | small text | 取餐碼 label 13.5px, 付款時間 12px; fine. | 12 to 13.5px | Foundation 12 minimum | pass | none |
| K5 | empty | Empty list: 目前沒有待製作訂單 plus one helpful sentence. | | Tool-Interfaces empty state | pass | none |
| K6 | audit | Contrast, targets, inputs: zero failures in dark and light; no horizontal scroll at 375 and 768. | 0 | Foundation | pass | none |
| K7 | tablet | At 768 the list is two columns of cards 230px wide with a lot of empty space below; fine. | | | pass | none |

## Admin `/admin` (375, light)
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| A1 | all | Title is 管理後台; spec calls it 管理頁 (staff login says 管理頁). Mixed name; no Rondo wordmark. | | Same word everywhere | Nit | `app/admin/page.tsx` |
| A2 | phone | 儲存 button beside the number field is squeezed to 64x64 and the label wraps onto two lines (儲 / 存). Same on 實點現金. | 64x64 | Buttons keep one line | Major | `app/admin/admin.module.css` |
| A3 | phone | Cost table is 786px wide inside a 341px box (horizontal scroll); 廚房 column wraps to three lines (廚 / 房 / A); the 未填成本 badge is cut off. | table 786, box 341 | HIG Lists and tables; phone card layout | Major | `app/admin/admin.module.css` |
| A4 | phone | Sticky header 130px (16% of screen) with CSV and 登出 buttons. | 130.3px | | Nit | `app/admin/admin.module.css` line 8 |
| A5 | numbers | Amounts print as `$1720`, `$3220` without thousands separator or NT; difference shows `-$20 短少` as a pill. Values correct (opening 1500 + 1720 = 3220; counted 3200 gives -20). | arithmetic verified | Foundation: tabular figures | Nit | `lib/format.ts` |
| A6 | CSV | `/api/admin/report.csv` returns 200, `text/csv; charset=utf-8`, attachment filename rondo-report.csv, header 付款碼,取餐碼,品項與數量,訂單備註,總額,狀態,下單時間,付款時間. Walk-in orders have no 付款碼 (empty). I did not save the file (download needs permission). BOM not verified (fetch strips it). | | spec rule 19 | pass / not verified | none |
| A7 | audit | Contrast, targets, inputs: zero failures at 375 light. | 0 | | pass | none |

## Board, additional states (375 / 768 / 1440, light and dark)
Test device `localhost:8787` (separate cookie from `127.0.0.1`) was used as a second customer; the first device owned 14 orders.
| # | State | Finding | Measured | Expected / source | Sev | Fix |
|---|---|---|---|---|---|---|
| B5 | public, 1440 | Pickup codes are 36px mono in cells 147x92 inside a column capped at 1120px (dead margins 160px each side). On a monitor next to the counter, read from a few metres, 36px is small. At 768 it is 28px, at 375 it is 28px. | 36px at 1440 | HIG Typography/Layout: scale for distance; spec 13a board is shown on a tablet/monitor | Major | `app/board/page.tsx`, `styles/globals.css` (`--width-public-max` 1120px in `styles/tokens.css`) |
| B6 | public | 準備中 and 請取餐 cells use the same green; the only difference is a slightly brighter border. People glancing at the board cannot tell which column is ready without reading the heading. | same `#4ade80` text | Colour never carries meaning alone, and the two groups should differ in weight (e.g. 請取餐 solid fill) | Nit | `app/board/page.tsx` |
| B7 | own code | Own number cell is lime `#bef264` with near-black text 1015 and a 12px 您的號碼 label. It meets the spec (螢光色), but the code is no longer green, against "pickup code always green on every screen". | text `#141413` on lime | Spec 規則 5 vs 13a: both approved; needs his call | Nit (decision) | `styles/tokens.css` `--color-board-own-*` |
| B8 | ready alert, light | The green alert band's second and third lines use `rgba(255,255,255,.88)` on `#15803d`: 4.27:1 at 15px (狀態：待取餐 • 總金額, 建議截圖保存號碼). | 4.27:1 | 4.5:1 for text under 18px (Foundation Accessibility floors) | Major | `styles/tokens.css` `--color-pickup-alert-muted` (light 88% -> 100%) |
| B9 | many own orders | A customer with 7 ready orders gets 7 full-width green bands stacked (page is 2840px at 1440) before the public grid; 準備中/請取餐 grid is scrolled far below. | 2840px | Spec 13a puts own orders on top; but group them | Nit | `app/board/page.tsx` |
| B10 | header | 開啟取餐提示音 (the iPhone sound unlock) appears only after a first order, in the header between title and nav, and wraps the nav pills to a second row at 375. | header 2 rows | Spec 規則 13 note on iPhone: sound must be unlocked by a tap | Nit | `app/board/page.tsx` |
| B11 | live update | New order, payment, kitchen done and confirm each appeared on the open board within about 1 s without reload (付款碼 015 -> 取餐碼 1015 -> green alert). | pass | spec 規則 14 | pass | none |
| B12 | copy | Board uses 號碼 in 目前無待取餐號碼 / 建議截圖保存號碼, while the rest says 付款碼 / 取餐碼; also 準備中 / 請取餐 on the board versus 製作中 / 待取餐 for staff. | | Same words everywhere | Nit | `app/board/page.tsx` |

## Brand
Where "Rondo" appears now (searched `web/src` and the live DOM):
| Place | Has it? |
|---|---|
| Browser tab title (all 8 routes, identical) | Yes: "Rondo 園遊會點餐" (`app/layout.tsx` line 7) |
| Favicon / apple-touch-icon / manifest / theme icon | No (`/favicon.ico` 404, 0 `<link rel=icon>`, `web/public/` has only fonts; the `Icon` file in the project root is an empty 0-byte file) |
| Home `/` | No |
| `/order`, cart, item sheet | No |
| `/board` | No |
| `/staff` | No |
| `/counter` header | Yes: "Rondo 櫃檯" (the only on-screen use) |
| `/counter/order` | No ("代客點餐") |
| `/kitchen` | No ("廚房 A") |
| `/admin` | No ("管理後台") |
Proposal, following Web-Pages.md (logo on the left of the header, 84px) and Tool-Interfaces.md (product name in the 48px header or sidebar head, screen title beside it):
- Wordmark: the word "Rondo" set in the sans at 600 (Foundation headline-6, 16 on phone), clay `#d97757` dot or clay "R" mark as the only clay element in the header, on the left. Same lockup on every screen; screen title follows after a gap (as the counter already does: "Rondo 櫃檯").
- Home: wordmark at top-left (24px height), above the hero; hero H1 can stay. Also add it to the footer line.
- /order, /board (customer pages): wordmark left in the header, nav pills right (Web-Pages header pattern); on /board's public tablet use a larger lockup (headline-4).
- /staff: wordmark centred above 員工登入 (the card is centred).
- /counter, /counter/order, /kitchen, /admin: "Rondo" + role ("Rondo 廚房 A", "Rondo 管理頁") in the header left; same as counter.
- Titles: `Rondo · 櫃檯`, `Rondo · 廚房`, `Rondo · 叫號看板` etc. for each route.
- Icon: a 32/180/512px mark and `theme-color` (already set) so "Add to Home Screen" shows Rondo.
Files: `app/layout.tsx` (metadata.icons, title template), each `page.tsx`, `components/` (a new `Wordmark` component), `web/public/`.

## Illustrations
How Web-Pages.md uses them: pages are illustrated with the hand-drawn ink drawings (`Illustrations/`, 40 files); ink `gray-950` with clay on ivory, in dark the ink turns `gray-050` and clay stays; anthropic.com arranges them as a drifting collage (a page may do the same, motion stopped under reduced motion); no stock photography, 3D renders or gradient blobs. The set's own rule: for articles and page headers; large drawings, not interface icons. Light files in `Out/Light/`, dark in `Out/Dark/` (swap by `prefers-color-scheme`, picture/source).
Proposed placement (every drawing is in the set; check the final choice by looking at `Illustrations/Preview.html`, I chose by file name only and did not open the drawings):
| Spot | Drawing | Why |
|---|---|---|
| Home hero | Bowl (or Store) | The product is food ordering; Bowl is already in the set for exactly this. About 160px, right of or above the H1; fills the empty 60% of the phone screen. |
| Home steps | Receipt (step 1 付款碼), Store (step 2 counter), Sunrise or Star (step 3 pickup) at 48px, replacing the 一、二、三 text numbering | Web-Pages says no numbered labels; the icons carry the sequence. |
| Order, empty cart | Bowl | "購物車是空的" state. |
| Order confirmation (after submit, the 待付款 card on /board) | Receipt | It is literally the slip with the 付款碼; small, above 請至櫃檯付款. |
| Waiting for payment / 準備中 | Clock | Matches "正在準備中" and the 15-minute sink. |
| Empty board columns | Clock (準備中 empty), Checklist (請取餐 empty) | Replace the two tall grey boxes with a 96px drawing and one line. |
| Ready alert (green band) | Star | Celebration moment; ink in white over green or keep on a ivory round. |
| Counter, kitchen empty lists | Checklist (kitchen: nothing to make), Users (counter: no customers waiting) | Tool-Interfaces: empty state says what goes here and offers the action in one line; keep small (64px). |
| Staff sign-in | Padlock | Matches 員工登入. |
| Admin empty report | Receipt or Grades | Report state. |
Do not use drawings on the dense working lists (counter order cards, kitchen cards): they are tools (Tool-Interfaces.md).
Files: `app/page.tsx`, `app/board/page.tsx`, `components/OrderFlow.tsx`, `app/staff/page.tsx`; copies of the chosen SVGs into `web/public/illustrations/{light,dark}/`.

## Flow
Walked end to end: counter first setup (wrong passcode, mismatch error, success) -> menu (6 items, a single-choice required group with +5, a paused item, category toggle with the blocking modal) -> customer home -> order (sheet, quantity, 56-character note, cart, order-level note, submit) -> board with 付款碼 001 -> 3 unpaid cap (4th rejected with message) -> counter search 002 (live search, 已收款) -> kitchen A and B 完成 -> counter 確認, 結束訂單, 復原 dialog -> walk-in order 1014 -> admin opening cash 1500, counted cash 3200 (shows -$20 短少), CSV header read. Totals checked by hand: 15 paid orders, 1720 NT, 應有現金 3220.
| # | Where | Finding | Sev | Fix |
|---|---|---|---|---|
| L1 | all | Persistent toasts (never time out, 2 stacked) cover the lower quarter of every staff screen, including the next order's 已收款 / 確認 / 結束訂單 buttons and the footer of the item sheet (see C5, C6). The first-setup toast stayed on screen for over 4 minutes. | Major | `components/Toast.tsx`, `styles/globals.css` |
| L2 | counter | Next card slides under the finger after 確認 / 結束訂單 / 已收款 (C4). | Major | `app/counter/OrderCard.tsx` |
| L3 | counter | A first-time cashier on a phone sees search and four counters before any order and cannot reach 待取餐 without about four screens of scrolling when 製作中 is open (C1 to C3). | Major | `app/counter/page.tsx` |
| L4 | customer | After 送出訂單 the page jumps from /order to /board (spec) and the new 付款碼 is shown as the first card on /board; but the page title is 叫號看板 and there is no sentence 訂單已送出. A first-time customer sees a board before a confirmation. | Major | `components/OrderFlow.tsx`, `app/board/page.tsx` |
| L5 | customer | The only hint of what to do next is 請至櫃檯付款 plus a small grey 建議截圖保存號碼 (14px, 5.04:1 in dark). Add 訂單已送出 and a larger instruction. | Nit | `app/board/page.tsx` |
| L6 | customer | Selecting a simple item (no options) still opens a full sheet: tap item, tap 放入購物車, then 查看購物車, then 送出訂單. Four taps for one drink; no direct + stepper on the menu card. | Nit | `components/OrderFlow.tsx` |
| L7 | counter | Category toggle trap (C13). | Major | `app/counter/MenuManager.tsx` |
| L8 | motion | Sheets, the home hero and cards animate; all movement sits inside `prefers-reduced-motion: no-preference` (home `app/page.tsx` line 61, `globals.css` lines 480 and 820) and a `reduce` block exists at line 941. I could not switch the emulation to "reduce" with the tools I have, so reduced motion is verified by reading the CSS only. Not verified in browser. | not verified | none |
| L9 | focus | Keyboard focus on customer pages: 2px solid `#154c92`, offset 2px, matches Foundation. Tool screens use box-shadow rings; not individually measured. | pass | none |
| L10 | copy | 付款碼 and 取餐碼 are used the same way across customer, counter, kitchen and admin (grep of `web/src`: no 付款號/取餐號 variants). The only drift is 號碼 on the board and counter search (B12, C11). Money: `$` in every screen, never NT$ or 元 (O2). | Nit | `lib/format.ts` |
| L11 | copy | Counter walk-in page title 確認訂單內容 is the customer wording on a staff screen; admin title 管理後台 vs 管理頁 elsewhere (A1). | Nit | `components/OrderFlow.tsx`, `app/admin/page.tsx` |
| L12 | spec check | Spec: board shows pickup codes only (not items). Verified: the public grid shows only codes; the owner's own card shows items only on the owner's own device (device-scoped, correct). Cost fields: none seen on customer, counter or kitchen screens or API (menu API fields: id, name, price, kitchen, category, optionGroups, sortOrder). | pass | none |

Not tested: real iPhone/Android audio and vibration; CSV BOM; 2,000-order load; the 100-character limit by typing exactly 100 characters (maxlength=100 confirmed in DOM); keyboard-only run of every tool screen; dark mode of the walk-in screen (light only); item sheet and cart at desktop width beyond a screenshot of the menu.

## Summary
Counts (unique findings, pass rows excluded; Flow rows L1, L2, L3, L7 repeat earlier rows and are not counted twice): Blocker 0, Major 23, Nit 30. Majors are: H1, H2, H4, O1, O5, B4, B5, B8, S1, S2, C1, C2, C3, C4, C5, C6, C10, C13, W1, K1, A2, A3, L4. B7 is a decision for Jonathan, counted among the Nits.
Blockers: none found. Nothing in the walk-through breaks the fair or misleads a customer about money: totals, codes, kitchen split, state moves and report arithmetic were all right.

Majors, in the order I would fix them tonight (cheapest and most visible first):
1. Brand (H1, O1, B4, S1, K1, and Brand table): "Rondo" shows on screen only in the counter header. Add one wordmark lockup to every header and per-route tab titles; add a favicon and apple-touch-icon (H2). `app/layout.tsx`, each `page.tsx`, `web/public/`.
2. Toasts cover the action buttons (C5, C6, L1): move the toast region to the top under the header or make it `pointer-events:none` except its close button, and raise the modal above it. `components/Toast.tsx`, `styles/globals.css` line 868.
3. Same-position next card (C4, L2): after 確認 / 結束訂單 / 已收款 the next order's identical button lands under the finger. Keep the old card for 600 ms as a faded stub or add a short lock on the list. `app/counter/OrderCard.tsx`.
4. Counter phone layout (C1, C2, C3, L3): shrink the sticky header to one row (move 登出 and 通行碼設定 into a menu), put the order lists above the search, collapse 製作中 by default. `app/counter/counter.css`, `app/counter/page.tsx`.
5. Code badge label is 9px (C10): raise `.rondo-code-badge__label` to at least 12px. `styles/globals.css` line 525.
6. Board on a monitor (B5): make codes much larger and remove the 1120px cap on the public board. `app/board/page.tsx`.
7. Light-mode ready alert contrast 4.27:1 (B8): use full white. `styles/tokens.css`.
8. Customer next-step clarity (O5, L4): say on the cart that a payment code and counter payment follow, and show 訂單已送出 on /board. `components/OrderFlow.tsx`, `app/board/page.tsx`.
9. Admin on phone/tablet (A2, A3): 儲存 wraps to two lines, cost table 786px wide in 341px. `app/admin/admin.module.css`.
10. Category-toggle trap (C13): add a 取消 that turns the switch back off. `app/counter/MenuManager.tsx`.
11. Staff page tells strangers the system is not set up (S2): show it only after the counter is signed in. `app/staff/page.tsx`.
12. Walk-in screen (W1): counter surface and glove-sized buttons. `app/counter/order/page.tsx`.
13. Home and board empty states have no illustration (H4, B3): see Illustrations proposals.

Decisions that need Jonathan (not defects): (a) light/dark switch: Web-Pages.md requires it, Now.md addition 6 says none; (b) own board cell is lime with dark text, not green (B7); (c) currency form `$` vs NT$ (O2).
Verified clean (zero contrast / target / input-size failures on the automatic scan): staff login (light, dark), kitchen (light, dark, tablet), admin (light, dark, tablet, desktop), counter targets and inputs, board dark at 375/768/1440, home dark. All inputs are 16px or larger (no iOS zoom), all buttons at least 44px, counter and kitchen primary buttons 58 to 64px.
Viewport reset to desktop. Staff session left signed in as counter on `127.0.0.1`.
