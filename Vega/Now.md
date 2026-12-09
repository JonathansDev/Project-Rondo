# Project Rondo — Now

## Status

Live at `https://rondo.jonathans.dev` for the fair on 12-05. Since 12-05 08:30 the live site also has the admin page's 〈永久刪除所有記錄〉 (spec rule 17a) and the unified margins (boxes 16 points from the screen edge, text outside boxes at 34). His first setup is done: the menu holds 烤肉 and 汽水噴泉. Since 12-09 the repository is private, holds `Vega/` too, and has no CI; the local folder `~/Desktop/Project Rondo` went to the Trash the same day (his calls 12-09).

## Doing

Nothing running. Open to-dos are in [[Todo]]: his real-phone check (RD-07), the class post (RD-08), and Claude's leftovers (RD-09, RD-10).

## Blocked

Nothing. The `antigravity` branch is now behind `main` by this round's three commits; Antigravity starts its next work from `main`.

## Next

1. He checks the screens on real phones (RD-07), including the new delete button on `/admin`, then sends the class post (RD-08).
2. Claude: restyle the counter's three older sub-screens, whose margins are now right but whose look is still the old one, and re-measure load under the order limits (RD-09, RD-10).
3. Before a second event: delete the first event's records with 〈永久刪除所有記錄〉 (spec rule 17a).

## Verified so far

- 12-05 08:30: CI on `admin-reset`, on pull request #2 and on `main` green across install, dependency audit, typecheck and static build, 85 tests (0 failed), `lake build` with the axiom audit, and the differential test against Lean. `main` holds the same tree CI checked; the deployed screens are that run's `web-out`.
- 12-05 08:30, on the live site: every page answers 200; `POST /api/admin/clear-records` without a sign-in is refused (401 `UNAUTHORIZED`) and from another origin refused (403 `INVALID_ORIGIN`). At 375 points wide, `/board`, `/order` and `/staff` show every box at 16 and every heading, empty line and row text at 34.
- 12-05 earlier: the first counter passcode logged in; a kitchen login before setup was refused; the `*.workers.dev` address answers 404; the three secrets are Cloudflare secrets.
- 12-04, on a local test site before the order limits: 2,000 orders in 14.1 s, p50 about 19 ms. Not rerun (RD-10).
- Not verified: the deletion on the live site (tests cover it; running it there would delete his real records), the signed-in screens (counter, kitchen, admin) in a browser, since only he holds the passcodes; the per-address limit on the live site.

## Where things are

- [[Todo]] · [[Project]] · [[Specs/Rondo|Rondo]] · [[Proposals/Initial-Request|Initial-Request]].
- Deploy: with no CI since 12-09, the next deploy first clones the repository, installs packages (`npm ci --ignore-scripts`) and a pinned Wrangler into `.tmp/wrangler/`, builds `web/out` after he says yes (GEMINI.md), then runs `wrangler deploy --config wrangler.toml --assets web/out`. The 12-05 local test values in `.dev.vars` went with the local folder; make new ones for `wrangler dev`. Secrets live only in Cloudflare.
- Agent reports: `.tmp/2026-12-04-Agent-A-Report.md` (customer screens), `.tmp/2026-12-04-Agent-B-Report.md` (backend), `.tmp/2026-12-05-Agent-C-Report.md` (staff screens). Class post: `.tmp/2026-12-04-Class-Post.md` (approved).
- His answers: `~/Vega/Other/Review/2026-12-04-Rondo-Acceptance-Answers.md`; design reference `~/Vega/Other/Review/2026-12-04-Rondo-Design-Sample-Warm.html`.
- Cloudflare: zone `jonathans.dev` is on the Free plan, whose single rate-limit rule belongs to Tutela; Rondo's per-address limit lives in the Worker instead.
