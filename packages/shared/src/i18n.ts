/**
 * User-facing strings. `en` is shipped; `fa` can be added later by adding a
 * dictionary with the same keys. Placeholders use {name} syntax.
 */
export const en = {
  "start.welcome":
    "👋 Welcome to <b>IMAT Quiz Arena</b>!\n\nAdd me to your study group, then send /quiz there to start a live IMAT quiz.\nThe faster you answer correctly, the more points you get.\n\nCommands: /help · /privacy",
  "start.addToGroup": "➕ Add me to a group",
  "help.text":
    "<b>IMAT Quiz Arena — how to play</b>\n\n/practice — practise on your own\n/daily — today's challenge\n/top — leaderboard\n/quiz [count] [topic] — open a lobby (e.g. <code>/quiz 10 bio</code>)\n/cancel — cancel the running game (starter or group admin)\n/settings — show this group's settings\n/privacy — what data we store\n\nPress <b>Ready</b> in the lobby to join. Answers are locked on the first tap. Correct answers give 500–1000 points depending on speed; wrong answers give 0.\n\nTopics: {topics}",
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
  "menu.suggest": "➕ Suggest a question",
  "menu.mine": "📬 My submissions",
  "menu.guide": "📘 Formatting guide",
  "submit.dmOnly": "Questions are suggested in a private chat with me 👉 {link}",
  "submit.terms":
    "✍️ <b>Before your first question</b>\n\nBy submitting you confirm that you wrote the question (or may share it) and you allow IMAT Quiz Arena to use, edit and publish it. Published questions show your Telegram username as the author. Moderators review every question before it is used in games.",
  "submit.termsAccept": "✅ I agree",
  "submit.blocked.restricted": "Sorry, you can't suggest questions at the moment.",
  "submit.blocked.too_many_open":
    "You already have {limit} questions waiting for review. Please wait until some are reviewed.",
  "submit.blocked.daily_limit": "You've reached today's limit of {limit} submissions. Try again tomorrow!",
  "submit.blocked.cooldown":
    "Several of your recent questions were rejected. Please take a short break ({limit} days) and check the formatting guide.",
  "submit.start":
    "➕ <b>Suggest a question</b> ({id})\n\nI'll ask for each part step by step. You can go back, skip optional parts and preview the card before sending. Your progress is saved as a draft.",
  "submit.step.subject": "1️⃣ Choose the <b>subject</b>:",
  "submit.step.topic": "2️⃣ Choose the <b>topic</b>:",
  "submit.notSure": "Not sure",
  "submit.step.difficulty": "3️⃣ How <b>difficult</b> is it? (1 = easy … 5 = very hard)",
  "submit.difficulty": "{n}",
  "submit.step.text":
    "4️⃣ Send the <b>question</b> as a message.\n\nPlain text is fine. Formulas: <code>$x^2$</code>, chemistry: <code>$\\ce{H2O}$</code> — see 📘 Formatting guide.",
  "submit.step.options": "5️⃣ Send the <b>answer options</b>, one message per option (3–7).\n\n{list}",
  "submit.optionsDone": "✅ Done ({n})",
  "submit.optionsUndo": "↩️ Remove last",
  "submit.optionsNone": "<i>No options yet.</i>",
  "submit.step.correct": "6️⃣ Which option is <b>correct</b>?",
  "submit.step.explanation": "7️⃣ Send a short <b>explanation</b> of the answer (recommended), or skip.",
  "submit.step.image": "8️⃣ Send an <b>image or diagram</b> (PNG/JPEG, max 2 MB), or skip.",
  "submit.step.source":
    "9️⃣ Where is it from? Send a <b>source</b> (book, past paper…), or skip if it's your own question.",
  "submit.preview":
    "👀 <b>Preview</b> of {id}\n\nSubject: {topic} · Difficulty: {difficulty}\nCorrect answer: <b>{letter}</b>\nSource: {source}{problems}\n\nSend it for review, or edit any part.",
  "submit.problems": "\n\n⚠️ Fix before sending:\n{list}",
  "submit.similar": "\n\n🔎 Similar questions already exist: {list}. Please make sure yours is different.",
  "submit.btn.submit": "📨 Send for review",
  "submit.btn.edit": "✏️ Edit",
  "submit.btn.draft": "💾 Save draft",
  "submit.btn.cancel": "✖️ Cancel",
  "submit.btn.back": "⬅️ Back",
  "submit.btn.skip": "Skip ➡️",
  "submit.btn.preview": "👀 Preview",
  "submit.edit.title": "What do you want to change?",
  "submit.field.subject": "Subject & topic",
  "submit.field.difficulty": "Difficulty",
  "submit.field.text": "Question",
  "submit.field.options": "Options",
  "submit.field.correct": "Correct answer",
  "submit.field.explanation": "Explanation",
  "submit.field.image": "Image",
  "submit.field.source": "Source",
  "submit.invalid": "⚠️ {errors}\n\nPlease send it again.",
  "submit.imageError.too_large": "That image is larger than 2 MB.",
  "submit.imageError.bad_type": "Please send a PNG or JPEG image.",
  "submit.imageError.bad_size": "That image is too small or too large.",
  "submit.imageSaved": "🖼 Image added.",
  "submit.expectImage": "Please send an image (or press Skip).",
  "submit.expectButtons": "Please use the buttons above.",
  "submit.saved": "💾 Draft {id} saved. Continue any time from 📬 My submissions.",
  "submit.cancelConfirm": "Delete this draft?",
  "submit.cancelYes": "🗑 Delete draft",
  "submit.cancelNo": "Keep it",
  "submit.cancelled": "Draft deleted.",
  "submit.sent":
    "📨 Thanks! <b>{id}</b> is in the review queue. I'll message you when a moderator has looked at it.",
  "submit.cannotEdit": "This question can no longer be edited ({status}).",
  "submit.mine.title": "📬 <b>Your submissions</b>\n{stats}",
  "submit.mine.stats": "Approved {approved} · Waiting {pending} · Drafts {drafts} · Rejected {rejected}",
  "submit.mine.empty": "You haven't suggested any questions yet.",
  "submit.mine.line": "{icon} <b>{id}</b> — {status} · {snippet}",
  "submit.btn.continue": "✏️ {id}",
  "submit.btn.withdraw": "🗑 Withdraw {id}",
  "submit.withdrawn": "{id} withdrawn.",
  "submit.status.DRAFT": "draft",
  "submit.status.PENDING_REVIEW": "waiting for review",
  "submit.status.UNDER_REVIEW": "being reviewed",
  "submit.status.NEEDS_REVISION": "needs changes",
  "submit.status.APPROVED": "approved",
  "submit.status.REJECTED": "not accepted",
  "submit.status.ARCHIVED": "archived",
  "submit.guide":
    "📘 <b>Formatting guide</b>\n\nYou don't need LaTeX — plain text is fine, and a moderator can format formulas for you. If you want to:\n\n• Inline formula: <code>$x^2 + y^2 = r^2$</code>\n• Fraction: <code>$\\frac{a}{b}$</code> · root: <code>$\\sqrt{x}$</code>\n• Sub/superscript: <code>$H_2O$</code>, <code>$10^{-3}$</code>\n• Greek: <code>$\\alpha$ $\\beta$ $\\Delta$</code>\n• Chemistry: <code>$\\ce{2H2 + O2 -> 2H2O}$</code>\n• Big formula on its own line: <code>$\\int_0^1 x\\,dx$</code>\n• <code>**bold**</code>, <code>*italic*</code>, lists with <code>1.</code> or <code>*</code>\n\nThe preview shows exactly how the card will look.",
  "notify.submission_received": "📨 We received <b>{id}</b>. A moderator will review it soon.",
  "notify.submission_approved":
    "🎉 Your question <b>{id}</b> was approved and is now live as {question}! +{xp} XP. Thank you for contributing.",
  "notify.submission_rejected":
    "Your question <b>{id}</b> was not accepted.\n\nReason: {message}\n\nThanks for trying — check 📘 the formatting guide and suggest another one!",
  "notify.submission_needs_revision":
    "✏️ A moderator asked for changes to <b>{id}</b>:\n\n{message}\n\nEdit it and send it again.",
  "notify.btn.edit": "✏️ Edit now",
  "play.dmOnly": "Play this in a private chat with me 👉 {link}",
  "practice.pick": "🎯 <b>Practice</b> — choose a subject. No timer, explanations after every answer.",
  "practice.mixed": "🔀 Mixed",
  "practice.none": "No questions for this subject yet.",
  "practice.correct": "✅ Correct!{xp}",
  "practice.wrong": "❌ Not quite — the answer is <b>{letter}</b>.",
  "practice.session": "This session: {correct}/{answered} correct",
  "practice.next": "➡️ Next question",
  "practice.stop": "⏹ Stop",
  "practice.done":
    "Nice work! You answered {answered} questions, {correct} correct. /practice to continue any time.",
  "practice.stale": "That question is no longer active. Send /practice.",
  "daily.intro":
    "📅 <b>Daily challenge {day}</b>\n{n} questions, the same for everyone. Faster correct answers score more. One attempt per day.",
  "daily.start": "▶️ Start",
  "daily.result": "🏁 Done! <b>{points}</b> points · {correct}/{total} correct · +{xp} XP",
  "daily.already":
    "You already played today: <b>{points}</b> points · {correct}/{total} correct. Come back tomorrow!",
  "daily.board": "🏆 <b>Today's top players</b>\n{list}",
  "daily.boardEmpty": "No results yet today.",
  "top.group": "🏆 <b>Group leaderboard</b> — {period}\n{list}",
  "top.global": "🌍 <b>Top players by XP</b>\n{list}",
  "top.empty": "No results yet — play a game with /quiz!",
  "top.week": "this week",
  "top.all": "all time",
  "top.btn.week": "📆 This week",
  "top.btn.all": "♾ All time",
  "me.rank": "XP rank: #{rank}",
  "me.accuracy": "Accuracy: {pct}%",
  "admin.only": "Admins only.",
  "admin.loginLink": "🔐 Your dashboard login link (valid 5 minutes, works once):\n{link}\n\nDon't share it.",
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
