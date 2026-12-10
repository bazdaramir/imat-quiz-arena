# Manual smoke test (acceptance 5)

Goal: a private test group with **3 real accounts** plays a **5-question** game end-to-end.

## Setup

1. Create the bot (see `SETUP-BOTFATHER.md`), fill `.env` (`BOT_TOKEN`, `BOT_USERNAME`, `CALLBACK_HMAC_SECRET`, `OWNER_TG_ID`). Leave `WEBHOOK_URL` empty for polling.
2. `docker compose up -d postgres redis` → `pnpm install` → `pnpm dev`.
   (Migrations and seed run automatically on start.)
3. In a DM with the bot (owner account) send `samples/questions.sample.csv` with caption `/import` → expect “Imported: 25”.
4. Create a private group with accounts A, B, C and add the bot.

## Script

| Step | Action                                                         | Expected                                                                                                                                                           |
| ---- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | A: `/quiz 5`                                                   | Lobby message: settings line, A listed as ready, auto-start time, buttons Ready/Leave/Start/Cancel                                                                 |
| 2    | B and C press **Ready**                                        | Private toast “You're in! ✅”; list updates within ~4 s                                                                                                            |
| 3    | B presses **Start**                                            | Toast “Only the game starter or a group admin can do that.”                                                                                                        |
| 4    | A presses **Start**                                            | Lobby edited to “Game started with 3 players”; ~5 s later Q1 card (photo) with A–E buttons, caption `Q1/5 · Mixed · ⏱ 20s`                                         |
| 5    | Everyone answers                                               | Each gets a private toast “Locked: X · n.n s”; nothing about correctness. Second tap → “You already answered…”                                                     |
| 6    | —                                                              | When all 3 answered: the same message turns into the reveal card (green correct option + explanation) with caption: correct letter, n/3 correct, fastest, top list |
| 7    | Q2: only A answers                                             | Question closes after 20 s                                                                                                                                         |
| 8    | Finish Q3–Q5                                                   | Results photo in the group: podium + table; caption lists points, correct, XP and level; buttons Play again / My stats                                             |
| 9    | Press **My stats**                                             | Opens the DM with level/XP/games                                                                                                                                   |
| 10   | Press **Play again**                                           | New lobby with the same settings                                                                                                                                   |
| 11   | (optional) Stop the bot during a question, restart within 60 s | “The bot reconnected. Question n is re-opened…” and the game continues                                                                                             |

Record: screenshots of lobby, a question card, a reveal card and the results card (phone), plus `/metrics` output. Attach them to the PR.
