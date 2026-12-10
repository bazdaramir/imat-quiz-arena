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

export interface QuestionContent {
  questionId: string;
  versionId: string;
  topicLabel: string;
  text: string;
  options: { id: string; text: string }[];
  correctOptionId: string;
  explanation: string | null;
  authorUsername: string | null;
  image: { dataUri: string; width: number; height: number } | null;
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

export interface ImportItem {
  topicId: string;
  text: string;
  textNormalized: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
  difficulty: number | null;
  imageMediaId: string | null;
}

export interface MediaInput {
  sha256: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  storageKey: string;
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
  findDuplicates(textNormalized: string, threshold: number): Promise<string[]>;
  saveMedia(m: MediaInput): Promise<string>;
  importQuestions(items: ImportItem[], createdByTg: string | null): Promise<number>;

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
