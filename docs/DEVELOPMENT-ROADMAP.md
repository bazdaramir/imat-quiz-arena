# Development roadmap (v2)

Date: 2026-12-11. Effort is in **developer-weeks** (one developer full time), for the 3-person team; ranges include tests and docs. MVP = needed for a public beta; Essential = needed for a healthy product; Optional = later.

Order rationale: the question bank and community submissions are the long-term asset, but staff need a way to review submissions before submissions are opened. Therefore Stage 4 (dashboard) is split: a **minimal moderation/auth slice ships together with Stage 3**; the full dashboard follows.

| Stage | Scope                                                                              | Class                                          | Effort | Depends on   |
| ----- | ---------------------------------------------------------------------------------- | ---------------------------------------------- | ------ | ------------ |
| 1     | Core engine + group game                                                           | done [Built]                                   | —      | —            |
| 1b    | Real-group smoke test, deploy to one VPS, fix findings                             | MVP                                            | 0.5–1  | domain + VPS |
| 2     | Question bank expansion + content pipeline                                         | MVP                                            | 4–6    | 1            |
| 3     | Community contributions (+ minimal dashboard slice: login, RBAC, moderation queue) | MVP                                            | 5–7    | 2            |
| 4     | Full admin dashboard                                                               | Essential                                      | 5–7    | 3            |
| 5     | Game modes (Practice, Topic, Daily first)                                          | MVP: Practice + Daily; rest Essential/Optional | 4–8    | 2            |
| 6     | Gamification                                                                       | Essential                                      | 3–5    | 5            |
| 7     | Analytics                                                                          | Essential                                      | 2–3    | 5, 6         |
| 8     | Companion web / Mini App                                                           | Optional                                       | 4–8    | 4–7          |
| 9     | Production hardening                                                               | MVP items before public launch; rest Essential | 2–4    | all          |

Stages 2 and 5 (Practice) can run in parallel after the content package exists; Stage 9 items (backups, monitoring) start with 1b.

---

## Stage 1b — Smoke test and first deployment

- **Features**: bot running on the production VPS with webhook; starter question bank imported.
- **Tasks**: buy domain + VPS; deploy (DEPLOYMENT-GUIDE); run docs/SMOKE-TEST.md with 3 real accounts; fix issues; backups to Storage Box; uptime check.
- **DB**: none. **Tests**: manual smoke test; restore drill.
- **Acceptance**: 5-question game end-to-end in a real group; restore drill passes.
- **Complexity**: Low. **Risks**: provider availability/account eligibility; Telegram behaviour differing from the fake transport.

## Stage 2 — Question bank expansion

**Progress (2026-12-11): core delivered.** Done: `packages/content` (Markdown + LaTeX AST, validation, Unicode fallback), cards with tables/lists/images/bold/italic and Persian (HarfBuzz), render worker pool with limits, migration `0002` (public ids, titles, tags, sources, statuses, assets, audit log, import previews), import v2 (CSV/JSON/XLSX, preview → commit in the bot, update by public id, images, SSRF-safe download), export, bounded option permutations. Open: S3/R2 asset store (needs a bucket), questions REST API (comes with Stage 3 auth), per-option pick statistics, dashboard editor (Stage 4).

- **Features**: v2 schema (public ids, titles, tags, subtopics, sources, statuses PUBLISHED/ARCHIVED, `updated_at`), Markdown + LaTeX content package, tables/images in cards, render worker pool with limits, option permutations, assets in object storage, import v2 (preview/confirm, XLSX), export, revision history API.
- **Tasks**: `packages/content` (parse, validate, sanitize, text fallback); render AST → Satori/HTML; `piscina` pool; migration `0002` with backfill; importer preview + commit; export; S3 driver; SSRF-safe fetch; API endpoints for questions (used by Stage 3/4).
- **DB**: `questions`/`question_versions` new columns, `tags`, `question_tags`, `assets`, `question_version_assets`, `audit_log`.
- **Tests**: content parser/validator unit tests (malicious corpus), visual regression for tables/images/long equations, migration test on a copy of the Stage 1 DB, import round-trip, render timeout tests.
- **Acceptance**: every existing question renders identically or better; a question with table + image + display math + mhchem renders on Linux and Windows identically; import CSV/JSON/XLSX → preview → commit → export → re-import yields no changes; bad TeX and oversized content are rejected with row-level messages; a pathological TeX input times out without affecting a running game.
- **Complexity**: Medium–High. **Risks**: RTL rendering on cards (spike first; fallback: Persian only in text explanations), MathJax edge cases.
- **Effort**: 4–6.

## Stage 3 — Community contributions

**Progress (2026-12-11): delivered.** Bot wizard with preview/drafts/edits, moderation state machine, notifications, XP ledger, staff roles, Telegram-link login with sessions + CSRF, moderation center dashboard (served by the bot at `/admin`), migration `0003`. Open (moved to Stage 4/6): staff Telegram chat alerts for new submissions, dashboard keyboard shortcuts, draft expiry job, useful-question bonus, contributor badges and leaderboard, trusted-contributor status.

- **Features**: bot wizard (`/submit`, menu button) with preview, edit, back, cancel, drafts, formatting guide; submission statuses; contributor notifications; `/mysubmissions`; rewards via XP ledger; anti-spam limits; **minimal dashboard**: Telegram login link, sessions, RBAC, moderation queue (claim, edit, request revision, approve, reject, notes, similar questions).
- **Tasks**: `@grammyjs/conversations` with Redis storage; submission state machine in `packages/core`; moderation API; notification queue (BullMQ) with Telegram-safe pacing; contributor terms acceptance.
- **DB**: `submissions`, `submission_events`, `staff_roles`, `sessions`, `login_tokens`, `notifications`, `xp_transactions`.
- **Tests**: state-machine exhaustive tests; wizard conversation tests with the fake Telegram transport; RBAC matrix tests; self-approval rejection; duplicate detection; reward idempotency (approve twice → one XP payment); notification pacing.
- **Acceptance**: a user submits from the bot → appears in the queue with preview → moderator requests revision → user edits → approves → question published with credit and eligible for games; contributor notified each time; internal notes never sent; limits enforced.
- **Complexity**: High. **Risks**: wizard UX on mobile; moderation backlog (needs named moderators).
- **Effort**: 5–7.

## Stage 4 — Admin dashboard (full)

- **Features**: overview, question list/editor with live preview and version history, bulk actions, imports/exports UI, users (restrict/suspend/roles), game & scoring settings, events (challenges, tournaments, announcements), leaderboards admin, audit log viewer.
- **Tasks**: `apps/admin` React app with Exam Abad design tokens; API completion; CSP; e2e tests (Playwright) for key flows.
- **DB**: `settings` audit, `announcements` (or reuse `notifications`).
- **Tests**: Playwright flows (login, edit question, moderate, import), API permission tests, accessibility checks (axe).
- **Acceptance**: every admin task in ADMIN-DASHBOARD.md possible without SQL; every mutation in the audit log; Analyst cannot mutate anything.
- **Complexity**: Medium–High. **Effort**: 5–7.

## Stage 5 — Game modes

Order (GAME-MODES.md §3): Solo Practice (1–1.5) → Topic Challenge picker (0.5) → Daily Challenge (1–1.5) → Private Room (1.5–2) → Speed Round (0.5) → Survival (1) → Tournament (2–3, Optional) → Quick Match (2, Optional).

- **DB**: `games.mode` values, `daily_challenges`, `tournaments`, `tournament_entries`.
- **Tests**: engine unit tests with fake clock per mode; integration tests per mode with message-budget assertions (DM pacing within Telegram limits).
- **Acceptance per mode**: playable end-to-end in Telegram; message budget respected; results/XP recorded once.
- **Risks**: Telegram global send limit for DM modes at scale.

## Stage 6 — Gamification

- **Features**: XP ledger everywhere, level-up messages, achievements engine (data-driven rules), daily/weekly missions, leaderboards (global, season, group, friends = co-players, contributors), `/top`, profile card image, daily streaks.
- **DB**: `achievements`, `user_achievements`, `missions`, `user_missions`, `leaderboard_snapshots`; Redis sorted sets.
- **Tests**: rule evaluation tests, idempotency, leaderboard correctness vs SQL recomputation, season reset.
- **Acceptance**: no XP without a ledger row; replaying events never double-pays; boards match recomputation.
- **Effort**: 3–5.

## Stage 7 — Analytics

- **Features**: per-user subject/topic accuracy, response time, history chart, hardest topics, favourite modes (in `/me` card and dashboard); engagement and contribution metrics for staff.
- **DB**: `user_stats_daily` aggregated by the worker.
- **Tests**: aggregation correctness vs raw `answers`.
- **Acceptance**: profile shows correct stats within 5 minutes of play; wording never claims to predict IMAT scores.
- **Effort**: 2–3.

## Stage 8 — Companion web / Mini App (optional)

Recommended form: Telegram **Mini App** (no separate accounts; `initData` HMAC auth) for profile, history, analytics and large-scale solo/daily play that would otherwise hit Telegram's send limits. Effort 4–8. Only start if Stage 5–7 usage justifies it.

## Stage 9 — Production hardening

- MVP (before public launch): encrypted off-site backups + restore drill, uptime and resource alerts, SSH/firewall hardening, error tracking, rate limits in Redis, privacy notice + data deletion command, contribution terms.
- Essential: load test (scenario D with the fake transport: 100 groups × 10 players + DM modes), snapshot coalescing, WAL archiving/PITR, CI/CD with GHCR and manual approval, dependency scanning, runbook.
- **Acceptance**: load test meets scenario D with p95 answer handling < 100 ms and no Telegram 429 storms; restore drill < 1 h.
- **Effort**: 2–4.

## Total

MVP (1b + 2 + 3 + Practice + Daily + Stage 9 MVP items): ≈ 13–19 developer-weeks ≈ **5–7 calendar weeks for 3 developers**. Full roadmap without Stage 8: ≈ 27–40 developer-weeks.
