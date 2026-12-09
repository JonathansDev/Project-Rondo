# Project Rondo — Antigravity Handoff Report for Claude Code (RD-04)

- **Date**: 2026-12-04
- **Branch**: `antigravity` (HEAD `9542399`, clean working tree, `main` untouched)
- **Pull Request**: `https://github.com/JonathansDev/Project-Rondo/pull/1` (`antigravity` -> `main`)
- **Latest Passing CI Run**: `47357267995` (100% GREEN on GitHub Actions)
- **Repository Hygiene**: Public repo contains zero secrets, zero PII/school name, and zero `Vega/` files. `wrangler` was intentionally omitted from `package.json` per Jonathan's instruction that Claude Code handles Cloudflare deployment; `wrangler.toml` is provided ready for deployment.

---

## 1. Passing CI Summary (Run `47357267995`)

Every step in `.github/workflows/ci.yml` passed on commit `9542399`:
- **Lock file present**: `package-lock.json` committed with exact pinned versions (no `^` or `~`).
- **Install (no install scripts)**: `npm ci --ignore-scripts` passed (0 packages with install/postinstall scripts; full package & font audit in `Vega/.tmp/pkg-audit/report.md`).
- **Dependency audit**: `npm audit --audit-level=high` passed (0 vulnerabilities).
- **Typecheck**: `tsc -p tsconfig.json && npm run build:web` passed (`core/`, `worker/`, `tests/` strict TS + full Next.js 16.4.6 static export to `web/out/`).
- **Tests**: `npm test` passed across all 5 suites (`tests/core.test.ts`, `tests/properties.test.ts`, `tests/api.test.ts`, `tests/security.test.ts`, `tests/edge-cases.test.ts`).
- **No sorry in Lean proofs**: `! grep -rnw --include='*.lean' sorry lean` passed.
- **Lean 4 build & Axiom Audit**: `leanprover/lean-action@v1.7.1` (`leanprover/lean4:v4.22.0`, zero Mathlib deps) passed `lake build` and `axiom-audit: true` (strict default allowlist `[propext, Classical.choice, Quot.sound]`).
- **Differential test against Lean**: `npm run test:differential` passed (2 targeted edge sequences + 10,000 seeded random sequences step-by-step matching TypeScript `core/` vs Lean `rondo-oracle`).

---

## 2. What Was Built

### Root Config & Self-Hosted Fonts
- `package.json` / `package-lock.json`: Pinned exact versions (`typescript@6.0.3`, `@cloudflare/workers-types@5.20261127.1`, `@types/node@24.19.4`, `fast-check@4.11.0`, `next@16.4.6`, `react@19.3.1`, `react-dom@19.3.1`, `@types/react@19.3.3`, `@types/react-dom@19.3.0`). Audited by Claude Sonnet 5.5 (High) per Jonathan's instruction; report at `Vega/.tmp/pkg-audit/report.md`.
- `wrangler.toml`: Worker `rondo`, Durable Object SQLite migration (`OrderHub`, `new_sqlite_classes`), static assets binding (`web/out`), zero secret values (reads `PASSCODE_KEY`, `DEVICE_KEY`, `INITIAL_COUNTER_PASSCODE` from Cloudflare Secrets).
- `web/public/fonts/`: Self-hosted `.woff2` variable fonts (Google Sans, Google Sans Code, Noto Sans TC unicode-range slices, SIL OFL, 4.4 MB total) + `fonts.css` + `LICENSE-OFL.txt`. No external Google Fonts CDN links.

### Pure Core (`core/src/`)
- `types.ts`, `api.ts`, `engine.ts`, `views.ts`, `report.ts`, `index.ts`.
- Implements Rules 1–21, prototype-key (`__proto__`/`constructor`/`prototype`) and `Number.isSafeInteger` overflow guards, strict role-based allow-list projections (Rule 20), 15-min unpaid sink-to-bottom FIFO sorting, single 3/4-digit search classifier, financial report with unset-cost flagging, and UTF-8 BOM CSV export with formula-injection neutralization (`=`, `+`, `-`, `@`, tab, CR prefixed with `'`).

### Worker, Durable Object & Web Crypto (`worker/src/`)
- `crypto.ts`, `clock.ts`, `storage.ts`, `schema.ts`, `auth.ts`, `http.ts`, `sockets.ts`, `hub.ts`, `order-hub.ts`, `index.ts`.
- Web Crypto only (`HMAC-SHA256` with `PASSCODE_KEY` for passcodes/admin password; 128-bit random device ID signed with `DEVICE_KEY`; 256-bit random session tokens stored as SHA-256 only).
- `__Host-rondo_device` (`Secure; HttpOnly; SameSite=Lax; Path=/`) and `__Host-rondo_session` (`Secure; HttpOnly; SameSite=Strict; Path=/`).
- Exact `Origin` verification on every mutating HTTP request and WebSocket upgrade.
- SQLite-backed persistence (`durableObjectSql` using `storage.transactionSync` in production + `nodeSqlite` adapter for Node 24 CI tests): write-before-reply mutations, idempotency records, audit log, monotonic versioned events, per-device 10-failure 5-min lockout + site-wide 60/min failure cap, Asia/Taipei day-end session expiry.
- WebSocket Hibernation API (`ctx.acceptWebSocket` / `webSocketMessage` / `webSocketClose`) with role-filtered snapshots, `sinceVersion` catch-up, and active close (`4001`) on passcode/password rotation or logout.

### Five Screens + Counter Direct Order (`web/src/`)
- Built to Vega's design system (`Foundation.md`, `Web-Pages.md`, `Tool-Interfaces.md`) and Apple HIG (`>= 44px` touch targets, `56–64px` glove buttons on Counter/Kitchen), zero `dangerouslySetInnerHTML`, zero `localStorage`/`sessionStorage`, zero business logic outside API calls.
- Routes exported to `web/out/`:
  - `/` (`page.tsx`): Customer home with entrance animation (`prefers-reduced-motion` guarded), large `<開始點餐>` + secondary `<查看叫號看板>`.
  - `/order` (`order/page.tsx` + `components/OrderFlow.tsx`): Menu + optional category tabs, item detail sheet with single/multi option groups (hiding `+0`), per-item note directly above `<放入購物車>`, sticky Cart & Total widget, Order Confirmation step with order-level note directly above `<送出訂單>`, stable `actionId` across offline retries, synchronous `unlockAudio()` for iOS Safari, `PRICE_MISMATCH` refresh & re-confirm flow, auto-redirect to `/board`.
  - `/board` (`board/page.tsx`): Single `channel: "customer"` WebSocket after initial HTTP device cookie hydration; active-order top banner (orange 3-digit payment code vs enlarged green 4-digit pickup code hiding payment code, `"建議截圖保存號碼"` hint, full-bleed pickup alert with chime + Android vibration that re-arms if Counter undoes to `making`); full-viewport FIFO ice-cube-tray `<準備中>` / `<請取餐>` grid with fluorescent own-code highlight when idle; zero item/price/note leakage.
  - `/counter` (`counter/page.tsx`, `CounterSetup.tsx`, `MenuManager.tsx`, `OrderCard.tsx`, `SettingsModal.tsx`): Mandatory first-login setup screen, single numeric search box (3/4-digit / `"找不到"`), `<待付款>` / `<待櫃檯確認>` / `<待取餐>` / `<製作中>` (Kitchen A/B progress + full undo chain), `<菜單設定>` with option-groups builder + category toggle + non-dismissible blocking modal for uncategorized items, `<通行碼設定>` (Counter & Kitchen only), and prominent `<代客點餐>` button opening `/counter/order` in a new tab.
  - `/counter/order` (`counter/order/page.tsx`): Counter walk-in direct ordering via `POST /api/counter/orders/direct` skipping 3-digit payment code and displaying giant green 4-digit pickup code immediately.
  - `/staff` (`staff/page.tsx`): Unified login with role picker and clear `RATE_LIMITED` / `SETUP_REQUIRED` handling.
  - `/kitchen` (`kitchen/page.tsx`): Kitchen A/B KDS with all-day pending item summary strip, elapsed-minute aging indicators, high-contrast modifier/note callouts, glove-sized `<完成>` button, zero prices/costs/deviceIds.
  - `/admin` (`admin/page.tsx`): Per-item costs (`未填成本` warning), opening cash, actual closing cash & variance, live summary, UTF-8 BOM CSV download, and admin password rotation.

### Tests (`tests/`) & Lean 4 (`lean/`)
- `tests/core.test.ts`: Hand-calculated rule tests (Rules 1–12, 16–19, options, notes, categories, direct order, prototype keys).
- `tests/properties.test.ts`: `fast-check` seeded property tests (`seed=20261205`).
- `tests/api.test.ts`: End-to-end HTTP + `node:sqlite` + WebSocket lifecycle, DO restart hydration, cookie flags, `Origin` check, `4001` WS invalidation, raw-byte CSV BOM check.
- `tests/security.test.ts`: Complete 〈攻擊與防護〉 table + Rule 20 recursive leak scanner across all non-admin HTTP & WS payloads + anti-free-food adversarial vectors + direct SQLite plaintext scan.
- `tests/edge-cases.test.ts`: 7 HTTP API edge-case suites (split lines for same item, mid-checkout edits/pauses/kitchen switches, 100/101-char Unicode/formula/XSS notes, 5x offline `actionId` retry, category blocking migration, 5 consecutive direct orders + full undo matrix, search boundaries).
- `lean/`: `Rondo/Core.lean`, `Rondo/Proofs.lean` (all 5 spec invariants proved with zero `sorry` and zero custom axioms), `Main.lean` (`rondo-oracle`), and `tests/differential.ts` (10,000 seeded random sequences).

---

## 3. Jonathan's 12-04 Additions Built Beyond Original `Vega/Specs/Rondo.md`

`Vega/Specs/Rondo.md` was left untouched (owned by Claude). All additions below were explicitly approved by Jonathan during build and recorded in `Vega/Now.md`:
1. **Per-item form-style `optionGroups`**: configurable single/multi-choice, required/optional, optional integer `priceDelta >= 0` (server-validated & snapshotted; UI hides `+0`/`+$0`).
2. **Two plain-text note fields (max 100 chars)**: per-item note directly above `<放入購物車>`, order-level note directly above `<送出訂單>`. Visible to Customer (own), Counter (all), Kitchen (own items + order note), Admin/CSV (formula-neutralized); never on `/board`.
3. **Order Confirmation screen + persistent Cart & Total widget** on the ordering flow.
4. **Optional Menu Category Tabs (`categoriesEnabled`, default `false`)**: toggle in Counter `<菜單設定>`; when enabled, new/edited items require `category` (`CATEGORY_REQUIRED`), and enabling while uncategorized items exist triggers a non-dismissible blocking modal until all items are categorized (enforced atomically by `PUT /api/counter/settings/categories` returning `UNCATEGORIZED_ITEMS`).
5. **Counter Direct Walk-In Order (`POST /api/counter/orders/direct`)**: Counter-only endpoint opened via `<代客點餐>` in a new tab (`/counter/order`); skips 3-digit `paymentCode` (`null`), starts directly in `making` with a 4-digit green `pickupCode`, dispatches to Kitchen immediately, counts in `paidTotal`/`expectedCash`, and is exempt from the 3-unpaid-per-device limit (if undone to `waiting_payment`, allocates a fresh 3-digit `paymentCode`).
6. **Automatic Light & Dark Mode** following device OS preference (`prefers-color-scheme`), with no manual theme toggle.
7. **Screenshot reminder** (`"建議截圖保存號碼"`) under the customer's own active payment/pickup code on `/board` (not in the public grid).

---

## 4. Fresh-Eyed Final Neon Audit (All P0 & P1 Fixed)

A dedicated fresh-eyed `Gemini 4 Neon (High)` auditor (`final-auditor`) inspected the full codebase after initial green CI and found 1 P0 + 5 P1 issues — **all 6 were fixed in commits `1452286` and `9542399` and verified green in CI run `47357267995`**:
- **P0 fixed**: Self-initiated Admin password / Counter passcode rotation no longer races with WS `4001` to kick the caller out to `/staff` (other devices are still immediately signed out and disconnected).
- **P1 fixed**: Deduplicated `/board` WebSockets to a single `channel: "customer"` socket gated on initial `getMyOrders()` device cookie hydration (halving fair-day WS connections & removing brand-new device cookie race); switched `/order` to `channel: "board"`.
- **P1 fixed**: Dark Mode checked option indicator contrast raised from `1.89:1` to `>4.5:1` (`--fill-accent`).
- **P1 fixed**: Pickup alert chime/vibrate re-arms if Counter undoes an order back to `making` and Kitchen finishes it again.
- **P1 fixed**: Added `flex-wrap: wrap` on Counter `MenuManager` header rows for 360px phones.
- **P1 fixed**: Added explicit `try { ws.close(code, reason); } catch {}` handshake inside `OrderHub.webSocketClose`.

---

## 5. Honest Notes & Checklist for Claude Code (RD-04)

1. **Open discussion with Jonathan**: Decide whether to add an extra site-wide unpaid-order rate limit or Cloudflare WAF rule against Incognito unpaid-order spam (Jonathan specifically asked to discuss this with Claude Code; current code keeps the spec's 3-unpaid-per-device + 15-min sink rule).
2. **Not verified on local Mac / real devices yet**:
   - All builds/tests ran in GitHub Actions CI (no local compiles/browser runs per fanless MacBook Air rule).
   - `alshain`'s "break each rule once to prove the new test fails" was not executed as red commits against the public repo; instead, assertions were audited line-by-line by `verifier` and `final-auditor`, plus `fast-check` and 10,000 Lean differential sequences.
   - Real Cloudflare Workers Static Assets routing for all 8 routes (`/`, `/order`, `/board`, `/staff`, `/counter`, `/counter/order`, `/kitchen`, `/admin`) — specifically verify `/counter` coexisting with `/counter/order` on live HTTPS `*.workers.dev`.
   - Real iPhone Safari & Android Chrome visual/layout check (Light & Dark Mode on 360–390px screens, item modal with keyboard open, iOS `unlockAudio()` chime, Android vibration, `__Host-` cookie persistence across tabs).
3. **Verification scope distinction (for acceptance report)**:
   - **Proved in Lean 4 + 10,000-sequence differential tested**: core order state transitions, Rule 3 guards, unpaid exclusion from Kitchen, integer order totals, `expectedCash = openingCash + paidTotal`, direct walk-in orders, undo chain, and idempotency.
   - **Tested (not Lean-modeled)**: `optionGroups`, `note`, `categoriesEnabled`, Web Crypto/auth/lockouts, WebSockets, CSV formula escaping, and UI screens (covered by `fast-check`, unit, API, security, and edge-case tests).
4. **Remaining RD-04 deployment steps**:
   - Independent API verification + security check + 2,000 simulated orders benchmark (`Rules.md` rule 36).
   - Show merge commit message to Jonathan, merge PR #1 into `main`.
   - Set Cloudflare Secrets (`PASSCODE_KEY`, `DEVICE_KEY`, `INITIAL_COUNTER_PASSCODE`), deploy Worker + `web/out/` assets, give Jonathan the initial counter passcode in chat.
   - Turn `JonathansDev/Project-Rondo` private and add it to the private list in `autoMode.environment` of `~/.claude/settings.json`.
