import type { GameSettings, QuestionCandidate } from "@imat/core";
import { parseGroupSettings, type GroupSettings } from "@imat/shared";
import { flattenTopics } from "../db/seed-data.ts";
import type {
  AdminRole,
  BotStats,
  DbGameStatus,
  AssetInput,
  AuditEntry,
  ExportFilter,
  ExportRow,
  ImportRecord,
  QuestionStatus,
  QuestionWrite,
  QuestionWriteResult,
  PlayerResultRow,
  QuestionContent,
  Repo,
  TgUserInfo,
  TopicRow,
  UserSummary,
  XpUpdate,
} from "./types.ts";

interface MemVersion {
  versionId: string;
  text: string;
  options: { id: string; text: string }[];
  correctOptionId: string;
  explanation: string | null;
  assetIds: string[];
}

export interface MemQuestion {
  id: string;
  publicId: string;
  /** Current version id. */
  versionId: string;
  versions: MemVersion[];
  topicId: string;
  status: QuestionStatus;
  difficulty: number | null;
  title: string | null;
  tags: string[];
  sourceRef: string | null;
  text: string;
  textNormalized: string;
  options: { id: string; text: string }[];
  correctOptionId: string;
  explanation: string | null;
  contentHash: string;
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
  assets: (AssetInput & { id: string; ref: string })[] = [];
  /** Bytes of stored assets by storage key (filled by tests or a MemoryAssetStore). */
  assetBytes = new Map<string, Buffer>();
  imports = new Map<string, ImportRecord>();
  audit: AuditEntry[] = [];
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

  /** Test helper: add a published question. */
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
    const text = q.text ?? `Question ${id}?`;
    const v: MemVersion = {
      versionId: `v${id}`,
      text,
      options,
      correctOptionId: options[q.correctIndex ?? 0]!.id,
      explanation: q.explanation ?? null,
      assetIds: [],
    };
    const mq: MemQuestion = {
      id,
      publicId: `Q-M${id.padStart(5, "0")}`,
      versionId: v.versionId,
      versions: [v],
      topicId: topic.id,
      status: "PUBLISHED",
      difficulty: q.difficulty ?? null,
      title: null,
      tags: [],
      sourceRef: null,
      text,
      textNormalized: text.toLowerCase(),
      options,
      correctOptionId: v.correctOptionId,
      explanation: v.explanation,
      contentHash: `h${id}`,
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
      .filter((q) => q.status === "PUBLISHED")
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
      for (const v of q.versions) {
        if (!versionIds.includes(v.versionId)) continue;
        const assets: QuestionContent["assets"] = {};
        for (const aid of v.assetIds) {
          const a = this.assets.find((x) => x.id === aid);
          const bytes = a ? this.assetBytes.get(a.storageKey) : undefined;
          if (a && bytes)
            assets[a.ref] = {
              dataUri: `data:${a.mime};base64,${bytes.toString("base64")}`,
              width: a.width,
              height: a.height,
            };
        }
        out.set(v.versionId, {
          questionId: q.id,
          publicId: q.publicId,
          versionId: v.versionId,
          topicLabel: this.topics.find((t) => t.id === q.topicId)!.name,
          text: v.text,
          options: v.options,
          correctOptionId: v.correctOptionId,
          explanation: v.explanation,
          authorUsername: q.authorTg ? (this.users.get(q.authorTg)?.username ?? null) : null,
          assets,
        });
      }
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
          const q = this.questions.find((x) => x.versions.some((v) => v.versionId === gq.versionId));
          if (q) seen.add(q.id);
        }
      }
    }
    return seen;
  }

  async findDuplicates(
    textNormalized: string,
    _threshold: number,
    excludePublicId?: string | null,
  ): Promise<string[]> {
    return this.questions
      .filter(
        (q) =>
          q.status !== "ARCHIVED" && q.textNormalized === textNormalized && q.publicId !== excludePublicId,
      )
      .map((q) => q.publicId);
  }

  async findQuestionByPublicId(
    publicId: string,
  ): Promise<{ questionId: string; contentHash: string } | null> {
    const q = this.questions.find((x) => x.publicId === publicId);
    return q ? { questionId: q.id, contentHash: q.contentHash } : null;
  }

  async saveQuestions(items: QuestionWrite[], actorTg: string | null): Promise<QuestionWriteResult[]> {
    // All-or-nothing like the Postgres transaction.
    for (const it of items)
      if (it.publicId && !this.questions.some((q) => q.publicId === it.publicId))
        throw new Error(`question ${it.publicId} not found`);
    return items.map((it) => {
      const options = it.options.map((text, i) => ({ id: `o${i + 1}`, text }));
      let q = it.publicId ? this.questions.find((x) => x.publicId === it.publicId) : undefined;
      const created = !q;
      if (!q) {
        const id = this.nextId();
        q = {
          id,
          publicId: `Q-M${id.padStart(5, "0")}`,
          versionId: "",
          versions: [],
          topicId: it.topicId,
          status: it.status,
          difficulty: it.difficulty,
          title: it.title,
          tags: [],
          sourceRef: it.sourceRef,
          text: "",
          textNormalized: "",
          options: [],
          correctOptionId: "",
          explanation: null,
          contentHash: "",
          authorTg: it.source === "USER" ? actorTg : null,
        };
        this.questions.push(q);
      }
      const unchanged = !created && q.contentHash === it.contentHash;
      Object.assign(q, {
        topicId: it.topicId,
        status: it.status,
        difficulty: it.difficulty,
        title: it.title,
        tags: [...it.tags],
        sourceRef: it.sourceRef,
      });
      if (!unchanged) {
        const versionId = `v${this.nextId()}`;
        const v: MemVersion = {
          versionId,
          text: it.text,
          options,
          correctOptionId: options[it.correctIndex]!.id,
          explanation: it.explanation,
          assetIds: [...it.assetIds],
        };
        q.versions.push(v);
        Object.assign(q, {
          versionId,
          text: it.text,
          textNormalized: it.textNormalized,
          options,
          correctOptionId: v.correctOptionId,
          explanation: it.explanation,
          contentHash: it.contentHash,
        });
      }
      this.audit.push({
        actorTg,
        action: created ? "question.create" : unchanged ? "question.update_meta" : "question.new_version",
        entityType: "question",
        entityId: q.publicId,
      });
      return { publicId: q.publicId, questionId: q.id, versionId: q.versionId, created, unchanged };
    });
  }

  async saveAsset(a: AssetInput): Promise<{ id: string; ref: string }> {
    const existing = this.assets.find((x) => x.sha256 === a.sha256);
    if (existing) return { id: existing.id, ref: existing.ref };
    const id = this.nextId();
    const row = { ...a, id, ref: `A-M${id.padStart(5, "0")}` };
    this.assets.push(row);
    return { id, ref: row.ref };
  }

  async getAssetsByRef(refs: string[]): Promise<Map<string, { id: string }>> {
    return new Map(this.assets.filter((a) => refs.includes(a.ref)).map((a) => [a.ref, { id: a.id }]));
  }

  async createImport(r: Omit<ImportRecord, "id" | "status" | "createdAt">): Promise<string> {
    const id = this.nextId();
    this.imports.set(id, { ...structuredClone(r), id, status: "PREVIEW", createdAt: Date.now() });
    return id;
  }

  async getImport(id: string): Promise<ImportRecord | null> {
    return this.imports.get(id) ?? null;
  }

  async setImportStatus(id: string, status: "COMMITTED" | "DISCARDED"): Promise<void> {
    const r = this.imports.get(id);
    if (r && r.status === "PREVIEW") r.status = status;
  }

  async exportQuestions(filter: ExportFilter): Promise<ExportRow[]> {
    const topic = filter.topicId ? this.topics.find((t) => t.id === filter.topicId) : null;
    return this.questions
      .filter((q) => !filter.status || q.status === filter.status)
      .filter((q) => !filter.tags?.length || q.tags.some((t) => filter.tags!.includes(t)))
      .filter((q) => {
        if (!topic) return true;
        const qt = this.topics.find((t) => t.id === q.topicId)!;
        return qt.path === topic.path || qt.path.startsWith(`${topic.path}.`);
      })
      .slice(0, filter.limit ?? 50000)
      .map((q) => ({
        publicId: q.publicId,
        topicPath: this.topics.find((t) => t.id === q.topicId)!.path,
        title: q.title,
        text: q.text,
        options: q.options.map((o) => o.text),
        correctIndex: q.options.findIndex((o) => o.id === q.correctOptionId),
        explanation: q.explanation,
        difficulty: q.difficulty,
        tags: [...q.tags].sort(),
        sourceRef: q.sourceRef,
        status: q.status,
      }));
  }

  async appendAudit(e: AuditEntry): Promise<void> {
    this.audit.push(e);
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
