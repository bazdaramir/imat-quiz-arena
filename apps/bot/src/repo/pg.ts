import { randomInt } from "node:crypto";
import type { GameSettings, QuestionCandidate } from "@imat/core";
import { parseGroupSettings } from "@imat/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { LocalAssetStore, type AssetStore } from "../assets/store.ts";
import type { Db } from "../db/client.ts";
import * as t from "../db/schema.ts";
import type {
  AdminRole,
  BotStats,
  DbGameStatus,
  AssetInput,
  AuditEntry,
  ExportFilter,
  ExportRow,
  ImportRecord,
  PlayerResultRow,
  QuestionContent,
  QuestionWrite,
  QuestionWriteResult,
  Repo,
  TgUserInfo,
  TopicRow,
  UserSummary,
  XpUpdate,
} from "./types.ts";

const userIdOf = (tg: string) => sql`(SELECT id FROM users WHERE tg_user_id = ${tg}::bigint)`;
const date = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms));
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const randomRef = () => Array.from({ length: 6 }, () => CROCKFORD[randomInt(32)]).join("");

export class PgRepo implements Repo {
  private topicCache: { at: number; rows: TopicRow[] } | null = null;

  private readonly store: AssetStore;

  constructor(
    private readonly db: Db,
    store: AssetStore | string,
  ) {
    this.store = typeof store === "string" ? new LocalAssetStore(store) : store;
  }

  async upsertUser(u: TgUserInfo): Promise<void> {
    await this.db
      .insert(t.users)
      .values({
        tgUserId: Number(u.tgUserId),
        username: u.username ?? null,
        firstName: u.firstName,
        lastName: u.lastName ?? null,
        languageCode: u.languageCode ?? null,
      })
      .onConflictDoUpdate({
        target: t.users.tgUserId,
        set: {
          username: u.username ?? null,
          firstName: u.firstName,
          lastName: u.lastName ?? null,
          languageCode: u.languageCode ?? null,
          lastSeenAt: new Date(),
        },
      });
  }

  async upsertGroup(g: { tgChatId: string; title: string; type: string }, defaultTz: string) {
    const [row] = await this.db
      .insert(t.groups)
      .values({ tgChatId: Number(g.tgChatId), title: g.title, type: g.type, timezone: defaultTz })
      .onConflictDoUpdate({
        target: t.groups.tgChatId,
        set: { title: g.title, type: g.type, isActive: true },
      })
      .returning({ id: t.groups.id, settings: t.groups.settings, timezone: t.groups.timezone });
    return { groupId: String(row!.id), settings: parseGroupSettings(row!.settings, row!.timezone) };
  }

  async markMemberSeen(groupId: string, tgUserId: string): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO group_members_seen (group_id, user_id)
      SELECT ${groupId}::bigint, id FROM users WHERE tg_user_id = ${tgUserId}::bigint
      ON CONFLICT DO NOTHING`);
  }

  async isBanned(tgUserId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ b: t.users.isBanned })
      .from(t.users)
      .where(eq(t.users.tgUserId, Number(tgUserId)));
    return row?.b ?? false;
  }

  async getAdminRole(tgUserId: string): Promise<AdminRole | null> {
    const [row] = await this.db
      .select({ role: t.admins.role })
      .from(t.admins)
      .innerJoin(t.users, eq(t.users.id, t.admins.userId))
      .where(eq(t.users.tgUserId, Number(tgUserId)));
    return row?.role ?? null;
  }

  async listTopics(): Promise<TopicRow[]> {
    if (this.topicCache && Date.now() - this.topicCache.at < 60_000) return this.topicCache.rows;
    const rows = await this.db
      .select({ id: t.topics.id, name: t.topics.name, slug: t.topics.slug, path: t.topics.path })
      .from(t.topics)
      .where(sql`${t.topics.archivedAt} IS NULL`)
      .orderBy(t.topics.path);
    const byPath = new Map(rows.map((r) => [r.path, r]));
    const out = rows.map((r) => {
      const parts = r.path.split(".");
      const names = parts.map((_, i) => byPath.get(parts.slice(0, i + 1).join("."))?.name ?? "");
      return {
        id: String(r.id),
        name: r.name,
        slug: r.slug,
        path: r.path,
        label: names.slice(-2).join(" › "),
      };
    });
    this.topicCache = { at: Date.now(), rows: out };
    return out;
  }

  async listCandidates(topicId: string | null): Promise<QuestionCandidate[]> {
    const res = await this.db.execute<{
      question_id: number;
      version_id: number;
      difficulty: number | null;
    }>(sql`
      SELECT q.id AS question_id, q.current_version_id AS version_id, q.difficulty
      FROM questions q
      JOIN topics tp ON tp.id = q.topic_id
      WHERE q.status = 'PUBLISHED' AND q.current_version_id IS NOT NULL
        ${topicId ? sql`AND tp.path <@ (SELECT path FROM topics WHERE id = ${topicId}::bigint)` : sql``}`);
    return res.rows.map((r) => ({
      questionId: String(r.question_id),
      questionVersionId: String(r.version_id),
      difficulty: r.difficulty,
    }));
  }

  async getQuestionContents(versionIds: string[]): Promise<Map<string, QuestionContent>> {
    const out = new Map<string, QuestionContent>();
    if (versionIds.length === 0) return out;
    const ids = versionIds.map(Number);
    const rows = await this.db
      .select({
        versionId: t.questionVersions.id,
        questionId: t.questions.id,
        publicId: t.questions.publicId,
        text: t.questionVersions.text,
        options: t.questionVersions.options,
        correct: t.questionVersions.correctOptionId,
        explanation: t.questionVersions.explanation,
        topicName: t.topics.name,
        author: t.users.username,
      })
      .from(t.questionVersions)
      .innerJoin(t.questions, eq(t.questions.id, t.questionVersions.questionId))
      .innerJoin(t.topics, eq(t.topics.id, t.questions.topicId))
      .leftJoin(t.users, eq(t.users.id, t.questions.authorUserId))
      .where(inArray(t.questionVersions.id, ids));
    const assetRows = await this.db
      .select({
        versionId: t.questionVersionAssets.versionId,
        ref: t.assets.ref,
        key: t.assets.storageKey,
        mime: t.assets.mime,
        width: t.assets.width,
        height: t.assets.height,
      })
      .from(t.questionVersionAssets)
      .innerJoin(t.assets, eq(t.assets.id, t.questionVersionAssets.assetId))
      .where(inArray(t.questionVersionAssets.versionId, ids));
    const assetsByVersion = new Map<number, QuestionContent["assets"]>();
    for (const a of assetRows) {
      const bytes = await this.store.get(a.key);
      if (!bytes) continue;
      const map = assetsByVersion.get(a.versionId) ?? {};
      map[a.ref] = {
        dataUri: `data:${a.mime};base64,${bytes.toString("base64")}`,
        width: a.width ?? 800,
        height: a.height ?? 450,
      };
      assetsByVersion.set(a.versionId, map);
    }
    for (const r of rows) {
      out.set(String(r.versionId), {
        questionId: String(r.questionId),
        publicId: r.publicId,
        versionId: String(r.versionId),
        topicLabel: r.topicName,
        text: r.text,
        options: r.options,
        correctOptionId: r.correct,
        explanation: r.explanation,
        authorUsername: r.author ?? null,
        assets: assetsByVersion.get(r.versionId) ?? {},
      });
    }
    return out;
  }

  async recentSeenQuestionIds(tgUserIds: string[], lastGames: number): Promise<Set<string>> {
    if (tgUserIds.length === 0) return new Set();
    const res = await this.db.execute<{ question_id: number }>(sql`
      WITH recent AS (
        SELECT gp.game_id FROM (
          SELECT gp.game_id, row_number() OVER (PARTITION BY gp.user_id ORDER BY gp.game_id DESC) AS rn
          FROM game_players gp JOIN users u ON u.id = gp.user_id
          WHERE u.tg_user_id = ANY(${`{${tgUserIds.map((x) => BigInt(x).toString()).join(",")}}`}::bigint[])
        ) gp WHERE gp.rn <= ${lastGames}
      )
      SELECT DISTINCT qv.question_id FROM game_questions gq
      JOIN question_versions qv ON qv.id = gq.question_version_id
      WHERE gq.game_id IN (SELECT game_id FROM recent)`);
    return new Set(res.rows.map((r) => String(r.question_id)));
  }

  async findDuplicates(
    textNormalized: string,
    threshold: number,
    excludePublicId?: string | null,
  ): Promise<string[]> {
    const res = await this.db.execute<{ public_id: string }>(sql`
      SELECT DISTINCT q.public_id FROM question_versions qv
      JOIN questions q ON q.current_version_id = qv.id
      WHERE q.status IN ('PUBLISHED', 'DRAFT')
        AND similarity(qv.text_normalized, ${textNormalized}) > ${threshold}
        ${excludePublicId ? sql`AND q.public_id <> ${excludePublicId}` : sql``}
      LIMIT 5`);
    return res.rows.map((r) => r.public_id);
  }

  async findQuestionByPublicId(
    publicId: string,
  ): Promise<{ questionId: string; contentHash: string } | null> {
    const [row] = await this.db
      .select({ id: t.questions.id, hash: t.questionVersions.contentHash })
      .from(t.questions)
      .innerJoin(t.questionVersions, eq(t.questionVersions.id, t.questions.currentVersionId))
      .where(eq(t.questions.publicId, publicId));
    return row ? { questionId: String(row.id), contentHash: row.hash } : null;
  }

  async saveQuestions(items: QuestionWrite[], actorTg: string | null): Promise<QuestionWriteResult[]> {
    return this.db.transaction(async (tx) => {
      const actor = actorTg
        ? ((
            await tx
              .select({ id: t.users.id })
              .from(t.users)
              .where(eq(t.users.tgUserId, Number(actorTg)))
          )[0]?.id ?? null)
        : null;
      const results: QuestionWriteResult[] = [];
      for (const it of items) {
        const options = it.options.map((text, i) => ({ id: `o${i + 1}`, text }));
        let questionId: number;
        let publicId: string;
        let created = false;
        let prevVersion = 0;
        let prevHash: string | null = null;
        let before: unknown = null;
        if (it.publicId) {
          const [q] = await tx
            .select({
              id: t.questions.id,
              status: t.questions.status,
              topicId: t.questions.topicId,
              difficulty: t.questions.difficulty,
              title: t.questions.title,
              hash: t.questionVersions.contentHash,
              version: t.questionVersions.version,
            })
            .from(t.questions)
            .innerJoin(t.questionVersions, eq(t.questionVersions.id, t.questions.currentVersionId))
            .where(eq(t.questions.publicId, it.publicId));
          if (!q) throw new Error(`question ${it.publicId} not found`);
          questionId = q.id;
          publicId = it.publicId;
          prevVersion = q.version;
          prevHash = q.hash;
          before = {
            status: q.status,
            topicId: q.topicId,
            difficulty: q.difficulty,
            title: q.title,
            contentHash: q.hash,
          };
          await tx
            .update(t.questions)
            .set({
              topicId: Number(it.topicId),
              title: it.title,
              status: it.status,
              difficulty: it.difficulty,
              sourceRef: it.sourceRef,
              updatedAt: new Date(),
              archivedAt: it.status === "ARCHIVED" ? new Date() : null,
            })
            .where(eq(t.questions.id, questionId));
        } else {
          publicId = await this.uniqueRef(tx, "Q");
          const [q] = await tx
            .insert(t.questions)
            .values({
              publicId,
              topicId: Number(it.topicId),
              title: it.title,
              status: it.status,
              source: it.source,
              sourceRef: it.sourceRef,
              difficulty: it.difficulty,
              authorUserId: it.source === "USER" ? actor : null,
            })
            .returning({ id: t.questions.id });
          questionId = q!.id;
          created = true;
          await tx.insert(t.questionStats).values({ questionId });
        }
        const unchanged = prevHash === it.contentHash;
        let versionId: number;
        if (unchanged) {
          const [q] = await tx
            .select({ v: t.questions.currentVersionId })
            .from(t.questions)
            .where(eq(t.questions.id, questionId));
          versionId = q!.v!;
        } else {
          const [v] = await tx
            .insert(t.questionVersions)
            .values({
              questionId,
              version: prevVersion + 1,
              text: it.text,
              textNormalized: it.textNormalized,
              options,
              correctOptionId: options[it.correctIndex]!.id,
              explanation: it.explanation,
              lang: it.lang,
              contentHash: it.contentHash,
              changeNote: it.changeNote,
              createdBy: actor,
            })
            .returning({ id: t.questionVersions.id });
          versionId = v!.id;
          if (it.assetIds.length) {
            await tx
              .insert(t.questionVersionAssets)
              .values(it.assetIds.map((a) => ({ versionId, assetId: Number(a) })))
              .onConflictDoNothing();
          }
          await tx
            .update(t.questions)
            .set({ currentVersionId: versionId })
            .where(eq(t.questions.id, questionId));
        }
        // Tags: replace the set.
        await tx.delete(t.questionTags).where(eq(t.questionTags.questionId, questionId));
        for (const slug of it.tags) {
          const [tag] = await tx
            .insert(t.tags)
            .values({ slug, name: slug })
            .onConflictDoUpdate({ target: t.tags.slug, set: { slug } })
            .returning({ id: t.tags.id });
          await tx.insert(t.questionTags).values({ questionId, tagId: tag!.id }).onConflictDoNothing();
        }
        await tx.insert(t.auditLog).values({
          actorUserId: actor,
          action: created ? "question.create" : unchanged ? "question.update_meta" : "question.new_version",
          entityType: "question",
          entityId: publicId,
          before,
          after: {
            status: it.status,
            topicId: it.topicId,
            difficulty: it.difficulty,
            title: it.title,
            contentHash: it.contentHash,
            tags: it.tags,
          },
        });
        results.push({
          publicId,
          questionId: String(questionId),
          versionId: String(versionId),
          created,
          unchanged: !created && unchanged,
        });
      }
      return results;
    });
  }

  /** Random human-friendly id: prefix + 6 Crockford base32 chars, retried on collision. */
  private async uniqueRef(tx: Pick<Db, "select">, prefix: "Q" | "A"): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const ref = `${prefix}-${randomRef()}`;
      const table = prefix === "Q" ? t.questions : t.assets;
      const col = prefix === "Q" ? t.questions.publicId : t.assets.ref;
      const [hit] = await tx.select({ x: col }).from(table).where(eq(col, ref));
      if (!hit) return ref;
    }
    throw new Error("could not allocate a unique id");
  }

  async saveAsset(a: AssetInput): Promise<{ id: string; ref: string }> {
    const [existing] = await this.db
      .select({ id: t.assets.id, ref: t.assets.ref })
      .from(t.assets)
      .where(eq(t.assets.sha256, a.sha256));
    if (existing) return { id: String(existing.id), ref: existing.ref };
    const ref = await this.uniqueRef(this.db, "A");
    const [row] = await this.db
      .insert(t.assets)
      .values({
        ref,
        sha256: a.sha256,
        mime: a.mime,
        bytes: a.bytes,
        width: a.width,
        height: a.height,
        storageKey: a.storageKey,
        storage: a.storage,
        uploadedBy: a.uploadedByTg ? sql`${userIdOf(a.uploadedByTg)}` : null,
      })
      .returning({ id: t.assets.id, ref: t.assets.ref });
    return { id: String(row!.id), ref: row!.ref };
  }

  async getAssetsByRef(refs: string[]): Promise<Map<string, { id: string }>> {
    if (refs.length === 0) return new Map();
    const rows = await this.db
      .select({ id: t.assets.id, ref: t.assets.ref })
      .from(t.assets)
      .where(inArray(t.assets.ref, refs));
    return new Map(rows.map((r) => [r.ref, { id: String(r.id) }]));
  }

  async createImport(r: Omit<ImportRecord, "id" | "status" | "createdAt">): Promise<string> {
    const [row] = await this.db
      .insert(t.questionImports)
      .values({
        uploadedBy: r.uploadedByTg ? sql`${userIdOf(r.uploadedByTg)}` : null,
        fileName: r.fileName,
        format: r.format,
        report: r.report,
        items: r.items,
      })
      .returning({ id: t.questionImports.id });
    return String(row!.id);
  }

  async getImport(id: string): Promise<ImportRecord | null> {
    if (!/^\d+$/.test(id)) return null;
    const [row] = await this.db
      .select({
        id: t.questionImports.id,
        fileName: t.questionImports.fileName,
        format: t.questionImports.format,
        status: t.questionImports.status,
        report: t.questionImports.report,
        items: t.questionImports.items,
        createdAt: t.questionImports.createdAt,
        uploadedBy: t.users.tgUserId,
      })
      .from(t.questionImports)
      .leftJoin(t.users, eq(t.users.id, t.questionImports.uploadedBy))
      .where(eq(t.questionImports.id, Number(id)));
    if (!row) return null;
    return {
      id: String(row.id),
      fileName: row.fileName,
      format: row.format,
      status: row.status,
      report: row.report,
      items: row.items as QuestionWrite[],
      uploadedByTg: row.uploadedBy === null ? null : String(row.uploadedBy),
      createdAt: row.createdAt.getTime(),
    };
  }

  async setImportStatus(id: string, status: "COMMITTED" | "DISCARDED"): Promise<void> {
    await this.db
      .update(t.questionImports)
      .set({ status, committedAt: status === "COMMITTED" ? new Date() : null })
      .where(and(eq(t.questionImports.id, Number(id)), eq(t.questionImports.status, "PREVIEW")));
  }

  async exportQuestions(filter: ExportFilter): Promise<ExportRow[]> {
    const res = await this.db.execute<{
      public_id: string;
      path: string;
      title: string | null;
      text: string;
      options: { id: string; text: string }[];
      correct_option_id: string;
      explanation: string | null;
      difficulty: number | null;
      source_ref: string | null;
      status: ExportRow["status"];
      tags: string[] | null;
    }>(sql`
      SELECT q.public_id, tp.path::text AS path, q.title, qv.text, qv.options, qv.correct_option_id, qv.explanation,
             q.difficulty, q.source_ref, q.status,
             (SELECT array_agg(tg.slug ORDER BY tg.slug) FROM question_tags qt JOIN tags tg ON tg.id = qt.tag_id WHERE qt.question_id = q.id) AS tags
      FROM questions q
      JOIN question_versions qv ON qv.id = q.current_version_id
      JOIN topics tp ON tp.id = q.topic_id
      WHERE TRUE
        ${filter.topicId ? sql`AND tp.path <@ (SELECT path FROM topics WHERE id = ${filter.topicId}::bigint)` : sql``}
        ${filter.status ? sql`AND q.status = ${filter.status}` : sql``}
        ${filter.tags?.length ? sql`AND EXISTS (SELECT 1 FROM question_tags qt JOIN tags tg ON tg.id = qt.tag_id WHERE qt.question_id = q.id AND tg.slug = ANY(${`{${filter.tags.join(",")}}`}::text[]))` : sql``}
      ORDER BY q.id
      LIMIT ${filter.limit ?? 50000}`);
    return res.rows.map((r) => ({
      publicId: r.public_id,
      topicPath: r.path,
      title: r.title,
      text: r.text,
      options: r.options.map((o) => o.text),
      correctIndex: r.options.findIndex((o) => o.id === r.correct_option_id),
      explanation: r.explanation,
      difficulty: r.difficulty,
      tags: r.tags ?? [],
      sourceRef: r.source_ref,
      status: r.status,
    }));
  }

  async appendAudit(e: AuditEntry): Promise<void> {
    await this.db.insert(t.auditLog).values({
      actorUserId: e.actorTg ? sql`${userIdOf(e.actorTg)}` : null,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      before: e.before ?? null,
      after: e.after ?? null,
    });
  }

  async getRenderCache(key: string): Promise<string | null> {
    const [row] = await this.db
      .select({ f: t.renderCache.tgFileId })
      .from(t.renderCache)
      .where(eq(t.renderCache.key, key));
    return row?.f ?? null;
  }

  async setRenderCache(key: string, fileId: string): Promise<void> {
    await this.db
      .insert(t.renderCache)
      .values({ key, tgFileId: fileId })
      .onConflictDoUpdate({ target: t.renderCache.key, set: { tgFileId: fileId } });
  }

  async getGameSettings(shortId: string): Promise<GameSettings | null> {
    const [row] = await this.db
      .select({ s: t.games.settings })
      .from(t.games)
      .where(eq(t.games.shortId, shortId));
    return (row?.s as GameSettings | undefined) ?? null;
  }

  async createGame(g: {
    shortId: string;
    groupId: string;
    starterTgId: string;
    settings: GameSettings;
  }): Promise<string> {
    const res = await this.db.execute<{ id: number }>(sql`
      INSERT INTO games (short_id, group_id, settings, starter_user_id)
      VALUES (${g.shortId}, ${g.groupId}::bigint, ${JSON.stringify(g.settings)}::jsonb, ${userIdOf(g.starterTgId)})
      RETURNING id`);
    return String(res.rows[0]!.id);
  }

  async updateGame(
    gameId: string,
    f: {
      status?: DbGameStatus;
      startedAt?: number;
      finishedAt?: number;
      lobbyMessageId?: number;
      endReason?: string;
    },
  ): Promise<void> {
    const set = Object.fromEntries(
      Object.entries({
        status: f.status,
        startedAt: date(f.startedAt),
        finishedAt: date(f.finishedAt),
        lobbyMessageId: f.lobbyMessageId,
        endReason: f.endReason,
      }).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(set).length === 0) return;
    await this.db
      .update(t.games)
      .set(set)
      .where(eq(t.games.id, Number(gameId)));
  }

  async appendGameEvent(gameId: string, type: string, payload: unknown, at: number): Promise<void> {
    await this.db.insert(t.gameEvents).values({ gameId: Number(gameId), type, payload, at: new Date(at) });
  }

  async saveGameQuestions(
    gameId: string,
    rows: { qIndex: number; versionId: string; optionOrder: string[] }[],
  ) {
    if (rows.length === 0) return;
    await this.db
      .insert(t.gameQuestions)
      .values(
        rows.map((r) => ({
          gameId: Number(gameId),
          qIndex: r.qIndex,
          questionVersionId: Number(r.versionId),
          optionOrder: r.optionOrder,
        })),
      )
      .onConflictDoNothing();
  }

  async markQuestionOpened(
    gameId: string,
    qIndex: number,
    openedAt: number,
    messageId: number,
  ): Promise<void> {
    await this.db
      .update(t.gameQuestions)
      .set({ openedAt: new Date(openedAt), messageId, closedAt: null })
      .where(and(eq(t.gameQuestions.gameId, Number(gameId)), eq(t.gameQuestions.qIndex, qIndex)));
  }

  async markQuestionClosed(
    gameId: string,
    qIndex: number,
    closedAt: number,
    points: { tgUserId: string; points: number }[],
  ) {
    await this.db.transaction(async (tx) => {
      await tx
        .update(t.gameQuestions)
        .set({ closedAt: new Date(closedAt) })
        .where(and(eq(t.gameQuestions.gameId, Number(gameId)), eq(t.gameQuestions.qIndex, qIndex)));
      for (const p of points.filter((x) => x.points > 0)) {
        await tx.execute(sql`
          UPDATE answers SET points = ${p.points}
          WHERE game_id = ${gameId}::bigint AND q_index = ${qIndex} AND user_id = ${userIdOf(p.tgUserId)}`);
      }
    });
  }

  async insertAnswer(a: {
    gameId: string;
    qIndex: number;
    tgUserId: string;
    optionId: string;
    receivedAt: number;
    latencyMs: number;
    correct: boolean;
  }): Promise<boolean> {
    const res = await this.db.execute(sql`
      INSERT INTO answers (game_id, q_index, user_id, option_id, received_at, latency_ms, correct)
      VALUES (${a.gameId}::bigint, ${a.qIndex}, ${userIdOf(a.tgUserId)}, ${a.optionId}, ${new Date(a.receivedAt)}, ${a.latencyMs}, ${a.correct})
      ON CONFLICT (game_id, q_index, user_id) DO NOTHING`);
    return (res.rowCount ?? 0) > 0;
  }

  async deleteAnswers(gameId: string, qIndex: number): Promise<void> {
    await this.db
      .delete(t.answers)
      .where(and(eq(t.answers.gameId, Number(gameId)), eq(t.answers.qIndex, qIndex)));
  }

  async saveResults(
    gameId: string,
    rows: PlayerResultRow[],
    levelFor: (xp: number) => number,
  ): Promise<XpUpdate[]> {
    return this.db.transaction(async (tx) => {
      const out: XpUpdate[] = [];
      for (const r of rows) {
        await tx.execute(sql`
          INSERT INTO game_players (game_id, user_id, joined_at, final_rank, points, correct, answered, avg_ms, xp_gained)
          VALUES (${gameId}::bigint, ${userIdOf(r.tgUserId)}, ${new Date(r.joinedAt)}, ${r.rank}, ${r.points}, ${r.correct}, ${r.answered}, ${r.avgMs}, ${r.xpGained})
          ON CONFLICT (game_id, user_id) DO UPDATE SET final_rank = EXCLUDED.final_rank, points = EXCLUDED.points,
            correct = EXCLUDED.correct, answered = EXCLUDED.answered, avg_ms = EXCLUDED.avg_ms, xp_gained = EXCLUDED.xp_gained`);
        const res = await tx.execute<{ xp: number; level: number }>(sql`
          UPDATE users SET xp = xp + ${r.xpGained} WHERE tg_user_id = ${r.tgUserId}::bigint RETURNING xp, level`);
        const row = res.rows[0];
        if (!row) continue;
        const level = levelFor(row.xp);
        if (level !== row.level)
          await tx
            .update(t.users)
            .set({ level })
            .where(eq(t.users.tgUserId, Number(r.tgUserId)));
        out.push({ tgUserId: r.tgUserId, xp: row.xp, level, prevLevel: row.level });
      }
      return out;
    });
  }

  async addQuestionStats(
    rows: { questionId: string; shown: number; correct: number; totalMs: number }[],
  ): Promise<void> {
    for (const r of rows) {
      await this.db.execute(sql`
        INSERT INTO question_stats (question_id, shown, correct, avg_ms)
        VALUES (${r.questionId}::bigint, ${r.shown}, ${r.correct}, ${r.shown > 0 ? Math.round(r.totalMs / r.shown) : 0})
        ON CONFLICT (question_id) DO UPDATE SET
          avg_ms = CASE WHEN question_stats.shown + EXCLUDED.shown = 0 THEN 0
                   ELSE ((question_stats.avg_ms::bigint * question_stats.shown + ${r.totalMs}) / (question_stats.shown + EXCLUDED.shown))::int END,
          shown = question_stats.shown + EXCLUDED.shown,
          correct = question_stats.correct + EXCLUDED.correct`);
    }
  }

  async getUserSummary(tgUserId: string): Promise<UserSummary | null> {
    const res = await this.db.execute<{
      first_name: string;
      xp: number;
      level: number;
      games: number;
      correct: number;
      answered: number;
    }>(sql`
      SELECT u.first_name, u.xp, u.level,
        COUNT(gp.game_id)::int AS games, COALESCE(SUM(gp.correct), 0)::int AS correct, COALESCE(SUM(gp.answered), 0)::int AS answered
      FROM users u LEFT JOIN game_players gp ON gp.user_id = u.id
      WHERE u.tg_user_id = ${tgUserId}::bigint GROUP BY u.id`);
    const r = res.rows[0];
    return r
      ? {
          name: r.first_name,
          xp: r.xp,
          level: r.level,
          games: r.games,
          correct: r.correct,
          answered: r.answered,
        }
      : null;
  }

  async getStats(): Promise<BotStats> {
    const res = await this.db.execute<Record<keyof BotStats, number>>(sql`
      SELECT (SELECT COUNT(*) FROM users)::int AS users,
             (SELECT COUNT(*) FROM groups)::int AS groups,
             (SELECT COUNT(*) FROM questions WHERE status = 'PUBLISHED')::int AS questions,
             (SELECT COUNT(*) FROM games)::int AS games,
             (SELECT COUNT(*) FROM games WHERE status = 'FINISHED')::int AS finished,
             (SELECT COUNT(*) FROM games WHERE status = 'CANCELLED')::int AS cancelled,
             (SELECT COUNT(*) FROM games WHERE status = 'ABORTED')::int AS aborted`);
    return res.rows[0]!;
  }
}
