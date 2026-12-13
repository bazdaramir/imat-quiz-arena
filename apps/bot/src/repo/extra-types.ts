import type { PlayerProgress } from "@imat/core";

export interface SeasonRating {
  mu: number;
  sigma: number;
  ratedGames: number;
}

export interface RankRow {
  tg: string;
  name: string;
  ordinal: number;
  ratedGames: number;
}

export interface TopicStat {
  topic: string;
  answered: number;
  correct: number;
  totalMs: number;
}

export interface ReportRow {
  publicId: string;
  snippet: string;
  status: string;
  count: number;
  reasons: string[];
}

export interface AdminUserRow {
  tg: string;
  name: string;
  username: string | null;
  xp: number;
  level: number;
  games: number;
  banned: boolean;
  restricted: boolean;
  roles: string[];
  openFlags: number;
}

export interface AuditRow {
  actor: string | null;
  action: string;
  entityType: string;
  entityId: string;
  at: number;
}

export interface Overview {
  users: number;
  activeWeek: number;
  questions: number;
  drafts: number;
  pendingSubmissions: number;
  games: number;
  gamesWeek: number;
  openReports: number;
}

/** Progression, moderation and administration queries (stages 2, 3, 4, 6, 7). */
export interface ExtraRepo {
  getSeasonRating(season: string, tg: string): Promise<SeasonRating | null>;
  /** The player's most recent rating from an earlier season. */
  getPreviousRating(season: string, tg: string): Promise<SeasonRating | null>;
  saveSeasonRating(season: string, tg: string, r: SeasonRating & { ordinal: number }): Promise<void>;
  seasonBoard(season: string, minGames: number, limit: number): Promise<RankRow[]>;
  /** Position (0 = best) among placed players of the season. */
  seasonPosition(
    season: string,
    tg: string,
    minGames: number,
  ): Promise<{ position: number; total: number } | null>;
  markGameRated(gameId: string): Promise<void>;

  addTopicStats(tg: string, topic: string, answered: number, correct: number, totalMs: number): Promise<void>;
  topicStats(tg: string): Promise<TopicStat[]>;
  playerProgress(tg: string, today: string): Promise<PlayerProgress>;
  /** True when newly awarded. */
  awardAchievement(tg: string, code: string): Promise<boolean>;
  listAchievements(tg: string): Promise<string[]>;
  /** True when this is a new personal best. */
  saveSurvival(tg: string, score: number): Promise<boolean>;
  survivalBoard(limit: number): Promise<{ tg: string; name: string; points: number; games: number }[]>;

  /** Returns the number of open reports, or null when this user already reported it. */
  createReport(publicId: string, tg: string, reason: string): Promise<number | null>;
  listReports(): Promise<ReportRow[]>;
  resolveReports(publicId: string, status: "RESOLVED" | "DISMISSED"): Promise<void>;
  setQuestionStatus(publicId: string, status: "DRAFT" | "PUBLISHED" | "ARCHIVED"): Promise<void>;

  updateGroupSettings(chatId: string, patch: Record<string, unknown>): Promise<void>;
  activeGroups(): Promise<{ chatId: string; settings: unknown; timezone: string }[]>;
  enqueueChatNotification(chatId: string, kind: string, payload: Record<string, unknown>): Promise<void>;

  searchUsers(q: string, limit: number): Promise<AdminUserRow[]>;
  setUserRestrictions(tg: string, patch: { banned?: boolean; restricted?: boolean }): Promise<void>;
  /** Removes personal data; game records stay, anonymised. */
  anonymizeUser(tg: string): Promise<void>;
  expireDrafts(olderThanMs: number): Promise<number>;
  /** Flags players whose correct answers are implausibly fast; returns new flags. */
  flagFastAnswerers(minAnswers: number, medianMs: number): Promise<number>;
  clearFlags(tg: string): Promise<void>;
  listAudit(limit: number): Promise<AuditRow[]>;
  overview(since: number): Promise<Overview>;
}
