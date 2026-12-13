import {
  streakOf,
  type GameSettings,
  type PlayerProgress,
  type QuestionCandidate,
  type SubmissionStatus,
} from "@imat/core";
import { parseGroupSettings, type GroupSettings, type StaffRole } from "@imat/shared";
import { flattenTopics } from "../db/seed-data.ts";
import type {
  AdminRole,
  BotStats,
  AdminUserRow,
  AuditRow,
  ContributorStats,
  Overview,
  RankRow,
  ReportRow,
  SeasonRating,
  TopicStat,
  DailyResult,
  LeaderRow,
  NotificationJob,
  SessionRow,
  SubmissionEventRow,
  SubmissionFilter,
  SubmissionPatch,
  SubmissionPayload,
  SubmissionRow,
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
  submissionId?: string | null;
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
          authorTg: it.authorTg ?? null,
          submissionId: it.submissionId ?? null,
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

  async getAssetById(id: string) {
    const a = this.assets.find((x) => x.id === id);
    return a
      ? { ref: a.ref, storageKey: a.storageKey, mime: a.mime, width: a.width, height: a.height }
      : null;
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
      .filter((q) => !filter.publicId || q.publicId === filter.publicId)
      .filter(
        (q) =>
          !filter.search ||
          [q.text, q.title ?? "", q.publicId].some((v) =>
            v.toLowerCase().includes(filter.search!.toLowerCase()),
          ),
      )
      .sort((a, b) => (filter.newestFirst ? Number(b.id) - Number(a.id) : Number(a.id) - Number(b.id)))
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

  // ───────────────────────── Stage 3 ─────────────────────────

  staff = new Map<string, StaffRole[]>();
  restricted = new Set<string>();
  termsAccepted = new Set<string>();
  activeSubmission = new Map<string, string>();
  submissions = new Map<string, SubmissionRow>();
  submissionEvents: (SubmissionEventRow & { submissionId: string })[] = [];
  loginTokens = new Map<string, { tg: string; expiresAt: number; used: boolean }>();
  sessions = new Map<string, SessionRow>();
  notifications: (NotificationJob & {
    status: "PENDING" | "SENDING" | "SENT" | "FAILED";
    sendAfter: number;
    error?: string;
  })[] = [];
  xpLedger: { tg: string; amount: number; reason: string; sourceType: string; sourceId: string }[] = [];

  async getStaffRoles(tgUserId: string): Promise<StaffRole[]> {
    const fromLegacy = this.admins.get(tgUserId);
    const roles = new Set(this.staff.get(tgUserId) ?? []);
    if (fromLegacy) roles.add(fromLegacy === "OWNER" ? "SUPER_ADMIN" : fromLegacy);
    return [...roles].sort();
  }

  async setStaffRoles(
    tgUserId: string,
    roles: StaffRole[],
    _grantedByTg: string | null = null,
  ): Promise<void> {
    this.staff.set(tgUserId, [...roles]);
    this.admins.delete(tgUserId);
  }

  async isRestricted(tgUserId: string): Promise<boolean> {
    return this.restricted.has(tgUserId) || (this.users.get(tgUserId)?.banned ?? false);
  }

  async hasAcceptedContributionTerms(tgUserId: string): Promise<boolean> {
    return this.termsAccepted.has(tgUserId);
  }

  async acceptContributionTerms(tgUserId: string): Promise<void> {
    this.termsAccepted.add(tgUserId);
  }

  async getActiveSubmission(tgUserId: string): Promise<string | null> {
    return this.activeSubmission.get(tgUserId) ?? null;
  }

  async setActiveSubmission(tgUserId: string, submissionId: string | null): Promise<void> {
    if (submissionId === null) this.activeSubmission.delete(tgUserId);
    else this.activeSubmission.set(tgUserId, submissionId);
  }

  async createSubmission(authorTg: string, payload: SubmissionPayload): Promise<SubmissionRow> {
    const id = this.nextId();
    const u = this.users.get(authorTg);
    const now = Date.now();
    const row: SubmissionRow = {
      id,
      publicId: `S-M${id.padStart(5, "0")}`,
      authorTg,
      authorName: u?.firstName ?? "",
      authorUsername: u?.username ?? null,
      status: "DRAFT",
      payload: structuredClone(payload),
      revision: 0,
      assigneeTg: null,
      duplicateOf: [],
      publishedQuestionPublicId: null,
      createdAt: now,
      updatedAt: now,
      submittedAt: null,
      decidedAt: null,
    };
    this.submissions.set(id, row);
    return structuredClone(row);
  }

  async getSubmission(idOrPublicId: string): Promise<SubmissionRow | null> {
    const row =
      this.submissions.get(idOrPublicId) ??
      [...this.submissions.values()].find((s) => s.publicId === idOrPublicId);
    if (!row) return null;
    const q = this.questions.find((x) => x.submissionId === row.id);
    return structuredClone({ ...row, publishedQuestionPublicId: q?.publicId ?? null });
  }

  async listSubmissions(f: SubmissionFilter): Promise<SubmissionRow[]> {
    let rows = [...this.submissions.values()]
      .filter((s) => !f.statuses?.length || f.statuses.includes(s.status))
      .filter((s) => !f.authorTg || s.authorTg === f.authorTg)
      .filter((s) => !f.assigneeTg || s.assigneeTg === f.assigneeTg)
      .filter((s) => !f.beforeId || Number(s.id) < Number(f.beforeId));
    rows = f.authorTg
      ? rows.sort((a, b) => b.updatedAt - a.updatedAt || Number(b.id) - Number(a.id))
      : rows.sort(
          (a, b) =>
            (a.submittedAt ?? a.createdAt) - (b.submittedAt ?? b.createdAt) || Number(a.id) - Number(b.id),
        );
    const out: SubmissionRow[] = [];
    for (const r of rows.slice(0, Math.min(f.limit ?? 50, 200))) out.push((await this.getSubmission(r.id))!);
    return out;
  }

  async updateSubmission(
    id: string,
    patch: SubmissionPatch,
    expected: { status?: SubmissionStatus; revision?: number },
  ): Promise<SubmissionRow | null> {
    const row = this.submissions.get(id);
    if (!row) return null;
    if (expected.status && row.status !== expected.status) return null;
    if (expected.revision !== undefined && row.revision !== expected.revision) return null;
    if (patch.payload) {
      row.payload = structuredClone(patch.payload);
      row.revision++;
    }
    if (patch.status) row.status = patch.status;
    if (patch.assigneeTg !== undefined) row.assigneeTg = patch.assigneeTg;
    if (patch.duplicateOf) row.duplicateOf = [...patch.duplicateOf];
    if (patch.submittedAt !== undefined) row.submittedAt = patch.submittedAt;
    if (patch.decidedByTg) row.decidedAt = Date.now();
    row.updatedAt = Date.now();
    return this.getSubmission(id);
  }

  async addSubmissionEvent(e: {
    submissionId: string;
    actorTg: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    publicMessage?: string | null;
    internalNote?: string | null;
  }): Promise<void> {
    this.submissionEvents.push({
      id: this.nextId(),
      submissionId: e.submissionId,
      actorTg: e.actorTg,
      actorName: e.actorTg ? (this.users.get(e.actorTg)?.firstName ?? null) : null,
      action: e.action,
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      publicMessage: e.publicMessage ?? null,
      internalNote: e.internalNote ?? null,
      at: Date.now(),
    });
  }

  async listSubmissionEvents(submissionId: string): Promise<SubmissionEventRow[]> {
    return this.submissionEvents
      .filter((e) => e.submissionId === submissionId)
      .map(({ submissionId: _s, ...e }) => ({ ...e }));
  }

  async countSubmissions(
    authorTg: string,
    opts: { statuses?: SubmissionStatus[]; submittedSinceMs?: number; decidedSinceMs?: number },
  ): Promise<number> {
    return [...this.submissions.values()].filter(
      (s) =>
        s.authorTg === authorTg &&
        (!opts.statuses?.length || opts.statuses.includes(s.status)) &&
        (opts.submittedSinceMs === undefined || (s.submittedAt ?? -Infinity) >= opts.submittedSinceMs) &&
        (opts.decidedSinceMs === undefined || (s.decidedAt ?? -Infinity) >= opts.decidedSinceMs),
    ).length;
  }

  async contributorStats(tgUserId: string): Promise<ContributorStats> {
    const mine = [...this.submissions.values()].filter((s) => s.authorTg === tgUserId);
    const n = (...st: SubmissionStatus[]) => mine.filter((s) => st.includes(s.status)).length;
    return {
      drafts: n("DRAFT"),
      pending: n("PENDING_REVIEW", "UNDER_REVIEW", "NEEDS_REVISION"),
      approved: n("APPROVED"),
      rejected: n("REJECTED"),
      total: mine.length,
    };
  }

  async setAssetStatus(assetId: string, status: "PENDING" | "CLEAN" | "REJECTED"): Promise<void> {
    const a = this.assets.find((x) => x.id === assetId);
    if (a) (a as { status?: string }).status = status;
  }

  async createLoginToken(tgUserId: string, tokenHash: string, expiresAt: number): Promise<void> {
    this.loginTokens.set(tokenHash, { tg: tgUserId, expiresAt, used: false });
  }

  async consumeLoginToken(tokenHash: string, now: number): Promise<string | null> {
    const t = this.loginTokens.get(tokenHash);
    if (!t || t.used || t.expiresAt <= now) return null;
    t.used = true;
    return t.tg;
  }

  async createSession(s: { idHash: string; tg: string; csrf: string; expiresAt: number }): Promise<void> {
    this.sessions.set(s.idHash, { tg: s.tg, csrf: s.csrf, expiresAt: s.expiresAt, lastSeenAt: Date.now() });
  }

  async getSession(idHash: string): Promise<SessionRow | null> {
    const s = this.sessions.get(idHash);
    return s ? { ...s } : null;
  }

  async touchSession(idHash: string, expiresAt: number): Promise<void> {
    const s = this.sessions.get(idHash);
    if (s) Object.assign(s, { expiresAt, lastSeenAt: Date.now() });
  }

  async deleteSession(idHash: string): Promise<void> {
    this.sessions.delete(idHash);
  }

  async deleteUserSessions(tgUserId: string): Promise<void> {
    for (const [k, s] of this.sessions) if (s.tg === tgUserId) this.sessions.delete(k);
  }

  async enqueueNotification(
    tgUserId: string,
    kind: string,
    payload: Record<string, unknown>,
    sendAfter?: number,
  ): Promise<void> {
    this.notifications.push({
      id: this.nextId(),
      tg: tgUserId,
      kind,
      payload: structuredClone(payload),
      attempts: 0,
      status: "PENDING",
      sendAfter: sendAfter ?? Date.now(),
    });
  }

  async claimNotifications(limit: number, now: number): Promise<NotificationJob[]> {
    const due = this.notifications
      .filter((n) => n.status === "PENDING" && n.sendAfter <= now)
      .slice(0, limit);
    for (const n of due) {
      n.status = "SENDING";
      n.attempts++;
    }
    return due.map(({ id, tg, kind, payload, attempts }) => ({ id, tg, kind, payload, attempts }));
  }

  async completeNotification(
    id: string,
    result: { ok: true } | { ok: false; error: string; retryAt: number | null },
  ): Promise<void> {
    const n = this.notifications.find((x) => x.id === id);
    if (!n) return;
    if (result.ok) n.status = "SENT";
    else if (result.retryAt !== null)
      Object.assign(n, { status: "PENDING", sendAfter: result.retryAt, error: result.error });
    else Object.assign(n, { status: "FAILED", error: result.error });
  }

  async awardXp(
    tgUserId: string,
    amount: number,
    reason: string,
    source: { type: string; id: string },
    levelFor: (xp: number) => number,
  ): Promise<{ awarded: boolean; xp: number; level: number; prevLevel: number }> {
    const dup = this.xpLedger.some(
      (x) =>
        x.tg === tgUserId && x.reason === reason && x.sourceType === source.type && x.sourceId === source.id,
    );
    const u = this.users.get(tgUserId) ?? { tgUserId, firstName: "", xp: 0, level: 1, banned: false };
    const prevLevel = u.level;
    if (!dup) {
      this.xpLedger.push({ tg: tgUserId, amount, reason, sourceType: source.type, sourceId: source.id });
      u.xp += amount;
    }
    u.level = levelFor(u.xp);
    this.users.set(tgUserId, u);
    return { awarded: !dup, xp: u.xp, level: u.level, prevLevel };
  }

  daily = new Map<string, DailyResult>();

  private nameOf(tg: string): string {
    return this.users.get(tg)?.firstName ?? tg;
  }

  async groupLeaderboard(chatId: string, sinceMs: number | null, limit: number): Promise<LeaderRow[]> {
    const groupId = this.groups.get(chatId)?.id;
    const sum = new Map<string, LeaderRow>();
    for (const g of this.games.values()) {
      if (g.groupId !== groupId || g.status !== "FINISHED" || (sinceMs && (g.finishedAt ?? 0) < sinceMs))
        continue;
      for (const r of this.results.get(g.id) ?? []) {
        const row = sum.get(r.tgUserId) ?? {
          tg: r.tgUserId,
          name: this.nameOf(r.tgUserId),
          points: 0,
          games: 0,
        };
        row.points += r.points;
        row.games += 1;
        sum.set(r.tgUserId, row);
      }
    }
    return [...sum.values()].sort((a, b) => b.points - a.points).slice(0, limit);
  }

  async xpLeaderboard(limit: number): Promise<LeaderRow[]> {
    return [...this.users.values()]
      .filter((u) => u.xp > 0 && !u.banned)
      .sort((a, b) => b.xp - a.xp)
      .slice(0, limit)
      .map((u) => ({ tg: u.tgUserId, name: u.firstName, points: u.xp, games: 0 }));
  }

  async xpRank(tgUserId: string): Promise<number | null> {
    const me = this.users.get(tgUserId);
    if (!me || me.xp <= 0) return null;
    return 1 + [...this.users.values()].filter((u) => u.xp > me.xp && !u.banned).length;
  }

  async saveDailyResult(day: string, tgUserId: string, r: DailyResult): Promise<boolean> {
    const key = `${day}:${tgUserId}`;
    if (this.daily.has(key)) return false;
    this.daily.set(key, { ...r });
    return true;
  }

  async getDailyResult(day: string, tgUserId: string): Promise<DailyResult | null> {
    return this.daily.get(`${day}:${tgUserId}`) ?? null;
  }

  async dailyLeaderboard(day: string, limit: number): Promise<LeaderRow[]> {
    return [...this.daily.entries()]
      .filter(([k]) => k.startsWith(`${day}:`))
      .sort(([, a], [, b]) => b.points - a.points || a.totalMs - b.totalMs)
      .slice(0, limit)
      .map(([k, v]) => ({
        tg: k.slice(day.length + 1),
        name: this.nameOf(k.slice(day.length + 1)),
        points: v.points,
        games: v.correct,
      }));
  }

  // ───────────── progression, reports, administration ─────────────

  ratings = new Map<string, SeasonRating & { ordinal: number; season: string; tg: string }>();
  topicRows = new Map<string, TopicStat>();
  achievements = new Map<string, string[]>();
  survival = new Map<string, number>();
  reports: { publicId: string; tg: string; reason: string; status: string }[] = [];
  chatSettings: { chatId: string; kind: string; payload: Record<string, unknown> }[] = [];
  flags: { tg: string; status: string }[] = [];
  ratedGames = new Set<string>();

  async getSeasonRating(season: string, tg: string): Promise<SeasonRating | null> {
    const r = this.ratings.get(`${season}|${tg}`);
    return r ? { mu: r.mu, sigma: r.sigma, ratedGames: r.ratedGames } : null;
  }

  async getPreviousRating(season: string, tg: string): Promise<SeasonRating | null> {
    const prev = [...this.ratings.values()]
      .filter((r) => r.tg === tg && r.season < season)
      .sort((a, b) => b.season.localeCompare(a.season))[0];
    return prev ? { mu: prev.mu, sigma: prev.sigma, ratedGames: prev.ratedGames } : null;
  }

  async saveSeasonRating(season: string, tg: string, r: SeasonRating & { ordinal: number }): Promise<void> {
    this.ratings.set(`${season}|${tg}`, { ...r, season, tg });
  }

  private placed(season: string, minGames: number) {
    return [...this.ratings.values()]
      .filter((r) => r.season === season && r.ratedGames >= minGames && !this.users.get(r.tg)?.banned)
      .sort((a, b) => b.ordinal - a.ordinal);
  }

  async seasonBoard(season: string, minGames: number, limit: number): Promise<RankRow[]> {
    return this.placed(season, minGames)
      .slice(0, limit)
      .map((r) => ({ tg: r.tg, name: this.nameOf(r.tg), ordinal: r.ordinal, ratedGames: r.ratedGames }));
  }

  async seasonPosition(season: string, tg: string, minGames: number) {
    const list = this.placed(season, minGames);
    const position = list.findIndex((r) => r.tg === tg);
    return position < 0 ? null : { position, total: list.length };
  }

  async markGameRated(gameId: string): Promise<void> {
    this.ratedGames.add(gameId);
  }

  async addTopicStats(
    tg: string,
    topic: string,
    answered: number,
    correct: number,
    totalMs: number,
  ): Promise<void> {
    const key = `${tg}|${topic}`;
    const row = this.topicRows.get(key) ?? { topic, answered: 0, correct: 0, totalMs: 0 };
    row.answered += answered;
    row.correct += correct;
    row.totalMs += totalMs;
    this.topicRows.set(key, row);
  }

  async topicStats(tg: string): Promise<TopicStat[]> {
    return [...this.topicRows.entries()]
      .filter(([k]) => k.startsWith(`${tg}|`))
      .map(([, v]) => ({ ...v }))
      .sort((a, b) => b.answered - a.answered);
  }

  async playerProgress(tg: string, today: string): Promise<PlayerProgress> {
    const played = [...this.results.values()].filter((rows) => rows.some((r) => r.tgUserId === tg));
    return {
      games: played.length,
      wins: played.filter((rows) => rows.length > 1 && rows.some((r) => r.tgUserId === tg && r.rank === 1))
        .length,
      correct: (await this.topicStats(tg)).reduce((s, r) => s + r.correct, 0),
      dailyStreak: streakOf(
        [...this.daily.keys()].filter((k) => k.endsWith(`:${tg}`)).map((k) => k.slice(0, 10)),
        today,
      ),
      survivalBest: this.survival.get(tg) ?? 0,
      approvedQuestions: [...this.submissions.values()].filter(
        (s) => s.authorTg === tg && s.status === "APPROVED",
      ).length,
    };
  }

  async awardAchievement(tg: string, code: string): Promise<boolean> {
    const list = this.achievements.get(tg) ?? [];
    if (list.includes(code)) return false;
    this.achievements.set(tg, [...list, code]);
    return true;
  }

  async listAchievements(tg: string): Promise<string[]> {
    return this.achievements.get(tg) ?? [];
  }

  async saveSurvival(tg: string, score: number): Promise<boolean> {
    if ((this.survival.get(tg) ?? -1) >= score) return false;
    this.survival.set(tg, score);
    return true;
  }

  async survivalBoard(limit: number) {
    return [...this.survival.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([tg, best]) => ({ tg, name: this.nameOf(tg), points: best, games: 0 }));
  }

  async createReport(publicId: string, tg: string, reason: string): Promise<number | null> {
    if (!this.questions.some((q) => q.publicId === publicId)) return null;
    if (this.reports.some((r) => r.publicId === publicId && r.tg === tg && r.status === "OPEN")) return null;
    this.reports.push({ publicId, tg, reason, status: "OPEN" });
    return this.reports.filter((r) => r.publicId === publicId && r.status === "OPEN").length;
  }

  async listReports(): Promise<ReportRow[]> {
    const open = this.reports.filter((r) => r.status === "OPEN");
    return [...new Set(open.map((r) => r.publicId))].map((publicId) => {
      const q = this.questions.find((x) => x.publicId === publicId)!;
      const mine = open.filter((r) => r.publicId === publicId);
      return {
        publicId,
        snippet: q.text.slice(0, 160),
        status: q.status,
        count: mine.length,
        reasons: mine.map((r) => r.reason),
      };
    });
  }

  async resolveReports(publicId: string, status: "RESOLVED" | "DISMISSED"): Promise<void> {
    for (const r of this.reports) if (r.publicId === publicId && r.status === "OPEN") r.status = status;
  }

  async setQuestionStatus(publicId: string, status: "DRAFT" | "PUBLISHED" | "ARCHIVED"): Promise<void> {
    const q = this.questions.find((x) => x.publicId === publicId);
    if (q) q.status = status;
  }

  async updateGroupSettings(chatId: string, patch: Record<string, unknown>): Promise<void> {
    const g = this.groups.get(chatId);
    if (g) g.settings = { ...(g.settings as object), ...patch };
  }

  async activeGroups() {
    return [...this.groups.entries()].map(([chatId, g]) => ({
      chatId,
      settings: g.settings,
      timezone: "Asia/Tehran",
    }));
  }

  async enqueueChatNotification(
    chatId: string,
    kind: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.enqueueNotification(chatId, kind, payload);
  }

  async searchUsers(q: string, limit: number): Promise<AdminUserRow[]> {
    const needle = q.toLowerCase();
    const out: AdminUserRow[] = [];
    for (const u of this.users.values()) {
      if (needle && !`${u.firstName} ${u.username ?? ""} ${u.tgUserId}`.toLowerCase().includes(needle))
        continue;
      out.push({
        tg: u.tgUserId,
        name: u.firstName,
        username: u.username ?? null,
        xp: u.xp,
        level: u.level,
        games: [...this.results.values()].filter((rows) => rows.some((r) => r.tgUserId === u.tgUserId))
          .length,
        banned: u.banned,
        restricted: this.restricted.has(u.tgUserId),
        roles: await this.getStaffRoles(u.tgUserId),
        openFlags: this.flags.filter((f) => f.tg === u.tgUserId && f.status === "OPEN").length,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  async setUserRestrictions(tg: string, patch: { banned?: boolean; restricted?: boolean }): Promise<void> {
    const u = this.users.get(tg);
    if (u && patch.banned !== undefined) u.banned = patch.banned;
    if (patch.restricted === true) this.restricted.add(tg);
    if (patch.restricted === false) this.restricted.delete(tg);
  }

  async anonymizeUser(tg: string): Promise<void> {
    const u = this.users.get(tg);
    if (u)
      Object.assign(u, { firstName: "Deleted user", lastName: null, username: null, languageCode: null });
    this.activeSubmission.delete(tg);
    await this.deleteUserSessions(tg);
  }

  async expireDrafts(olderThanMs: number): Promise<number> {
    let n = 0;
    for (const s of this.submissions.values()) {
      if (s.status === "DRAFT" && s.updatedAt < olderThanMs) {
        s.status = "ARCHIVED";
        n++;
      }
    }
    return n;
  }

  async flagFastAnswerers(minAnswers: number, medianMs: number): Promise<number> {
    let n = 0;
    for (const tg of new Set(this.answers.map((a) => a.tgUserId))) {
      const ms = this.answers
        .filter((a) => a.tgUserId === tg && a.correct)
        .map((a) => a.latencyMs)
        .sort((a, b) => a - b);
      if (
        ms.length >= minAnswers &&
        ms[Math.floor(ms.length / 2)]! < medianMs &&
        !this.flags.some((f) => f.tg === tg)
      ) {
        this.flags.push({ tg, status: "OPEN" });
        n++;
      }
    }
    return n;
  }

  async clearFlags(tg: string): Promise<void> {
    for (const f of this.flags) if (f.tg === tg) f.status = "CLEARED";
  }

  async listAudit(limit: number): Promise<AuditRow[]> {
    return this.audit
      .slice(-limit)
      .reverse()
      .map((a) => ({
        actor: a.actorTg,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        at: Date.now(),
      }));
  }

  async overview(): Promise<Overview> {
    return {
      users: this.users.size,
      activeWeek: this.users.size,
      questions: this.questions.filter((q) => q.status === "PUBLISHED").length,
      drafts: this.questions.filter((q) => q.status === "DRAFT").length,
      pendingSubmissions: [...this.submissions.values()].filter(
        (s) => s.status === "PENDING_REVIEW" || s.status === "UNDER_REVIEW",
      ).length,
      games: this.games.size,
      gamesWeek: this.games.size,
      openReports: this.reports.filter((r) => r.status === "OPEN").length,
    };
  }

  async gameQuestionIds(shortId: string): Promise<string[]> {
    const g = [...this.games.values()].find((x) => x.shortId === shortId && x.status === "FINISHED");
    return (g?.questions ?? []).flatMap(
      (gq) =>
        this.questions.find((q) => q.versions.some((v) => v.versionId === gq.versionId))?.publicId ?? [],
    );
  }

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
