/**
 * User-facing strings. `en` is shipped; `fa` can be added later by adding a
 * dictionary with the same keys. Placeholders use {name} syntax.
 */
export const en = {
  "start.welcome":
    "👋 Welcome to <b>IMAT Quiz Arena</b>!\n\nAdd me to your study group, then send /quiz there to start a live IMAT quiz.\nThe faster you answer correctly, the more points you get.\n\nCommands: /help · /privacy",
  "start.addToGroup": "➕ Add me to a group",
  "help.text":
    "<b>IMAT Quiz Arena — how to play</b>\n\n/quiz [count] [topic] — open a lobby (e.g. <code>/quiz 10 bio</code>)\n/cancel — cancel the running game (starter or group admin)\n/settings — show this group's settings\n/privacy — what data we store\n\nPress <b>Ready</b> in the lobby to join. Answers are locked on the first tap. Correct answers give 500–1000 points depending on speed; wrong answers give 0.\n\nTopics: {topics}",
  "privacy.text":
    "🔒 <b>Privacy</b>\nWe store only your Telegram user id, username, first/last name, language code and your game data (answers, scores, XP). We never ask for or store phone numbers. Ask an admin to delete your data at any time.",
  "group.only": "This command works in groups. Add me to a group and send /quiz there.",
  "dm.only": "This command works only in a private chat with me.",
  "lobby.title": "🎮 <b>IMAT Quiz Arena — Lobby</b>",
  "lobby.settings": "📚 {topic} · ❓ {count} questions · ⏱ {seconds}s per question",
  "lobby.players": "👥 Ready ({n}/{max}):",
  "lobby.noPlayers": "<i>nobody yet — press Ready!</i>",
  "lobby.autostart": "⏳ Auto-start at {time} if at least {min} players are ready.",
  "lobby.startedBy": "Started by {name}",
  "lobby.btn.ready": "✅ Ready",
  "lobby.btn.leave": "↩️ Leave",
  "lobby.btn.start": "▶️ Start",
  "lobby.btn.cancel": "✖️ Cancel",
  "lobby.started": "🚀 <b>Game started</b> with {n} players. Good luck!",
  "lobby.cancelled": "✖️ Lobby cancelled.",
  "lobby.notEnough": "⌛ Lobby closed: not enough players (minimum {min}).",
  "lobby.alreadyRunning": "A game is already running in this group 👉 {link}",
  "lobby.noQuestions": "😕 No approved questions found for this topic yet.",
  "lobby.unknownTopic": "Unknown topic “{topic}”. Available: {topics}",
  "lobby.badCount": "Question count must be one of: {allowed}.",
  "game.starting": "Get ready… first question in {seconds}s",
  "game.cancelled": "✖️ Game cancelled by {name}. No points were recorded.",
  "game.aborted":
    "⚠️ Sorry — the game was interrupted by a connection problem and has been closed. No ratings were changed.",
  "game.reopened": "🔄 The bot reconnected. Question {n} is re-opened with a fresh timer.",
  "game.notEnoughQuestions": "Only {n} matching questions were available, so this game has {n} questions.",
  "q.caption": "Q{n}/{total} · {topic} · ⏱ {seconds}s",
  "q.byAuthor": "by @{author}",
  "reveal.correct": "✅ Correct answer: <b>{letter}</b>",
  "reveal.stats": "{correct}/{players} answered correctly",
  "reveal.fastest": "⚡ Fastest: {name} ({seconds}s)",
  "reveal.noneCorrect": "Nobody got it right.",
  "reveal.top": "🏆 Top: {list}",
  "toast.locked": "Locked: {letter} · {seconds} s",
  "toast.notPlayer": "You're not in this game — join the next one!",
  "toast.alreadyAnswered": "You already answered. First answer is final.",
  "toast.closed": "This question is closed.",
  "toast.notOpen": "Hold on — the question isn't open yet.",
  "toast.badButton": "This button is no longer valid.",
  "toast.joined": "You're in! ✅",
  "toast.left": "You left the lobby.",
  "toast.full": "The lobby is full.",
  "toast.notInLobby": "You're not in the lobby.",
  "toast.notStarter": "Only the game starter or a group admin can do that.",
  "toast.notEnough": "Need at least {min} ready players to start.",
  "toast.lateJoinClosed": "This game already started — join the next one!",
  "toast.banned": "You are not allowed to play.",
  "toast.gameOver": "This game is over.",
  "toast.slowDown": "Slow down a little 🙂",
  "toast.running": "A game is already running in this group.",
  "toast.newLobby": "Opening a new lobby…",
  "results.title": "🏁 <b>Final results</b>",
  "results.line": "{medal} {name} — {points} pts · {correct}/{total} · +{xp} XP (Lv {level})",
  "results.levelUp": " ⬆️",
  "results.btn.again": "🔁 Play again",
  "results.btn.stats": "📊 My stats",
  "settings.text":
    "⚙️ <b>Group settings</b>\nQuestions: {count}\nTime per question: {seconds}s\nPlayers: {min}–{max}\nLobby timeout: {lobby}s\nLate join: {lateJoin}\nAccuracy mode: {accuracy}\nStreak bonus: {streak}\nWeekly digest: {digest}\nTimezone: {tz}\nLanguage: {lang}\n\n<i>Editing settings arrives in Stage 2.</i>",
  "settings.adminsOnly": "Only group admins can view settings.",
  on: "on",
  off: "off",
  "me.text":
    "📊 <b>{name}</b>\nLevel {level} · {xp} XP\nGames played: {games}\nCorrect answers: {correct}/{answered}\n\n<i>Full profile cards, ranks and leaderboards arrive in Stage 2.</i>",
  "admin.only": "Admins only.",
  "import.prompt":
    "Send the CSV or JSON file now (or send it with the caption /import). See docs/IMPORT-FORMAT.md for the format.",
  "import.preview":
    "📥 <b>Import preview</b> ({format})\nRows: {total}\nNew questions: {creates}\nUpdates: {updates}\nRows with errors: {invalid}\nDuplicates skipped: {duplicates}\n\nNothing is saved until you press Import.",
  "import.btn.commit": "✅ Import {n}",
  "import.btn.discard": "✖️ Discard",
  "import.committing": "Importing…",
  "import.committed": "✅ Import done: {created} created, {updated} updated, {unchanged} unchanged.",
  "import.discarded": "Import discarded. Nothing was saved.",
  "import.gone": "This import was already handled.",
  "export.done": "📤 {n} questions exported.",
  "import.report":
    "📥 Import report\nRows: {total}\nImported: {imported}\nSkipped (invalid): {invalid}\nSkipped (duplicates): {duplicates}{errors}",
  "import.failed": "Import failed: {error}",
  "stats.text":
    "📈 <b>Bot stats</b>\nUsers: {users}\nGroups: {groups}\nQuestions (approved): {questions}\nGames: {games} (finished {finished}, cancelled {cancelled}, aborted {aborted})\nActive games now: {active}",
} as const;

export type I18nKey = keyof typeof en;
export type Locale = "en";
const dictionaries: Record<Locale, Record<I18nKey, string>> = { en };

export function t(key: I18nKey, params: Record<string, string | number> = {}, locale: Locale = "en"): string {
  const template = dictionaries[locale][key] ?? en[key];
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in params ? String(params[name]) : `{${name}}`,
  );
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
