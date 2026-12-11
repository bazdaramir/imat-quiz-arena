# Game modes and scoring

Date: 2026-12-11. Only the **Group Game** is built [Built]. All other modes are [Planned].

## 1. Constraints that shape the modes

- **Telegram sending limits** (core.telegram.org/bots/faq, read 2026-12-11): ~1 message/s per chat, 20 messages/min per group, ~30 messages/s across all chats unless paid broadcasts are enabled (requires ≥ 100 000 MAU and Stars). Group games share one message per question among all players (cheap). DM modes cost messages **per player**, so they hit the global 30/s limit long before the server is busy. DM modes therefore **edit one message per player** where possible and pace questions; very large simultaneous DM events belong in a future Mini App.
- **Render cache**: each question uses at most 4 option permutations so cards are reused across players.
- **Fairness**: server time only [Built]; the correct answer is never sent before the player has answered or the question closed [Built].

## 2. Modes

| Mode                   | Where                   | Players  | Flow                                                                                                                                                                                      | Reuses                      | Complexity                    |
| ---------------------- | ----------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------- |
| **Group Game** [Built] | group chat              | 2–50     | lobby → N questions → shared reveal → results card                                                                                                                                        | —                           | done                          |
| **Solo Practice**      | DM                      | 1        | pick subject/topic/difficulty (or "smart mix") → question card → answer → immediate correct answer + explanation (text + reveal card) → Next / Stop; no timer by default (optional 60 s)  | content, cards, analytics   | Low                           |
| **Topic Challenge**    | group or DM             | 1–50     | Group Game / Practice with a fixed topic and difficulty band; `/quiz 10 genetics` already supports topics [Built] → add a picker UI and per-topic leaderboard                             | group engine                | Low                           |
| **Daily Challenge**    | DM (+ group share card) | everyone | same 5 questions for everyone each day (generated at 00:00 Europe/Rome, configurable), one attempt, timed per question, daily leaderboard, streak of days played                          | practice engine + scheduler | Low–Medium                    |
| **Private Room**       | group or DM             | 2–20     | host creates room → invite deep link `t.me/<bot>?start=room_<code>` → players Ready → game in the host's group, or in each player's DM in sync (DM version costs ~2 msgs/player/question) | group engine                | Medium                        |
| **Speed Round**        | group or DM             | 1–50     | 10 questions × 8–10 s, no reveal pause between questions, results at the end; strong speed weighting                                                                                      | group engine (settings)     | Low                           |
| **Survival**           | DM (group later)        | 1        | questions until N mistakes (default 3); difficulty ramps up; score = questions survived; personal best + weekly board                                                                     | practice engine             | Low–Medium                    |
| **Tournament**         | groups + DM             | 10–500   | scheduled; registration window and capacity; rounds played as timed DM sessions or in registered groups; aggregate leaderboard; rewards (XP/badges)                                       | daily + room engines        | High                          |
| **Quick Match**        | DM                      | 2–8      | matchmaking pool: join queue → matched with others online → synchronized DM game                                                                                                          | room engine + matchmaker    | High (needs active user base) |

## 3. Recommended implementation order

1. **Solo Practice** — highest learning value, simplest, no coordination, shows explanations (the core of "practice and learn"). Also exercises the new content pipeline.
2. **Topic Challenge** — near-free on top of the existing group game; adds a topic picker and per-topic boards.
3. **Daily Challenge** — strong retention loop (daily streaks), low complexity, cheap in messages (spread across the day).
4. **Private Room** — "play with friends" outside an existing group; moderate work.
5. **Speed Round** and **Survival** — mostly configuration of existing engines; fun variety.
6. **Tournament** — after leaderboards, notifications and moderation are stable.
7. **Quick Match** — only once there are enough concurrent users that matching works within ~30 s.

## 4. Scoring

All rules live in `settings` and are editable by Admins; every change is audited.

| Component                    | Rule (default)                                                                                    | Status    |
| ---------------------------- | ------------------------------------------------------------------------------------------------- | --------- |
| Correct answer (timed modes) | `round(P × (1 − (t/T)/2))`, P = 1000 → 500–1000                                                   | [Built]   |
| Reading grace                | full points for t ≤ G, curve rescaled over T − G                                                  | [Built]   |
| Accuracy mode                | fixed P per correct answer; speed only breaks ties                                                | [Built]   |
| Streak bonus                 | +50 from the 3rd consecutive correct, cap +200 per answer                                         | [Built]   |
| Difficulty multiplier        | × (0.8, 0.9, 1.0, 1.15, 1.3) for difficulty 1–5                                                   | [Planned] |
| Mode multiplier              | Practice 0 points (XP only), Speed × 1.0 with T = 8–10 s, Survival: 1 point per survived question | [Planned] |
| Wrong / no answer            | 0                                                                                                 | [Built]   |
| Tie-break                    | points → correct → total correct time → earlier first answer                                      | [Built]   |

## 5. XP (progression) and anti-farming

XP is separate from game points and is paid **only through the XP ledger** (`xp_transactions`, unique per user + reason + source), so a retried request, a duplicate button press or a replayed game can never pay twice. Duplicate answers are already impossible (`answers` primary key) [Built].

| Source                  | Default XP                                                             | Anti-farming rule                                                                                     |
| ----------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Group/room game         | `floor(points/100) + 5`, podium +20/+10/+5 [Built]                     | games with < 2 players or < 5 questions give participation XP only; per-day cap on game XP (e.g. 600) |
| Practice                | +2 per correct, +0 per wrong, first attempt of a question per day only | repeated questions within 7 days give 0; daily cap 200                                                |
| Daily challenge         | +5 per correct, +20 for completing, streak bonus +5 × streak (cap 50)  | one attempt per day                                                                                   |
| Survival / Speed        | scaled from score, daily cap                                           |                                                                                                       |
| Contributions           | see COMMUNITY-CONTRIBUTIONS.md §7                                      | approved only                                                                                         |
| Achievements / missions | fixed per definition                                                   | unique per user/achievement/period                                                                    |

Levels use the existing curve (`round(100 × n^1.5)` cumulative) [Built]. Leaderboards rank by XP gained in the period (weekly/season) and, per group, by points in that group's games.

## 6. Achievements and missions (examples)

Achievements: First Win, 10-answer streak, 7-day daily streak, Subject Master (≥ 80 % over 100 answers in a subject), Speedster (10 correct under 3 s), First Question approved, etc. Missions: daily ("answer 10 chemistry questions"), weekly ("win 3 group games", "complete 5 daily challenges"). Definitions are data (`rule JSONB`) evaluated by the worker from events, not hard-coded per achievement.
