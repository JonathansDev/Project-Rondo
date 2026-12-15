# Project Rondo — Now

## Status

The fair on 12-05 is over and the project is in its post-fair phase: tidying, tests and optimization (his call, 12-15). Everything from this phase is merged into `main` and green in CI. The live site `https://rondo.jonathans.dev` still runs the fair's code; `main` is ahead of it by the four fixes in RD-20, and nothing has been deployed since 12-05.

## Doing

Nothing in progress.

## Blocked

Nothing.

## Next

1. He switches the repository back to private (RD-21).
2. His call on the optimization proposals RD-16 and RD-17.
3. Before a second event: deploy `main` after he says yes, then delete the first event's records with 〈永久刪除所有記錄〉 (spec rule 17a).

## Known risks

- An order whose payment was undone cannot be paid again while one of its items is paused or one of its sizes or options is deleted; it can be paid once the item is back on sale (spec rule 8, his call, 12-15).

## Verified so far (12-15)

- CI on `main` after PR #8: install, dependency audit, typecheck, static build, 170 of 170 tests (0 todo), `lake build` with the axiom audit (1,195 declarations, allowlist only, no `sorry`), and the differential test against Lean (10,000 random and 2 targeted sequences, all matching).
- Cloud workspace, Node 22.23 (the project asks for Node 24): typecheck clean, 170 of 170 tests pass.
- Load, `npm run bench`: 2,000 orders round the full flow in 9.4 s with no failures; p95 per step 0.4 to 2.1 ms; creating an order slows from 0.7 to 1.5 ms between the first and last tenth.
- Storage at 2,000 orders: 20 MB of SQLite, half of it (10.3 MB) the idempotency records (RD-16). The admin report answer is 1.3 MB (RD-17); the counter list stays at 32 KB.
- Code: core 4,460 lines, worker 3,217, screens 12,053, tests 11,705, Lean 2,139 with 45 theorems.
- Not verified: the live site (the cloud workspace cannot reach it) and the signed-in screens in a browser.

## Where things are

- [[Todo]] · [[Project]] · [[Specs/Rondo|Rondo]] · [[Proposals/Initial-Request|Initial-Request]].
- Tests: the builder's tests in `tests/`, the independent verifier's 31 tests in `tests/verifier/`, each listed by category in Traditional Chinese in its `README.md`.
- CI: `.github/workflows/ci.yml` runs only while the repository is public; every job is skipped while it is private.
- Deploy: the next deploy uses the `web-out` artifact of a green CI run on `main`, or builds `web/out` after he says yes (GEMINI.md), then runs `wrangler deploy --config wrangler.toml --assets web/out` with a pinned Wrangler in `.tmp/wrangler/`. The 12-05 local test values in `.dev.vars` went with the local folder; make new ones for `wrangler dev`. Secrets live only in Cloudflare.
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
