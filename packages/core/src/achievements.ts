/** Achievements are data: each one is a threshold on a player statistic. */
export interface PlayerProgress {
  games: number;
  wins: number;
  correct: number;
  dailyStreak: number;
  survivalBest: number;
  approvedQuestions: number;
}

export interface Achievement {
  code: string;
  name: string;
  icon: string;
  stat: keyof PlayerProgress;
  min: number;
}

const a = (
  code: string,
  icon: string,
  name: string,
  stat: keyof PlayerProgress,
  min: number,
): Achievement => ({
  code,
  icon,
  name,
  stat,
  min,
});

export const ACHIEVEMENTS: readonly Achievement[] = [
  a("first_game", "🎮", "First Game", "games", 1),
  a("games_10", "🕹", "Regular", "games", 10),
  a("games_100", "🏟", "Arena Veteran", "games", 100),
  a("first_win", "🏆", "First Win", "wins", 1),
  a("wins_10", "👑", "Champion", "wins", 10),
  a("correct_100", "💯", "Hundred Right", "correct", 100),
  a("correct_1000", "🧠", "Walking Textbook", "correct", 1000),
  a("daily_3", "🔥", "3-Day Streak", "dailyStreak", 3),
  a("daily_7", "📅", "Week Streak", "dailyStreak", 7),
  a("daily_30", "🗓", "Month Streak", "dailyStreak", 30),
  a("survival_10", "🛡", "Survivor", "survivalBest", 10),
  a("survival_25", "⚔️", "Unbreakable", "survivalBest", 25),
  a("author_1", "✍️", "First Question", "approvedQuestions", 1),
  a("author_10", "📚", "Question Smith", "approvedQuestions", 10),
];

export function earned(p: PlayerProgress): Achievement[] {
  return ACHIEVEMENTS.filter((x) => p[x.stat] >= x.min);
}

/** Consecutive days ending today or yesterday (ISO dates, any order). */
export function streakOf(days: readonly string[], today: string): number {
  const set = new Set(days);
  const step = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  let day = set.has(today) ? today : step(today);
  let n = 0;
  while (set.has(day)) {
    n++;
    day = step(day);
  }
  return n;
}
