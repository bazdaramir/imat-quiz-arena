# Repository audit — IMAT Quiz Arena

Date: **2026-12-11**. Commit audited: `0264241` (Stage 1) plus the uncommitted card-theme change described at the end.
Method: read the source, schema and configuration directly, and re-ran every check. Statements in the older docs were not taken on trust.

## 0. Verified numbers

| Check                              | Result                                                                                                                                | How verified                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Automated tests                    | **87 passing**: `packages/core` 45, `packages/render` 14, `apps/bot` 28                                                               | `pnpm test` with real PostgreSQL 16 + Redis 7 containers (`DATABASE_URL_TEST`, `REDIS_URL_TEST`) |
| Without Postgres/Redis             | 83 run; 4 DB tests **fail in `beforeAll`** if the env vars are set but the DB is unreachable, and are skipped when the vars are unset | observed while Docker was stopped                                                                |
| Core coverage                      | statements 100 %, **branches 96.9 %** (engine.ts 96.66 %), functions 100 %                                                            | `pnpm --filter @imat/core test:coverage` (threshold 90 % enforced)                               |
| Lint / format / typecheck          | clean                                                                                                                                 | `pnpm lint`, `pnpm format:check`, `pnpm typecheck`                                               |
| CI on GitHub                       | first run green                                                                                                                       | GitHub Actions run for `0264241`                                                                 |
| Source size                        | ≈ 7.6 k lines of TypeScript (≈ 4.3 k source, ≈ 3.3 k tests)                                                                           | `wc -l`                                                                                          |
| Never tested against real Telegram | **true** — no bot token yet; all Telegram behaviour is verified with a recorded fake transport                                        | —                                                                                                |

## 1. Fully implemented (verified in code and tests)

| Area                                                                                                                                                                                        | Where                                                     | Notes                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Pure game engine: lobby → starting → question open/closed → finished; cancel, abort, resume                                                                                                 | `packages/core/src/engine.ts`                             | no I/O, no clock reads; 33 engine tests                                                  |
| Kahoot-style speed scoring, reading grace, streak bonus, accuracy mode                                                                                                                      | `core/src/scoring.ts`                                     |                                                                                          |
| Tie-break (points → correct → correct time → first answer)                                                                                                                                  | `core/src/ranking.ts`                                     |                                                                                          |
| XP per game + level curve                                                                                                                                                                   | `core/src/xp.ts`                                          | applied to `users.xp/level` at game end                                                  |
| Question selection (avoid recently seen, balance difficulty, no repeats) + option shuffle                                                                                                   | `core/src/selection.ts`                                   | seeded RNG                                                                               |
| Card rendering: MathJax SVG (TeX + mhchem) + Satori layout + resvg PNG; results card as SVG template with real shaping for Persian names                                                    | `packages/render`                                         | golden SVG-hash snapshots; identical on Windows and Linux (verified in the Docker image) |
| Telegram group game: `/quiz [count] [topic]`, lobby Ready/Leave/Start/Cancel, one game per group, photo per question, private "Locked" toasts, single reveal edit, results card, Play again | `apps/bot/src/runtime/game-runtime.ts`, `bot/handlers.ts` |                                                                                          |
| HMAC-signed callback data (64-bit tag) + forgery rejection                                                                                                                                  | `telegram/callback.ts`                                    | 6 forgery cases tested                                                                   |
| Server-authoritative timing (receive time captured in first middleware, `opened_at` = send returned)                                                                                        | handlers + runtime                                        |                                                                                          |
| Outbound queue: per-chat bucket + 20/60 s window for groups, 1/s private, 25/s global; 429 auto-retry + metric                                                                              | `telegram/outbound-queue.ts`, `main.ts`                   |                                                                                          |
| Crash recovery from Redis snapshot (≤ 2 min resume, else ABORTED + apology)                                                                                                                 | runtime `recover()`                                       | tested with fake and with real Redis                                                     |
| PostgreSQL schema for all original-plan tables, hand-written migration + migrator + idempotent seed (topic tree with `ltree`, global settings, owner admin)                                 | `apps/bot/migrations/0001_init.sql`, `src/db/*`           |                                                                                          |
| CSV/JSON admin import with schema + LaTeX validation, duplicate detection (`pg_trgm` > 0.8), image import (https/data URI, ≤ 2 MB)                                                          | `src/import/importer.ts`                                  | admin-only via DM `/import`                                                              |
| `/healthz`, `/metrics`, pino logs                                                                                                                                                           | `src/http/server.ts`                                      |                                                                                          |
| Docker image, dev + prod Compose (Caddy TLS, CPU/RAM limits, daily `pg_dump`), GitHub CI with Postgres/Redis services                                                                       | repo root                                                 | image built and render tests run inside it                                               |

## 2. Partially implemented

| Feature                | What exists                                                                                       | What is missing                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Player profile         | `/me` and the "My stats" deep link return a **text** summary (level, XP, games, correct/answered) | profile card, achievements, accuracy per subject, history                                                                                                                  |
| Group settings         | `/settings` **shows** settings (admins only)                                                      | editing                                                                                                                                                                    |
| Bot admin              | `admins` table (OWNER/ADMIN/MODERATOR), `/import`, `/stats` in DM                                 | no web dashboard, no RBAC beyond "is admin", no audit log                                                                                                                  |
| Bans                   | `users.is_banned` blocks joining a lobby                                                          | no ban command/UI, no shadow flags                                                                                                                                         |
| Question model         | versions, JSONB options (3–7), explanation, difficulty, image, status, stats                      | tags, subtopic as first-class, title, source/reference, `updated_at`, statuses UNDER_REVIEW / NEEDS_REVISION / ARCHIVED, structured content (Markdown/tables), multi-image |
| Question stats         | `question_stats` updated at game end                                                              | no reports, no usage dashboard                                                                                                                                             |
| Seasons/ratings/badges | tables exist (`seasons`, `ratings`, `season_results`, `badges`, `user_badges`, `user_flags`)      | **no code uses them**                                                                                                                                                      |
| i18n                   | all bot strings in one `en` dictionary                                                            | no `fa` dictionary, no per-user language                                                                                                                                   |

## 3. Missing (not in the code at all)

- Community question submission (`/submit` wizard, drafts, preview), moderation queue, revision requests, contributor notifications and rewards.
- Admin web dashboard, authentication, RBAC, audit log.
- Rich content format (Markdown, tables, multiple images), admin live preview, export, XLSX import, interactive import preview/confirm.
- Game modes other than the group game: solo practice, private rooms, daily challenge, speed round, survival, tournaments, quick match.
- Achievements, missions, leaderboards (`/top`), XP ledger, weekly digest.
- Learning analytics (per subject/topic accuracy, progress).
- Mini App (any front-end besides Telegram chat).
- Object storage for images (images go to a local `MEDIA_DIR` volume).
- Off-site backups and restore drill; uptime monitoring/alerting.
- Privacy policy / data deletion flow; terms for submitted content.

## 4. Technical debt

1. **Snapshot per event** — every accepted event rewrites the whole game JSON to Redis (and appends `game_events`). Fine for 50 games; at 1 000 concurrent players with 50-player games this is ~50 KB × ~100 writes/s. Plan: coalesce snapshots (e.g. at most every 250 ms + on phase changes) — answers are already durable in Postgres.
2. **Rendering runs on the main event loop** (~60–250 ms per card). A burst of renders delays answer processing and timestamps. Needs a worker-thread pool with time and memory limits.
3. **`GameRuntime` is 840 lines** mixing lobby, selection, effects and Telegram text — split into lobby/selection/effects modules when game modes are added.
4. **Drizzle schema mirrors hand-written SQL** — drift is possible; only tested tables are covered. Add a schema-drift check in CI.
5. **Production runs TypeScript through `tsx`** — acceptable now; a compiled build reduces start time and memory.
6. In-memory maps (rate limiter, admin cache, outbound queue chat states) grow with distinct chats and are per-process — acceptable for one process; needs eviction/TTL.
7. Snapshot key TTL is 24 h; abandoned lobbies are cleaned only by the lobby timer.
8. `question_versions.options` is JSONB, which makes per-option statistics and editing harder (acceptable; see ARCHITECTURE-V2 for the decision to keep JSONB plus a generated option table only if needed).
9. TeX error detection treats red fill as an error, so a legitimate `\color{red}` would be flagged.
10. DB tests fail (instead of skip) when env vars point to an unreachable DB — documented, minor.

## 5. Potential architectural problems

- **Telegram's ~30 messages/second global limit** caps DM-based modes (solo practice, private rooms played in DMs, daily challenge) far below the server's capacity. At 1 000 concurrent DM players this is the bottleneck, not CPU. Mitigations: edit one message per player instead of sending new ones where possible, batch, and move large-scale solo play to a Mini App (served by our own HTTPS, no Telegram send limit).
- **Per-user option shuffling defeats the render cache** (every user would need a new card render). Use a small fixed set of option permutations per question.
- **Satori cannot shape Persian/Arabic text** — question cards are correct only for LTR scripts. Results cards already avoid this. Mixed-script question content needs either text rendered through resvg/HarfBuzz or keeping question cards English-only (IMAT is an English exam) and sending Persian explanations as Telegram text.
- Single process holds all live games (by design). Horizontal scaling would need game ownership per process (sticky by group id) — not needed for the planning scenarios.

## 6. Security risks (details and mitigations in SECURITY-REVIEW.md)

| Risk                                                                                                      | Severity                       | Status                               |
| --------------------------------------------------------------------------------------------------------- | ------------------------------ | ------------------------------------ |
| No admin authentication/RBAC beyond Telegram id check; no audit trail                                     | High (once a dashboard exists) | missing                              |
| Importer fetches arbitrary `https://` image URLs (SSRF to internal hosts not blocked; redirects followed) | Medium (admin-only)            | to fix                               |
| Render of untrusted TeX on the main thread with no timeout (DoS via pathological input)                   | Medium                         | to fix (worker + limits)             |
| No per-user submission limits (feature not built yet)                                                     | —                              | design in COMMUNITY-CONTRIBUTIONS.md |
| `/metrics` reachable on the container network only (Caddy does not expose it)                             | OK                             |                                      |
| Webhook secret token verified by grammY; callback HMAC; parameterised SQL via Drizzle/`sql` tags          | OK                             |                                      |
| Secrets only via env; `.env` git-ignored                                                                  | OK                             |                                      |

## 7. Preserve (working, keep as is)

Pure engine and its tests; scoring/tie-break/XP functions; signed callbacks; outbound queue; recovery design; MathJax + Satori + resvg pipeline and golden tests; repository interface with Postgres and in-memory implementations; fake Telegram transport; Docker/Caddy/CI setup.

## 8. Extend

Question schema (tags, subtopics, content format, statuses, source, audit columns); importer (preview/confirm, XLSX, export); runtime (modes, coalesced snapshots, module split); render package (Markdown/tables/images, worker pool, admin HTML preview, permutation-based caching); admin roles; i18n (`fa`).

## 9. Replace

Nothing needs a rewrite. Two targeted replacements only:

- the plain-text question body (`text` + `$…$` parser) becomes a structured Markdown+LaTeX source with a parsed AST (old rows migrate losslessly: current text is valid Markdown);
- the in-process synchronous rendering call becomes a call into a bounded worker pool.

## 10. Change made during this audit (uncommitted)

At the user's request the card theme now follows the Exam Abad website (https://imat-platform.vercel.app): warm near-black frame, gold accents and a cream "exam paper" question card. Files: `packages/render/src/theme.ts`, `question-card.ts`, `results-card.ts`, `rich-layout.ts`, updated golden snapshots, `docs/screens/*.png`, ASSUMPTIONS #23. All 87 tests, lint, format and typecheck pass.
