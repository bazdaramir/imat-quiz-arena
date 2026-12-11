import { z } from "zod";

export const ALLOWED_QUESTION_COUNTS = [5, 10, 15, 20] as const;

export const groupSettingsSchema = z.object({
  questionCount: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(20)]).default(10),
  questionTimeSec: z.number().int().min(10).max(60).default(20),
  revealPauseSec: z.number().int().min(2).max(15).default(4),
  minPlayers: z.number().int().min(1).max(50).default(2),
  maxPlayers: z.number().int().min(2).max(50).default(50),
  lobbyTimeoutSec: z.number().int().min(30).max(600).default(90),
  lateJoin: z.boolean().default(false),
  accuracyMode: z.boolean().default(false),
  streakBonus: z.boolean().default(false),
  readingGraceSec: z.number().min(0).max(10).default(0),
  allowedTopicIds: z.array(z.string()).nullable().default(null),
  weeklyDigest: z.boolean().default(true),
  timezone: z.string().default("Asia/Tehran"),
  language: z.literal("en").default("en"),
});
export type GroupSettings = z.infer<typeof groupSettingsSchema>;

export function parseGroupSettings(raw: unknown, timezoneFallback = "Asia/Tehran"): GroupSettings {
  const base = typeof raw === "object" && raw !== null ? raw : {};
  const parsed = groupSettingsSchema.safeParse({ timezone: timezoneFallback, ...base });
  return parsed.success ? parsed.data : groupSettingsSchema.parse({ timezone: timezoneFallback });
}

/** Global settings stored in the `settings` table (key → JSON value). Defaults from the spec (§2). */
export const DEFAULT_GLOBAL_SETTINGS = {
  scoring: {
    basePoints: 1000,
    streak: { perStep: 50, fromStreak: 3, cap: 200 },
    startCountdownSec: 5,
  },
  xp: {
    perPointsDivisor: 100,
    participation: 5,
    podiumBonus: [20, 10, 5],
    levelBase: 100,
    levelExponent: 1.5,
  },
  rating: {
    model: "SkillPercentileModel",
    minPlayersRated: 3,
    minQuestionsRated: 5,
    placementGames: 5,
    tiers: [
      { tier: "BRONZE", share: 0.3 },
      { tier: "SILVER", share: 0.3 },
      { tier: "GOLD", share: 0.2 },
      { tier: "PLATINUM", share: 0.12 },
      { tier: "DIAMOND", share: 0.06 },
      { tier: "IMAT_MASTER", share: 0.02, minRatedGames: 30 },
    ],
    xpLadder: { BRONZE: 0, SILVER: 1000, GOLD: 3000, PLATINUM: 7000, DIAMOND: 15000, IMAT_MASTER: 30000 },
    percentileRecomputeMinutes: 10,
  },
  seasons: { lengthMonths: 1, softReset: { muPull: 0.5, sigmaRaise: 1.5 } },
  limits: {
    maxPendingSubmissionsPerUser: 10,
    seenHistoryGames: 50,
    resumeWindowSec: 120,
  },
  prizes: { minRatedGames: 30, minAccountAgeDays: 7, requireManualApproval: true },
  contributions: {
    /** Pending + under review + needs revision. */
    maxOpenPerUser: 10,
    maxSubmissionsPerDay: 5,
    /** Cooldown when a user collects many rejections with a low approval rate. */
    rejectionCooldown: { windowDays: 30, minRejections: 5, maxApprovalRate: 0.2, cooldownDays: 7 },
    draftExpiryDays: 30,
    duplicateWarnSimilarity: 0.6,
    duplicateBlockSimilarity: 0.95,
    maxImageBytes: 2 * 1024 * 1024,
    termsVersion: 1,
  },
  rewards: {
    approvedQuestionXp: 50,
  },
} as const;
export type GlobalSettings = typeof DEFAULT_GLOBAL_SETTINGS;
