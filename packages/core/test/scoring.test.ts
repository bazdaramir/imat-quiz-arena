import { describe, expect, it } from "vitest";
import {
  basePointsFor,
  compareScores,
  emptyScore,
  levelForXp,
  mulberry32,
  rankPlayers,
  selectQuestions,
  shuffle,
  shuffleOptions,
  streakBonusFor,
  xpForGame,
  xpForLevel,
  type ScoringSettings,
} from "../src/index.ts";

const S: ScoringSettings = {
  basePoints: 1000,
  readingGraceMs: 0,
  accuracyMode: false,
  streak: { enabled: true, perStep: 50, fromStreak: 3, cap: 200 },
};

describe("R9 scoring", () => {
  it("follows the Kahoot formula 500..1000", () => {
    expect(basePointsFor(0, 20_000, S)).toBe(1000);
    expect(basePointsFor(10_000, 20_000, S)).toBe(750);
    expect(basePointsFor(20_000, 20_000, S)).toBe(500);
    expect(basePointsFor(2_400, 20_000, S)).toBe(940);
    expect(basePointsFor(99_999, 20_000, S)).toBe(500); // clamped
    expect(basePointsFor(-5, 20_000, S)).toBe(1000);
  });

  it("gives full points within the reading grace and rescales after it", () => {
    const g = { ...S, readingGraceMs: 3_000 };
    expect(basePointsFor(2_999, 20_000, g)).toBe(1000);
    expect(basePointsFor(3_000, 20_000, g)).toBe(1000);
    expect(basePointsFor(11_500, 20_000, g)).toBe(750);
    expect(basePointsFor(20_000, 20_000, g)).toBe(500);
    expect(basePointsFor(5_000, 3_000, { ...S, readingGraceMs: 5_000 })).toBe(1000);
  });

  it("accuracy mode gives fixed points", () => {
    expect(basePointsFor(19_000, 20_000, { ...S, accuracyMode: true })).toBe(1000);
  });

  it("streak bonus +50 from the 3rd consecutive, capped", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => streakBonusFor(n, S))).toEqual([0, 0, 50, 100, 150, 200, 200]);
    expect(streakBonusFor(5, { ...S, streak: { ...S.streak, enabled: false } })).toBe(0);
  });
});

describe("R10 tie-break", () => {
  const base = (id: string, o: Partial<ReturnType<typeof emptyScore>>, joinedAt = 0) => ({
    ...emptyScore(id),
    ...o,
    joinedAt,
  });
  it("points, then correct count, then total correct time, then first answer, then join time", () => {
    expect(compareScores(base("a", { points: 10 }), base("b", { points: 20 }))).toBeGreaterThan(0);
    expect(compareScores(base("a", { correct: 3 }), base("b", { correct: 2 }))).toBeLessThan(0);
    expect(
      compareScores(base("a", { correctMsTotal: 900 }), base("b", { correctMsTotal: 1000 })),
    ).toBeLessThan(0);
    expect(compareScores(base("a", { firstAnswerAt: 5 }), base("b", { firstAnswerAt: 4 }))).toBeGreaterThan(
      0,
    );
    expect(
      compareScores(base("a", { firstAnswerAt: null }), base("b", { firstAnswerAt: 4 })),
    ).toBeGreaterThan(0);
    expect(compareScores(base("a", {}, 2), base("b", {}, 1))).toBeGreaterThan(0);
    expect(compareScores(base("a", {}), base("b", {}))).toBeLessThan(0);
    expect(compareScores(base("b", {}), base("a", {}))).toBeGreaterThan(0);
    expect(compareScores(base("a", {}), base("a", {}))).toBe(0);
  });

  it("rankPlayers assigns sequential ranks and handles players without score rows", () => {
    const players = [
      { userId: "a", name: "A", joinedAt: 0, joinedAtQuestion: -1 },
      { userId: "b", name: "B", joinedAt: 1, joinedAtQuestion: -1 },
    ];
    const r = rankPlayers(
      players,
      {
        b: {
          ...emptyScore("b"),
          points: 900,
          correct: 1,
          answered: 1,
          correctMsTotal: 2000,
          answeredMsTotal: 2000,
        },
      },
      5,
    );
    expect(r.map((x) => [x.rank, x.userId, x.xpGained, x.avgMs])).toEqual([
      [1, "b", 9 + 5 + 20, 2000],
      [2, "a", 5 + 10, null],
    ]);
  });
});

describe("R11 XP & levels", () => {
  it("computes game XP", () => {
    expect(xpForGame(2950, 1)).toBe(29 + 5 + 20);
    expect(xpForGame(1999, 4)).toBe(19 + 5);
    expect(xpForGame(-10, 0)).toBe(5);
  });
  it("level curve round(100 n^1.5)", () => {
    expect([0, 1, 2, 3].map((n) => xpForLevel(n))).toEqual([0, 100, 283, 520]);
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(99)).toBe(1);
    expect(levelForXp(100)).toBe(2);
    expect(levelForXp(283)).toBe(3);
  });
});

describe("Q4 selection", () => {
  const cands = Array.from({ length: 30 }, (_, i) => ({
    questionId: `q${i}`,
    questionVersionId: `v${i}`,
    difficulty: i < 10 ? 1 : i < 20 ? 3 : null,
  }));

  it("never repeats and prefers unseen questions", () => {
    const seen = new Set(cands.slice(0, 25).map((c) => c.questionId));
    const picked = selectQuestions([...cands, cands[0]!], seen, 8, mulberry32(1));
    expect(new Set(picked.map((p) => p.questionId)).size).toBe(8);
    const unseen = picked.filter((p) => !seen.has(p.questionId));
    expect(unseen).toHaveLength(5); // all 5 unseen used first, then 3 seen
  });

  it("balances difficulty", () => {
    const picked = selectQuestions(cands, new Set(), 9, mulberry32(7));
    const byDiff = (d: number | null) => picked.filter((p) => p.difficulty === d).length;
    expect([byDiff(1), byDiff(3), byDiff(null)]).toEqual([3, 3, 3]);
  });

  it("returns fewer when the pool is small, and nothing for n=0", () => {
    expect(selectQuestions(cands.slice(0, 2), new Set(), 5, mulberry32(1))).toHaveLength(2);
    expect(selectQuestions(cands, new Set(), 0, mulberry32(1))).toHaveLength(0);
    expect(selectQuestions([], new Set(), 3, mulberry32(1))).toHaveLength(0);
  });

  it("is deterministic for a seed and shuffles options", () => {
    const a = selectQuestions(cands, new Set(), 5, mulberry32(42)).map((x) => x.questionId);
    const b = selectQuestions(cands, new Set(), 5, mulberry32(42)).map((x) => x.questionId);
    expect(a).toEqual(b);
    const opts = shuffleOptions(["a", "b", "c", "d", "e"], mulberry32(3));
    expect([...opts].sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(shuffle([], mulberry32(1))).toEqual([]);
  });
});

describe("option permutations", () => {
  it("are deterministic, valid and limited to 4 distinct orders per version", async () => {
    const { optionPermutation, MAX_OPTION_PERMUTATIONS } = await import("../src/index.ts");
    const ids = ["o1", "o2", "o3", "o4", "o5"];
    const seen = new Set<string>();
    for (let k = -3; k < 20; k++) {
      const p = optionPermutation("v42", ids, k);
      expect([...p].sort()).toEqual(ids);
      seen.add(p.join());
    }
    expect(seen.size).toBeLessThanOrEqual(MAX_OPTION_PERMUTATIONS);
    expect(seen.size).toBeGreaterThan(1);
    expect(optionPermutation("v42", ids, 1)).toEqual(optionPermutation("v42", ids, 5));
    expect(optionPermutation("v42", ids, 0)).not.toEqual(optionPermutation("v43", ids, 0));
  });
});
