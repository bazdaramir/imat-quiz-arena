import { describe, expect, it } from "vitest";
import {
  earned,
  isRated,
  newSkill,
  ordinalOf,
  seasonKey,
  softReset,
  streakOf,
  tierFor,
  tierLabel,
  TIERS,
  updateSkills,
  xpLadderTier,
} from "../src/index.ts";

describe("rating", () => {
  it("moves winners up and losers down, and stays put for unrated games", () => {
    const s = newSkill();
    const out = updateSkills([
      { ...s, id: "a", rank: 1 },
      { ...s, id: "b", rank: 2 },
      { ...s, id: "c", rank: 3 },
    ]);
    expect(out[0]!.mu).toBeGreaterThan(s.mu);
    expect(out[2]!.mu).toBeLessThan(s.mu);
    expect(out.every((p) => p.sigma < s.sigma)).toBe(true);
    expect(ordinalOf(out[0]!)).toBeGreaterThan(ordinalOf(out[2]!));
    expect(isRated(3, 5)).toBe(true);
    expect(isRated(2, 10)).toBe(false);
    expect(isRated(5, 4)).toBe(false);
  });

  it("soft-resets toward the mean with more uncertainty, capped", () => {
    const r = softReset({ mu: 35, sigma: 2 });
    expect(r.mu).toBe(30);
    expect(r.sigma).toBe(3);
    expect(softReset({ mu: 25, sigma: 8 }).sigma).toBeCloseTo(25 / 3);
  });

  it("derives tiers from percentiles with placement and master rules", () => {
    expect(tierFor(0, 100, 4)).toBeNull();
    expect(tierFor(0, 0, 9)).toBeNull();
    expect(tierFor(99, 100, 9)).toEqual({ tier: "BRONZE", division: 3 });
    expect(tierFor(0, 100, 40)).toEqual({ tier: "IMAT_MASTER", division: null });
    expect(tierFor(0, 100, 9)).toEqual({ tier: "DIAMOND", division: 1 });
    // Simulated population: shares must match the configured percentages.
    const counts = new Map<string, number>();
    for (let i = 0; i < 1000; i++) {
      const t = tierFor(i, 1000, 50)!.tier;
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    expect(TIERS.map((t) => counts.get(t))).toEqual([300, 300, 200, 120, 60, 20]);
    expect(tierLabel({ tier: "GOLD", division: 2 })).toBe("Gold II");
    expect(tierLabel({ tier: "IMAT_MASTER", division: null })).toBe("IMAT Master");
    expect(tierLabel(null)).toBeNull();
  });

  it("offers the XP ladder model and monthly season keys", () => {
    expect([0, 999, 1000, 3000, 30000, 1e9].map((x) => xpLadderTier(x))).toEqual([
      "BRONZE",
      "BRONZE",
      "SILVER",
      "GOLD",
      "IMAT_MASTER",
      "IMAT_MASTER",
    ]);
    expect(seasonKey(Date.parse("2026-12-13T10:00:00Z"))).toBe("2026-12");
  });
});

describe("achievements", () => {
  it("unlocks by thresholds", () => {
    const codes = earned({
      games: 10,
      wins: 1,
      correct: 0,
      dailyStreak: 3,
      survivalBest: 0,
      approvedQuestions: 1,
    }).map((x) => x.code);
    expect(codes).toEqual(["first_game", "games_10", "first_win", "daily_3", "author_1"]);
  });

  it("counts streaks ending today or yesterday", () => {
    expect(streakOf(["2026-12-11", "2026-12-12", "2026-12-13"], "2026-12-13")).toBe(3);
    expect(streakOf(["2026-12-11", "2026-12-12"], "2026-12-13")).toBe(2);
    expect(streakOf(["2026-12-10"], "2026-12-13")).toBe(0);
  });
});
