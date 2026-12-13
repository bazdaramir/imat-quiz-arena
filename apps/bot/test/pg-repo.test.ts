/**
 * Runs against a real PostgreSQL when DATABASE_URL_TEST is set (CI provides one); skipped otherwise.
 * Verifies migrations, seed and the main repository queries (ltree topic filter, unique answers…).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { seed } from "../src/db/seed.ts";
import { mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { exportQuestions } from "../src/import/exporter.ts";
import { commitImport, importQuestionsFile, previewImport } from "../src/import/importer.ts";
import { PgRepo } from "../src/repo/pg.ts";
import { buildGameSettings } from "../src/runtime/game-runtime.ts";
import { parseGroupSettings } from "@imat/shared";

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("PgRepo (real Postgres)", () => {
  const { db, pool } = createDb(url ?? "postgres://invalid");
  const store = new MemoryAssetStore();
  const repo = new PgRepo(db, store);
  const opts = { store, createdByTg: "777" };

  beforeAll(async () => {
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    // Apply 0001 only, add Stage 1 style data, then migrate to v2 to test the backfill.
    const only1 = mkdtempSync(join(tmpdir(), "imat-mig-"));
    const migDir = fileURLToPath(new URL("../migrations/", import.meta.url));
    copyFileSync(join(migDir, "0001_init.sql"), join(only1, "0001_init.sql"));
    expect(await runMigrations(pool, `${only1}/`)).toEqual(["0001_init.sql"]);
    await pool.query(`INSERT INTO topics (name, slug, path) VALUES ('Legacy', 'legacy', 'legacy')`);
    await pool.query(
      `INSERT INTO media (sha256, mime, bytes, width, height, storage_key) VALUES ('${"a".repeat(64)}', 'image/png', 10, 2, 3, '${"a".repeat(64)}.png')`,
    );
    await pool.query(
      `INSERT INTO questions (topic_id, status, source, difficulty) SELECT id, 'APPROVED', 'IMPORT', 2 FROM topics WHERE slug = 'legacy'`,
    );
    await pool.query(
      `INSERT INTO questions (topic_id, status, source) SELECT id, 'RETIRED', 'IMPORT' FROM topics WHERE slug = 'legacy'`,
    );
    await pool.query(`INSERT INTO question_versions (question_id, version, text, text_normalized, options, correct_option_id, image_media_id)
      SELECT q.id, 1, 'Legacy $x^2$?', 'legacy x 2', '[{"id":"o1","text":"a"},{"id":"o2","text":"b"},{"id":"o3","text":"c"}]', 'o1', (SELECT id FROM media LIMIT 1) FROM questions q`);
    await pool.query(
      `UPDATE questions q SET current_version_id = v.id FROM question_versions v WHERE v.question_id = q.id`,
    );
    expect(await runMigrations(pool)).toEqual([
      "0002_question_bank_v2.sql",
      "0003_contributions.sql",
      "0004_serverless_and_modes.sql",
      "0005_progression_and_admin.sql",
    ]);
    expect(await runMigrations(pool)).toEqual([]);
    await seed(pool, "777");
    await seed(pool, "777");
  });
  afterAll(() => pool.end());

  it("seeds topics, settings and the owner", async () => {
    const topics = await repo.listTopics();
    expect(topics.find((t) => t.path === "biology.genetics.mendelian")!.label).toBe(
      "Genetics › Mendelian Inheritance",
    );
    expect(await repo.getStaffRoles("777")).toEqual(["SUPER_ADMIN"]);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM settings");
    expect(rows[0].n).toBeGreaterThan(3);
  });

  it("migrates Stage 1 questions: statuses, public ids, hashes, legacy image → asset reference", async () => {
    const { rows } = await pool.query(
      `SELECT q.status, q.public_id, v.content_hash, v.text, (SELECT count(*)::int FROM question_version_assets a WHERE a.version_id = v.id) AS assets
       FROM questions q JOIN question_versions v ON v.id = q.current_version_id ORDER BY q.id`,
    );
    expect(rows.map((r) => r.status)).toEqual(["PUBLISHED", "ARCHIVED"]);
    expect(rows[0].public_id).toMatch(/^Q-0000[0-9A-F]{2}$/);
    expect(rows[0].content_hash).toHaveLength(32);
    expect(rows[0].text).toMatch(/!\[\]\(asset:A-[0-9A-F]{6}\)$/);
    expect(rows[0].assets).toBe(1);
    await expect(pool.query("UPDATE questions SET status = 'APPROVED'")).rejects.toThrow(
      /questions_status_check/,
    );
    await pool.query(
      "DELETE FROM question_version_assets; UPDATE questions SET current_version_id = NULL; DELETE FROM question_versions; DELETE FROM question_stats; DELETE FROM questions; DELETE FROM assets; DELETE FROM topics WHERE slug = 'legacy'",
    );
  });

  it("imports questions, filters by topic subtree and finds duplicates", async () => {
    const csv = [
      "topic_path,text,option_1,option_2,option_3,correct_index",
      "biology.genetics,Which allele is dominant in a heterozygote?,A,a,both,0",
      "chemistry,What is the formula of water?,H2O,CO2,O2,0",
    ].join("\n");
    const report = await importQuestionsFile(repo, Buffer.from(csv), "q.csv", opts);
    expect(report.report.invalid).toEqual([]);
    expect(report.report.duplicates).toEqual([]);
    expect(report.imported).toBe(2);
    const again = await importQuestionsFile(repo, Buffer.from(csv), "q.csv", opts);
    expect(again.report.duplicates.map((d) => d.row)).toEqual([1, 2]);
    expect(again.report.duplicates[0]!.matches[0]).toMatch(/^Q-[0-9A-Z]{6}$/);
    const bio = (await repo.listTopics()).find((t) => t.path === "biology")!;
    expect(await repo.listCandidates(bio.id)).toHaveLength(1);
    expect(await repo.listCandidates(null)).toHaveLength(2);
  });

  it("v2: tags, versions on update, preview/commit, export round-trip, assets and audit log", async () => {
    const png = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000020000000308060000009b7b2a6c0000000d4944415478da6360000002000105fbe0ff0000000049454e44ae426082",
      "hex",
    );
    const json = JSON.stringify([
      {
        topic_path: "physics",
        title: "Force",
        text: "Unit of **force**?",
        options: ["N", "J", "W"],
        correct_index: 0,
        tags: ["units", "si"],
        source_ref: "textbook",
        difficulty: 1,
        image: `data:image/png;base64,${png.toString("base64")}`,
      },
    ]);
    const { importId, report } = await previewImport(repo, Buffer.from(json), "p.json", opts);
    expect(report).toMatchObject({ valid: 1, creates: 1 });
    expect((await repo.exportQuestions({ tags: ["units"] })).length).toBe(0);
    const [res] = await commitImport(repo, importId, "777");
    expect(res!.created).toBe(true);
    await expect(commitImport(repo, importId, "777")).rejects.toThrow(/already committed/);
    const exported = await repo.exportQuestions({ tags: ["units"] });
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({
      title: "Force",
      tags: ["si", "units"],
      sourceRef: "textbook",
      status: "PUBLISHED",
      difficulty: 1,
      correctIndex: 0,
    });
    expect(exported[0]!.text).toMatch(/!\[\]\(asset:A-[0-9A-Z]{6}\)/);
    const content = (await repo.getQuestionContents([res!.versionId])).get(res!.versionId)!;
    expect(Object.values(content.assets)[0]).toMatchObject({ width: 2, height: 3 });
    expect(content.publicId).toBe(res!.publicId);

    // Round-trip: re-importing the export changes nothing; editing the text creates version 2.
    const out = await exportQuestions(repo, "xlsx", { tags: ["units"] });
    const rt = await importQuestionsFile(repo, out.data, out.fileName, opts);
    expect(rt.report.invalid).toEqual([]);
    expect(rt.results[0]).toMatchObject({ created: false, unchanged: true });
    const edited = JSON.stringify([
      {
        ...JSON.parse(json)[0],
        public_id: res!.publicId,
        text: exported[0]!.text.replace("force", "force (SI)"),
        image: undefined,
      },
    ]);
    const ed = await importQuestionsFile(repo, Buffer.from(edited), "e.json", opts);
    expect(ed.results[0]).toMatchObject({ unchanged: false });
    const { rows } = await pool.query(
      "SELECT version FROM question_versions v JOIN questions q ON q.id = v.question_id WHERE q.public_id = $1 ORDER BY version",
      [res!.publicId],
    );
    expect(rows.map((r) => r.version)).toEqual([1, 2]);

    // Audit log is append-only.
    const audit = await pool.query("SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY id", [
      res!.publicId,
    ]);
    expect(audit.rows.map((r) => r.action)).toEqual([
      "question.create",
      "question.update_meta",
      "question.new_version",
    ]);
    await expect(pool.query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    await expect(pool.query("UPDATE audit_log SET action = 'x'")).rejects.toThrow(/append-only/);
  });

  it("records a game: answers are unique, results update XP/level and seen history", async () => {
    await repo.upsertUser({ tgUserId: "1", firstName: "A" });
    await repo.upsertUser({ tgUserId: "2", firstName: "B", username: "bb" });
    const { groupId, settings } = await repo.upsertGroup(
      { tgChatId: "-1001", title: "G", type: "supergroup" },
      "Asia/Tehran",
    );
    expect(settings).toEqual(parseGroupSettings({}, "Asia/Tehran"));
    await repo.markMemberSeen(groupId, "1");
    const gs = buildGameSettings(settings, { topicId: null, topicLabel: "Mixed" });
    const gameId = await repo.createGame({ shortId: "Abc12345", groupId, starterTgId: "1", settings: gs });
    expect((await repo.getGameSettings("Abc12345"))!.questionCount).toBe(10);
    const [c] = await repo.listCandidates(null);
    await repo.saveGameQuestions(gameId, [
      { qIndex: 0, versionId: c!.questionVersionId, optionOrder: ["o2", "o1", "o3"] },
    ]);
    await repo.markQuestionOpened(gameId, 0, Date.now(), 55);
    const ans = {
      gameId,
      qIndex: 0,
      tgUserId: "1",
      optionId: "o1",
      receivedAt: Date.now(),
      latencyMs: 1200,
      correct: true,
    };
    expect(await repo.insertAnswer(ans)).toBe(true);
    expect(await repo.insertAnswer({ ...ans, optionId: "o2" })).toBe(false);
    await repo.markQuestionClosed(gameId, 0, Date.now(), [{ tgUserId: "1", points: 970 }]);
    await repo.updateGame(gameId, { status: "FINISHED", finishedAt: Date.now(), endReason: "finished" });
    await repo.appendGameEvent(gameId, "Test", { a: 1 }, Date.now());
    const xp = await repo.saveResults(
      gameId,
      [
        {
          tgUserId: "1",
          joinedAt: Date.now(),
          rank: 1,
          points: 970,
          correct: 1,
          answered: 1,
          avgMs: 1200,
          xpGained: 125,
        },
      ],
      (x) => (x >= 100 ? 2 : 1),
    );
    expect(xp).toEqual([{ tgUserId: "1", xp: 125, level: 2, prevLevel: 1 }]);
    expect((await repo.recentSeenQuestionIds(["1"], 50)).has(c!.questionId)).toBe(true);
    expect((await repo.recentSeenQuestionIds(["2"], 50)).size).toBe(0);
    await repo.addQuestionStats([{ questionId: c!.questionId, shown: 2, correct: 1, totalMs: 3000 }]);
    await repo.setRenderCache("k", "file1");
    expect(await repo.getRenderCache("k")).toBe("file1");
    expect(
      (await repo.getQuestionContents([c!.questionVersionId])).get(c!.questionVersionId)!.options,
    ).toHaveLength(3);
    expect(await repo.getUserSummary("1")).toMatchObject({ xp: 125, level: 2, games: 1, correct: 1 });
    expect(await repo.getStats()).toMatchObject({ users: 3, groups: 1, games: 1, finished: 1 });
    await repo.deleteAnswers(gameId, 0);
    expect(await repo.isBanned("1")).toBe(false);
  });
});

describe.skipIf(!url)("Stage 3 on real Postgres: submissions, sessions, notifications, XP ledger", () => {
  const { db, pool } = createDb(url ?? "postgres://invalid");
  const store = new MemoryAssetStore();
  const repo = new PgRepo(db, store);
  afterAll(() => pool.end());

  it("runs the submission lifecycle with optimistic updates, events and publishing", async () => {
    const { ContributionService, EMPTY_PAYLOAD } = await import("../src/contrib/service.ts");
    const { silentLogger } = await import("../src/logger.ts");
    const contrib = new ContributionService({ repo, store, log: silentLogger });
    await repo.upsertUser({ tgUserId: "501", firstName: "Author", username: "author501" });
    await repo.upsertUser({ tgUserId: "502", firstName: "Mod" });
    await repo.setStaffRoles("502", ["MODERATOR"], "777");
    expect(await repo.getStaffRoles("502")).toEqual(["MODERATOR"]);
    expect(await repo.getStaffRoles("777")).toEqual(["SUPER_ADMIN"]); // migrated from admins + seed

    expect(await repo.hasAcceptedContributionTerms("501")).toBe(false);
    await repo.acceptContributionTerms("501");
    expect(await repo.hasAcceptedContributionTerms("501")).toBe(true);

    const topic = (await repo.listTopics()).find((t) => t.path === "physics.mechanics")!;
    const sub = await repo.createSubmission("501", {
      ...EMPTY_PAYLOAD,
      topicId: topic.id,
      text: "What is the SI unit of momentum?",
      options: ["kg m/s", "N", "J"],
      correctIndex: 0,
    });
    expect(sub.publicId).toMatch(/^S-[0-9A-Z]{6}$/);
    await repo.setActiveSubmission("501", sub.id);
    expect(await repo.getActiveSubmission("501")).toBe(sub.id);

    // Optimistic revision check
    const u1 = await repo.updateSubmission(
      sub.id,
      { payload: { ...sub.payload, difficulty: 2 } },
      { revision: 0 },
    );
    expect(u1!.revision).toBe(1);
    expect(await repo.updateSubmission(sub.id, { payload: sub.payload }, { revision: 0 })).toBeNull();

    expect((await contrib.act(sub.id, "submit", "501")).ok).toBe(true);
    expect(await repo.getActiveSubmission("501")).toBeNull();
    expect(
      await repo.countSubmissions("501", {
        statuses: ["PENDING_REVIEW"],
        submittedSinceMs: Date.now() - 60_000,
      }),
    ).toBe(1);
    expect((await repo.listSubmissions({ statuses: ["PENDING_REVIEW"] })).map((s) => s.publicId)).toContain(
      sub.publicId,
    );
    expect((await contrib.act(sub.id, "claim", "502")).ok).toBe(true);
    expect((await repo.getSubmission(sub.publicId))!.assigneeTg).toBe("502");
    const res = await contrib.act(sub.id, "approve", "502", { note: "ok" });
    expect(res.ok).toBe(true);
    const done = (await repo.getSubmission(sub.id))!;
    expect(done.status).toBe("APPROVED");
    expect(done.decidedAt).not.toBeNull();
    expect(done.publishedQuestionPublicId).toMatch(/^Q-/);
    const { rows } = await pool.query(
      "SELECT q.source, u.tg_user_id::text AS author, q.submission_id::text FROM questions q JOIN users u ON u.id = q.author_user_id WHERE q.public_id = $1",
      [done.publishedQuestionPublicId],
    );
    expect(rows[0]).toEqual({ source: "USER", author: "501", submission_id: sub.id });
    expect((await repo.listSubmissionEvents(sub.id)).map((e) => e.action)).toEqual([
      "submit",
      "claim",
      "approve",
    ]);
    await expect(pool.query("DELETE FROM submission_events")).rejects.toThrow(/append-only/);
    expect(await repo.contributorStats("501")).toMatchObject({ approved: 1, total: 1 });

    // XP ledger is idempotent
    const xp = await pool.query("SELECT amount FROM xp_transactions WHERE source_id = $1", [sub.id]);
    expect(xp.rows).toEqual([{ amount: 50 }]);
    expect(
      (await repo.awardXp("501", 50, "CONTRIBUTION_APPROVED", { type: "submission", id: sub.id }, () => 1))
        .awarded,
    ).toBe(false);

    // Notifications: claim → complete/retry/fail
    const jobs = await repo.claimNotifications(10, Date.now());
    expect(jobs.map((j) => j.kind)).toEqual(["submission_received", "submission_approved"]);
    expect(await repo.claimNotifications(10, Date.now())).toEqual([]);
    await repo.completeNotification(jobs[0]!.id, { ok: true });
    await repo.completeNotification(jobs[1]!.id, { ok: false, error: "timeout", retryAt: Date.now() - 1 });
    expect((await repo.claimNotifications(10, Date.now())).map((j) => j.attempts)).toEqual([2]);
  });

  it("stores login tokens and sessions", async () => {
    await repo.createLoginToken("502", "hash-1", Date.now() + 60_000);
    expect(await repo.consumeLoginToken("hash-1", Date.now())).toBe("502");
    expect(await repo.consumeLoginToken("hash-1", Date.now())).toBeNull();
    await repo.createLoginToken("502", "hash-2", Date.now() - 1);
    expect(await repo.consumeLoginToken("hash-2", Date.now())).toBeNull();
    await repo.createSession({
      idHash: "s1",
      tg: "502",
      csrf: "c",
      expiresAt: Date.now() + 60_000,
      userAgent: "test",
    });
    expect(await repo.getSession("s1")).toMatchObject({ tg: "502", csrf: "c" });
    await repo.touchSession("s1", Date.now() + 120_000);
    await repo.deleteUserSessions("502");
    expect(await repo.getSession("s1")).toBeNull();
  });
});

describe.skipIf(!url)("leaderboards, daily results and DB asset store on real Postgres", () => {
  const { db, pool } = createDb(url ?? "postgres://invalid");
  const repo = new PgRepo(db, new MemoryAssetStore());
  afterAll(() => pool.end());

  it("works", async () => {
    await repo.upsertUser({ tgUserId: "601", firstName: "Top" });
    await repo.awardXp("601", 500, "X", { type: "t", id: "lb" }, () => 3);
    expect((await repo.xpLeaderboard(5))[0]).toMatchObject({ tg: "601", points: 500 });
    expect(await repo.xpRank("601")).toBe(1);
    expect(await repo.groupLeaderboard("-1001", null, 5)).toEqual(expect.any(Array));
    expect(await repo.groupLeaderboard("-1001", Date.now() - 1000, 5)).toEqual(expect.any(Array));
    const r = { points: 900, correct: 1, total: 5, totalMs: 4000 };
    expect(await repo.saveDailyResult("2026-12-12", "601", r)).toBe(true);
    expect(await repo.saveDailyResult("2026-12-12", "601", r)).toBe(false);
    expect(await repo.getDailyResult("2026-12-12", "601")).toEqual(r);
    expect((await repo.dailyLeaderboard("2026-12-12", 5))[0]).toMatchObject({ tg: "601", points: 900 });
    expect(
      (await repo.exportQuestions({ search: "momentum", newestFirst: true, limit: 5 })).length,
    ).toBeGreaterThan(0);
    const { PgAssetStore } = await import("../src/assets/store.ts");
    const store = new PgAssetStore(pool);
    const key = `${"b".repeat(64)}.png`;
    await store.put(key, Buffer.from("abc"), "image/png");
    await store.put(key, Buffer.from("abc"), "image/png");
    expect((await store.get(key))!.toString()).toBe("abc");
    expect(await store.get(`${"c".repeat(64)}.png`)).toBeNull();
  });
});

describe.skipIf(!url)("progression, reports and administration on real Postgres", () => {
  const { db, pool } = createDb(url ?? "postgres://invalid");
  const repo = new PgRepo(db, new MemoryAssetStore());
  afterAll(() => pool.end());

  it("works", async () => {
    await repo.upsertUser({ tgUserId: "701", firstName: "Rank", username: "rank" });
    const rating = { mu: 25, sigma: 8, ratedGames: 5 };
    await repo.saveSeasonRating("2026-11", "701", { ...rating, ordinal: 1 });
    expect(await repo.getSeasonRating("2026-12", "701")).toBeNull();
    expect(await repo.getPreviousRating("2026-12", "701")).toEqual(rating);
    await repo.saveSeasonRating("2026-12", "701", { ...rating, ordinal: 3 });
    await repo.saveSeasonRating("2026-12", "701", { ...rating, ordinal: 4 });
    expect((await repo.seasonBoard("2026-12", 5, 10))[0]).toMatchObject({ tg: "701", ordinal: 4 });
    expect(await repo.seasonPosition("2026-12", "701", 5)).toEqual({ position: 0, total: 1 });

    await repo.addTopicStats("701", "Biology", 2, 1, 5000);
    await repo.addTopicStats("701", "Biology", 1, 1, 1000);
    expect(await repo.topicStats("701")).toEqual([
      { topic: "Biology", answered: 3, correct: 2, totalMs: 6000 },
    ]);
    await repo.saveDailyResult("2026-12-12", "701", { points: 1, correct: 1, total: 5, totalMs: 1 });
    expect(await repo.playerProgress("701", "2026-12-13")).toMatchObject({
      correct: 2,
      dailyStreak: 1,
      games: 0,
    });
    expect(await repo.awardAchievement("701", "daily_3")).toBe(true);
    expect(await repo.awardAchievement("701", "daily_3")).toBe(false);
    expect(await repo.listAchievements("701")).toEqual(["daily_3"]);
    expect(await repo.saveSurvival("701", 4)).toBe(true);
    expect(await repo.saveSurvival("701", 2)).toBe(false);
    expect((await repo.survivalBoard(3))[0]).toMatchObject({ tg: "701", points: 4 });

    const id = (await repo.exportQuestions({ limit: 1, newestFirst: true }))[0]!.publicId;
    expect(await repo.createReport(id, "701", "Duplicate")).toBe(1);
    expect(await repo.createReport(id, "701", "Duplicate")).toBeNull();
    expect((await repo.listReports())[0]).toMatchObject({ publicId: id, count: 1, reasons: ["Duplicate"] });
    await repo.setQuestionStatus(id, "DRAFT");
    await repo.setQuestionStatus(id, "PUBLISHED");
    await repo.resolveReports(id, "DISMISSED");
    expect(await repo.listReports()).toEqual([]);

    await repo.upsertGroup({ tgChatId: "-100777", title: "G", type: "supergroup" }, "Europe/Rome");
    await repo.updateGroupSettings("-100777", { weeklyDigest: false });
    const g = (await repo.activeGroups()).find((x) => x.chatId === "-100777")!;
    expect((g.settings as { weeklyDigest: boolean }).weeklyDigest).toBe(false);
    await repo.enqueueChatNotification("-100777", "digest", { html: "hi" });
    const jobs = await repo.claimNotifications(50, Date.now() + 1000);
    expect(jobs.find((j) => j.kind === "digest")?.tg).toBe("-100777");

    await repo.setUserRestrictions("701", { restricted: true });
    expect((await repo.searchUsers("rank", 5))[0]).toMatchObject({
      tg: "701",
      restricted: true,
      banned: false,
    });
    expect(await repo.expireDrafts(0)).toBe(0);
    expect(await repo.flagFastAnswerers(1000, 1000)).toBe(0);
    await repo.clearFlags("701");
    expect((await repo.overview(0)).users).toBeGreaterThan(0);
    expect((await repo.listAudit(5)).length).toBeGreaterThan(0);
    expect(await repo.gameQuestionIds("nope")).toEqual([]);
    await repo.anonymizeUser("701");
    expect((await repo.searchUsers("701", 5))[0]).toMatchObject({ name: "Deleted user", username: null });
  });
});
