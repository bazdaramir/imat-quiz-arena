import type { GameSettings, QuestionCandidate } from "@imat/core";
import type { GroupSettings } from "@imat/shared";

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
  storage: "local" | "s3";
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
export interface Repo {
  upsertUser(u: TgUserInfo): Promise<void>;
  upsertGroup(
    g: { tgChatId: string; title: string; type: string },
    defaultTz: string,
  ): Promise<{ groupId: string; settings: GroupSettings }>;
  markMemberSeen(groupId: string, tgUserId: string): Promise<void>;
  isBanned(tgUserId: string): Promise<boolean>;
  getAdminRole(tgUserId: string): Promise<AdminRole | null>;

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

  getUserSummary(tgUserId: string): Promise<UserSummary | null>;
  getStats(): Promise<BotStats>;
}
