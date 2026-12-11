# BotFather setup

1. In Telegram open **@BotFather** → `/newbot` → name **IMAT Quiz Arena** → username e.g. `imat_quiz_arena_bot`. Copy the token into `.env` as `BOT_TOKEN` and the username as `BOT_USERNAME`.
2. **Privacy mode: keep it ENABLED** (default, `/setprivacy` → Enable). The bot only needs commands (`/quiz@bot…`) and button presses, which it receives in privacy mode. This avoids reading every group message (N4).
3. `/setjoingroups` → Enable (so people can add it to groups).
4. Commands are set automatically on start (`setMyCommands`), but you can also set them with `/setcommands`:
   ```
   quiz - Start a quiz lobby: /quiz [count] [topic]
   cancel - Cancel the running game (starter/admin)
   me - Your stats
   submit - Suggest a question
   mysubmissions - Your suggested questions
   guide - How to format formulas
   settings - Group settings (admins)
   help - How to play
   privacy - What data we store
   ```
5. `/setdescription`, `/setabouttext`, `/setuserpic` — branding (see OPEN_QUESTIONS #2).
6. **Group rights the bot needs**: send messages, send photos, (editing its own messages needs no admin right). The bot does **not** need to be a group admin. If a group restricts media, allow photos for the bot.
7. Your Telegram user id (e.g. from @userinfobot) → `OWNER_TG_ID` (gets the OWNER admin role on start; enables `/import` and `/stats` in DM).
8. Webhook: set `WEBHOOK_URL=https://<your-domain>` and a random `WEBHOOK_SECRET` (≥ 16 chars). The bot registers `https://<domain>/telegram/webhook` itself with the secret token. Leave `WEBHOOK_URL` empty in development to use long polling.
9. Later (Stage 4): `/newapp` to register the Mini App and its direct link.
