/**
 * End-to-end on real infrastructure: PostgreSQL (DATABASE_URL_TEST) + Redis (REDIS_URL_TEST), fake
 * Telegram transport, real timers. Plays a 5-question game with 3 players, then simulates a crash
 * and recovery from the Redis snapshot. Skipped when the env vars are absent.
 */
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { seed } from "../src/db/seed.ts";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { importQuestionsFile } from "../src/import/importer.ts";
import { PgRepo } from "../src/repo/pg.ts";
import { RedisSnapshotStore } from "../src/state/snapshot.ts";
import { callbackUpdate, commandUpdate, user } from "./fake-telegram.ts";
import { makeWorldWith } from "./setup.ts";

const dbUrl = process.env.DATABASE_URL_TEST;
const redisUrl = process.env.REDIS_URL_TEST;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, maxMs = 20_000): Promise<void> {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(25);
  }
  throw new Error("condition not reached");
}

describe.skipIf(!dbUrl || !redisUrl)("e2e: Postgres + Redis", () => {
  const { db, pool } = createDb(dbUrl ?? "postgres://invalid");
  const redis = new Redis(redisUrl ?? "redis://invalid", { lazyConnect: true });
  const repo = new PgRepo(db, "./data/test-media");

  beforeAll(async () => {
    await redis.connect();
    await redis.flushdb();
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await runMigrations(pool);
    await seed(pool, "1001");
    const rows = ["topic_path,text,option_1,option_2,option_3,option_4,correct_index"];
    for (let i = 0; i < 12; i++)
      rows.push(
        `biology,Distinct biology question number ${i} about topic ${"xyz".repeat(i % 3)}${i}?,a${i},b${i},c${i},d${i},${i % 4}`,
      );
    const r = await importQuestionsFile(repo, Buffer.from(rows.join("\n")), "q.csv", {
      store: new MemoryAssetStore(),
      createdByTg: null,
      duplicateThreshold: 0.95,
    });
    expect(r.imported).toBe(12);
  });
  afterAll(async () => {
    await redis.quit();
    await pool.end();
  });

  it("plays, crashes during question 2, resumes from Redis and finishes", async () => {
    const snapshots = new RedisSnapshotStore(redis);
    const w1 = makeWorldWith(repo, snapshots);
    // Short timings so the real-timer test stays fast.
    const g = { questionTimeSec: 10 };
    await pool.query(`UPDATE groups SET settings = $1`, [JSON.stringify(g)]);
    await w1.bot.handleUpdate(commandUpdate(user(1), "/quiz 5 bio"));
    const lobby = w1.fake.lobbyButtons();
    await w1.bot.handleUpdate(callbackUpdate(user(2), lobby.ready));
    await w1.bot.handleUpdate(callbackUpdate(user(3), lobby.ready));
    await w1.bot.handleUpdate(callbackUpdate(user(1), lobby.start));

    const answerAll = async (w: typeof w1, q: number) => {
      await until(
        async () =>
          w.fake.answerButtons(q) !== null &&
          (await pool.query("SELECT 1 FROM game_questions WHERE q_index=$1 AND opened_at IS NOT NULL", [q]))
            .rowCount === 1,
        30_000,
      );
      const b = w.fake.answerButtons(q)!;
      for (const p of [1, 2, 3]) await w.bot.handleUpdate(callbackUpdate(user(p), b[p % b.length]!));
    };
    await answerAll(w1, 0);
    await until(() => w1.fake.answerButtons(1) !== null, 30_000);
    await sleep(100);
    w1.runtime.crash();

    expect((await snapshots.listActive()).length).toBe(1);
    const w2 = makeWorldWith(repo, snapshots, w1.fake);
    const photosBefore = w2.fake.byMethod("sendPhoto").length;
    expect(await w2.runtime.recover()).toEqual({ resumed: 1, aborted: 0 });
    // Wait for the re-opened question 2 (a fresh message) before answering it.
    await until(() => w2.fake.byMethod("sendPhoto").length === photosBefore + 1, 30_000);
    await sleep(100);
    for (let q = 1; q < 5; q++) await answerAll(w2, q);
    await until(
      async () => (await pool.query("SELECT status FROM games")).rows[0].status === "FINISHED",
      30_000,
    );
    await until(
      () =>
        w2.fake.calls.at(-1)?.method === "sendPhoto" &&
        w2.fake.calls.at(-1)?.payload.caption?.includes("Final results"),
      30_000,
    );

    const answers = await pool.query(
      "SELECT q_index, count(*)::int AS n FROM answers GROUP BY q_index ORDER BY q_index",
    );
    expect(answers.rows).toEqual([0, 1, 2, 3, 4].map((q) => ({ q_index: q, n: 3 })));
    const players = await pool.query("SELECT final_rank, xp_gained FROM game_players ORDER BY final_rank");
    expect(players.rows.map((r) => r.final_rank)).toEqual([1, 2, 3]);
    const events = await pool.query("SELECT count(*)::int AS n FROM game_events");
    expect(events.rows[0].n).toBeGreaterThan(20);
    expect(await snapshots.listActive()).toEqual([]);
    const cache = await pool.query("SELECT count(*)::int AS n FROM render_cache");
    expect(cache.rows[0].n).toBeGreaterThan(5);
  }, 120_000);
});
