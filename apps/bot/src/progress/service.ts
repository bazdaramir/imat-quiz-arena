/** Ranked seasons, achievements, missions and topic statistics. Shared by group games and solo modes. */
import {
  ACHIEVEMENTS,
  DEFAULT_RATING,
  earned,
  isRated,
  levelForXp,
  newSkill,
  ordinalOf,
  seasonKey,
  softReset,
  tierFor,
  tierLabel,
  updateSkills,
  type GameState,
  type RankedPlayer,
} from "@imat/core";
import type { Repo, SeasonRating } from "../repo/types.ts";
import type { Kv } from "../state/kv.ts";

export const ACHIEVEMENT_XP = 20;

export const MISSIONS = [
  { code: "answers", name: "Answer 10 questions", target: 10, xp: 15 },
  { code: "games", name: "Play a group game", target: 1, xp: 10 },
  { code: "daily", name: "Finish the daily challenge", target: 1, xp: 10 },
] as const;
export type MissionCode = (typeof MISSIONS)[number]["code"];

const day = (now: number) => new Date(now).toISOString().slice(0, 10);

export class ProgressService {
  constructor(
    private readonly repo: Repo,
    private readonly kv: Kv,
    private readonly now: () => number = Date.now,
  ) {}

  private async rating(season: string, tg: string): Promise<SeasonRating> {
    const current = await this.repo.getSeasonRating(season, tg);
    if (current) return current;
    const prev = await this.repo.getPreviousRating(season, tg);
    return { ...(prev ? softReset(prev) : newSkill()), ratedGames: 0 };
  }

  /** "Gold II", "Placement 3/5" or null when the player has no rated game this season. */
  async rankLabel(tg: string): Promise<string | null> {
    const season = seasonKey(this.now());
    const r = await this.repo.getSeasonRating(season, tg);
    if (!r) return null;
    const placement = DEFAULT_RATING.placementGames;
    if (r.ratedGames < placement) return `Placement ${r.ratedGames}/${placement}`;
    const pos = await this.repo.seasonPosition(season, tg, placement);
    return pos ? tierLabel(tierFor(pos.position, pos.total, r.ratedGames)) : null;
  }

  private async updateRanked(state: GameState, ranking: RankedPlayer[]): Promise<void> {
    if (!isRated(ranking.length, state.questions.length)) return;
    const season = seasonKey(this.now());
    const before = await Promise.all(
      ranking.map(async (r) => {
        const cur = await this.rating(season, r.userId);
        // Players with identical results share a place.
        const same = ranking.findIndex((o) => o.points === r.points && o.correct === r.correct);
        return { ...cur, tg: r.userId, rank: same + 1 };
      }),
    );
    for (const p of updateSkills(before)) {
      await this.repo.saveSeasonRating(season, p.tg, {
        mu: p.mu,
        sigma: p.sigma,
        ratedGames: p.ratedGames + 1,
        ordinal: ordinalOf(p),
      });
    }
    await this.repo.markGameRated(state.gameId);
  }

  /** Runs after a group game is stored. Returns a short note per player for the results message. */
  async onGameFinished(state: GameState, ranking: RankedPlayer[]): Promise<Map<string, string>> {
    await this.updateRanked(state, ranking);
    const notes = new Map<string, string>();
    for (const r of ranking) {
      for (let q = 0; q < state.questions.length; q++) {
        const scored = state.rounds[q]?.scored?.find((x) => x.userId === r.userId);
        if (scored?.optionId) {
          await this.repo.addTopicStats(
            r.userId,
            state.questions[q]!.topicLabel,
            1,
            scored.correct ? 1 : 0,
            scored.latencyMs ?? 0,
          );
        }
      }
      await this.bumpMission(r.userId, "games", 1);
      await this.bumpMission(r.userId, "answers", r.answered);
      const fresh = await this.award(r.userId);
      const parts = [await this.rankLabel(r.userId), ...fresh].filter(Boolean);
      if (parts.length) notes.set(r.userId, parts.join(" · "));
    }
    return notes;
  }

  /** A single solo answer (practice, daily, survival). */
  async onSoloAnswer(tg: string, topic: string, correct: boolean, ms: number): Promise<void> {
    await this.repo.addTopicStats(tg, topic, 1, correct ? 1 : 0, Math.min(ms, 600_000));
    await this.bumpMission(tg, "answers", 1);
  }

  /** Awards newly earned achievements; returns their labels. */
  async award(tg: string): Promise<string[]> {
    const progress = await this.repo.playerProgress(tg, day(this.now()));
    const have = new Set(await this.repo.listAchievements(tg));
    const out: string[] = [];
    for (const a of earned(progress)) {
      if (have.has(a.code) || !(await this.repo.awardAchievement(tg, a.code))) continue;
      await this.repo.awardXp(tg, ACHIEVEMENT_XP, "ACHIEVEMENT", { type: "achievement", id: a.code }, (x) =>
        levelForXp(x),
      );
      out.push(`${a.icon} ${a.name}`);
    }
    return out;
  }

  async achievementList(tg: string): Promise<string[]> {
    const have = new Set(await this.repo.listAchievements(tg));
    return ACHIEVEMENTS.filter((a) => have.has(a.code)).map((a) => `${a.icon} ${a.name}`);
  }

  async bumpMission(tg: string, code: MissionCode, by: number): Promise<void> {
    if (by <= 0) return;
    const d = day(this.now());
    const key = `mission:${d}:${tg}:${code}`;
    const value = ((await this.kv.get<number>(key)) ?? 0) + by;
    await this.kv.set(key, value, 48 * 3600);
    const m = MISSIONS.find((x) => x.code === code)!;
    if (value >= m.target) {
      await this.repo.awardXp(tg, m.xp, "MISSION", { type: "mission", id: `${d}:${code}` }, (x) =>
        levelForXp(x),
      );
    }
  }

  async missions(tg: string): Promise<{ name: string; value: number; target: number; xp: number }[]> {
    const d = day(this.now());
    return Promise.all(
      MISSIONS.map(async (m) => ({
        name: m.name,
        target: m.target,
        xp: m.xp,
        value: Math.min(m.target, (await this.kv.get<number>(`mission:${d}:${tg}:${m.code}`)) ?? 0),
      })),
    );
  }
}
