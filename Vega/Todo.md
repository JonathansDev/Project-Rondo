# Project Rondo — Todo

Next number: RD-19

The fair on 12-05 is over; open items are post-fair tidying and optimization, with nothing a user would notice changing unless he says so (his call, 12-15).

- [P2] RD-15 Merge branch `post-fair-engine-split` once he says yes: `core/src/engine.ts` split into modules under `core/src/engine/` with its export list unchanged, plus 23 helper tests (who: Jonathan decides, Claude merges)
- [P2] RD-18 Speed up order creation without changing any answer: stop copying the whole order table on every action and stop scanning all orders twice per new order (the slowdown measured in [[Now]]), checked against the old engine with the same random comparison as RD-15 (who: Claude)
- [P3] RD-16 Proposal, needs his call: stop keeping every idempotency record until 〈永久刪除所有記錄〉. They hold a full copy of each answer and fill half the storage (10.3 of 20 MB at 2,000 orders); they could be removed once expired, or keep only what a resend needs. No screen changes (who: Jonathan decides, Claude builds)
- [P3] RD-17 Proposal, needs his call: the admin report answer carries every order (1.3 MB at 2,000 orders), slow on a phone. Paging or a summary would change what the admin page shows, so it needs a spec change first (who: Jonathan decides)
- [P3] RD-09 Restyle the counter's 菜單設定 (`MenuManager.tsx`), 通行碼設定 (`SettingsModal.tsx`) and first-setup screen (`CounterSetup.tsx`) to the approved sample, which the staff rebuild left on the old look with only the kitchen names changed (their margins already follow the 16/34 rule), and remove the unused order-card and header classes from `counter.css`; on hold, since the post-fair phase changes nothing he sees unless he asks (who: Claude)

Done: RD-13 the hub's routes split into modules, PR #4, merged 12-15. RD-14 tests 85 → 104 (route access table, path parsers, fair-day volume), PR #4. RD-10 speed and storage re-measured under the order limits with `npm run bench` (numbers in [[Now]], 12-15). RD-11 admin page permanently deletes all records (spec rule 17a), 8 tests, PR #2. RD-12 margins unified: boxes 16, text 34. RD-03 Antigravity built the spec (PR #1). RD-04 verified, merged and deployed 12-05; the repository stays public (his call). RD-05 staff screens rebuilt by one Sonnet agent, Meat/Soda names. RD-06 per-address limit of 30 orders a minute in the Worker, with tests.

Closed with the fair (12-15): RD-07 his real-phone check and RD-08 the class post were for the fair day; their outcome is not recorded.
