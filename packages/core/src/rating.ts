/**
 * Ranked play (R12/R13): OpenSkill (Plackett–Luce) skill rating per monthly season, tiers from the
 * player's percentile among placed players, and an XP ladder as the alternative model (R14).
 */
import { rate, rating } from "openskill";

export interface Skill {
  mu: number;
  sigma: number;
}

export const TIERS = ["BRONZE", "SILVER", "GOLD", "PLATINUM", "DIAMOND", "IMAT_MASTER"] as const;
export type Tier = (typeof TIERS)[number];

export interface RatingSettings {
  minPlayers: number;
  minQuestions: number;
  placementGames: number;
  /** Share of players in each tier, bottom to top (sums to 1). */
  shares: readonly number[];
  masterMinGames: number;
  softReset: { muPull: number; sigmaRaise: number };
}

export const DEFAULT_RATING: RatingSettings = {
  minPlayers: 3,
  minQuestions: 5,
  placementGames: 5,
  shares: [0.3, 0.3, 0.2, 0.12, 0.06, 0.02],
  masterMinGames: 30,
  softReset: { muPull: 0.5, sigmaRaise: 1.5 },
};

export function newSkill(): Skill {
  const r = rating();
  return { mu: r.mu, sigma: r.sigma };
}

/** Conservative skill estimate used for ordering. */
export const ordinalOf = (s: Skill) => s.mu - 3 * s.sigma;

export const seasonKey = (now: number) => new Date(now).toISOString().slice(0, 7);

export function isRated(players: number, questions: number, s: RatingSettings = DEFAULT_RATING): boolean {
  return players >= s.minPlayers && questions >= s.minQuestions;
}

/** New ratings for one free-for-all game. `players` carry their final rank (1 = best, ties share). */
export function updateSkills<T extends Skill & { rank: number }>(players: readonly T[]): T[] {
  const out = rate(
    players.map((p) => [rating({ mu: p.mu, sigma: p.sigma })]),
    { rank: players.map((p) => p.rank) },
  );
  return players.map((p, i) => ({ ...p, mu: out[i]![0]!.mu, sigma: out[i]![0]!.sigma }));
}

/** New season: pull the mean toward the average and widen the uncertainty. */
export function softReset(prev: Skill, s: RatingSettings = DEFAULT_RATING): Skill {
  const base = newSkill();
  return {
    mu: prev.mu + (base.mu - prev.mu) * s.softReset.muPull,
    sigma: Math.min(base.sigma, prev.sigma * s.softReset.sigmaRaise),
  };
}

export interface TierResult {
  tier: Tier;
  /** 1 (top) to 3; IMAT Master has none. */
  division: number | null;
}

/**
 * Tier from the position among placed players (0 = best). Returns null during placement.
 * IMAT Master additionally needs a minimum number of rated games, otherwise Diamond.
 */
export function tierFor(
  position: number,
  total: number,
  ratedGames: number,
  s: RatingSettings = DEFAULT_RATING,
): TierResult | null {
  if (ratedGames < s.placementGames || total <= 0) return null;
  // Fraction of players below this one, counting half of the player's own slot.
  const percentile = (total - position - 0.5) / total;
  let low = 0;
  let index = 0;
  for (; index < s.shares.length - 1; index++) {
    if (percentile < low + s.shares[index]!) break;
    low += s.shares[index]!;
  }
  if (TIERS[index] === "IMAT_MASTER") {
    if (ratedGames >= s.masterMinGames) return { tier: "IMAT_MASTER", division: null };
    return { tier: "DIAMOND", division: 1 };
  }
  const within = Math.min(0.999, Math.max(0, (percentile - low) / s.shares[index]!));
  return { tier: TIERS[index]!, division: 3 - Math.floor(within * 3) };
}

const XP_LADDER: readonly number[] = [0, 1000, 3000, 7000, 15000, 30000];

/** Alternative model (R14): fixed XP thresholds. */
export function xpLadderTier(xp: number, ladder: readonly number[] = XP_LADDER): Tier {
  let i = 0;
  while (i + 1 < ladder.length && xp >= ladder[i + 1]!) i++;
  return TIERS[i]!;
}

export function tierLabel(t: TierResult | null): string | null {
  if (!t) return null;
  const name = t.tier === "IMAT_MASTER" ? "IMAT Master" : t.tier.charAt(0) + t.tier.slice(1).toLowerCase();
  return t.division === null ? name : `${name} ${"I".repeat(t.division)}`;
}
