import type { ScoringSettings } from "./types.ts";

/**
 * R9 speed scoring (Kahoot-style): points = round(P × (1 − (t/T)/2)), range P/2..P.
 * With a reading grace G, answers with t ≤ G get full points and the remaining
 * window is rescaled: t' = (t − G) / (T − G), so the curve stays continuous.
 * Accuracy mode: every correct answer = P.
 */
export function basePointsFor(latencyMs: number, questionTimeMs: number, s: ScoringSettings): number {
  const P = s.basePoints;
  if (s.accuracyMode) return P;
  const T = Math.max(1, questionTimeMs);
  const t = Math.min(Math.max(0, latencyMs), T);
  const G = Math.min(Math.max(0, s.readingGraceMs), T);
  if (t <= G) return P;
  const ratio = G >= T ? 0 : (t - G) / (T - G);
  return Math.round(P * (1 - ratio / 2));
}

/**
 * Streak bonus for a correct answer that extends the streak to `streak`.
 * Default: +50 per consecutive correct answer from the 3rd (3rd → 50, 4th → 100, …), capped at 200.
 */
export function streakBonusFor(streak: number, s: ScoringSettings): number {
  const st = s.streak;
  if (!st.enabled || streak < st.fromStreak) return 0;
  return Math.min(st.cap, st.perStep * (streak - st.fromStreak + 1));
}
