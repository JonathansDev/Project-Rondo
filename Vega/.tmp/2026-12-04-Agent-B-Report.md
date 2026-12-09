# Agent B report (backend-spam)

Nothing was run (no tests, typecheck or build). Branch `backend-spam`, two commits, not pushed.

## Done
- `voided` status (last in `ORDER_STATUSES`, `voided: "已作廢",` last in the labels), reachable only from `waiting_payment`. Frees the payment code (the allocator only looks at `waiting_payment`), frees the per-device slot, never reaches kitchens or the board, excluded from paid revenue, absent from the counter's active lists, customer view shows `status: "voided"` with `paymentCode: null`. Pay, undo, kitchen-complete, confirm and complete on a voided order return `INVALID_STATE_TRANSITION` (undo got an explicit guard, because it would otherwise fall into the "making" branch).
- Counter calls: overdue count and void-all. Threshold is `UNPAID_SINK_MS` (15 min, strictly greater). Walk-in orders (device id `counter_direct`, now the constant `COUNTER_DIRECT_DEVICE_ID`) are never counted or voided, even a walk-in that was undone back to unpaid.
- Site-wide cap: 60 new customer orders per rolling minute (`createdAt` within the last 60 000 ms, strict), computed from the stored orders, so it needs no new table and survives restarts. Paid orders still count; walk-ins do not. Per-device limit of 3 unchanged and checked first.
- Report: `voidedOrderCount`; CSV row status 已作廢 and a summary row `已作廢訂單數`; voided excluded from `paidTotal`, `paidOrderCount`, item sales.
- Counter snapshot (WebSocket and HTTP, both use `getCounterOrders`): all active orders, newest 50 completed; new field `completedTotal`. Search (`searchCounterOrders`) is unchanged and covers all orders including voided (voided keeps its payment code).
- Public board: `waiting_counter` now under `preparing`; only `ready_pickup` under `ready`. Customer view unchanged except `voided`.
- Differential: no void action exists in the generator; one comment says so. Because the Lean oracle counts waiting_counter under "ready", the TS summary maps the new board counts back onto the oracle's grouping (this is a test-side adaptation; `lean/` untouched).
- Schema: no change. `orders.status` is plain TEXT and orders are stored as JSON, so an empty and an existing database both work.

## API changes (method, path, request, response, errors)
All counter-only (session cookie, same Origin check as other mutating calls). Errors for all: 401 `UNAUTHORIZED`, 403 `FORBIDDEN` / `SETUP_REQUIRED`.
- `GET /api/counter/orders/overdue-count` -> 200 `{ version, count, thresholdMs }` (`thresholdMs` = 900000).
- `POST /api/counter/orders/void-overdue` body `{ actionId }` -> 200 `{ version, voidedCount, deduplicated }`. Irreversible. A repeated `actionId` returns the first count with `deduplicated: true`. 400 `INVALID_ACTION_ID` for a bad action id. Broadcast to counter, customer and admin sockets.
- `GET /api/counter/search?q=<3 or 4 digits>` unchanged; matches now may have `status: "voided"`.
- `GET /api/counter/orders` and the counter WebSocket snapshot `orders`: `{ waitingPayment, making, waitingCounter, readyPickup, completed (max 50, newest first), completedTotal }`. Voided orders appear in none of the lists.
- `POST /api/orders`: new error 429 `ORDER_RATE_LIMITED`, message 「目前點餐人數較多，請稍候再試」, `details.retryAfterSeconds`.
- Admin report: `report.voidedOrderCount` added. `GET /api/board` shape unchanged.
- Route constants: `API_ROUTES.counterOverdueCount`, `API_ROUTES.counterVoidOverdue`; response types `CounterOverdueCountResponse`, `VoidOverdueOrdersResponse` in `core/src/api.ts`.

## Tests added and the rule each guards
All in `tests/void-and-cap.test.ts` unless noted (rule numbers are the spec's):
- exactly 15 min is not overdue, 15 min + 1 ms is (Rule 9 boundary; fails if `>` became `>=`).
- voids all overdue unpaid, leaves recent and paid ones (Rules 1, 9).
- walk-ins never counted or voided, even undone to unpaid (Rule 9, 8).
- payment code reused after void, with a control that proves it is not reused without voiding (Rules 5, 9).
- per-device unpaid slot freed by void (Rule 8).
- voided order rejects pay, undo, kitchen, confirm, complete; not on kitchen lists or board (Rules 1, 3, 11).
- voided gone from counter active lists, still searchable by payment code (Rule 9).
- customer view shows voided, no payment code (Rule 9, 4).
- voided excluded from revenue; report count; CSV row and summary (Rules 18, 19).
- repeated void action counts once (Rule 2).
- cap: 60th accepted, 61st refused with Chinese message; 61st allowed exactly at window end, still refused 1 ms before; paid orders still count; walk-ins ignored and not blocked; per-device limit of 3 still holds (Rule 8).
- counter snapshot: exactly 50 completed kept, 51 trimmed to newest 50, oldest found by pickup and payment code; active lists never trimmed (Rule 9).
- board: waiting_counter under preparing, ready only after confirm; customer view still `waiting_counter` (Rule 13a).
- HTTP: only counter may read the count or void (anon, customer, kitchen, admin refused); boundary over HTTP; replay; customer and counter sockets receive the void; 51 completed over HTTP and WebSocket, search finds the first; board over HTTP.
- `tests/security.test.ts`: attack-table row 「大量假單塞爆清單」 now also has the site-wide cap over HTTP with 60 fresh devices, 429 on the 61st, walk-in still accepted, recovery after 60 s.
- Existing tests changed: core and api board expectations (new pickup flow); the two 999-order code wrap tests now space orders 1 s apart (they placed 100 orders a second and would hit the cap); properties paid-sum excludes voided; differential board mapping and the void comment.

## Commits
- `662a873` Test: Cover voiding, the order cap and the lighter counter snapshot
- `36e9d6d` Feat: Void overdue unpaid orders and cap new orders per minute

## Not done
- Nothing was run, so typecheck and every test are unverified; CI is the first check.
- Lean oracle untouched (voided is tested, not proved). The differential test cannot compare the board grouping directly any more; it compares through the mapping described above.
- No Retry-After HTTP header on the 429 (the value is in `details.retryAfterSeconds`).
- No test of restart persistence for voided orders (the order JSON simply stores the status).

## Things I was unsure of
- Spec vs brief: no disagreement found. Spec rule 8 and 9 match the brief.
- Customer order list sorting: voided orders sort after active ones, like completed (customer screen can still show the notice by status).
- Voided orders keep their old payment code in the stored order (counter and CSV can show it; customer view hides it). If the counter should not find voided orders by that code once the code is reused, the search already lists the unpaid one first.
- Counting "new unpaid orders" uses creation time of every customer order, whatever its status now, because a paid order was also a new order in that minute.
- `completedTotal` is an extra field not in the brief, so the counter screen can say "older ones: use search".
- `core/src/types.ts` carries my other constants beside the two exact `voided` lines, so a merge with `ui-customer` should only touch the identical lines.
