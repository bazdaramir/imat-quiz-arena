import type { Player, PlayerScore, RankedPlayer } from "./types.ts";
import { xpForGame, type XpSettings, DEFAULT_XP_SETTINGS } from "./xp.ts";

/**
 * R10 tie-break: points ↓ → correct ↓ → total time of correct answers ↑ → earlier first answer ↑.
 * Remaining ties (practically impossible) fall back to join time then user id for determinism.
 */
export function compareScores(
  a: PlayerScore & { joinedAt: number },
  b: PlayerScore & { joinedAt: number },
): number {
  if (a.points !== b.points) return b.points - a.points;
  if (a.correct !== b.correct) return b.correct - a.correct;
  if (a.correctMsTotal !== b.correctMsTotal) return a.correctMsTotal - b.correctMsTotal;
  const fa = a.firstAnswerAt ?? Number.POSITIVE_INFINITY;
  const fb = b.firstAnswerAt ?? Number.POSITIVE_INFINITY;
  if (fa !== fb) return fa < fb ? -1 : 1;
  if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
  return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
}

export function emptyScore(userId: string): PlayerScore {
  return {
    userId,
    points: 0,
    correct: 0,
    answered: 0,
    streak: 0,
    bestStreak: 0,
    correctMsTotal: 0,
    answeredMsTotal: 0,
    firstAnswerAt: null,
  };
}

export function rankPlayers(
  players: Player[],
  scores: Record<string, PlayerScore>,
  totalQuestions: number,
  xp: XpSettings = DEFAULT_XP_SETTINGS,
): RankedPlayer[] {
  const rows = players.map((p) => ({
    ...(scores[p.userId] ?? emptyScore(p.userId)),
    joinedAt: p.joinedAt,
    name: p.name,
  }));
  rows.sort(compareScores);
  return rows.map((r, i) => ({
    rank: i + 1,
    userId: r.userId,
    name: r.name,
    points: r.points,
    correct: r.correct,
    answered: r.answered,
    totalQuestions,
    avgMs: r.answered > 0 ? Math.round(r.answeredMsTotal / r.answered) : null,
    avgCorrectMs: r.correct > 0 ? Math.round(r.correctMsTotal / r.correct) : null,
    correctMsTotal: r.correctMsTotal,
    bestStreak: r.bestStreak,
    xpGained: xpForGame(r.points, i + 1, xp),
  }));
}

/** Running standings (used for the mini scoreboard after each question). */
export function standings(players: Player[], scores: Record<string, PlayerScore>, limit: number) {
  return rankPlayers(players, scores, 0)
    .slice(0, limit)
    .map((r) => ({ userId: r.userId, name: r.name, points: r.points }));
}
