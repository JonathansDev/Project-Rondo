# Project Rondo — Todo

Next number: RD-13

- [P1] RD-07 First setup and the menu are done; try one order end to end on an iPhone and an Android phone, and look at the margins and the red 〈永久刪除所有記錄〉 button at the bottom of `/admin` (do not press 〈永久刪除〉 during the fair) (who: Jonathan)
- [P1] RD-08 Send the approved class post `.tmp/2026-12-04-Class-Post.md` once RD-07's check passes (who: Jonathan)
- [P3] RD-09 Restyle the counter's 菜單設定 (`MenuManager.tsx`), 通行碼設定 (`SettingsModal.tsx`) and first-setup screen (`CounterSetup.tsx`) to the approved sample, which the staff rebuild left on the old look with only the kitchen names changed (their margins already follow the 16/34 rule), and remove the unused order-card and header classes from `counter.css` (who: Claude)
- [P3] RD-10 Re-measure speed and storage with 2,000 orders under the 60-a-minute site cap and the 30-a-minute per-address limit, by spreading customer orders over simulated time or by walk-ins, and report the numbers (who: Claude)

Done: RD-11 admin page permanently deletes all records (spec rule 17a), 8 tests, PR #2. RD-12 margins unified: boxes 16, text 34. RD-03 Antigravity built the spec (PR #1). RD-04 verified, merged and deployed 12-05; the repository stays public (his call). RD-05 staff screens rebuilt by one Sonnet agent, Meat/Soda names. RD-06 per-address limit of 30 orders a minute in the Worker, with tests.
