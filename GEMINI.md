# Project Rondo

A web ordering system for one high-school fair day: customers order on their phones, the counter takes cash and hands out food, and kitchens A and B cook. It runs on Cloudflare Workers. This file is the project's shared rules for Antigravity (which reads `GEMINI.md` directly) and Claude (through `CLAUDE.md`).

## Who does what

- Jonathan decides everything a user would notice. He does not read code.
- Claude writes the spec with him in `Vega/Specs/`, gets his approval, then verifies the finished code, checks its security, merges it into `main` and deploys it to Cloudflare.
- Antigravity builds the code from the approved spec on the `antigravity` branch, following the global `alshain` skill, and never deploys.

## Project memory

The project's memory lives in `Vega/` inside this folder, not in `~/Vega/Projects/` and not in Linear (his call, 12-04). `Vega/` is listed in `.gitignore`, so it stays on this Mac only: never commit it or copy its contents into a commit message, because the repository is public.

| Path | Holds | Language |
|---|---|---|
| `Vega/Now.md` | where the project stands, what waits on him, what comes next | English |
| `Vega/Todo.md` | open to-dos, numbered `RD-01`, `RD-02`, … in place of Linear | English |
| `Vega/Project.md` | what the product is, who it is for, its name | English |
| `Vega/Specs/` | specs; build only one whose `status` is `Approved (...)` | Traditional Chinese |
| `Vega/Proposals/` | open proposals and the original request | English |
| `Vega/Research/` | findings later work leans on | English |
| `Vega/.tmp/` | scratch: review reports, sample pages, downloads under inspection | any |

Follow the shapes in `~/Vega/CLAUDE.md` (a project folder) and `~/.claude/skills/Deneb/references/formats.md`, with `Vega/Todo.md` taking the place of Linear issues. File names inside `Vega/` are English words, each capitalized, joined by hyphens.

## Rules for this folder

- Write only inside this folder. `~/Vega`, `~/.claude` and `~/Devs` are read-only references.
- The repository is public: no personal names, email addresses, the school's full name or other personal details in code, commits, tags or deployed pages.
- Any outside code, package, font or other download is discussed with Jonathan first, then downloaded into `Vega/.tmp/` and checked there (the package, its dependencies and install scripts) before it enters the project.
- Builds and tests run in GitHub Actions, never on this Mac.

## Decisions in effect

- Name: Project Rondo (his call, 12-04).
- Division of work as in 〈Who does what〉. Antigravity pushes only to `antigravity` and opens a pull request into `main`; `main` is protected so a pull request merges only when CI is green, and Claude merges it after verifying, showing him the commit message first. The branch keeps unverified code away from `main`, which is what gets deployed (his calls, 12-04).
- Public GitHub repository `JonathansDev/Project-Rondo` without a README, for GitHub Actions' free minutes; `Vega/` stays out of it. It stays public after the Worker is deployed (his calls, 12-04 and 12-05).
- Only his own GitHub account may push or open pull requests: he is the only collaborator, GitHub's interaction limit is set to collaborators only, CI never runs a stranger's pull request without his approval, and CI's token is read-only (his call, 12-04).
- Everything the screens do goes through an HTTP API, and every action anyone can take (ordering, confirming payment, finishing, handing over, the closing report) is one API call, so Claude can verify every case and edge case by calling the API directly; screens hold no logic the API does not (his call, 12-04).
- The shared rules file is `GEMINI.md`, not `AGENTS.md` (his call, 12-04).
- Screens follow Vega's design system and Apple's HIG, fonts included (his call, 12-04).
- The live site is served only at `rondo.jonathans.dev`; the `*.workers.dev` and preview addresses stay off (`wrangler.toml`) (his call, 12-04).
- Unpaid-order spam is met by a counter button that voids orders unpaid for over 15 minutes and frees their payment codes, a site-wide cap of 60 new customer orders a minute with walk-ins excluded, and a limit of 30 a minute per network address (an IPv6 /64 counts as one) inside the Worker, since the zone's one free Cloudflare rate-limit rule belongs to another project and stays untouched (his calls, 12-04 and 12-05; spec rules 8 and 9).
- Screens follow the approved design sample `~/Vega/Other/Review/2026-12-04-Rondo-Design-Sample-Warm.html`: warm greys, inset grouped lists, the Bowl + Rondo lockup, Material Symbols Rounded icons, and one next-step button per staff order card (his calls, 12-04).
- Agents sent for this project are Sonnet, or Haiku where he names it (his call, 12-04).
- Screens name kitchen A "Meat" and kitchen B "Soda", the English word alone, through `kitchenName` in `web/src/lib/format.ts`; the API keeps A and B, and both kitchens share one passcode (his calls, 12-05; spec rules 11 and 15).
- Amounts read "$120"; light and dark follow the device with no switch (his calls, 12-05; spec rule 6 and 〈細節〉).
- He checks the screens himself and does not review each commit message before a push to this repository (his calls, 12-05).
- Layout: every box sits 16 points (`--c-margin`) from the screen edge and text outside a box, empty-state lines included, lines up at 34 points (`--c-inset-text`); only the home page buttons (24) and the top bar (20) keep the design sample's values (his call, 12-05).
- The admin page can permanently delete all orders, cash amounts and the audit log after the admin password is given again, keeping menu, costs and passcodes (his call, 12-05; spec rule 17a).
