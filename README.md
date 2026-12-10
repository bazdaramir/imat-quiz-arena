# IMAT Quiz Arena

A Telegram **group quiz bot** for IMAT candidates. Someone sends `/quiz` in a group, players press **Ready**, and the bot asks IMAT questions (Biology, Chemistry, Physics, Maths, Logic…) as rendered cards with formulas. Faster correct answers score more points (500–1000). The final ranking is posted in the group.

Fully server-authoritative: the server alone measures time and computes scores, the correct answer never leaves the server before a question closes, and every button is HMAC-signed.

> Stage 1 of 5 is built: foundation, game engine and the classic in-chat MVP. See [docs/REQUIREMENTS-TRACE.md](docs/REQUIREMENTS-TRACE.md).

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

| Where | Command                                                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Group | `/quiz [5\|10\|15\|20] [topic]` (e.g. `/quiz 10 bio`, `/quiz genetics`), `/cancel`, `/settings` (admins), `/me`, `/help`, `/privacy` |
| DM    | `/start`, `/me`, `/help`, `/privacy`; admins: `/import` (CSV/JSON), `/stats`                                                         |

## Tests

```bash
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test                                    # all packages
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

## Docs

[Architecture](docs/ARCHITECTURE.md) · [Anti-cheat](docs/ANTI-CHEAT.md) · [Assumptions](docs/ASSUMPTIONS.md) · [Open questions](docs/OPEN_QUESTIONS.md) · [Requirements trace](docs/REQUIREMENTS-TRACE.md) · [Smoke test](docs/SMOKE-TEST.md)

## Status

**Built (Stage 1):** monorepo, CI, Docker; full schema with migrations and seed; pure engine with scoring, tie-break, XP and selection; MathJax/Satori/resvg cards with `file_id` caching; grammY bot with lobby, question flow, signed callbacks, private toasts, reveal, results, Play again; central rate-limited outbound queue; crash recovery; CSV/JSON import; `/stats`; health and metrics.

**Next:** Stage 2 (OpenSkill ranked tiers, seasons, `/top`, profile cards, weekly digest) → Stage 3 (submissions, moderation, reports, Mini App admin) → Stage 4 (Mini App game mode) → Stage 5 (anomaly detection, prizes, load test, production hardening).
