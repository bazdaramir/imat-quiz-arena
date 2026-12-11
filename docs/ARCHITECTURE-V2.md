# Architecture v2 — modular monolith

Date: 2026-12-11. Extends `ARCHITECTURE.md` (Stage 1, still accurate for the game runtime). Nothing here is built yet unless marked [Built].

## 1. Principles

- One codebase, one database, one Redis. **Two process roles from the same image**: `server` (bot webhook + HTTP API + live game runtime) and `worker` (rendering pool, scheduled and background jobs). Both can run on one VPS.
- The game engine stays pure (`packages/core`) [Built]. New modes add engines/reducers there; adapters stay in the server.
- Every content surface uses the same rendering package.
- Backend enforces every permission; the dashboard is only a client.

## 2. Technology decisions

| Concern                     | Decision                                                                                                                                                                            | Why                                                                                                          |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Language/runtime            | TypeScript strict, Node 22 LTS [Built]                                                                                                                                              | team already uses it; shared types bot ↔ API ↔ dashboard                                                     |
| Bot                         | grammY [Built] + `@grammyjs/conversations` for the submission wizard                                                                                                                | conversations persist multi-step state in storage (Redis adapter)                                            |
| HTTP API                    | Fastify [Built] with `zod` request/response schemas (`fastify-type-provider-zod`), REST under `/api/v1`                                                                             | already in the stack; schemas double as validation and docs                                                  |
| DB                          | PostgreSQL 16 + Drizzle [Built]; hand-written SQL migrations [Built]                                                                                                                | keep; add a schema-drift check in CI                                                                         |
| Cache / live state / queues | Redis 7 [Built] + **BullMQ** (new)                                                                                                                                                  | scheduled jobs (daily challenge, notifications, digests), retries; Redis already present                     |
| Rendering                   | MathJax + Satori + resvg [Built] in a **worker-thread pool** (`piscina`) with per-job timeout and memory limit                                                                      | isolates CPU spikes and hostile input from answer handling                                                   |
| Markdown                    | `remark-parse` + `remark-gfm` + `remark-math` → whitelisted mdast                                                                                                                   | parse once, render to cards/HTML; no raw HTML support                                                        |
| Admin frontend              | React 18 + Vite + TypeScript, TanStack Router + Query, Tailwind with Exam Abad tokens, Radix/shadcn primitives, CodeMirror 6 editor                                                 | fast, small team-friendly, static build served by Caddy (no SSR server to run)                               |
| Admin auth                  | **Telegram-based**: `/admin` in the bot DM sends a one-time login link (5 min, single use) → server session cookie; Telegram Login Widget optional                                  | staff already have Telegram; no passwords to store/reset; second factor = possession of the Telegram account |
| Sessions                    | opaque session id in `HttpOnly; Secure; SameSite=Strict` cookie, session rows in Postgres (+ Redis cache), 12 h idle / 7 d absolute expiry, CSRF token on mutating requests         | revocable, auditable                                                                                         |
| File storage                | S3-compatible object storage (**Cloudflare R2** recommended) via `@aws-sdk/client-s3`; local disk driver for dev                                                                    | durable, off-server, free egress; see INFRASTRUCTURE-REQUIREMENTS.md                                         |
| Logging                     | pino JSON → Docker json-file (rotated) [Built]; optional Grafana Loki later                                                                                                         | cheap                                                                                                        |
| Metrics/monitoring          | `/metrics` [Built] + Prometheus + Grafana (self-hosted, small) or Netdata; Uptime Kuma or an external uptime pinger; error tracking via GlitchTip (self-hosted) or Sentry free tier | see DEPLOYMENT-GUIDE.md                                                                                      |
| Deploy                      | Docker Compose + Caddy [Built]; GitHub Actions build → GHCR image → SSH deploy                                                                                                      | simple, reversible                                                                                           |

## 3. Monorepo structure (target)

```
apps/
  bot/            (rename to server/ when convenient) Fastify + grammY + game runtime + /api/v1 [Built: bot]
  admin/          React dashboard (static build)                                              [Planned]
  worker/         entry point for the worker role (render pool, BullMQ processors)             [Planned]
packages/
  core/           pure engines: group game [Built], practice, survival, daily, tournament, scoring, XP rules
  render/         content → cards/HTML/PDF; MathJax/Satori/resvg [Built]; Markdown AST [Planned]
  content/        Markdown+LaTeX parser, validator, sanitizer, plain-text/Unicode fallback   [Planned]
  shared/         i18n, settings schemas, API DTOs (zod), permission constants              [Built: partial]
  db/             Drizzle schema, migrations, repositories (moved out of apps/bot)          [Planned]
```

Moving DB code to `packages/db` lets server, worker and future Mini App share repositories.

## 4. Module boundaries inside the server

`game` (runtime, modes) · `content` (questions, versions, tags, assets) · `submissions` (wizard state, moderation) · `progression` (XP ledger, achievements, missions, leaderboards) · `identity` (users, staff, sessions, RBAC) · `notifications` (Telegram DM queue) · `admin-api` · `audit`. Modules talk through service interfaces, not each other's tables.

## 5. Data model (v2 additions)

Kept tables: everything in `0001_init.sql`. Changes are additive migrations (`0002_…`).

| Table                               | Purpose / key constraints                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subjects` (or top-level `topics`)  | keep the single `topics` ltree: depth 1 = subject, 2 = topic, 3+ = subtopic. No separate table needed.                                                                                                                                                                                                                                                    |
| `questions` (+cols)                 | `public_id TEXT UNIQUE` (e.g. `Q-7F3K2`), `title`, `status` ∈ DRAFT/PUBLISHED/ARCHIVED (migrate APPROVED→PUBLISHED, RETIRED→ARCHIVED), `source_ref TEXT`, `updated_at`, `archived_at`, `submission_id FK NULL`, `trusted_for_ranked BOOL`                                                                                                                 |
| `question_versions` (+cols)         | `body_md`, `explanation_md` (source), `body_ast JSONB` (cached parse), `content_hash`, `lang` (`en`/`fa`/`mixed`), `options` JSONB `[{id, md}]` kept (ids stable across versions), `change_note`, `edited_by FK users`; CHECK 3–7 options                                                                                                                 |
| `tags`, `question_tags`             | `tags(id, slug UNIQUE, name)`; PK `(question_id, tag_id)`; index on `tag_id`                                                                                                                                                                                                                                                                              |
| `assets` (rename/extend `media`)    | `sha256 UNIQUE`, `mime` (png/jpeg/webp/svg-sanitized), `bytes`, `width`, `height`, `storage_key`, `uploaded_by`, `status` (PENDING/CLEAN/REJECTED), `created_at`; `question_version_assets(version_id, asset_id)`                                                                                                                                         |
| `submissions`                       | `id`, `public_id`, `user_id FK`, `status` (DRAFT, PENDING_REVIEW, UNDER_REVIEW, NEEDS_REVISION, APPROVED, REJECTED, ARCHIVED), `payload JSONB` (same shape as a question version), `topic_id`, `difficulty`, `revision INT`, `assigned_to FK NULL`, `published_question_id FK NULL UNIQUE`, timestamps; index `(status, created_at)`, `(user_id, status)` |
| `submission_events`                 | append-only: `submission_id`, `actor_id`, `action` (SUBMIT/CLAIM/EDIT/REQUEST_REVISION/APPROVE/REJECT/ARCHIVE/NOTE), `public_message`, `internal_note`, `diff JSONB`, `at`                                                                                                                                                                                |
| `staff_roles` (replaces `admins`)   | `user_id`, `role` ∈ SUPER_ADMIN/ADMIN/MODERATOR/EDITOR/ANALYST (multi-role), `granted_by`, `granted_at`                                                                                                                                                                                                                                                   |
| `sessions`                          | `id` (random 256-bit, stored hashed), `user_id`, `created_at`, `last_seen_at`, `expires_at`, `ip_hash`, `user_agent`                                                                                                                                                                                                                                      |
| `login_tokens`                      | one-time admin login links: `token_hash`, `user_id`, `expires_at`, `used_at`                                                                                                                                                                                                                                                                              |
| `audit_log`                         | `actor_id`, `action`, `entity_type`, `entity_id`, `before JSONB`, `after JSONB`, `ip_hash`, `at`; append-only (no UPDATE/DELETE grant for the app role)                                                                                                                                                                                                   |
| `game_sessions`                     | keep `games` (add `mode` values: GROUP, PRACTICE, ROOM, DAILY, SPEED, SURVIVAL, TOURNAMENT) — no new table                                                                                                                                                                                                                                                |
| `answers`                           | keep; add `mode` denormalised for analytics; unique key already prevents duplicate answers                                                                                                                                                                                                                                                                |
| `xp_transactions`                   | `id`, `user_id`, `amount`, `reason` (GAME, ANSWER, CONTRIBUTION_APPROVED, ACHIEVEMENT, MISSION, ADMIN_ADJUST), `source_type`, `source_id`, `created_at`; **UNIQUE (user_id, reason, source_type, source_id)** → the same event can never pay twice; `users.xp` becomes a cached sum                                                                       |
| `achievements`, `user_achievements` | extend existing `badges`/`user_badges` (rename) with `rule JSONB`, `tier`; PK `(user_id, achievement_id)`                                                                                                                                                                                                                                                 |
| `missions`, `user_missions`         | daily/weekly definitions with progress counters; unique per period                                                                                                                                                                                                                                                                                        |
| `daily_challenges`                  | `date UNIQUE`, `question_version_ids`, `option_orders`; results in `games`/`answers`                                                                                                                                                                                                                                                                      |
| `tournaments`, `tournament_entries` | schedule, rules JSONB, capacity, status; PK `(tournament_id, user_id)`                                                                                                                                                                                                                                                                                    |
| `leaderboard_snapshots`             | periodic materialised top-N per scope (global/season/group/contributors) — live boards come from Redis sorted sets                                                                                                                                                                                                                                        |
| `notifications`                     | outbound DM queue: `user_id`, `kind`, `payload`, `status`, `attempts`, `send_after`; processed by the worker within Telegram limits                                                                                                                                                                                                                       |
| `user_stats_daily`                  | per user/day/topic counters (answered, correct, ms) for analytics without scanning `answers`                                                                                                                                                                                                                                                              |
| `settings` [Built]                  | global configurable rules (scoring, XP, rewards, limits), versioned via `audit_log`                                                                                                                                                                                                                                                                       |

Indexes: trigram on normalized text [Built]; GIN on `question_tags`; `(status, topic_id)` on questions; `(user_id, created_at)` on answers and xp_transactions; partial index on `submissions(status) WHERE status IN ('PENDING_REVIEW','UNDER_REVIEW')`.

## 6. API architecture

REST `/api/v1`, JSON, zod-validated, cursor pagination, ETag/`version` field for optimistic concurrency on edits (prevents two moderators overwriting each other).

| Group         | Endpoints (examples)                                                                                                                                                                                                                | Permission                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| auth          | `POST /auth/telegram-link` (exchange one-time token), `POST /auth/logout`, `GET /me`                                                                                                                                                | public / session                                  |
| questions     | `GET /questions?q=&subject=&topic=&difficulty=&tags=&status=`, `POST /questions`, `GET/PATCH /questions/:id`, `POST /questions/:id/duplicate`, `POST /questions/:id/archive`, `GET /questions/:id/versions`, `POST /questions/bulk` | question.read / question.write / question.archive |
| preview       | `POST /render/preview` (source → PNG + HTML + diagnostics)                                                                                                                                                                          | question.write or submission.review               |
| assets        | `POST /assets` (multipart, ≤ 2 MB), `GET /assets/:id` (signed URL)                                                                                                                                                                  | asset.upload                                      |
| import/export | `POST /imports` (upload + validate → preview id), `GET /imports/:id`, `POST /imports/:id/commit`, `GET /exports?format=csv                                                                                                          | json                                              | xlsx&…` | question.import / question.export |
| submissions   | `GET /submissions?status=`, `POST /submissions/:id/claim`, `PATCH /submissions/:id`, `POST /submissions/:id/{approve,reject,request-revision,note}`                                                                                 | submission.review / submission.approve            |
| users         | `GET /users?q=`, `GET /users/:id` (profile, games, contributions), `POST /users/:id/{restrict,suspend,unsuspend}`, `PUT /users/:id/roles`                                                                                           | user.read / user.moderate / role.manage           |
| game config   | `GET/PUT /settings/:key`, `POST /challenges`, `POST /tournaments`, `POST /announcements`                                                                                                                                            | settings.manage / event.manage                    |
| analytics     | `GET /stats/overview`, `GET /stats/questions/:id`, `GET /stats/contributors`                                                                                                                                                        | stats.read                                        |
| audit         | `GET /audit?entity=&actor=`                                                                                                                                                                                                         | audit.read                                        |

Errors: RFC 9457 problem+json with a request id; no stack traces or paths in responses.

## 7. Rendering architecture

```
source (Markdown + LaTeX + asset refs)
  └─ packages/content: parse (remark) → whitelist AST → validate (lengths, TeX compile, asset exists) → content_hash
        ├─ packages/render/card   AST → Satori tree (MathJax SVG for math) → resvg PNG   (Telegram cards)
        ├─ packages/render/html   AST → sanitized HTML + inline MathJax SVG              (dashboard preview, web)
        ├─ packages/render/text   AST → Telegram HTML/plain text with Unicode math fallback (DM explanations)
        └─ packages/render/pdf    later: HTML → PDF in the worker (optional)
```

- Runs in a `piscina` pool in the worker role (and a small pool in the server for urgent cards); per job timeout 3 s, `resourceLimits.maxOldGenerationSizeMb` 256, input caps (body ≤ 4 000 chars, ≤ 40 math snippets, ≤ 3 images).
- Card cache key: `(version content_hash, option permutation id, variant, n/total, theme)`; Telegram `file_id` cached in `render_cache` [Built]. Each question has **at most 4 option permutations**, so caches stay effective even in solo modes.
- Dashboard preview calls `POST /render/preview` so authors see the exact Telegram card plus the HTML rendering.

## 8. Moderation architecture

Submission state machine lives in `packages/core/submission.ts` (pure, tested like the game engine): allowed transitions × required permission × side effects (notify contributor, create question, award XP, write audit). The server executes effects in a transaction; notifications go to the `notifications` queue (worker sends them within Telegram limits). See COMMUNITY-CONTRIBUTIONS.md.

## 9. Authentication architecture

1. Staff member sends `/admin` to the bot in DM → server checks `staff_roles` → creates a single-use 256-bit token (hash stored, 5 min) → bot replies with `https://<admin-host>/login#token`.
2. Dashboard posts the token to `/api/v1/auth/telegram-link` → session row + cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, `__Host-` prefix) + CSRF token.
3. Every request: session lookup → roles → permission check in a Fastify `preHandler` per route. Role changes revoke sessions.
4. Logout and "log out everywhere"; sessions listed in the dashboard. Login events go to `audit_log`.
   Players never log in to the web; a future Mini App authenticates with Telegram `initData` (HMAC) instead.

## 10. Deployment architecture

Scenario A/B: one VPS running Docker Compose: `caddy`, `server`, `worker`, `postgres`, `redis`, (+ `uptime-kuma`/`netdata` optional). Object storage and backups off-server. Scenario C/D: move PostgreSQL to its own VPS (private network), optionally a second worker VPS for rendering. Details in INFRASTRUCTURE-REQUIREMENTS.md and DEPLOYMENT-GUIDE.md.

## 11. Data flows

- **Group game** [Built]: Telegram → webhook → handler (receive time) → runtime lock → engine → Redis snapshot + Postgres → effects → outbound queue → Telegram.
- **Submission**: bot wizard (state in Redis via conversations) → preview render (worker) → `submissions` row → moderators notified (dashboard badge + optional staff Telegram chat) → review in dashboard → approve → `questions` + `question_versions` created in one transaction → XP ledger → notification queue → contributor DM.
- **Admin edit**: dashboard → API (permission, optimistic version check) → new `question_versions` row → audit → render cache key changes automatically (content hash).
- **Import**: upload → object storage (raw file) → worker validates + renders previews → preview report → staff commits → rows inserted in one transaction → report stored.

## 12. Migration strategy

1. Additive migrations only; old columns kept until code no longer reads them (expand → migrate → contract).
2. `0002_content_v2`: add columns/tables; backfill `body_md` from `text` (current text is valid Markdown + math), statuses mapped, `public_id` generated.
3. Switch reads to new columns behind a code change; tests on a copy of production data.
4. `0003_contract` drops legacy columns one release later.
5. Each migration runs in a transaction with the advisory lock [Built]; backups taken before deploys.
