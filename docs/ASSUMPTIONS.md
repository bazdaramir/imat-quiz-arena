# Assumptions log

Append-only, dated. Each entry: decision → why. Revisit with the client via `OPEN_QUESTIONS.md`.

## 2026-12-11 — Stage 1

1. **ORM: Drizzle** (not Prisma). Lighter runtime, SQL-first, no engine binary, and plays well with hand-written SQL for `ltree`, `pg_trgm` and enums. DDL lives in `apps/bot/migrations/*.sql` (applied by a tiny migrator, tracked in `schema_migrations`); `src/db/schema.ts` mirrors the tables used from code.
2. **Timers: in-process timers + deadlines persisted in the Redis snapshot**, instead of BullMQ delayed jobs. With one authoritative bot process (§3) BullMQ adds a moving part without extra safety: every deadline (`lobbyDeadline`, question `deadline`) is part of the persisted game state and is re-armed on restart (`Resume` event). Revisit if we ever run more than one game runner.
3. **Production runs TypeScript via `tsx`** (no separate build step). Simpler for a 3-person team; startup cost is ~1 s. Can switch to a bundled build later without code changes.
4. **Card number is baked into the image** (`Q3/10`), so the render-cache key is `(question_version, option_order, variant, number/total, theme)`. Cards are pre-rendered for the lobby's provisional selection and re-checked at start; questions swapped at start are rendered during the 5 s countdown.
5. **Question selection happens twice**: provisionally at lobby creation (excluding the starter's last 50 games, so cards can be pre-rendered) and finally at start (excluding questions any ready player saw recently, replacing only conflicting ones).
6. **Reading grace** (R9): within the first G seconds points are full; after G the curve is rescaled over the remaining `T − G` seconds so it stays continuous (500–1000).
7. **Streak bonus default OFF** (group setting); when on: +50 for the 3rd consecutive correct answer, +100 for the 4th…, capped at +200 per answer.
8. **Levels**: everyone starts at level 1; level n+1 is reached at cumulative XP ≥ `round(100 × n^1.5)` (100, 283, 520, …).
9. **XP is applied already in Stage 1** at game end (R11 needs no rating), so results can show XP and level. Ranked tiers/rating changes arrive in Stage 2; Stage 1 games are stored with `rated = false`.
10. **Recovery of an open question** (R8): the question is _re-opened_ with a notice and a fresh timer; answers already given to that question are discarded (same fair window for everyone), answers to earlier questions stay. Buttons on the old message still work for the re-opened question (same callback data; timing is measured from the new `opened_at`).
11. **Callback data** also covers lobby buttons (`r` ready, `l` leave, `s` start, `c` cancel, `p` play again), each HMAC-signed like answers. MAC = first 8 bytes of HMAC-SHA256, base64url (64-bit tag).
12. **Answers before `opened_at`** (a tap in the few ms between Telegram delivering the photo and our send call returning) are rejected with "the question isn't open yet" rather than accepted with 0 latency.
13. **Persian names**: the results card is a plain SVG template so resvg does real text shaping/bidi with the bundled Vazirmatn font; emoji are stripped from names on cards (no emoji font bundled). Question cards use Satori (English content).
14. **Card theme**: superseded by #23 below.
15. **Late join** starts with 0 points for missed questions; a late joiner can answer the question that is open when they join and counts towards "everyone answered" from that moment.
16. **Group admin check** uses `getChatMember`, cached 5 minutes per (chat, user).
17. **Lobby edits** are throttled to ≤ 1 per 4 s and coalesced; all outgoing calls share the per-chat queue (burst 2, ≥ 3 s refill, hard cap 20 per rolling 60 s for groups; 1/s for private chats; 25/s global).
18. **Default topic** for `/quiz` without a topic is **Mixed** (all approved questions). Topic queries match aliases (`bio`, `chem`, `phys`, `math`, `logic`, `gk`), slugs and name prefixes at any depth.
19. **Import** treats rows whose normalized text is > 0.8 trigram-similar to an existing APPROVED/PENDING question as duplicates and skips them (report lists them). LaTeX is compiled during import; rows with TeX errors are rejected.
20. **Images** in imports: `https://` URLs or `data:image/png|jpeg;base64,…`, ≤ 2 MB, stored under `MEDIA_DIR` (Docker volume) and referenced from `media`.
21. **Weekly digest, /top, /me cards** are Stage 2; `/me` returns a text summary in Stage 1 and the "My stats" button deep-links to it.
22. Weekly Duolingo-style leagues are out of scope (R14 note) — see `ARCHITECTURE.md` › Later.

## 2026-12-11 — Card theme

23. **Cards follow the Exam Abad website design** (https://imat-platform.vercel.app, dark-theme tokens): warm near-black frame (`#0D0B07`), gold accents (`#E9B949` and the site's gold gradient), cream text (`#F5EDD8`), Inter. Question cards use a cream "exam paper" (`#F7F3EA`, ink `#14201B`, subject in green `#0E7C5A`, round letter badges, dark question-number pill) like the site's exam room. The wordmark stays "IMAT Quiz Arena" until the bot name is decided (OPEN_QUESTIONS #2); the potato mascot is not used yet.

## 2026-12-11 — Stage 2 (question bank expansion)

24. **Question status** is a `TEXT` column with a CHECK constraint (`DRAFT`/`PUBLISHED`/`ARCHIVED`) instead of a Postgres enum, because new enum values cannot be used inside the same migration transaction. Stage 1 `APPROVED` → `PUBLISHED`, `RETIRED`/`REJECTED` → `ARCHIVED`, `PENDING_REVIEW` → `DRAFT` (submission statuses move to the Stage 3 `submissions` table).
25. **Public ids**: new questions get `Q-` + 6 random Crockford-base32 characters, assets `A-` + 6; migrated rows get `Q-`/`A-` + the id in zero-padded hex (still unique, never reused).
26. **`media` was renamed to `assets`**; the legacy single image of a Stage 1 question becomes an asset link plus an explicit `![](asset:…)` reference appended to its text, so the source is self-contained.
27. **Content hash** = md5 of (text, options, correct index, explanation). A new version is written only when it changes; metadata edits (title, tags, topic, difficulty, status) update the question without a new version and are audit-logged.
28. **Single newlines are line breaks** (as users expect from Telegram), unlike plain Markdown.
29. **Option uniqueness is case-sensitive** (genetics needs `A` and `a`).
30. **Option order**: each version has at most 4 deterministic permutations; a game picks one at random, so players still see shuffled options while cards stay cacheable.
31. **Rendering runs in worker threads** (`RENDER_THREADS`, default 2) with a per-card limit (`RENDER_TIMEOUT_MS`, default 3 s) and a 256 MB heap limit; a stuck worker is killed and replaced. Workers load TypeScript through `tsx` (same as the main process).
32. **Persian/Arabic text on cards** is shaped with HarfBuzz (WASM, `harfbuzzjs`) using the bundled Vazirmatn font and embedded as glyph paths; paragraph direction comes from the first strong character, and opposite-direction runs keep their own order. Unicode bidi is approximated (not the full UBA).
33. **Assets are stored on local disk** (`MEDIA_DIR`) through an `AssetStore` interface. The S3/R2 implementation will be added when the bucket exists (needs credentials to test); no code outside `assets/store.ts` depends on the backend.
34. **Admin image imports are not re-encoded** (only type/size checks). Re-encoding (metadata stripping) is required for user uploads in Stage 3.
35. **Import previews** are stored in `question_imports` (validated writes as JSON) so the commit writes exactly what was previewed; images are stored at preview time (deduplicated by hash) — a discarded preview can leave an unused asset, which is harmless.

## 2026-12-11 — Stage 3 (community contributions + moderation)

36. **Submission wizard is a small in-house state machine**, not `@grammyjs/conversations`: progress lives on the submission row (`payload.step`) and `users.active_submission_id`, so it survives restarts and works with the fake Telegram transport. One active draft per user.
37. **Notifications use a Postgres-backed queue** (`notifications` table, `FOR UPDATE SKIP LOCKED`) drained every 2 s through the outbound queue, instead of BullMQ — enough for one process; retries with exponential backoff (max 5); 400/403 from Telegram (e.g. user blocked the bot) are not retried.
38. **Admin login** = `/admin` in the bot DM → one-time link `https://<origin>/admin/#login=<token>` (5 min, hash stored, single use; the token is in the URL fragment so it never reaches logs) → HttpOnly SameSite=Strict session cookie (12 h sliding) + CSRF token header + Origin check on mutations. Staff roles are re-read on every request, so removing a role ends access immediately.
39. **Staff roles** live in `staff_roles` (multi-role); Stage 1 `admins` rows were migrated (OWNER → SUPER_ADMIN). Bot admin commands (`/import`, `/export`, `/stats`) need SUPER_ADMIN, ADMIN or MODERATOR.
40. **Nobody can review their own submission**, including Super Admins — enforced in the pure state machine.
41. **Rejection requires a message to the contributor**; the dashboard prefixes it with a reason from a fixed list. Internal notes are stored separately and never sent.
42. **Uploaded images are re-encoded to PNG** (metadata and trailing data dropped, max 2000 px) and stay `PENDING` until approval.
43. **Approval publishes immediately** (status PUBLISHED, tag `community`, author credit, link to the submission) and pays +50 XP through the idempotent XP ledger.
44. **Minimum activity before submitting** is not enforced yet (Solo Practice does not exist); daily/open limits and the rejection cooldown are. Draft expiry (30 days) is a setting but no clean-up job runs yet.
45. **Wizard buttons are exempt from the game-button rate limit**; instead preview rendering is throttled to once per 3 s per user.
46. **The dashboard is a static React build served by the bot** at `/admin` (Caddy proxies `/admin*` and `/api/*`), so no extra server or domain is needed.

## 2026-12-12 — Vercel test deployment, solo modes, question bank UI

47. **Serverless mode** (`distributed` runtime option): a Redis lock per chat, the game is loaded from its snapshot for each update/timer and dropped afterwards; timers are QStash calls to `/api/tick` (signature verified). Overdue timers are applied on the next interaction; games idle for 15 minutes are aborted. The long-running server mode is unchanged.
48. **Vercel build** uses the Build Output API (`scripts/build-vercel.mjs`): our TypeScript is bundled with esbuild, third-party packages are installed beside it with npm. Production builds also run migrations, seed, import the sample bank if empty and set the webhook. Images are stored in Postgres (`asset_blobs`).
49. **Secrets**: `WEBHOOK_SECRET` and `CALLBACK_HMAC_SECRET` default to values derived from the bot token (serverless only).
50. **Practice**: private chat, no timer, +2 XP only on the first attempt of a question per day if correct. **Daily challenge**: 5 questions fixed per Europe/Rome day, one attempt, speed scoring over 30 s, XP 5 per correct + 20 for finishing. Neither writes `answers` rows (Stage 7 analytics will need that).
51. **Leaderboards** are text for now: group points (week / all time) and global XP. `/top` tiers, seasons and ranked rating are not built.

## 2026-12-13 — Ranked play, extra modes, administration

52. **Rating** uses OpenSkill per calendar month ("season"). A game is rated with at least 3 players and 5 questions; 5 placement games before a tier is shown; tiers are percentiles of placed players and Master also needs 30 rated games. A new season starts from a softened copy of the previous rating.
53. **Missions** (answer 10, play a group game, finish the daily) reset at 00:00 UTC and are counted in Redis; rewards go through the idempotent XP ledger.
54. **Question reports:** one open report per player and question; 3 open reports move the question to Draft until a moderator decides.
55. **Fast-answer flag:** median correct-answer time under 1 s over at least 20 answers. It only marks the player for review; nothing is blocked automatically.
56. **Scheduled work** (weekly digest on Sunday, 30-day draft expiry, flags) runs hourly in the long-running server and once a day through `/api/cron` on Vercel. Set `CRON_SECRET` so only Vercel can call it.
57. **Data deletion** removes name, username and language, closes dashboard sessions and archives unfinished drafts. Game results and approved questions stay, shown as "Deleted user"; the Telegram numeric id is kept so bans still apply.
58. **Speed round** is a normal group game with 10 s per question, 3 s reveal and 10 questions.
