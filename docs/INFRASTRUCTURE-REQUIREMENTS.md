# Infrastructure requirements

Date: 2026-12-11. These are **engineering estimates** for an educational quiz bot, not measurements. Validate with the Stage 9 load test (fake Telegram transport) before scaling decisions.

## 1. Where the load comes from

| Workload                     | Characteristics                                                                                                                       | Cost driver                                         |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Telegram webhook updates     | small JSON (~1–3 KB); answers arrive in bursts right after a question opens                                                           | CPU (cheap), Postgres writes                        |
| Answer processing            | per answer: 1 insert in `answers`, 1 in `game_events`, live-state update in Redis                                                     | Postgres IOPS (small)                               |
| Outbound Telegram calls      | groups: ~2 calls per question for the whole group; DM modes: ~1–2 calls per player per question                                       | **Telegram limits** (~30 msg/s global), not our CPU |
| Card rendering               | 60–250 ms CPU per card (measured on a laptop, Stage 1); cached by content + permutation; Telegram `file_id` reused after first upload | CPU bursts — isolated in a worker pool              |
| Question retrieval/selection | indexed queries on a few thousand rows                                                                                                | negligible                                          |
| Leaderboards                 | Redis sorted sets; periodic snapshots to Postgres                                                                                     | negligible                                          |
| Admin dashboard              | a handful of staff                                                                                                                    | negligible                                          |
| Background jobs              | notifications, daily challenge generation, achievements, backups                                                                      | small                                               |
| Optional Mini App/web        | static assets + JSON API; could dominate HTTP traffic if solo play moves there                                                        | modest                                              |

**Key insight**: for DM-based modes the binding constraint is Telegram's ~30 messages/second global cap (core.telegram.org/bots/faq, read 2026-12-11). 1 000 concurrent DM players answering every ~15 s need ~70–130 messages/s — impossible within the free limit. Group games (one message per question for everyone) scale fine. Plan: edits instead of new messages, pacing, and a Mini App for large simultaneous solo events.

## 2. Assumptions per scenario

|                                           | A Small  | B Medium    | C Large     | D High                |
| ----------------------------------------- | -------- | ----------- | ----------- | --------------------- |
| Registered / concurrent users             | 100 / 20 | 1 000 / 100 | 5 000 / 500 | 10 000 / 1 000        |
| Simultaneous group games (avg 10 players) | 2        | 10          | 50          | 100                   |
| Peak answer rate                          | ~5/s     | ~20/s       | ~100/s      | ~200/s (bursts 500/s) |
| Answers per day                           | ~2 000   | ~20 000     | ~100 000    | ~200 000              |
| Question bank                             | 1 000    | 3 000       | 6 000       | 10 000                |
| New card renders                          | < 1/s    | ~1/s        | ~3/s        | ~6/s (bursts 20/s)    |

## 3. Sizing

| Resource                                                     | A                             | B        | C                 | D                                               |
| ------------------------------------------------------------ | ----------------------------- | -------- | ----------------- | ----------------------------------------------- |
| Servers                                                      | 1                             | 1        | 1 (2 recommended) | 2 (app + DB), optional 3rd for rendering        |
| vCPU (total)                                                 | 2                             | 4        | 8                 | 8 app + 4 DB                                    |
| RAM                                                          | 4 GB                          | 8 GB     | 16 GB             | 16 GB app + 8 GB DB                             |
| NVMe                                                         | 40 GB                         | 80 GB    | 160 GB            | 160 GB app + 80–160 GB DB                       |
| PostgreSQL                                                   | 1 GB shared_buffers, 50 conns | 2 GB, 50 | 4 GB, 100         | dedicated box: 2–3 GB shared_buffers, PgBouncer |
| Redis                                                        | 64 MB                         | 128 MB   | 256 MB            | 512 MB, AOF everysec                            |
| Outbound traffic / month                                     | < 30 GB                       | ~100 GB  | ~400 GB           | ~0.8–1 TB                                       |
| DB growth / year (with 180-day `game_events` retention)      | ~0.5 GB                       | ~4 GB    | ~18 GB            | ~35 GB                                          |
| Images (questions + submissions)                             | < 200 MB                      | < 500 MB | ~1 GB             | ~2 GB                                           |
| Backup storage (compressed, 14 daily + 8 weekly + 6 monthly) | < 5 GB                        | ~20 GB   | ~100 GB           | ~200 GB                                         |

Rationale: Node handles thousands of small requests per second on one core; Postgres on NVMe handles thousands of small writes per second; the 2× headroom covers render bursts and Postgres caching. Traffic is tiny compared with typical 20 TB/month allowances.

## 4. Can everything run on one VPS?

**Yes for A, B and C.** One VPS runs Caddy, server, worker, PostgreSQL and Redis in Docker Compose with container memory limits (the Stage 1 prod Compose already does this [Built]). Object storage and backups live elsewhere so losing the VPS loses no assets or backups.

Separate when any of these is true (expected around scenario C→D):

- Postgres CPU > 50 % sustained or its working set no longer fits in RAM → own VPS on the provider's private network;
- render queue p95 wait > 1 s → second worker VPS (same image, `ROLE=worker`);
- you need maintenance without downtime → standby DB replica in a second location.

Redis stays on the app server in every scenario (small, holds only live state, queues and caches; Postgres is the source of truth).

## 5. Rendering isolation

Rendering runs in the worker role through a bounded thread pool (2 threads on A/B, 4 on C/D) with 3 s timeout and 256 MB heap per thread. The server keeps one small pool for urgent cards. Container CPU limits (e.g. worker `cpus: 2`) guarantee the bot keeps answering even under render bursts.

## 6. File storage

| Asset                               | Where                                                                                                                          | Why                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| Question images/diagrams (approved) | Object storage, private bucket, served via signed URLs to the dashboard; uploaded to Telegram once and referenced by `file_id` | durable, off-server      |
| User-submitted images               | same bucket, `pending/` prefix until approved; deleted 30 days after rejection                                                 | isolation                |
| Generated question/result cards     | **not persisted** (re-renderable); Telegram `file_id` cache in Postgres [Built]; optional 1–2 GB local LRU disk cache          | renders are derived data |
| Import files and reports            | object storage, 90-day lifecycle                                                                                               | audit                    |
| PDF reports (optional)              | object storage, 30-day lifecycle                                                                                               |                          |
| Backups                             | a **different** storage service from the assets (see §7)                                                                       | off-site                 |

Choice: **Cloudflare R2** for assets — 10 GB-month free, then $0.015/GB-month (rising to $0.0185 for new pay-as-you-go subscriptions from 2027-01-01), **free egress** (developers.cloudflare.com/r2/pricing, read 2026-12-11). All scenarios stay within ~2 GB, i.e. inside the free tier today (do not assume it stays free). Alternative on the same provider as the VPS: Hetzner Object Storage €6.49/month for 1 TB + 1 TB egress. Local disk only for development.

Upload handling: size/type checks by magic bytes, re-encode, random object keys (never user file names), private bucket, signed URLs with short expiry, per-user upload rate limits.

## 7. Database, Redis and backups

- **PostgreSQL 16** in Docker with a named volume on NVMe; `shared_buffers` ≈ 25 % RAM, `effective_cache_size` ≈ 60 %, `max_connections` 100, `wal_compression=on`, `log_min_duration_statement=500ms`; `pg_stat_statements` enabled. Connection pool in the app (`pg.Pool`, 10–20); add PgBouncer only when Postgres moves to its own server.
- **Redis 7**: AOF `everysec` [Built: appendonly yes], `maxmemory` with `noeviction` for queues [Built], separate logical DB for caches if needed.
- **Backups**:
  - Daily logical dump (`pg_dump -Fc`) [Built: gzip SQL in Compose — switch to custom format], encrypted with a public key (`age`), uploaded **off-site** (Hetzner Storage Box BX11, 1 TB, €3.20/month excl. VAT, or Backblaze B2 $6.95/TB-month with 10 GB free).
  - Retention: 14 daily, 8 weekly, 6 monthly.
  - From scenario C: continuous WAL archiving with **WAL-G or pgBackRest** to the same target → point-in-time recovery (RPO minutes instead of 24 h).
  - Provider server backups (Hetzner: +20 % of server price, 7 slots) as an extra whole-machine safety net — optional.
  - Redis is not backed up beyond AOF (state is reconstructible; live games older than 2 min are aborted anyway [Built]).
- **Restore drill**: monthly, restore the latest dump into a throwaway container and run the integration test suite + row-count checks (script in DEPLOYMENT-GUIDE.md).
- **Upgrades**: minor versions by image bump; major Postgres versions via dump/restore into a new container during a short maintenance window (or `pg_upgrade` with a fresh volume), after a backup.

Managed databases are **not** recommended for A–C: they cost more than the whole VPS and the workload is small. Reconsider at D only if nobody on the team wants to operate Postgres.

## 8. Network, DNS, TLS

- One public hostname is enough at the start, e.g. `quiz.<domain>`: `/telegram/webhook` (bot), `/api/*` (API), `/` (admin SPA). Add `app.<domain>` only when a Mini App exists.
- Caddy terminates TLS with automatic Let's Encrypt certificates [Built].
- Cloudflare DNS (free) recommended; proxy (orange cloud) optional — if proxied, allow Telegram's webhook source ranges through any WAF rule and keep TLS mode "Full (strict)".
- Firewall: allow 80/443 (and 22 from your IPs only).

## 9. Location and latency

Users are IMAT candidates — in Iran (Telegram accessed via VPN, often exiting in Germany/Netherlands/Finland) and in Italy/EU. Players talk to Telegram, not to our server; our server talks to Telegram's Bot API (European data centres). A server in **Germany (Nuremberg/Falkenstein) or Finland (Helsinki)** gives low latency to Telegram and to Italy, and is outside Iran (required: Iranian servers cannot reach api.telegram.org). The developer's own location is irrelevant for this choice.

## 10. Monitoring and alerting

| What                             | How (A/B)                                                                                          | Later (C/D)                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Uptime of `/healthz` and webhook | external pinger (any free uptime service, or Uptime Kuma on a separate tiny host) → Telegram alert | same                                  |
| CPU/RAM/disk, containers         | Netdata or node-exporter + cAdvisor; provider console graphs                                       | Prometheus + Grafana with alert rules |
| PostgreSQL                       | `pg_stat_statements`, postgres-exporter, disk growth                                               | + replication lag                     |
| Redis                            | redis-exporter (memory, AOF)                                                                       |                                       |
| App                              | `/metrics` [Built]: games, answers, 429s, render time, queue waits                                 | + job queue depths, error rates       |
| Errors                           | pino error logs; GlitchTip (self-hosted) or Sentry free tier                                       |                                       |
| Backups                          | job writes a heartbeat; alert if no successful backup in 26 h                                      |                                       |

Alerts go to a private staff Telegram chat through the bot (no email service needed).
