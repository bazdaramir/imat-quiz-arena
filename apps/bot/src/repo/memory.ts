import type { GameSettings, QuestionCandidate } from "@imat/core";
import { parseGroupSettings, type GroupSettings } from "@imat/shared";
import { flattenTopics } from "../db/seed-data.ts";
import type {
  AdminRole,
  BotStats,
  DbGameStatus,
  ImportItem,
  MediaInput,
  PlayerResultRow,
  QuestionContent,
  Repo,
  TgUserInfo,
  TopicRow,
  UserSummary,
  XpUpdate,
} from "./types.ts";

interface MemQuestion {
  id: string;
  versionId: string;
  topicId: string;
  status: "APPROVED" | "RETIRED";
  difficulty: number | null;
  text: string;
  textNormalized: string;
  options: { id: string; text: string }[];
  correctOptionId: string;
  explanation: string | null;
  authorTg: string | null;
}

export interface MemGame {
  id: string;
  shortId: string;
  groupId: string;
  starterTgId: string;
  settings: GameSettings;
  status: DbGameStatus;
  startedAt?: number;
  finishedAt?: number;
  lobbyMessageId?: number;
  endReason?: string;
  questions: {
    qIndex: number;
    versionId: string;
    optionOrder: string[];
    openedAt?: number;
    closedAt?: number;
    messageId?: number;
  }[];
}

export interface MemAnswer {
  gameId: string;
  qIndex: number;
  tgUserId: string;
  optionId: string;
  receivedAt: number;
  latencyMs: number;
  correct: boolean;
  points: number;
}

/** In-memory Repo used by integration tests (and handy for local experiments). */
export class MemoryRepo implements Repo {
  users = new Map<string, TgUserInfo & { xp: number; level: number; banned: boolean }>();
  groups = new Map<string, { id: string; title: string; type: string; settings: unknown }>();
  admins = new Map<string, AdminRole>();
  topics: TopicRow[];
  questions: MemQuestion[] = [];
  renderCache = new Map<string, string>();
  games = new Map<string, MemGame>();
  events: { gameId: string; type: string; payload: unknown; at: number }[] = [];
  answers: MemAnswer[] = [];
  results = new Map<string, PlayerResultRow[]>();
  media: MediaInput[] = [];
  private seq = 1;

  constructor() {
    const flat = flattenTopics();
    this.topics = flat.map((t, i) => ({
      id: String(i + 1),
      name: t.name,
      slug: t.slug,
      path: t.path,
      label: "",
    }));
    for (const t of this.topics) {
      const parts = t.path.split(".");
      t.label = parts
        .map((_, i) => this.topics.find((x) => x.path === parts.slice(0, i + 1).join("."))!.name)
        .slice(-2)
        .join(" › ");
    }
  }

  private nextId(): string {
    return String(this.seq++);
  }

  /** Test helper: add an approved question. */
  addQuestion(q: {
    topicPath?: string;
    text?: string;
    options?: string[];
    correctIndex?: number;
    difficulty?: number | null;
    explanation?: string | null;
    authorTg?: string | null;
  }): MemQuestion {
    const topic = this.topics.find((t) => t.path === (q.topicPath ?? "biology"))!;
    const id = this.nextId();
    const options = (q.options ?? ["A1", "B1", "C1", "D1", "E1"]).map((text, i) => ({
      id: `o${i + 1}`,
      text,
    }));
    const mq: MemQuestion = {
      id,
      versionId: `v${id}`,
      topicId: topic.id,
      status: "APPROVED",
      difficulty: q.difficulty ?? null,
      text: q.text ?? `Question ${id}?`,
      textNormalized: (q.text ?? `Question ${id}?`).toLowerCase(),
      options,
      correctOptionId: options[q.correctIndex ?? 0]!.id,
      explanation: q.explanation ?? null,
      authorTg: q.authorTg ?? null,
    };
    this.questions.push(mq);
    return mq;
  }

  async upsertUser(u: TgUserInfo): Promise<void> {
    const prev = this.users.get(u.tgUserId);
    this.users.set(u.tgUserId, { xp: 0, level: 1, banned: false, ...prev, ...u });
  }

  async upsertGroup(g: { tgChatId: string; title: string; type: string }, defaultTz: string) {
    let row = this.groups.get(g.tgChatId);
    if (!row) {
      row = { id: this.nextId(), title: g.title, type: g.type, settings: {} };
      this.groups.set(g.tgChatId, row);
    }
    row.title = g.title;
    return { groupId: row.id, settings: parseGroupSettings(row.settings, defaultTz) as GroupSettings };
  }

  async markMemberSeen(): Promise<void> {}

  async isBanned(tgUserId: string): Promise<boolean> {
    return this.users.get(tgUserId)?.banned ?? false;
  }

  async getAdminRole(tgUserId: string): Promise<AdminRole | null> {
    return this.admins.get(tgUserId) ?? null;
  }

  async listTopics(): Promise<TopicRow[]> {
    return this.topics;
  }

  async listCandidates(topicId: string | null): Promise<QuestionCandidate[]> {
    const topic = topicId ? this.topics.find((t) => t.id === topicId) : null;
    return this.questions
      .filter((q) => q.status === "APPROVED")
      .filter((q) => {
        if (!topic) return true;
        const qt = this.topics.find((t) => t.id === q.topicId)!;
        return qt.path === topic.path || qt.path.startsWith(`${topic.path}.`);
      })
      .map((q) => ({ questionId: q.id, questionVersionId: q.versionId, difficulty: q.difficulty }));
  }

  async getQuestionContents(versionIds: string[]): Promise<Map<string, QuestionContent>> {
    const out = new Map<string, QuestionContent>();
    for (const q of this.questions) {
      if (!versionIds.includes(q.versionId)) continue;
      out.set(q.versionId, {
        questionId: q.id,
        versionId: q.versionId,
        topicLabel: this.topics.find((t) => t.id === q.topicId)!.name,
        text: q.text,
        options: q.options,
        correctOptionId: q.correctOptionId,
        explanation: q.explanation,
        authorUsername: q.authorTg ? (this.users.get(q.authorTg)?.username ?? null) : null,
        image: null,
      });
    }
    return out;
  }

  async recentSeenQuestionIds(tgUserIds: string[], lastGames: number): Promise<Set<string>> {
    const seen = new Set<string>();
    for (const uid of tgUserIds) {
      const gameIds = [...this.results.entries()]
        .filter(([, rows]) => rows.some((r) => r.tgUserId === uid))
        .map(([gid]) => gid)
        .slice(-lastGames);
      for (const gid of gameIds) {
        for (const gq of this.games.get(gid)?.questions ?? []) {
          const q = this.questions.find((x) => x.versionId === gq.versionId);
          if (q) seen.add(q.id);
        }
      }
    }
    return seen;
  }

  async findDuplicates(textNormalized: string): Promise<string[]> {
    return this.questions.filter((q) => q.textNormalized === textNormalized).map((q) => q.id);
  }

  async saveMedia(m: MediaInput): Promise<string> {
    this.media.push(m);
    return String(this.media.length);
  }

  async importQuestions(items: ImportItem[], _createdByTg: string | null): Promise<number> {
    for (const it of items) {
      const id = this.nextId();
      const options = it.options.map((text, i) => ({ id: `o${i + 1}`, text }));
      this.questions.push({
        id,
        versionId: `v${id}`,
        topicId: it.topicId,
        status: "APPROVED",
        difficulty: it.difficulty,
        text: it.text,
        textNormalized: it.textNormalized,
        options,
        correctOptionId: options[it.correctIndex]!.id,
        explanation: it.explanation,
        authorTg: null,
      });
    }
    return items.length;
  }

  async getRenderCache(key: string): Promise<string | null> {
    return this.renderCache.get(key) ?? null;
  }

  async setRenderCache(key: string, fileId: string): Promise<void> {
    this.renderCache.set(key, fileId);
  }

  async createGame(g: {
    shortId: string;
    groupId: string;
    starterTgId: string;
    settings: GameSettings;
  }): Promise<string> {
    const id = this.nextId();
    this.games.set(id, {
      id,
      shortId: g.shortId,
      groupId: g.groupId,
      starterTgId: g.starterTgId,
      settings: g.settings,
      status: "LOBBY",
      questions: [],
    });
    return id;
  }

  async getGameSettings(shortId: string): Promise<GameSettings | null> {
    return [...this.games.values()].find((g) => g.shortId === shortId)?.settings ?? null;
  }

  async updateGame(gameId: string, f: Partial<MemGame>): Promise<void> {
    Object.assign(
      this.games.get(gameId)!,
      Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)),
    );
  }

  async appendGameEvent(gameId: string, type: string, payload: unknown, at: number): Promise<void> {
    this.events.push({ gameId, type, payload, at });
  }

  async saveGameQuestions(
    gameId: string,
    rows: { qIndex: number; versionId: string; optionOrder: string[] }[],
  ): Promise<void> {
    this.games.get(gameId)!.questions = rows.map((r) => ({ ...r }));
  }

  async markQuestionOpened(
    gameId: string,
    qIndex: number,
    openedAt: number,
    messageId: number,
  ): Promise<void> {
    const q = this.games.get(gameId)!.questions.find((x) => x.qIndex === qIndex)!;
    q.openedAt = openedAt;
    q.messageId = messageId;
  }

  async markQuestionClosed(
    gameId: string,
    qIndex: number,
    closedAt: number,
    points: { tgUserId: string; points: number }[],
  ) {
    const q = this.games.get(gameId)!.questions.find((x) => x.qIndex === qIndex)!;
    q.closedAt = closedAt;
    for (const p of points) {
      const a = this.answers.find(
        (x) => x.gameId === gameId && x.qIndex === qIndex && x.tgUserId === p.tgUserId,
      );
      if (a) a.points = p.points;
    }
  }

  async insertAnswer(a: Omit<MemAnswer, "points">): Promise<boolean> {
    if (this.answers.some((x) => x.gameId === a.gameId && x.qIndex === a.qIndex && x.tgUserId === a.tgUserId))
      return false;
    this.answers.push({ ...a, points: 0 });
    return true;
  }

  async deleteAnswers(gameId: string, qIndex: number): Promise<void> {
    this.answers = this.answers.filter((a) => !(a.gameId === gameId && a.qIndex === qIndex));
  }

  async saveResults(
    gameId: string,
    rows: PlayerResultRow[],
    levelFor: (xp: number) => number,
  ): Promise<XpUpdate[]> {
    this.results.set(gameId, rows);
    return rows.map((r) => {
      const u = this.users.get(r.tgUserId) ?? {
        tgUserId: r.tgUserId,
        firstName: "",
        xp: 0,
        level: 1,
        banned: false,
      };
      const prevLevel = u.level;
      u.xp += r.xpGained;
      u.level = levelFor(u.xp);
      this.users.set(r.tgUserId, u);
      return { tgUserId: r.tgUserId, xp: u.xp, level: u.level, prevLevel };
    });
  }

  async addQuestionStats(): Promise<void> {}

  async getUserSummary(tgUserId: string): Promise<UserSummary | null> {
    const u = this.users.get(tgUserId);
    if (!u) return null;
    const mine = [...this.results.values()].flat().filter((r) => r.tgUserId === tgUserId);
    return {
      name: u.firstName,
      xp: u.xp,
      level: u.level,
      games: mine.length,
      correct: mine.reduce((s, r) => s + r.correct, 0),
      answered: mine.reduce((s, r) => s + r.answered, 0),
    };
  }

  async getStats(): Promise<BotStats> {
    const games = [...this.games.values()];
    return {
      users: this.users.size,
      groups: this.groups.size,
      questions: this.questions.length,
      games: games.length,
      finished: games.filter((g) => g.status === "FINISHED").length,
      cancelled: games.filter((g) => g.status === "CANCELLED").length,
      aborted: games.filter((g) => g.status === "ABORTED").length,
    };
  }
}
