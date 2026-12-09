Goal: Jonathan wants Rondo's staff screens (`/staff`, `/counter`, `/counter/order`, `/kitchen`, `/admin`) restyled to match the design he approved and to show each order's next step as one button, so counter and kitchen staff at a one-day school fair can work fast without mistakes. Rondo is a phone ordering system on Cloudflare Workers with a Next.js 16 static-export front end in `web/`.

## Where to work

- Git worktree: `/Users/jonathan/Desktop/Project Rondo/Vega/.tmp/wt-ui-staff`, branch `ui-staff`. Change files only there, plus your report file.
- Use absolute paths. Never start a command with `cd`; a hook blocks it. Use `git -C <worktree>`.
- Change files only with the Edit and Write tools. Never use `sed -i`, `perl -i`, or shell redirects into files. Never use Python.
- Do not run builds, tests, typechecks, or `npm install`. CI runs them after the push. Re-read every file you change instead.
- Do not push. Commit on `ui-staff`, one commit per screen.
- Before your first commit, read `/Users/jonathan/.claude/skills/Deneb/references/commit-rules.md` and follow its layout exactly. The last line must be `Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>`.
- The repository is public. Do not put personal names, emails, or school names in code or commits.
- Change only files under `web/src/app/staff/`, `web/src/app/counter/`, `web/src/app/kitchen/`, and `web/src/app/admin/`.
- Do not edit `core/`, `worker/`, `tests/`, the customer pages (`web/src/app/page.tsx`, `order/`, `board/`), or the shared files in `web/src/components/`, `web/src/styles/`, and `web/src/lib/`.
- Use the shared components and the tokens in `web/src/styles/tokens.css` as they are. If a shared component is missing something you need, write that in your report and do not edit the component.

## Steps, in order

1. Read the design sample `/Users/jonathan/Vega/Other/Review/2026-12-04-Rondo-Design-Sample-Warm.html`. The parts that matter are the Counter phone (`#counter-phone`), the Kitchen phone (`#kitchen-phone`), and the CSS for `.list`, `.row`, `.btn` and the order cards.
2. Read the customer pages already rebuilt in this branch (`web/src/app/page.tsx`, `web/src/app/order/page.tsx`, `web/src/app/board/page.tsx`) and every file in `web/src/components/`. Note which components they use for the brand bar, lists, rows, buttons, sheets, and icons. Use those same components on the staff pages.
3. Read the spec `/Users/jonathan/Desktop/Project Rondo/Vega/Specs/Rondo.md`, flow steps 3 to 5 and rules 9, 13, 15 and 16, so you understand the order states and who may do what.
4. Rebuild `/counter` (`web/src/app/counter/page.tsx` and `OrderCard.tsx`):
   - Group the orders into sections in this order, as the sample does:
     - 待確認（廚房做好了） — status `waiting_counter`
     - 待收款 — status `waiting_payment`
     - 待交餐 — status `ready_pickup`
     - 製作中 — status `making`
     - 已結束 — status `completed`, collapsed by default
   - Every card ends in exactly one full-width button naming its next step. The button calls the API call that page already uses for that step.
     - `waiting_payment`: `已收款 $<total>`, clay colour.
     - `waiting_counter`: `確認收到，通知顧客`.
     - `ready_pickup`: `已交給顧客`.
     - `making`: no button.
   - The existing undo action stays, as a small secondary control, not a second big button.
   - After any button press, the card that moves up into that position does not become pressable until about 400 ms have passed. Disable the buttons briefly and fade the card in. This stops a double tap from acting on the next order.
   - Add a 〈清除逾時未付款〉 button in the counter's toolbar or menu.
     - On press, call `GET /api/counter/orders/overdue-count`. It returns `{ version, count, thresholdMs }`.
     - Show a confirm dialog with the existing Modal component: 「有 N 張訂單下單超過 15 分鐘仍未付款。作廢後無法復原，付款碼會空出來再發。要作廢嗎？」
     - When N is 0, say there is nothing to clear and do not call void.
     - On confirm, call `POST /api/counter/orders/void-overdue` with `{ actionId }`, generating the action id the same way other counter calls do. It returns `{ version, voidedCount, deduplicated }`. Show a toast 「已作廢 N 張」.
   - The completed section shows at most the 50 orders the API sends. When `completedTotal` is more than 50, show one line under it: 「更早的訂單請用搜尋找」.
   - Search results may now include `status: "voided"`. Show those with the label 已作廢 and no button.
5. Rebuild `/kitchen` (`web/src/app/kitchen/page.tsx`) as in the sample:
   - One card per `making` order with its green pickup code.
   - Items and notes at 20px, so they read from a distance.
   - One full-width button `已完成製作`, with the same 400 ms protection.
6. Restyle `/staff` (login), `/counter/order` (walk-in ordering), and `/admin` (menu cost and report) with the shared components and inset grouped lists. Keep every field, validation, and API call they already have. The admin report gains a row for `voidedOrderCount` labelled 已作廢訂單數.
7. Everywhere on these pages:
   - The bar shows the shared Bowl + Rondo brand component.
   - Remove large page titles, but keep a small role label in the bar, such as 櫃檯 or 廚房 A.
   - Note fields show no character counter, but keep `maxLength`.
   - Do not add sound.

## Rules for the code

- Write all names and comments in English. Chinese appears only in on-screen text.
- Comments state present facts only. Do not write dates, TODO, or history in comments.
- Before writing anything new, look for an existing component or helper that does it.
- Screens hold no business rules. Every action is one existing API call.

## Report

Before you start, write the frame of your report to `/Users/jonathan/Desktop/Project Rondo/Vega/.tmp/2026-12-05-Agent-C-Report.md` with these headings:

- Done
- Commits
- Differences from the sample and why
- Not done
- Things I was unsure of

Fill in each part as you finish it, so an early stop still leaves a record.

Your final message lists:

- each commit's hash and title;
- each of steps 4 to 7 with the file that does it;
- anything you could not do.

Do not claim anything was verified, because nothing was run.
