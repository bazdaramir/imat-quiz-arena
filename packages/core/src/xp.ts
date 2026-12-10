export interface XpSettings {
  perPointsDivisor: number;
  participation: number;
  podiumBonus: readonly number[];
  levelBase: number;
  levelExponent: number;
}

export const DEFAULT_XP_SETTINGS: XpSettings = {
  perPointsDivisor: 100,
  participation: 5,
  podiumBonus: [20, 10, 5],
  levelBase: 100,
  levelExponent: 1.5,
};

/** R11: XP per game = floor(points/100) + 5 participation + podium bonus (20/10/5). */
export function xpForGame(points: number, rank: number, s: XpSettings = DEFAULT_XP_SETTINGS): number {
  const podium = rank >= 1 ? (s.podiumBonus[rank - 1] ?? 0) : 0;
  return Math.floor(Math.max(0, points) / s.perPointsDivisor) + s.participation + podium;
}

/** Cumulative XP required to go from level n to level n+1: round(100 × n^1.5). */
export function xpForLevel(n: number, s: XpSettings = DEFAULT_XP_SETTINGS): number {
  if (n <= 0) return 0;
  return Math.round(s.levelBase * Math.pow(n, s.levelExponent));
}

/** Players start at level 1; level n+1 is reached when total XP ≥ xpForLevel(n). */
export function levelForXp(xp: number, s: XpSettings = DEFAULT_XP_SETTINGS): number {
  let level = 1;
  while (xp >= xpForLevel(level, s)) level++;
  return level;
}
