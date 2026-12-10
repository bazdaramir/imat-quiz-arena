# Architecture

```
Telegram ──webhook──▶ Caddy (TLS) ──▶ Fastify ──▶ grammY handlers ──▶ GameRuntime ──▶ @imat/core (pure engine)
                                                       │                  │
                                                       │                  ├─ Redis: live snapshot per game
                                                       │                  ├─ Postgres: game_events, answers, results
                                                       │                  └─ OutboundQueue ─▶ Telegram Bot API
                                                       └─ CardService ─▶ @imat/render (MathJax → Satori → resvg PNG)
```

## Packages

| Package           | Responsibility                                                                                                                 | I/O                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------- |
| `packages/core`   | Game state machine, scoring (R9), tie-break (R10), XP/levels (R11), question selection (Q4), seeded RNG                        | none (pure)         |
| `packages/render` | Question/reveal cards (Satori layout, MathJax SVG for TeX + mhchem), results card (SVG template), PNG via resvg, fonts bundled | CPU only            |
| `packages/shared` | i18n dictionary, settings schemas/defaults, import schema                                                                      | none                |
| `apps/bot`        | grammY bot, Fastify webhook/health/metrics, runtime, repositories (Postgres/Drizzle + in-memory), Redis snapshots, import      | DB, Redis, Telegram |

## Engine / adapter split

`reduce(state, event) → { state, effects }` never reads a clock or performs I/O. Events carry server timestamps.

States: `LOBBY → STARTING → QUESTION_OPEN ⇄ QUESTION_CLOSED → FINISHED`, any non-terminal → `CANCELLED | ABORTED`.
Events: `PlayerReady, PlayerUnready, StartPressed, LobbyTimeout, QuestionsPrepared, NextQuestion, QuestionOpened(openedAt), AnswerReceived(receivedAt), QuestionTimeout, AllAnswered, Cancel, Abort, Resume`.
(“All answered” is detected inside the reducer when the last player answers; the explicit `AllAnswered` event is accepted too.)
Effects: `LobbyChanged, LobbyClosed, PrepareQuestions, SendQuestion, QuestionOpened, ScheduleTimer, CancelTimer, AnswerAccepted, Rejected, DiscardAnswers, RevealQuestion, GameFinished, GameCancelled, GameAborted, …`.

`GameRuntime.dispatch` per game, serialised by a promise lock:

1. `reduce` → if nothing changed, return (rejections still produce a `Rejected` effect for the toast).
2. **Persist first**: Redis snapshot (`state + meta`), then append to `game_events`.
3. DB effects inside the lock (e.g. `INSERT INTO answers` — so the answer is stored _before_ the toast), timers.
4. Telegram effects are appended to the game's **effect chain** (sequential, outside the lock) so a slow Telegram call never delays answer processing.

The Mini App (Stage 4) will feed the same events into the same runtime over WebSocket.

## Timing

- `opened_at` = the moment the `sendPhoto` call **returns**; queue waiting before that never eats into answer time.
- `receivedAt` = captured by the first middleware, before any DB work.
- `latency = receivedAt − opened_at`; answers after `opened_at + T` are rejected even if the close timer has not fired yet.
- Timers: lobby timeout, question close, next question (reveal pause / start countdown). Deadlines are part of the snapshot and re-armed on restart.

## Message budget (classic mode)

Lobby: 1 send + coalesced edits (≤ 1 per 4 s, only when the list changed) + 1 final edit. Per question: 1 `sendPhoto` + 1 `editMessageMedia` (reveal card + caption with correct letter, correct count, fastest player, top 5; the edit also removes the buttons). Results: 1 photo (+ 1 text if the caption exceeds 1 000 chars). A 10-question game ≈ 25–30 calls.

`OutboundQueue`: FIFO per chat; groups use a token bucket (burst 2, +1 per 3 s) **and** a hard sliding-window cap of 20 calls / 60 s; private chats 1/s; global 25/s. 429s are retried by `@grammyjs/auto-retry` (respects `retry_after`) and counted in `imat_telegram_429_total`. The integration test asserts ≤ 20 sends+edits in any 60 s window.

## Rendering

Question card: Satori lays out header (topic chip, `Qn/total`), rich text (words + inline/display TeX as MathJax SVG images aligned on a shared baseline), optional image, options A–G, explanation (reveal), author credit; resvg converts to PNG (1080 px wide). ~70–200 ms per card on a laptop. Cards are pre-rendered in the lobby/countdown; after the first upload the Telegram `file_id` is stored in `render_cache` and reused.

## Recovery (R8)

On boot: for each snapshot in Redis — terminal → delete; older than 2 min → `Abort` (status `ABORTED`, apology message, no rating change); otherwise `Resume`:

- lobby → re-arm timeout (≥ 15 s grace), refresh lobby message;
- open question → notice + re-send the same question with a fresh timer, discard only that question's answers;
- closed question → re-emit reveal (idempotent) and schedule the next question;
- pending send → re-send.

## Data

Schema: `apps/bot/migrations/0001_init.sql` (all tables from the spec, incl. later-stage ones). Key constraints: `answers PRIMARY KEY (game_id, q_index, user_id)` (first answer wins), `topics.path LTREE` with GiST index, trigram GIN index on normalized question text, question versions with JSONB options (3–7).

## Observability

pino JSON logs; `GET /healthz` (DB + Redis); `GET /metrics` (games started/finished/cancelled/aborted, answers, answer latency, render time, 429s, queue waits, rejected callbacks, active games); daily `pg_dump` in the prod Compose file.

## Later

- Stage 2: `RankModel` (SkillPercentile with OpenSkill, XpLadder), seasons, `/top`, `/me` cards, digest.
- Weekly Duolingo-style leagues are not in scope; they would be a third `RankModel`/league service on top of `game_players`.
