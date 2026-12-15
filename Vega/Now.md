# Project Rondo — Now

## Status

The fair on 12-05 is over. Since 12-15 the project is in its post-fair phase: tidying the architecture, adding tests and looking for optimizations, with nothing a user would notice changing (his call, 12-15). The old notes stay below as the record of the fair, for a later retrospective. The live site `https://rondo.jonathans.dev` is still up with the fair's code; nothing new has been deployed since 12-05.

## Doing

Branch `post-fair-faster-orders`, ready, waiting for his yes to push and open a pull request into `main` (RD-18):

- A new order now walks the order table once, counting the device's unpaid orders and the last minute's orders and collecting the unpaid payment codes in the same pass; the next payment code is then picked from that set instead of scanning all orders again. The checks still answer in the same order: per-device limit, per-minute cap, payment codes.
- The other cost, copying the whole order table on every change, stays: it is how the engine keeps every state immutable, and a plain copy is already the fastest way (about 0.6 to 0.9 ms at 4,000 orders).
- Engine alone, 4,000 orders created and paid: 8.2 s → 5.4 s; the last tenth's mean per order 3.9 → 2.9 ms.
- Checked against `main` with the same random comparison as RD-15 (all identical) and with a comparison aimed at the three order limits, reaching each refusal (per-minute cap, payment codes run out, per-device limit): all identical. The 1,973-request route sweep answers byte for byte as on `main`.
- 4 new tests in `tests/order-limits.test.ts`: every code held refuses a new order, paying frees exactly that code, and which limit answers first; 131 tests in all.

Merged 12-15: PR #4, the hub's routes split into `worker/src/routes/` with tests 85 → 104 and `npm run bench` (RD-13, RD-14, RD-10); PR #5, `core/src/engine.ts` split into nine modules under `core/src/engine/` with its export list unchanged, plus 23 helper tests (RD-15).

## Blocked

Nothing. The `antigravity` branch is behind `main`; Antigravity starts any new work from `main`.

## Next

1. He says yes to pushing the faster order creation and opening its pull request (RD-18).
2. A separate verifier task writes the core and edge-case tests; failures it finds come back to the builder to fix.
3. His call on the optimization proposals RD-16 and RD-17.
4. Before a second event: delete the first event's records with 〈永久刪除所有記錄〉 (spec rule 17a).

## Measured 12-15 (cloud workspace, Node 22.23; the project asks for Node 24)

- Install `npm ci --ignore-scripts`: 63 packages, 7 s, 383 MB; `npm audit` found 0 vulnerabilities.
- Typecheck `tsc`: 1.8 s, clean. Static build of the screens: 6.6 s, 9 pages, 7.5 MB in `web/out` (4.5 MB of it the 109 font slices); each page loads about 575 to 635 KB of JavaScript, 177 to 194 KB gzipped; CSS 59 KB.
- Tests: 131 of 131 pass on `post-fair-faster-orders` (85 before this round, 2.3 s).
- Load, `npm run bench`: 2,000 orders round the full flow in about 10 s with no failures; p95 per step 1 to 2.3 ms. Creating an order slows from about 1.0 to 2.0 ms between the first and last tenth, because every change copies the whole order table and a new order scans all orders twice.
- Storage at 2,000 orders: 20 MB of SQLite, half of it (10.3 MB) the idempotency records, which hold a full copy of each answer and are only removed by 〈永久刪除所有記錄〉. The admin report answer is 1.3 MB; the counter list stays at 32 KB.
- Code: core 4,123 lines, worker 2,975, screens 12,033, tests 7,352 (before this round), Lean 2,123 with 45 theorems.
- Not measured: the Lean build and the differential test (no Lean toolchain in the cloud workspace), and the live site (the cloud workspace cannot reach it).

## Where things are

- [[Todo]] · [[Project]] · [[Specs/Rondo|Rondo]] · [[Proposals/Initial-Request|Initial-Request]].
- Deploy: with no CI since 12-09, the next deploy first clones the repository, installs packages (`npm ci --ignore-scripts`) and a pinned Wrangler into `.tmp/wrangler/`, builds `web/out` after he says yes (GEMINI.md), then runs `wrangler deploy --config wrangler.toml --assets web/out`. The 12-05 local test values in `.dev.vars` went with the local folder; make new ones for `wrangler dev`. Secrets live only in Cloudflare.
- Agent reports: `.tmp/2026-12-04-Agent-A-Report.md` (customer screens), `.tmp/2026-12-04-Agent-B-Report.md` (backend), `.tmp/2026-12-05-Agent-C-Report.md` (staff screens). Class post: `.tmp/2026-12-04-Class-Post.md` (approved).
- His answers: `~/Vega/Other/Review/2026-12-04-Rondo-Acceptance-Answers.md`; design reference `~/Vega/Other/Review/2026-12-04-Rondo-Design-Sample-Warm.html`.
- Cloudflare: zone `jonathans.dev` is on the Free plan, whose single rate-limit rule belongs to Tutela; Rondo's per-address limit lives in the Worker instead.

## Fair record (12-04 to 12-09), kept for the retrospective

### Status as of 12-09

Live at `https://rondo.jonathans.dev` for the fair on 12-05. Since 12-05 08:30 the live site also has the admin page's 〈永久刪除所有記錄〉 (spec rule 17a) and the unified margins (boxes 16 points from the screen edge, text outside boxes at 34). His first setup is done: the menu holds 烤肉 and 汽水噴泉. Since 12-09 the repository is private, holds `Vega/` too, and has no CI; the local folder `~/Desktop/Project Rondo` went to the Trash the same day (his calls 12-09).

### Open before the fair

His real-phone check (RD-07) and the class post (RD-08); how they went is not recorded here.

### Verified before the fair

- 12-05 08:30: CI on `admin-reset`, on pull request #2 and on `main` green across install, dependency audit, typecheck and static build, 85 tests (0 failed), `lake build` with the axiom audit, and the differential test against Lean. `main` holds the same tree CI checked; the deployed screens are that run's `web-out`.
- 12-05 08:30, on the live site: every page answers 200; `POST /api/admin/clear-records` without a sign-in is refused (401 `UNAUTHORIZED`) and from another origin refused (403 `INVALID_ORIGIN`). At 375 points wide, `/board`, `/order` and `/staff` show every box at 16 and every heading, empty line and row text at 34.
- 12-05 earlier: the first counter passcode logged in; a kitchen login before setup was refused; the `*.workers.dev` address answers 404; the three secrets are Cloudflare secrets.
- 12-04, on a local test site before the order limits: 2,000 orders in 14.1 s, p50 about 19 ms.
- Not verified then: the deletion on the live site (tests cover it; running it there would delete his real records), the signed-in screens (counter, kitchen, admin) in a browser, since only he holds the passcodes; the per-address limit on the live site.
