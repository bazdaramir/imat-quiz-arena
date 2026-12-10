# Anti-cheat

## What the design guarantees

| Threat                                                | Mitigation                                                                                                                                                                                                                                  | Where                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Faking a score or time                                | Clients only send intent (`ready`, `answer option i`). Time is measured on the server (`receivedAt − opened_at`), scores computed by the pure engine.                                                                                       | `packages/core`, `GameRuntime` |
| Pausing/stopping the timer, changing the device clock | Irrelevant — no client time is used. Late answers are rejected against the server deadline.                                                                                                                                                 | `engine.ts › onAnswer`         |
| Seeing the correct answer early                       | The correct option is never in callback data, the card or any message before close. The toast says only “Locked: B · 2.4 s”.                                                                                                                | `texts.ts`, `cards.ts`         |
| Leaking the answer in chat                            | Correctness is revealed only when the question closes (one edit).                                                                                                                                                                           | R5                             |
| Forged/replayed buttons                               | Callback data `a:<game>:<q>:<opt>:<mac>` with a 64-bit HMAC-SHA256 tag (server secret). Rejected: bad MAC, unknown game, other chat, closed/not-open question, non-player, second answer. First answer wins (DB unique key + engine check). | `callback.ts`, forgery tests   |
| Answering for someone else                            | Telegram signs the user identity of callback queries (and Mini App `initData`, Stage 4).                                                                                                                                                    |                                |
| Button spamming / bots hammering                      | Per-user rate limit (8 callbacks / 3 s), metrics for rejected callbacks.                                                                                                                                                                    | `handlers.ts`                  |
| Banned users                                          | Cannot join games.                                                                                                                                                                                                                          | R/S3                           |

Every answer is stored with `received_at` and `latency_ms`, which feeds the Stage 5 anomaly detectors.

## What cannot be fully prevented (honestly)

- **Looking up answers** (Google, AI, a friend) during a question. Mitigations: short timers (20 s default), a large random bank, option order shuffled per game, speed scoring, and for big prizes a **supervised live final**.
- **Multiple accounts** (one person, several Telegram accounts). Mitigations (Stage 5): account-age requirement, collusion/farming detectors (games always with the same small set of players), manual review of prize candidates.
- **Human collusion** (players sharing answers privately). Mitigations: correctness hidden until close, speed scoring rewards being first, anomaly flags on suspiciously synchronized answers.
- **Automated answer bots** using a user account. Mitigations: latency distribution per user (median correct answer < 1 s over ≥ 20 answers → flag), accuracy ≥ 95 % with very low latency → flag.

## Prize eligibility (Stage 5, configurable)

Minimum rated games in the season (default 30), account age ≥ 7 days, no open flags, manual approval by an admin; export of candidates with their game history as evidence. Flagged users keep playing normally but are excluded from prize lists until reviewed.
