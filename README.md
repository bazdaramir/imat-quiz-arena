# IMAT Quiz Arena

A Telegram **group quiz bot** for IMAT candidates. Someone sends `/quiz` in a group, players press **Ready**, and the bot asks IMAT questions (Biology, Chemistry, Physics, Maths, Logic…) as rendered cards with formulas. Faster correct answers score more points (500–1000). The final ranking is posted in the group.

Fully server-authoritative: the server alone measures time and computes scores, the correct answer never leaves the server before a question closes, and every button is HMAC-signed.

> Built: group game, ranked seasons, solo modes, community questions with moderation, and an admin dashboard. Not yet run against real Telegram or a real Vercel project.

![IMAT Quiz Arena](docs/showcase/01-cover.png)

More product mockups (demo data, fictional players): [docs/showcase](docs/showcase).

| Question card                           | Reveal                                  | Results                              |
| --------------------------------------- | --------------------------------------- | ------------------------------------ |
| ![question](docs/screens/chemistry.png) | ![reveal](docs/screens/math-reveal.png) | ![results](docs/screens/results.png) |

## Stack

TypeScript (strict) · Node 22 · pnpm monorepo · grammY · Fastify (webhook) · PostgreSQL 16 (Drizzle, `ltree`, `pg_trgm`) · Redis 7 (live snapshots) · MathJax + Satori + resvg (cards) · Vitest · Docker Compose + Caddy.

```
apps/bot          grammY bot + Fastify + game runtime, repositories, import, migrations
packages/core     pure game engine, scoring, ranking, XP, question selection (no I/O)
packages/render   question / reveal / results card rendering
packages/shared   i18n strings, settings, import schema
docs/             architecture, anti-cheat, assumptions, open questions, setup, trace
```

## Quick start (development)

```bash
cp .env.example .env          # set BOT_TOKEN, BOT_USERNAME, CALLBACK_HMAC_SECRET, OWNER_TG_ID
docker compose up -d postgres redis
pnpm install
pnpm dev                      # migrates + seeds on start, long polling when WEBHOOK_URL is empty
```

Then DM the bot `samples/questions.sample.csv` with the caption `/import`, add the bot to a group and send `/quiz 5`.
BotFather settings: [docs/SETUP-BOTFATHER.md](docs/SETUP-BOTFATHER.md). Import format: [docs/IMPORT-FORMAT.md](docs/IMPORT-FORMAT.md).

## Commands

| Where | Command                                                                                                                                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Group | `/quiz [5\|10\|15\|20] [topic]` (e.g. `/quiz 10 bio`, `/quiz genetics`), `/speed [topic]`, `/top`, `/missions`, `/cancel`, `/settings` (admins), `/me`, `/help`, `/privacy`                                                                                                                |
| DM    | `/start` (menu), `/submit` (suggest a question), `/mysubmissions`, `/guide`, `/practice`, `/daily`, `/survival`, `/top`, `/missions`, `/me`, `/deletemydata`, `/help`, `/privacy`; staff: `/admin` (dashboard login link), `/import` (CSV/JSON/XLSX preview → import), `/export`, `/stats` |

## Tests

```bash
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test                                    # all packages
pnpm --filter @imat/bot load-test 50 10      # 50 concurrent games, in-process
pnpm --filter @imat/bot showcase             # regenerate the chat mockups (needs Edge or Chrome)
pnpm --filter @imat/core test:coverage       # engine coverage (≥ 90 % branches enforced)
```

Postgres/Redis tests run when `DATABASE_URL_TEST` / `REDIS_URL_TEST` are set (CI provides both):

```bash
docker run -d --name imat-pg -e POSTGRES_USER=imat -e POSTGRES_PASSWORD=imat -e POSTGRES_DB=imat_test -p 15432:5432 postgres:16-alpine
docker run -d --name imat-redis -p 16379:6379 redis:7-alpine
DATABASE_URL_TEST=postgres://imat:imat@127.0.0.1:15432/imat_test REDIS_URL_TEST=redis://127.0.0.1:16379 pnpm test
```

What they cover:

- **Engine** (fake clock): lobby min/max/timeout, start permissions, cancel, first answer wins, late answers, early close, tie-breaks, streaks, accuracy mode, abort, resume.
- **Integration** (recorded fake Telegram transport): 1 group × 6 players × 10 questions — message sequence, ≤ 20 sends+edits per 60 s, final ranking vs an independent computation.
- **Forgery**: wrong MAC, other game/chat, closed question, non-player, double answer → rejected, state unchanged.
- **Crash**: kill during question 4, restart within 60 s → question 4 re-opens, earlier answers intact; > 2 min → `ABORTED` with an apology.
- **Render**: golden snapshots for 5 sample questions (incl. a chemistry equation and fraction-heavy maths), reveal and results cards, render-time budget.
- **Postgres + Redis e2e**: migrations, seed, import, a full game with a crash and recovery from the Redis snapshot.

## Deploy

`docker compose -f docker-compose.prod.yml --env-file .env up -d --build` with `BOT_DOMAIN`, `WEBHOOK_URL=https://$BOT_DOMAIN`, `WEBHOOK_SECRET` and `POSTGRES_PASSWORD` set. This runs the bot, Postgres, Redis, Caddy (automatic TLS) and a daily `pg_dump` with CPU/RAM limits, as its own Compose project. The server must be **outside Iran** because `api.telegram.org` is blocked there.

**Free test deployment on Vercel** (Neon + Upstash): [docs/VERCEL-DEPLOY.fa.md](docs/VERCEL-DEPLOY.fa.md).

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Anti-cheat](docs/ANTI-CHEAT.md) · [Assumptions](docs/ASSUMPTIONS.md) · [Open questions](docs/OPEN_QUESTIONS.md) · [Requirements trace](docs/REQUIREMENTS-TRACE.md) · [Smoke test](docs/SMOKE-TEST.md)

## Status

**Built:**

- Stage 1 — engine, group game, cards, recovery, import, CI/Docker.
- Stage 2 — Markdown + LaTeX content format, tables/images/Persian on cards, render worker pool, question bank v2 (public ids, tags, versions, audit log), import preview → commit, XLSX, export.
- Stage 3 — "Suggest a question" wizard in the bot, moderation workflow, contributor notifications and XP, staff roles, admin dashboard (moderation center) at `/admin`.

- Stage 4 — dashboard: overview, question bank, reports, users and roles, announcements, audit log.
- Stage 5 — practice, daily challenge, survival, speed round.
- Stage 6 — ranked seasons, achievements, missions, weekly group digest.
- Stage 7 (part) — per-subject accuracy, question reports, fast-answer flags, data deletion, load test.

**Not built:** Mini App, Quick Match, Tournament, private rooms, S3/R2 storage, Persian interface. See [docs/DEVELOPMENT-ROADMAP.md](docs/DEVELOPMENT-ROADMAP.md).

**Try the dashboard locally** (no Telegram/DB needed): `pnpm --filter @imat/admin build && pnpm --filter @imat/bot demo:admin`, then open the printed login link.
