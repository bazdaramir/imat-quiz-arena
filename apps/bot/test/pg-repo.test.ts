/**
 * Runs against a real PostgreSQL when DATABASE_URL_TEST is set (CI provides one); skipped otherwise.
 * Verifies migrations, seed and the main repository queries (ltree topic filter, unique answers…).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { seed } from "../src/db/seed.ts";
import { importQuestionsFile } from "../src/import/importer.ts";
import { PgRepo } from "../src/repo/pg.ts";
import { buildGameSettings } from "../src/runtime/game-runtime.ts";
import { parseGroupSettings } from "@imat/shared";

const url = process.env.DATABASE_URL_TEST;

describe.skipIf(!url)("PgRepo (real Postgres)", () => {
  const { db, pool } = createDb(url ?? "postgres://invalid");
  const repo = new PgRepo(db, "./data/test-media");

  beforeAll(async () => {
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await runMigrations(pool);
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
    expect(await repo.getAdminRole("777")).toBe("OWNER");
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM settings");
    expect(rows[0].n).toBeGreaterThan(3);
  });

  it("imports questions, filters by topic subtree and finds duplicates", async () => {
    const csv = [
      "topic_path,text,option_1,option_2,option_3,correct_index",
      "biology.genetics,Which allele is dominant in a heterozygote?,A,a,both,0",
      "chemistry,What is the formula of water?,H2O,CO2,O2,0",
    ].join("\n");
    const report = await importQuestionsFile(repo, Buffer.from(csv), "q.csv", {
      mediaDir: "./data/test-media",
      createdByTg: "777",
    });
    expect(report.imported).toBe(2);
    const again = await importQuestionsFile(repo, Buffer.from(csv), "q.csv", {
      mediaDir: "./data/test-media",
      createdByTg: "777",
    });
    expect(again.duplicates).toEqual([1, 2]);
    const bio = (await repo.listTopics()).find((t) => t.path === "biology")!;
    expect(await repo.listCandidates(bio.id)).toHaveLength(1);
    expect(await repo.listCandidates(null)).toHaveLength(2);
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
