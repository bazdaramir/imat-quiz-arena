import { randomInt } from "node:crypto";
import {
  streakOf,
  type GameSettings,
  type PlayerProgress,
  type QuestionCandidate,
  type SubmissionStatus,
} from "@imat/core";
import { parseGroupSettings, type StaffRole } from "@imat/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { LocalAssetStore, type AssetStore } from "../assets/store.ts";
import type { Db } from "../db/client.ts";
import * as t from "../db/schema.ts";
import type {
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
              authorUserId: it.authorTg
                ? ((
                    await tx
                      .select({ id: t.users.id })
                      .from(t.users)
                      .where(eq(t.users.tgUserId, Number(it.authorTg)))
                  )[0]?.id ?? null)
                : null,
              submissionId: it.submissionId ? Number(it.submissionId) : null,
            })
            .returning({ id: t.questions.id });
          if (it.submissionId) {
            await tx.execute(
              sql`UPDATE submissions SET published_question_id = ${q!.id} WHERE id = ${Number(it.submissionId)}`,
            );
          }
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

  async getAssetById(id: string) {
    const [a] = await this.db
      .select({
        ref: t.assets.ref,
        storageKey: t.assets.storageKey,
        mime: t.assets.mime,
        width: t.assets.width,
        height: t.assets.height,
      })
      .from(t.assets)
      .where(eq(t.assets.id, Number(id)));
    return a
      ? { ref: a.ref, storageKey: a.storageKey, mime: a.mime, width: a.width ?? 800, height: a.height ?? 450 }
      : null;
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
        ${filter.publicId ? sql`AND q.public_id = ${filter.publicId}` : sql``}
        ${filter.search ? sql`AND (strpos(lower(qv.text), lower(${filter.search})) > 0 OR strpos(lower(coalesce(q.title, '')), lower(${filter.search})) > 0 OR strpos(lower(q.public_id), lower(${filter.search})) > 0)` : sql``}
        ${filter.tags?.length ? sql`AND EXISTS (SELECT 1 FROM question_tags qt JOIN tags tg ON tg.id = qt.tag_id WHERE qt.question_id = q.id AND tg.slug = ANY(${`{${filter.tags.join(",")}}`}::text[]))` : sql``}
      ORDER BY q.id ${filter.newestFirst ? sql`DESC` : sql`ASC`}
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

  // ───────────────────────── Stage 3 ─────────────────────────

  async getStaffRoles(tgUserId: string): Promise<StaffRole[]> {
    const res = await this.db.execute<{ role: StaffRole }>(sql`
      SELECT sr.role FROM staff_roles sr JOIN users u ON u.id = sr.user_id WHERE u.tg_user_id = ${tgUserId}::bigint ORDER BY sr.role`);
    return res.rows.map((r) => r.role);
  }

  async setStaffRoles(tgUserId: string, roles: StaffRole[], grantedByTg: string | null): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM staff_roles WHERE user_id = ${userIdOf(tgUserId)}`);
      for (const role of roles) {
        await tx.execute(sql`
          INSERT INTO staff_roles (user_id, role, granted_by)
          VALUES (${userIdOf(tgUserId)}, ${role}, ${grantedByTg ? userIdOf(grantedByTg) : null})`);
      }
    });
  }

  async isRestricted(tgUserId: string): Promise<boolean> {
    const res = await this.db.execute<{ r: boolean }>(
      sql`SELECT is_restricted OR is_banned AS r FROM users WHERE tg_user_id = ${tgUserId}::bigint`,
    );
    return res.rows[0]?.r ?? false;
  }

  async hasAcceptedContributionTerms(tgUserId: string): Promise<boolean> {
    const res = await this.db.execute<{ t: Date | null }>(
      sql`SELECT contribution_terms_at AS t FROM users WHERE tg_user_id = ${tgUserId}::bigint`,
    );
    return !!res.rows[0]?.t;
  }

  async acceptContributionTerms(tgUserId: string): Promise<void> {
    await this.db.execute(
      sql`UPDATE users SET contribution_terms_at = now() WHERE tg_user_id = ${tgUserId}::bigint`,
    );
  }

  async getActiveSubmission(tgUserId: string): Promise<string | null> {
    const res = await this.db.execute<{ id: number | null }>(
      sql`SELECT active_submission_id AS id FROM users WHERE tg_user_id = ${tgUserId}::bigint`,
    );
    const id = res.rows[0]?.id;
    return id === null || id === undefined ? null : String(id);
  }

  async setActiveSubmission(tgUserId: string, submissionId: string | null): Promise<void> {
    await this.db.execute(
      sql`UPDATE users SET active_submission_id = ${submissionId === null ? null : Number(submissionId)} WHERE tg_user_id = ${tgUserId}::bigint`,
    );
  }

  private submissionSelect() {
    return sql`
      SELECT s.id, s.public_id, s.status, s.payload, s.revision, s.duplicate_of, s.created_at, s.updated_at, s.submitted_at, s.decided_at,
             au.tg_user_id AS author_tg, au.first_name AS author_name, au.username AS author_username,
             asg.tg_user_id AS assignee_tg, q.public_id AS question_public_id
      FROM submissions s
      JOIN users au ON au.id = s.user_id
      LEFT JOIN users asg ON asg.id = s.assigned_to
      LEFT JOIN questions q ON q.id = s.published_question_id`;
  }

  private toSubmission(r: Record<string, unknown>): SubmissionRow {
    const ms = (v: unknown) =>
      v instanceof Date ? v.getTime() : v === null || v === undefined ? null : new Date(String(v)).getTime();
    return {
      id: String(r.id),
      publicId: String(r.public_id),
      authorTg: String(r.author_tg),
      authorName: String(r.author_name ?? ""),
      authorUsername: (r.author_username as string | null) ?? null,
      status: r.status as SubmissionRow["status"],
      payload: r.payload as SubmissionPayload,
      revision: Number(r.revision),
      assigneeTg: r.assignee_tg === null || r.assignee_tg === undefined ? null : String(r.assignee_tg),
      duplicateOf: (r.duplicate_of as string[] | null) ?? [],
      publishedQuestionPublicId: (r.question_public_id as string | null) ?? null,
      createdAt: ms(r.created_at)!,
      updatedAt: ms(r.updated_at)!,
      submittedAt: ms(r.submitted_at),
      decidedAt: ms(r.decided_at),
    };
  }

  async createSubmission(authorTg: string, payload: SubmissionPayload): Promise<SubmissionRow> {
    for (let i = 0; i < 10; i++) {
      const publicId = `S-${randomRef()}`;
      const res = await this.db.execute<{ id: number }>(sql`
        INSERT INTO submissions (public_id, user_id, payload) VALUES (${publicId}, ${userIdOf(authorTg)}, ${JSON.stringify(payload)}::jsonb)
        ON CONFLICT (public_id) DO NOTHING RETURNING id`);
      if (res.rows[0]) return (await this.getSubmission(String(res.rows[0].id)))!;
    }
    throw new Error("could not allocate a submission id");
  }

  async getSubmission(idOrPublicId: string): Promise<SubmissionRow | null> {
    const cond = /^\d+$/.test(idOrPublicId)
      ? sql`s.id = ${Number(idOrPublicId)}`
      : sql`s.public_id = ${idOrPublicId}`;
    const res = await this.db.execute(sql`${this.submissionSelect()} WHERE ${cond}`);
    return res.rows[0] ? this.toSubmission(res.rows[0]) : null;
  }

  async listSubmissions(f: SubmissionFilter): Promise<SubmissionRow[]> {
    const res = await this.db.execute(sql`${this.submissionSelect()}
      WHERE TRUE
        ${f.statuses?.length ? sql`AND s.status = ANY(${`{${f.statuses.join(",")}}`}::text[])` : sql``}
        ${f.authorTg ? sql`AND au.tg_user_id = ${f.authorTg}::bigint` : sql``}
        ${f.assigneeTg ? sql`AND asg.tg_user_id = ${f.assigneeTg}::bigint` : sql``}
        ${f.beforeId ? sql`AND s.id < ${Number(f.beforeId)}` : sql``}
      ORDER BY ${f.authorTg ? sql`s.updated_at DESC, s.id DESC` : sql`coalesce(s.submitted_at, s.created_at) ASC, s.id ASC`}
      LIMIT ${Math.min(f.limit ?? 50, 200)}`);
    return res.rows.map((r) => this.toSubmission(r));
  }

  async updateSubmission(
    id: string,
    patch: SubmissionPatch,
    expected: { status?: SubmissionStatus; revision?: number },
  ): Promise<SubmissionRow | null> {
    const sets = [sql`updated_at = now()`];
    if (patch.payload)
      sets.push(sql`payload = ${JSON.stringify(patch.payload)}::jsonb`, sql`revision = revision + 1`);
    if (patch.status) sets.push(sql`status = ${patch.status}`);
    if (patch.assigneeTg !== undefined)
      sets.push(sql`assigned_to = ${patch.assigneeTg === null ? null : userIdOf(patch.assigneeTg)}`);
    if (patch.duplicateOf) sets.push(sql`duplicate_of = ${`{${patch.duplicateOf.join(",")}}`}::text[]`);
    if (patch.submittedAt !== undefined) sets.push(sql`submitted_at = ${new Date(patch.submittedAt)}`);
    if (patch.decidedByTg)
      sets.push(sql`decided_at = now()`, sql`decided_by = ${userIdOf(patch.decidedByTg)}`);
    const res = await this.db.execute<{ id: number }>(sql`
      UPDATE submissions SET ${sql.join(sets, sql`, `)}
      WHERE id = ${Number(id)}
        ${expected.status ? sql`AND status = ${expected.status}` : sql``}
        ${expected.revision !== undefined ? sql`AND revision = ${expected.revision}` : sql``}
      RETURNING id`);
    return res.rows[0] ? this.getSubmission(id) : null;
  }

  async addSubmissionEvent(e: {
    submissionId: string;
    actorTg: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    publicMessage?: string | null;
    internalNote?: string | null;
    diff?: unknown;
  }): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO submission_events (submission_id, actor_user_id, action, from_status, to_status, public_message, internal_note, diff)
      VALUES (${Number(e.submissionId)}, ${e.actorTg ? userIdOf(e.actorTg) : null}, ${e.action}, ${e.fromStatus}, ${e.toStatus},
              ${e.publicMessage ?? null}, ${e.internalNote ?? null}, ${e.diff === undefined ? null : JSON.stringify(e.diff)}::jsonb)`);
  }

  async listSubmissionEvents(submissionId: string): Promise<SubmissionEventRow[]> {
    const res = await this.db.execute<{
      id: number;
      tg: number | null;
      name: string | null;
      action: string;
      from_status: string | null;
      to_status: string | null;
      public_message: string | null;
      internal_note: string | null;
      at: Date;
    }>(sql`
      SELECT e.id, u.tg_user_id AS tg, u.first_name AS name, e.action, e.from_status, e.to_status, e.public_message, e.internal_note, e.at
      FROM submission_events e LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE e.submission_id = ${Number(submissionId)} ORDER BY e.id`);
    return res.rows.map((r) => ({
      id: String(r.id),
      actorTg: r.tg === null ? null : String(r.tg),
      actorName: r.name,
      action: r.action,
      fromStatus: r.from_status,
      toStatus: r.to_status,
      publicMessage: r.public_message,
      internalNote: r.internal_note,
      at: new Date(r.at).getTime(),
    }));
  }

  async countSubmissions(
    authorTg: string,
    opts: { statuses?: SubmissionStatus[]; submittedSinceMs?: number; decidedSinceMs?: number },
  ): Promise<number> {
    const res = await this.db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM submissions s JOIN users u ON u.id = s.user_id
      WHERE u.tg_user_id = ${authorTg}::bigint
        ${opts.statuses?.length ? sql`AND s.status = ANY(${`{${opts.statuses.join(",")}}`}::text[])` : sql``}
        ${opts.submittedSinceMs !== undefined ? sql`AND s.submitted_at >= ${new Date(opts.submittedSinceMs)}` : sql``}
        ${opts.decidedSinceMs !== undefined ? sql`AND s.decided_at >= ${new Date(opts.decidedSinceMs)}` : sql``}`);
    return res.rows[0]?.n ?? 0;
  }

  async contributorStats(tgUserId: string): Promise<ContributorStats> {
    const res = await this.db.execute<{ status: string; n: number }>(sql`
      SELECT s.status, count(*)::int AS n FROM submissions s JOIN users u ON u.id = s.user_id
      WHERE u.tg_user_id = ${tgUserId}::bigint GROUP BY s.status`);
    const by = Object.fromEntries(res.rows.map((r) => [r.status, r.n])) as Record<string, number>;
    return {
      drafts: by.DRAFT ?? 0,
      pending: (by.PENDING_REVIEW ?? 0) + (by.UNDER_REVIEW ?? 0) + (by.NEEDS_REVISION ?? 0),
      approved: by.APPROVED ?? 0,
      rejected: by.REJECTED ?? 0,
      total: res.rows.reduce((s, r) => s + r.n, 0),
    };
  }

  async setAssetStatus(assetId: string, status: "PENDING" | "CLEAN" | "REJECTED"): Promise<void> {
    await this.db
      .update(t.assets)
      .set({ status })
      .where(eq(t.assets.id, Number(assetId)));
  }

  async createLoginToken(tgUserId: string, tokenHash: string, expiresAt: number): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO login_tokens (token_hash, user_id, expires_at) VALUES (${tokenHash}, ${userIdOf(tgUserId)}, ${new Date(expiresAt)})`);
  }

  async consumeLoginToken(tokenHash: string, now: number): Promise<string | null> {
    const res = await this.db.execute<{ tg: number }>(sql`
      UPDATE login_tokens lt SET used_at = ${new Date(now)}
      FROM users u
      WHERE lt.token_hash = ${tokenHash} AND lt.used_at IS NULL AND lt.expires_at > ${new Date(now)} AND u.id = lt.user_id
      RETURNING u.tg_user_id AS tg`);
    return res.rows[0] ? String(res.rows[0].tg) : null;
  }

  async createSession(s: {
    idHash: string;
    tg: string;
    csrf: string;
    expiresAt: number;
    userAgent: string | null;
  }): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO sessions (id_hash, user_id, csrf_token, expires_at, user_agent)
      VALUES (${s.idHash}, ${userIdOf(s.tg)}, ${s.csrf}, ${new Date(s.expiresAt)}, ${s.userAgent})`);
  }

  async getSession(idHash: string): Promise<SessionRow | null> {
    const res = await this.db.execute<{ tg: number; csrf: string; expires_at: Date; last_seen_at: Date }>(sql`
      SELECT u.tg_user_id AS tg, s.csrf_token AS csrf, s.expires_at, s.last_seen_at
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ${idHash}`);
    const r = res.rows[0];
    return r
      ? {
          tg: String(r.tg),
          csrf: r.csrf,
          expiresAt: new Date(r.expires_at).getTime(),
          lastSeenAt: new Date(r.last_seen_at).getTime(),
        }
      : null;
  }

  async touchSession(idHash: string, expiresAt: number): Promise<void> {
    await this.db.execute(
      sql`UPDATE sessions SET last_seen_at = now(), expires_at = ${new Date(expiresAt)} WHERE id_hash = ${idHash}`,
    );
  }

  async deleteSession(idHash: string): Promise<void> {
    await this.db.execute(sql`DELETE FROM sessions WHERE id_hash = ${idHash}`);
  }

  async deleteUserSessions(tgUserId: string): Promise<void> {
    await this.db.execute(sql`DELETE FROM sessions WHERE user_id = ${userIdOf(tgUserId)}`);
  }

  async enqueueNotification(
    tgUserId: string,
    kind: string,
    payload: Record<string, unknown>,
    sendAfter?: number,
  ): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO notifications (user_id, kind, payload, send_after)
      VALUES (${userIdOf(tgUserId)}, ${kind}, ${JSON.stringify(payload)}::jsonb, ${new Date(sendAfter ?? Date.now())})`);
  }

  async claimNotifications(limit: number, now: number): Promise<NotificationJob[]> {
    const res = await this.db.execute<{
      id: number;
      tg: number;
      kind: string;
      payload: Record<string, unknown>;
      attempts: number;
    }>(sql`
      UPDATE notifications n SET status = 'SENDING', attempts = n.attempts + 1
      WHERE n.id IN (
        SELECT id FROM notifications WHERE status = 'PENDING' AND send_after <= ${new Date(now)}
        ORDER BY send_after, id LIMIT ${limit} FOR UPDATE SKIP LOCKED
      )
      RETURNING n.id, coalesce(n.chat_id, (SELECT tg_user_id FROM users u WHERE u.id = n.user_id)) AS tg, n.kind, n.payload, n.attempts`);
    return res.rows.map((r) => ({
      id: String(r.id),
      tg: String(r.tg),
      kind: r.kind,
      payload: r.payload,
      attempts: r.attempts,
    }));
  }

  async completeNotification(
    id: string,
    result: { ok: true } | { ok: false; error: string; retryAt: number | null },
  ): Promise<void> {
    if (result.ok) {
      await this.db.execute(
        sql`UPDATE notifications SET status = 'SENT', sent_at = now(), last_error = NULL WHERE id = ${Number(id)}`,
      );
    } else if (result.retryAt !== null) {
      await this.db.execute(
        sql`UPDATE notifications SET status = 'PENDING', send_after = ${new Date(result.retryAt)}, last_error = ${result.error} WHERE id = ${Number(id)}`,
      );
    } else {
      await this.db.execute(
        sql`UPDATE notifications SET status = 'FAILED', last_error = ${result.error} WHERE id = ${Number(id)}`,
      );
    }
  }

  async awardXp(
    tgUserId: string,
    amount: number,
    reason: string,
    source: { type: string; id: string },
    levelFor: (xp: number) => number,
  ): Promise<{ awarded: boolean; xp: number; level: number; prevLevel: number }> {
    return this.db.transaction(async (tx) => {
      const ins = await tx.execute(sql`
        INSERT INTO xp_transactions (user_id, amount, reason, source_type, source_id)
        VALUES (${userIdOf(tgUserId)}, ${amount}, ${reason}, ${source.type}, ${source.id})
        ON CONFLICT (user_id, reason, source_type, source_id) DO NOTHING`);
      const awarded = (ins.rowCount ?? 0) > 0;
      const cur = await tx.execute<{ xp: number; level: number }>(sql`
        UPDATE users SET xp = xp + ${awarded ? amount : 0} WHERE tg_user_id = ${tgUserId}::bigint RETURNING xp, level`);
      const row = cur.rows[0] ?? { xp: 0, level: 1 };
      const level = levelFor(row.xp);
      if (level !== row.level)
        await tx.execute(sql`UPDATE users SET level = ${level} WHERE tg_user_id = ${tgUserId}::bigint`);
      return { awarded, xp: row.xp, level, prevLevel: row.level };
    });
  }

  private leaders(rows: { tg: number; name: string; points: number; games: number }[]): LeaderRow[] {
    return rows.map((r) => ({
      tg: String(r.tg),
      name: r.name,
      points: Number(r.points),
      games: Number(r.games),
    }));
  }

  async groupLeaderboard(chatId: string, sinceMs: number | null, limit: number): Promise<LeaderRow[]> {
    const res = await this.db.execute<{ tg: number; name: string; points: number; games: number }>(sql`
      SELECT u.tg_user_id AS tg, u.first_name AS name, sum(gp.points)::int AS points, count(*)::int AS games
      FROM game_players gp
      JOIN games g ON g.id = gp.game_id AND g.status = 'FINISHED'
      JOIN groups gr ON gr.id = g.group_id
      JOIN users u ON u.id = gp.user_id
      WHERE gr.tg_chat_id = ${chatId}::bigint
        ${sinceMs ? sql`AND g.finished_at >= ${new Date(sinceMs)}` : sql``}
      GROUP BY u.id ORDER BY points DESC, games ASC LIMIT ${limit}`);
    return this.leaders(res.rows);
  }

  async xpLeaderboard(limit: number): Promise<LeaderRow[]> {
    const res = await this.db.execute<{ tg: number; name: string; points: number; games: number }>(sql`
      SELECT u.tg_user_id AS tg, u.first_name AS name, u.xp AS points,
             (SELECT count(*)::int FROM game_players gp WHERE gp.user_id = u.id) AS games
      FROM users u WHERE u.xp > 0 AND NOT u.is_banned ORDER BY u.xp DESC, u.id LIMIT ${limit}`);
    return this.leaders(res.rows);
  }

  async xpRank(tgUserId: string): Promise<number | null> {
    const res = await this.db.execute<{ rank: number }>(sql`
      SELECT 1 + (SELECT count(*)::int FROM users o WHERE o.xp > u.xp AND NOT o.is_banned) AS rank
      FROM users u WHERE u.tg_user_id = ${tgUserId}::bigint AND u.xp > 0`);
    return res.rows[0]?.rank ?? null;
  }

  async saveDailyResult(day: string, tgUserId: string, r: DailyResult): Promise<boolean> {
    const res = await this.db.execute(sql`
      INSERT INTO daily_results (day, user_id, points, correct, total, total_ms)
      VALUES (${day}::date, ${userIdOf(tgUserId)}, ${r.points}, ${r.correct}, ${r.total}, ${r.totalMs})
      ON CONFLICT (day, user_id) DO NOTHING`);
    return (res.rowCount ?? 0) > 0;
  }

  async getDailyResult(day: string, tgUserId: string): Promise<DailyResult | null> {
    const res = await this.db.execute<{
      points: number;
      correct: number;
      total: number;
      total_ms: number;
    }>(sql`
      SELECT points, correct, total, total_ms FROM daily_results WHERE day = ${day}::date AND user_id = ${userIdOf(tgUserId)}`);
    const r = res.rows[0];
    return r ? { points: r.points, correct: r.correct, total: r.total, totalMs: r.total_ms } : null;
  }

  async dailyLeaderboard(day: string, limit: number): Promise<LeaderRow[]> {
    const res = await this.db.execute<{ tg: number; name: string; points: number; games: number }>(sql`
      SELECT u.tg_user_id AS tg, u.first_name AS name, d.points, d.correct AS games
      FROM daily_results d JOIN users u ON u.id = d.user_id
      WHERE d.day = ${day}::date ORDER BY d.points DESC, d.total_ms ASC LIMIT ${limit}`);
    return this.leaders(res.rows);
  }

  // ───────────── progression, reports, administration ─────────────

  private rating(r: { mu: number; sigma: number; rated_games: number } | undefined): SeasonRating | null {
    return r ? { mu: r.mu, sigma: r.sigma, ratedGames: r.rated_games } : null;
  }

  async getSeasonRating(season: string, tg: string): Promise<SeasonRating | null> {
    const res = await this.db.execute<{ mu: number; sigma: number; rated_games: number }>(sql`
      SELECT mu, sigma, rated_games FROM season_ratings WHERE season = ${season} AND user_id = ${userIdOf(tg)}`);
    return this.rating(res.rows[0]);
  }

  async getPreviousRating(season: string, tg: string): Promise<SeasonRating | null> {
    const res = await this.db.execute<{ mu: number; sigma: number; rated_games: number }>(sql`
      SELECT mu, sigma, rated_games FROM season_ratings WHERE season < ${season} AND user_id = ${userIdOf(tg)}
      ORDER BY season DESC LIMIT 1`);
    return this.rating(res.rows[0]);
  }

  async saveSeasonRating(season: string, tg: string, r: SeasonRating & { ordinal: number }): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO season_ratings (season, user_id, mu, sigma, ordinal, rated_games)
      VALUES (${season}, ${userIdOf(tg)}, ${r.mu}, ${r.sigma}, ${r.ordinal}, ${r.ratedGames})
      ON CONFLICT (season, user_id) DO UPDATE SET mu = EXCLUDED.mu, sigma = EXCLUDED.sigma,
        ordinal = EXCLUDED.ordinal, rated_games = EXCLUDED.rated_games, updated_at = now()`);
  }

  async seasonBoard(season: string, minGames: number, limit: number): Promise<RankRow[]> {
    const res = await this.db.execute<{ tg: number; name: string; ordinal: number; rated_games: number }>(sql`
      SELECT u.tg_user_id AS tg, u.first_name AS name, r.ordinal, r.rated_games
      FROM season_ratings r JOIN users u ON u.id = r.user_id
      WHERE r.season = ${season} AND r.rated_games >= ${minGames} AND NOT u.is_banned
      ORDER BY r.ordinal DESC, r.user_id LIMIT ${limit}`);
    return res.rows.map((r) => ({
      tg: String(r.tg),
      name: r.name,
      ordinal: r.ordinal,
      ratedGames: r.rated_games,
    }));
  }

  async seasonPosition(season: string, tg: string, minGames: number) {
    const res = await this.db.execute<{ position: number; total: number }>(sql`
      WITH placed AS (
        SELECT r.user_id, row_number() OVER (ORDER BY r.ordinal DESC, r.user_id) - 1 AS position, count(*) OVER () AS total
        FROM season_ratings r JOIN users u ON u.id = r.user_id
        WHERE r.season = ${season} AND r.rated_games >= ${minGames} AND NOT u.is_banned)
      SELECT position::int, total::int FROM placed WHERE user_id = ${userIdOf(tg)}`);
    return res.rows[0] ?? null;
  }

  async markGameRated(gameId: string): Promise<void> {
    await this.db.execute(sql`UPDATE games SET rated = TRUE WHERE id = ${Number(gameId)}`);
  }

  async addTopicStats(
    tg: string,
    topic: string,
    answered: number,
    correct: number,
    totalMs: number,
  ): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO user_topic_stats (user_id, topic, answered, correct, total_ms)
      VALUES (${userIdOf(tg)}, ${topic}, ${answered}, ${correct}, ${totalMs})
      ON CONFLICT (user_id, topic) DO UPDATE SET answered = user_topic_stats.answered + EXCLUDED.answered,
        correct = user_topic_stats.correct + EXCLUDED.correct, total_ms = user_topic_stats.total_ms + EXCLUDED.total_ms`);
  }

  async topicStats(tg: string): Promise<TopicStat[]> {
    const res = await this.db.execute<{
      topic: string;
      answered: number;
      correct: number;
      total_ms: string;
    }>(sql`
      SELECT topic, answered, correct, total_ms FROM user_topic_stats WHERE user_id = ${userIdOf(tg)} ORDER BY answered DESC`);
    return res.rows.map((r) => ({
      topic: r.topic,
      answered: r.answered,
      correct: r.correct,
      totalMs: Number(r.total_ms),
    }));
  }

  async playerProgress(tg: string, today: string): Promise<PlayerProgress> {
    const res = await this.db.execute<{
      games: number;
      wins: number;
      correct: number;
      survival: number;
      approved: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM game_players gp WHERE gp.user_id = u.id) AS games,
        (SELECT count(*)::int FROM game_players gp WHERE gp.user_id = u.id AND gp.final_rank = 1
           AND (SELECT count(*) FROM game_players o WHERE o.game_id = gp.game_id) > 1) AS wins,
        (SELECT coalesce(sum(correct), 0)::int FROM user_topic_stats s WHERE s.user_id = u.id) AS correct,
        (SELECT coalesce(max(best), 0)::int FROM survival_bests b WHERE b.user_id = u.id) AS survival,
        (SELECT count(*)::int FROM submissions sb WHERE sb.user_id = u.id AND sb.status = 'APPROVED') AS approved
      FROM users u WHERE u.tg_user_id = ${tg}::bigint`);
    const days = await this.db.execute<{ day: string }>(sql`
      SELECT to_char(day, 'YYYY-MM-DD') AS day FROM daily_results WHERE user_id = ${userIdOf(tg)} ORDER BY day DESC LIMIT 400`);
    const r = res.rows[0];
    return {
      games: r?.games ?? 0,
      wins: r?.wins ?? 0,
      correct: r?.correct ?? 0,
      dailyStreak: streakOf(
        days.rows.map((d) => d.day),
        today,
      ),
      survivalBest: r?.survival ?? 0,
      approvedQuestions: r?.approved ?? 0,
    };
  }

  async awardAchievement(tg: string, code: string): Promise<boolean> {
    const res = await this.db.execute(sql`
      INSERT INTO user_achievements (user_id, code) VALUES (${userIdOf(tg)}, ${code}) ON CONFLICT DO NOTHING`);
    return (res.rowCount ?? 0) > 0;
  }

  async listAchievements(tg: string): Promise<string[]> {
    const res = await this.db.execute<{ code: string }>(
      sql`SELECT code FROM user_achievements WHERE user_id = ${userIdOf(tg)} ORDER BY awarded_at`,
    );
    return res.rows.map((r) => r.code);
  }

  async saveSurvival(tg: string, score: number): Promise<boolean> {
    const res = await this.db.execute(sql`
      INSERT INTO survival_bests (user_id, best) VALUES (${userIdOf(tg)}, ${score})
      ON CONFLICT (user_id) DO UPDATE SET best = EXCLUDED.best, updated_at = now() WHERE survival_bests.best < EXCLUDED.best`);
    return (res.rowCount ?? 0) > 0;
  }

  async survivalBoard(limit: number) {
    const res = await this.db.execute<{ tg: number; name: string; points: number; games: number }>(sql`
      SELECT u.tg_user_id AS tg, u.first_name AS name, b.best AS points, 0 AS games
      FROM survival_bests b JOIN users u ON u.id = b.user_id WHERE NOT u.is_banned ORDER BY b.best DESC, b.updated_at LIMIT ${limit}`);
    return this.leaders(res.rows);
  }

  async createReport(publicId: string, tg: string, reason: string): Promise<number | null> {
    const ins = await this.db.execute(sql`
      INSERT INTO question_reports (question_id, user_id, reason)
      SELECT q.id, ${userIdOf(tg)}, ${reason} FROM questions q WHERE q.public_id = ${publicId}
      ON CONFLICT DO NOTHING`);
    if ((ins.rowCount ?? 0) === 0) return null;
    const res = await this.db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM question_reports r JOIN questions q ON q.id = r.question_id
      WHERE q.public_id = ${publicId} AND r.status = 'OPEN'`);
    return res.rows[0]?.n ?? 0;
  }

  async listReports(): Promise<ReportRow[]> {
    const res = await this.db.execute<{
      public_id: string;
      text: string;
      status: string;
      n: number;
      reasons: string[];
    }>(sql`
      SELECT q.public_id, v.text, q.status, count(*)::int AS n, array_agg(r.reason) AS reasons
      FROM question_reports r JOIN questions q ON q.id = r.question_id JOIN question_versions v ON v.id = q.current_version_id
      WHERE r.status = 'OPEN' GROUP BY q.id, v.text ORDER BY n DESC LIMIT 100`);
    return res.rows.map((r) => ({
      publicId: r.public_id,
      snippet: r.text.slice(0, 160),
      status: r.status,
      count: r.n,
      reasons: r.reasons,
    }));
  }

  async resolveReports(publicId: string, status: "RESOLVED" | "DISMISSED"): Promise<void> {
    await this.db.execute(sql`
      UPDATE question_reports SET status = ${status}::report_status
      WHERE status = 'OPEN' AND question_id = (SELECT id FROM questions WHERE public_id = ${publicId})`);
  }

  async setQuestionStatus(publicId: string, status: "DRAFT" | "PUBLISHED" | "ARCHIVED"): Promise<void> {
    await this.db.execute(sql`
      UPDATE questions SET status = ${status}, updated_at = now(), archived_at = ${status === "ARCHIVED" ? new Date() : null}
      WHERE public_id = ${publicId}`);
  }

  async updateGroupSettings(chatId: string, patch: Record<string, unknown>): Promise<void> {
    await this.db.execute(
      sql`UPDATE groups SET settings = settings || ${JSON.stringify(patch)}::jsonb WHERE tg_chat_id = ${chatId}::bigint`,
    );
  }

  async activeGroups() {
    const res = await this.db.execute<{ chat: number; settings: unknown; timezone: string }>(sql`
      SELECT tg_chat_id AS chat, settings, timezone FROM groups WHERE is_active`);
    return res.rows.map((r) => ({ chatId: String(r.chat), settings: r.settings, timezone: r.timezone }));
  }

  async enqueueChatNotification(
    chatId: string,
    kind: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO notifications (chat_id, kind, payload) VALUES (${chatId}::bigint, ${kind}, ${JSON.stringify(payload)}::jsonb)`);
  }

  async searchUsers(q: string, limit: number): Promise<AdminUserRow[]> {
    const res = await this.db.execute<Record<string, unknown>>(sql`
      SELECT u.tg_user_id AS tg, u.first_name AS name, u.username, u.xp, u.level, u.is_banned, u.is_restricted,
        (SELECT count(*)::int FROM game_players gp WHERE gp.user_id = u.id) AS games,
        (SELECT coalesce(array_agg(role ORDER BY role), '{}') FROM staff_roles sr WHERE sr.user_id = u.id) AS roles,
        (SELECT count(*)::int FROM user_flags f WHERE f.user_id = u.id AND f.status = 'OPEN') AS flags
      FROM users u
      ${q ? sql`WHERE strpos(lower(u.first_name || ' ' || coalesce(u.username, '') || ' ' || u.tg_user_id::text), lower(${q})) > 0` : sql``}
      ORDER BY u.last_seen_at DESC LIMIT ${limit}`);
    return res.rows.map((r) => ({
      tg: String(r.tg),
      name: String(r.name ?? ""),
      username: (r.username as string | null) ?? null,
      xp: Number(r.xp),
      level: Number(r.level),
      games: Number(r.games),
      banned: Boolean(r.is_banned),
      restricted: Boolean(r.is_restricted),
      roles: (r.roles as string[]) ?? [],
      openFlags: Number(r.flags),
    }));
  }

  async setUserRestrictions(tg: string, patch: { banned?: boolean; restricted?: boolean }): Promise<void> {
    await this.db.execute(sql`
      UPDATE users SET is_banned = coalesce(${patch.banned ?? null}::boolean, is_banned),
                       is_restricted = coalesce(${patch.restricted ?? null}::boolean, is_restricted)
      WHERE tg_user_id = ${tg}::bigint`);
  }

  async anonymizeUser(tg: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM sessions WHERE user_id = ${userIdOf(tg)}`);
      await tx.execute(sql`UPDATE users SET active_submission_id = NULL WHERE tg_user_id = ${tg}::bigint`);
      await tx.execute(
        sql`UPDATE submissions SET status = 'ARCHIVED' WHERE user_id = ${userIdOf(tg)} AND status IN ('DRAFT', 'NEEDS_REVISION', 'PENDING_REVIEW')`,
      );
      await tx.execute(
        sql`UPDATE users SET first_name = 'Deleted user', last_name = NULL, username = NULL, language_code = NULL WHERE tg_user_id = ${tg}::bigint`,
      );
    });
  }

  async expireDrafts(olderThanMs: number): Promise<number> {
    const res = await this.db.execute(sql`
      UPDATE submissions SET status = 'ARCHIVED', updated_at = now() WHERE status = 'DRAFT' AND updated_at < ${new Date(olderThanMs)}`);
    return res.rowCount ?? 0;
  }

  async flagFastAnswerers(minAnswers: number, medianMs: number): Promise<number> {
    const res = await this.db.execute(sql`
      INSERT INTO user_flags (user_id, kind, evidence)
      SELECT a.user_id, 'FAST_ANSWERS', jsonb_build_object('median_ms', percentile_cont(0.5) WITHIN GROUP (ORDER BY a.latency_ms), 'answers', count(*))
      FROM answers a WHERE a.correct
      GROUP BY a.user_id
      HAVING count(*) >= ${minAnswers} AND percentile_cont(0.5) WITHIN GROUP (ORDER BY a.latency_ms) < ${medianMs}
        AND NOT EXISTS (SELECT 1 FROM user_flags f WHERE f.user_id = a.user_id AND f.kind = 'FAST_ANSWERS')`);
    return res.rowCount ?? 0;
  }

  async clearFlags(tg: string): Promise<void> {
    await this.db.execute(
      sql`UPDATE user_flags SET status = 'CLEARED' WHERE user_id = ${userIdOf(tg)} AND status = 'OPEN'`,
    );
  }

  async listAudit(limit: number): Promise<AuditRow[]> {
    const res = await this.db.execute<{
      actor: string | null;
      action: string;
      entity_type: string;
      entity_id: string;
      at: Date;
    }>(sql`
      SELECT u.first_name AS actor, a.action, a.entity_type, a.entity_id, a.at
      FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id ORDER BY a.id DESC LIMIT ${limit}`);
    return res.rows.map((r) => ({
      actor: r.actor,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      at: new Date(r.at).getTime(),
    }));
  }

  async overview(since: number): Promise<Overview> {
    const res = await this.db.execute<Record<keyof Overview, number>>(sql`
      SELECT (SELECT count(*) FROM users)::int AS "users",
             (SELECT count(*) FROM users WHERE last_seen_at >= ${new Date(since)})::int AS "activeWeek",
             (SELECT count(*) FROM questions WHERE status = 'PUBLISHED')::int AS "questions",
             (SELECT count(*) FROM questions WHERE status = 'DRAFT')::int AS "drafts",
             (SELECT count(*) FROM submissions WHERE status IN ('PENDING_REVIEW', 'UNDER_REVIEW'))::int AS "pendingSubmissions",
             (SELECT count(*) FROM games)::int AS "games",
             (SELECT count(*) FROM games WHERE created_at >= ${new Date(since)})::int AS "gamesWeek",
             (SELECT count(*) FROM question_reports WHERE status = 'OPEN')::int AS "openReports"`);
    return res.rows[0]!;
  }

  async gameQuestionIds(shortId: string): Promise<string[]> {
    const res = await this.db.execute<{ public_id: string }>(sql`
      SELECT q.public_id FROM game_questions gq JOIN games g ON g.id = gq.game_id
      JOIN question_versions v ON v.id = gq.question_version_id JOIN questions q ON q.id = v.question_id
      WHERE g.short_id = ${shortId} AND g.status = 'FINISHED' ORDER BY gq.q_index`);
    return res.rows.map((r) => r.public_id);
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
