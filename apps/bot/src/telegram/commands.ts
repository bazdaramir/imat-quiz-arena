/** The bot's command menu (registered at start and by the Vercel setup script). */
export const BOT_COMMANDS = [
  { command: "quiz", description: "Start a quiz lobby: /quiz [count] [topic]" },
  { command: "practice", description: "Practise on your own" },
  { command: "daily", description: "Today's challenge" },
  { command: "survival", description: "Survival mode: 3 lives" },
  { command: "speed", description: "Speed round (10s per question)" },
  { command: "missions", description: "Today's missions" },
  { command: "top", description: "Leaderboard" },
  { command: "me", description: "Your stats" },
  { command: "cancel", description: "Cancel the running game (starter/admin)" },
  { command: "submit", description: "Suggest a question" },
  { command: "mysubmissions", description: "Your suggested questions" },
  { command: "guide", description: "How to format formulas" },
  { command: "settings", description: "Group settings (admins)" },
  { command: "help", description: "How to play" },
  { command: "privacy", description: "What data we store" },
  { command: "deletemydata", description: "Delete your personal data" },
];
