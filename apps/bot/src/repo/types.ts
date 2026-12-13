import type { GameSettings, QuestionCandidate, SubmissionStatus } from "@imat/core";
import type { ExtraRepo } from "./extra-types.ts";
import type { GroupSettings, StaffRole } from "@imat/shared";

export interface TgUserInfo {
  tgUserId: string;
  username?: string | null;
  firstName: string;
  lastName?: string | null;
  languageCode?: string | null;
}

export interface TopicRow {
  id: string;
  name: string;
  slug: string;
  path: string;
  /** Human label incl. parents, e.g. "Biology › Genetics". */
  label: string;
}

export interface CardImageData {
  dataUri: string;
  width: number;
  height: number;
}

export type QuestionStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type QuestionSource = "ADMIN" | "USER" | "IMPORT";
export type ContentLang = "en" | "fa" | "mixed";

export interface QuestionContent {
  questionId: string;
  publicId: string;
  versionId: string;
  topicLabel: string;
  /** Markdown + LaTeX source. */
  text: string;
  options: { id: string; text: string }[];
  correctOptionId: string;
  explanation: string | null;
  authorUsername: string | null;
  /** Images referenced from the content, keyed by asset ref. */
  assets: Record<string, CardImageData>;
}

/** Create (publicId = null) or update a question. A new version is written only when content changed. */
export interface QuestionWrite {
  publicId: string | null;
  topicId: string;
  title: string | null;
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
  difficulty: number | null;
  tags: string[];
  sourceRef: string | null;
  status: QuestionStatus;
  source: QuestionSource;
  lang: ContentLang;
  /** Asset ids (database ids) referenced by the content. */
  assetIds: string[];
  textNormalized: string;
  contentHash: string;
  changeNote: string | null;
  /** Contributor credited as author (user submissions). */
  authorTg?: string | null;
  /** Submission this question was published from (also links the submission back). */
  submissionId?: string | null;
}

export interface QuestionWriteResult {
  publicId: string;
  questionId: string;
  versionId: string;
  created: boolean;
  /** True when an update had identical content (no new version). */
  unchanged: boolean;
}

export interface AssetInput {
  sha256: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  storageKey: string;
  storage: "local" | "s3" | "db";
  uploadedByTg: string | null;
}

export interface ImportRecord {
  id: string;
  fileName: string;
  format: "csv" | "json" | "xlsx";
  status: "PREVIEW" | "COMMITTED" | "DISCARDED";
  report: unknown;
  items: QuestionWrite[];
  uploadedByTg: string | null;
  createdAt: number;
}

export interface ExportFilter {
  topicId?: string | null;
  status?: QuestionStatus | null;
  tags?: string[];
  limit?: number;
  /** Case-insensitive substring of the text, title or public id. */
  search?: string;
  publicId?: string;
  newestFirst?: boolean;
}

export interface ExportRow {
  publicId: string;
  topicPath: string;
  title: string | null;
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
  difficulty: number | null;
  tags: string[];
  sourceRef: string | null;
  status: QuestionStatus;
}

export interface AuditEntry {
  actorTg: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}

export type AdminRole = "OWNER" | "ADMIN" | "MODERATOR";
export type DbGameStatus = "LOBBY" | "RUNNING" | "FINISHED" | "CANCELLED" | "ABORTED";

export interface PlayerResultRow {
  tgUserId: string;
  joinedAt: number;
  rank: number;
  points: number;
  correct: number;
  answered: number;
  avgMs: number | null;
  xpGained: number;
}

export interface XpUpdate {
  tgUserId: string;
  xp: number;
  level: number;
  prevLevel: number;
}

/** What a contributor submitted (and moderators may edit). Wizard progress lives here too. */
export interface SubmissionPayload {
  topicId: string | null;
  difficulty: number | null;
  text: string;
  options: string[];
  correctIndex: number | null;
  explanation: string | null;
  sourceRef: string | null;
  imageAssetId: string | null;
  imageRef: string | null;
  /** Bot wizard: current step and whether to return to the preview after it. */
  step?: string;
  returnToPreview?: boolean;
}

export interface SubmissionRow {
  id: string;
  publicId: string;
  authorTg: string;
  authorName: string;
  authorUsername: string | null;
  status: SubmissionStatus;
  payload: SubmissionPayload;
  revision: number;
  assigneeTg: string | null;
  duplicateOf: string[];
  publishedQuestionPublicId: string | null;
  createdAt: number;
  updatedAt: number;
  submittedAt: number | null;
  decidedAt: number | null;
}

export interface SubmissionEventRow {
  id: string;
  actorTg: string | null;
  actorName: string | null;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  publicMessage: string | null;
  internalNote: string | null;
  at: number;
}

export interface SubmissionFilter {
  statuses?: SubmissionStatus[];
  authorTg?: string;
  assigneeTg?: string;
  limit?: number;
  /** Pagination: return rows with id < beforeId. */
  beforeId?: string;
}

export interface SubmissionPatch {
  payload?: SubmissionPayload;
  status?: SubmissionStatus;
  assigneeTg?: string | null;
  duplicateOf?: string[];
  submittedAt?: number;
  decidedByTg?: string;
}

export interface ContributorStats {
  drafts: number;
  pending: number;
  approved: number;
  rejected: number;
  total: number;
}

export interface NotificationJob {
  id: string;
  tg: string;
  kind: string;
  payload: Record<string, unknown>;
  attempts: number;
}

export interface SessionRow {
  tg: string;
  csrf: string;
  expiresAt: number;
  lastSeenAt: number;
}

export interface LeaderRow {
  tg: string;
  name: string;
  points: number;
  games: number;
}

export interface DailyResult {
  points: number;
  correct: number;
  total: number;
  totalMs: number;
}

export interface UserSummary {
  name: string;
  xp: number;
  level: number;
  games: number;
  correct: number;
  answered: number;
}

export interface BotStats {
  users: number;
  groups: number;
  questions: number;
  games: number;
  finished: number;
  cancelled: number;
  aborted: number;
}

/**
 * Everything the bot needs from persistence. Implemented by PgRepo (production) and MemoryRepo
 * (tests). User references are Telegram user ids; implementations resolve internal ids.
 */
export * from "./extra-types.ts";

export interface Repo extends ExtraRepo {
  upsertUser(u: TgUserInfo): Promise<void>;
  upsertGroup(
    g: { tgChatId: string; title: string; type: string },
    defaultTz: string,
  ): Promise<{ groupId: string; settings: GroupSettings }>;
  markMemberSeen(groupId: string, tgUserId: string): Promise<void>;
  isBanned(tgUserId: string): Promise<boolean>;

  listTopics(): Promise<TopicRow[]>;
  listCandidates(topicId: string | null): Promise<QuestionCandidate[]>;
  getQuestionContents(versionIds: string[]): Promise<Map<string, QuestionContent>>;
  recentSeenQuestionIds(tgUserIds: string[], lastGames: number): Promise<Set<string>>;
  /** Public ids of PUBLISHED/DRAFT questions whose normalized text is similar (pg_trgm). */
  findDuplicates(
    textNormalized: string,
    threshold: number,
    excludePublicId?: string | null,
  ): Promise<string[]>;
  findQuestionByPublicId(publicId: string): Promise<{ questionId: string; contentHash: string } | null>;
  saveQuestions(items: QuestionWrite[], actorTg: string | null): Promise<QuestionWriteResult[]>;
  saveAsset(a: AssetInput): Promise<{ id: string; ref: string }>;
  getAssetsByRef(refs: string[]): Promise<Map<string, { id: string }>>;
  getAssetById(
    id: string,
  ): Promise<{ ref: string; storageKey: string; mime: string; width: number; height: number } | null>;
  createImport(r: Omit<ImportRecord, "id" | "status" | "createdAt">): Promise<string>;
  getImport(id: string): Promise<ImportRecord | null>;
  setImportStatus(id: string, status: "COMMITTED" | "DISCARDED"): Promise<void>;
  exportQuestions(filter: ExportFilter): Promise<ExportRow[]>;
  appendAudit(e: AuditEntry): Promise<void>;

  getRenderCache(key: string): Promise<string | null>;
  setRenderCache(key: string, fileId: string): Promise<void>;

  createGame(g: {
    shortId: string;
    groupId: string;
    starterTgId: string;
    settings: GameSettings;
  }): Promise<string>;
  getGameSettings(shortId: string): Promise<GameSettings | null>;
  updateGame(
    gameId: string,
    f: {
      status?: DbGameStatus;
      startedAt?: number;
      finishedAt?: number;
      lobbyMessageId?: number;
      endReason?: string;
    },
  ): Promise<void>;
  appendGameEvent(gameId: string, type: string, payload: unknown, at: number): Promise<void>;
  saveGameQuestions(
    gameId: string,
    rows: { qIndex: number; versionId: string; optionOrder: string[] }[],
  ): Promise<void>;
  markQuestionOpened(gameId: string, qIndex: number, openedAt: number, messageId: number): Promise<void>;
  markQuestionClosed(
    gameId: string,
    qIndex: number,
    closedAt: number,
    points: { tgUserId: string; points: number }[],
  ): Promise<void>;
  insertAnswer(a: {
    gameId: string;
    qIndex: number;
    tgUserId: string;
    optionId: string;
    receivedAt: number;
    latencyMs: number;
    correct: boolean;
  }): Promise<boolean>;
  deleteAnswers(gameId: string, qIndex: number): Promise<void>;
  saveResults(gameId: string, rows: PlayerResultRow[], levelFor: (xp: number) => number): Promise<XpUpdate[]>;
  addQuestionStats(
    rows: { questionId: string; shown: number; correct: number; totalMs: number }[],
  ): Promise<void>;

  // ── Stage 3: staff, submissions, sessions, notifications, XP ledger ──
  getStaffRoles(tgUserId: string): Promise<StaffRole[]>;
  setStaffRoles(tgUserId: string, roles: StaffRole[], grantedByTg: string | null): Promise<void>;
  isRestricted(tgUserId: string): Promise<boolean>;
  hasAcceptedContributionTerms(tgUserId: string): Promise<boolean>;
  acceptContributionTerms(tgUserId: string): Promise<void>;
  getActiveSubmission(tgUserId: string): Promise<string | null>;
  setActiveSubmission(tgUserId: string, submissionId: string | null): Promise<void>;
  createSubmission(authorTg: string, payload: SubmissionPayload): Promise<SubmissionRow>;
  getSubmission(idOrPublicId: string): Promise<SubmissionRow | null>;
  listSubmissions(filter: SubmissionFilter): Promise<SubmissionRow[]>;
  /** Optimistic update: returns null when `expected` no longer matches. Payload changes bump the revision. */
  updateSubmission(
    id: string,
    patch: SubmissionPatch,
    expected: { status?: SubmissionStatus; revision?: number },
  ): Promise<SubmissionRow | null>;
  addSubmissionEvent(e: {
    submissionId: string;
    actorTg: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    publicMessage?: string | null;
    internalNote?: string | null;
    diff?: unknown;
  }): Promise<void>;
  listSubmissionEvents(submissionId: string): Promise<SubmissionEventRow[]>;
  countSubmissions(
    authorTg: string,
    opts: { statuses?: SubmissionStatus[]; submittedSinceMs?: number; decidedSinceMs?: number },
  ): Promise<number>;
  contributorStats(tgUserId: string): Promise<ContributorStats>;
  setAssetStatus(assetId: string, status: "PENDING" | "CLEAN" | "REJECTED"): Promise<void>;

  createLoginToken(tgUserId: string, tokenHash: string, expiresAt: number): Promise<void>;
  /** Marks the token used and returns its user, or null if unknown/expired/used. */
  consumeLoginToken(tokenHash: string, now: number): Promise<string | null>;
  createSession(s: {
    idHash: string;
    tg: string;
    csrf: string;
    expiresAt: number;
    userAgent: string | null;
  }): Promise<void>;
  getSession(idHash: string): Promise<SessionRow | null>;
  touchSession(idHash: string, expiresAt: number): Promise<void>;
  deleteSession(idHash: string): Promise<void>;
  deleteUserSessions(tgUserId: string): Promise<void>;

  enqueueNotification(
    tgUserId: string,
    kind: string,
    payload: Record<string, unknown>,
    sendAfter?: number,
  ): Promise<void>;
  claimNotifications(limit: number, now: number): Promise<NotificationJob[]>;
  completeNotification(
    id: string,
    result: { ok: true } | { ok: false; error: string; retryAt: number | null },
  ): Promise<void>;

  /** Pays XP once per (user, reason, source). Returns whether it was paid and the new totals. */
  awardXp(
    tgUserId: string,
    amount: number,
    reason: string,
    source: { type: string; id: string },
    levelFor: (xp: number) => number,
  ): Promise<{ awarded: boolean; xp: number; level: number; prevLevel: number }>;

  /** Points in this chat's finished games (since a time, or all time). */
  groupLeaderboard(chatId: string, sinceMs: number | null, limit: number): Promise<LeaderRow[]>;
  /** All players by XP. */
  xpLeaderboard(limit: number): Promise<LeaderRow[]>;
  xpRank(tgUserId: string): Promise<number | null>;
  /** Stores the first finished attempt of the day; false if one already exists. */
  saveDailyResult(day: string, tgUserId: string, r: DailyResult): Promise<boolean>;
  getDailyResult(day: string, tgUserId: string): Promise<DailyResult | null>;
  dailyLeaderboard(day: string, limit: number): Promise<LeaderRow[]>;

  /** Public ids of a game's questions, in play order. */
  gameQuestionIds(shortId: string): Promise<string[]>;

  getUserSummary(tgUserId: string): Promise<UserSummary | null>;
  getStats(): Promise<BotStats>;
}
