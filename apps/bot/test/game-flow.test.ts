import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { basePointsFor } from "@imat/core";
import { signCallback } from "../src/telegram/callback.ts";
import { callbackUpdate, commandUpdate, GROUP, maxCallsPerMinute, user } from "./fake-telegram.ts";
import { makeWorld, SECRET, type World } from "./setup.ts";

const flush = () => vi.advanceTimersByTimeAsync(0);
/** Lets queued promises/effects run. (runtime.idle() would wait on queue sleeps that need fake time to pass.) */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0);
}

async function until(w: World, cond: () => boolean, stepMs = 100, maxMs = 120_000): Promise<void> {
  for (let t = 0; t <= maxMs; t += stepMs) {
    await settle();
    if (cond()) return;
    await vi.advanceTimersByTimeAsync(stepMs);
  }
  throw new Error("condition not reached");
}

function gameOf(w: World) {
  return [...w.repo.games.values()].at(-1)!;
}

/** Display index of the correct option for qIndex in the running game. */
function correctIndex(w: World, qIndex: number): number {
  const g = gameOf(w);
  const gq = g.questions.find((q) => q.qIndex === qIndex)!;
  const q = w.repo.questions.find((x) => x.versionId === gq.versionId)!;
  return gq.optionOrder.indexOf(q.correctOptionId);
}

async function openLobbyWith(w: World, players: number[]): Promise<void> {
  await w.bot.handleUpdate(commandUpdate(user(1), "/quiz 10"));
  await flush();
  const b = w.fake.lobbyButtons();
  for (const p of players) if (p !== 1) await w.bot.handleUpdate(callbackUpdate(user(p), b.ready));
  await w.bot.handleUpdate(callbackUpdate(user(1), b.start));
}

/** Player i answers question q correctly unless (i + q) % 3 === 0, (i)*1000 ms after the question opened. */
async function playQuestion(w: World, q: number, players: number[]): Promise<void> {
  await until(w, () => w.fake.answerButtons(q) !== null && gameOf(w).questions[q]?.openedAt !== undefined);
  const buttons = w.fake.answerButtons(q)!;
  const correct = correctIndex(w, q);
  for (const i of players) {
    await vi.advanceTimersByTimeAsync(1000);
    const choice = (i + q) % 3 === 0 ? (correct + 1) % buttons.length : correct;
    await w.bot.handleUpdate(callbackUpdate(user(i), buttons[choice]!));
  }
}

describe("integration: 1 group, 6 players, 10 questions", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-11T10:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  it("plays a full game with the correct message sequence, rate limits and ranking", async () => {
    const w = makeWorld();
    const players = [1, 2, 3, 4, 5, 6];
    await openLobbyWith(w, players);
    for (let q = 0; q < 10; q++) await playQuestion(w, q, players);
    await until(w, () => gameOf(w).status === "FINISHED" && w.fake.byMethod("sendPhoto").length === 11);
    await until(
      w,
      () => w.fake.byMethod("sendPhoto").length === 11 && w.fake.calls.at(-1)?.method === "sendPhoto",
    );

    // Message sequence: lobby, (lobby edits), started-edit, then per question send+reveal, then results.
    const seq = w.fake.calls.filter((c) => /^(send|edit)/.test(c.method)).map((c) => c.method);
    expect(seq[0]).toBe("sendMessage");
    const firstPhoto = seq.indexOf("sendPhoto");
    expect(seq.slice(1, firstPhoto).every((m) => m === "editMessageText")).toBe(true);
    expect(seq.slice(firstPhoto)).toEqual([
      ...Array.from({ length: 10 }, () => ["sendPhoto", "editMessageMedia"]).flat(),
      "sendPhoto",
    ]);

    // Captions: Q n/10 and no correctness leak in toasts.
    expect(w.fake.byMethod("sendPhoto")[0]!.payload.caption).toMatch(/^Q1\/10 · .+ · ⏱ 20s$/);
    const lockToasts = w.fake.toasts().filter((t) => t.startsWith("Locked:"));
    expect(lockToasts).toHaveLength(60);
    expect(lockToasts[0]).toBe("Locked: " + "ABCDE"[correctIndex(w, 0)] + " · 1.0 s");
    expect(w.fake.toasts().join(" ")).not.toMatch(/correct|wrong/i);

    // N2: ≤ 20 sends+edits in any 60 s window for the group.
    expect(maxCallsPerMinute(w.fake.calls, GROUP.id)).toBeLessThanOrEqual(20);

    // Every answer persisted with its server latency.
    expect(w.repo.answers).toHaveLength(60);
    expect(new Set(w.repo.answers.map((a) => a.latencyMs))).toEqual(
      new Set([1000, 2000, 3000, 4000, 5000, 6000]),
    );

    // Final ranking matches an independent computation of R9/R10.
    const scoring = {
      basePoints: 1000,
      readingGraceMs: 0,
      accuracyMode: false,
      streak: { enabled: false, perStep: 50, fromStreak: 3, cap: 200 },
    };
    const expected = players
      .map((i) => {
        let points = 0;
        let correct = 0;
        for (let q = 0; q < 10; q++) {
          if ((i + q) % 3 !== 0) {
            points += basePointsFor(i * 1000, 20_000, scoring);
            correct++;
          }
        }
        return { tgUserId: String(1000 + i), points, correct, ms: correct * i * 1000 };
      })
      .sort((a, b) => b.points - a.points || b.correct - a.correct || a.ms - b.ms);
    const results = w.repo.results.get(gameOf(w).id)!;
    expect(results.map((r) => [r.tgUserId, r.rank, r.points, r.correct])).toEqual(
      expected.map((e, i) => [e.tgUserId, i + 1, e.points, e.correct]),
    );
    // XP: floor(points/100) + 5 + podium.
    expect(results[0]!.xpGained).toBe(Math.floor(expected[0]!.points / 100) + 5 + 20);
    // Achievement and mission bonuses are booked in the ledger, on top of the game XP.
    const winner = results[0]!.tgUserId;
    const bonus = w.repo.xpLedger.filter((x) => x.tg === winner).reduce((sum, x) => sum + x.amount, 0);
    expect(w.repo.users.get(winner)!.xp).toBe(results[0]!.xpGained + bonus);

    // Results photo has Play again + My stats buttons, caption lists everyone.
    const resultsCall = w.fake.byMethod("sendPhoto").at(-1)!;
    expect(resultsCall.payload.caption).toContain("Final results");
    const kb = resultsCall.payload.reply_markup.inline_keyboard[0];
    expect(kb[0].callback_data).toMatch(/^p:/);
    expect(kb[1].url).toBe("https://t.me/imat_test_bot?start=me");
    expect(gameOf(w).status).toBe("FINISHED");
    expect(w.snapshots.data.size).toBe(0);
  });

  it("closes a question at the timeout when not everyone answers, and Play again opens a new lobby", async () => {
    const w = makeWorld();
    await openLobbyWith(w, [1, 2]);
    await until(w, () => w.fake.answerButtons(0) !== null);
    await w.bot.handleUpdate(callbackUpdate(user(1), w.fake.answerButtons(0)![0]!));
    const before = w.fake.byMethod("editMessageMedia").length;
    await vi.advanceTimersByTimeAsync(19_000);
    await settle();
    expect(w.fake.byMethod("editMessageMedia").length).toBe(before);
    await vi.advanceTimersByTimeAsync(1_500);
    await settle();
    expect(w.fake.byMethod("editMessageMedia").length).toBe(before + 1);

    // Cancel by command (starter) → game cancelled, then play again is possible.
    await w.bot.handleUpdate(commandUpdate(user(1), "/cancel"));
    await settle();
    expect(gameOf(w).status).toBe("CANCELLED");
    const again = signCallback(SECRET, { kind: "p", shortId: gameOf(w).shortId });
    await w.bot.handleUpdate(callbackUpdate(user(2), again));
    expect(w.fake.lastToast()).toBe("Opening a new lobby…");
    await until(w, () => w.repo.games.size === 2);
    expect([...w.repo.games.values()]).toHaveLength(2);
    expect(gameOf(w).status).toBe("LOBBY");
  });

  it("a second /quiz while a game runs replies with a link (R2)", async () => {
    const w = makeWorld();
    await w.bot.handleUpdate(commandUpdate(user(1), "/quiz"));
    await w.bot.handleUpdate(commandUpdate(user(2), "/quiz 5 bio"));
    const replies = w.fake.byMethod("sendMessage").map((c) => c.payload.text as string);
    expect(replies[1]).toMatch(/already running.*https:\/\/t\.me\/c\/1234567890\/\d+/);
    expect(w.repo.games.size).toBe(1);
  });

  it("lobby auto-cancels without enough players and validates arguments", async () => {
    const w = makeWorld();
    await w.bot.handleUpdate(commandUpdate(user(1), "/quiz 7"));
    expect(w.fake.lastToast()).toBe("");
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("must be one of");
    await w.bot.handleUpdate(commandUpdate(user(1), "/quiz 10 astrology"));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("Unknown topic");
    await w.bot.handleUpdate(commandUpdate(user(1), "/quiz 5 chem"));
    await vi.advanceTimersByTimeAsync(91_000);
    await settle();
    expect(gameOf(w).status).toBe("CANCELLED");
    expect(w.fake.byMethod("editMessageText").at(-1)!.payload.text).toContain("not enough players");
  });
});

describe("callback forgery (acceptance 3)", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-11T10:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  it("rejects wrong MAC, other game, closed question, non-player and double answers without changing state", async () => {
    const w = makeWorld();
    await openLobbyWith(w, [1, 2, 3]);
    await until(w, () => w.fake.answerButtons(0) !== null && gameOf(w).questions[0]?.openedAt !== undefined);
    const g = gameOf(w);
    const valid = w.fake.answerButtons(0)!;
    const snapshotBefore = () => JSON.stringify([...w.snapshots.data.values()]);

    // 1. wrong MAC (tampered option index)
    const tampered = valid[0]!.replace(/:(\d):/, (_m, d: string) => `:${(Number(d) + 1) % 5}:`);
    let before = snapshotBefore();
    await w.bot.handleUpdate(callbackUpdate(user(2), tampered));
    expect(w.fake.lastToast()).toBe("This button is no longer valid.");
    expect(snapshotBefore()).toBe(before);

    // 2. validly signed but for another game
    const other = signCallback(SECRET, { kind: "a", shortId: "ZZZZZZZZ", qIndex: 0, optionIndex: 0 });
    await w.bot.handleUpdate(callbackUpdate(user(2), other));
    expect(w.fake.lastToast()).toBe("This game is over.");
    // ...or the right game pressed from another chat
    await w.bot.handleUpdate(callbackUpdate(user(2), valid[0]!, -100999));
    expect(w.fake.lastToast()).toBe("This game is over.");
    expect(snapshotBefore()).toBe(before);

    // 3. non-player
    await w.bot.handleUpdate(callbackUpdate(user(9), valid[0]!));
    expect(w.fake.lastToast()).toBe("You're not in this game — join the next one!");
    expect(snapshotBefore()).toBe(before);

    // 4. double answer — first one wins
    await w.bot.handleUpdate(callbackUpdate(user(2), valid[1]!));
    expect(w.fake.lastToast()).toMatch(/^Locked: B/);
    before = snapshotBefore();
    await w.bot.handleUpdate(callbackUpdate(user(2), valid[2]!));
    expect(w.fake.lastToast()).toBe("You already answered. First answer is final.");
    expect(snapshotBefore()).toBe(before);
    expect(w.repo.answers.filter((a) => a.tgUserId === "1002")).toHaveLength(1);
    expect(w.repo.answers[0]!.optionId).toBe(g.questions[0]!.optionOrder[1]);

    // 5. closed question: finish q0, then press a q0 button
    await w.bot.handleUpdate(callbackUpdate(user(1), valid[0]!));
    await w.bot.handleUpdate(callbackUpdate(user(3), valid[0]!));
    await settle();
    before = snapshotBefore();
    const answersBefore = w.repo.answers.length;
    await w.bot.handleUpdate(callbackUpdate(user(3), valid[3]!));
    expect(w.fake.lastToast()).toBe("This question is closed.");
    expect(w.repo.answers.length).toBe(answersBefore);
    expect(snapshotBefore()).toBe(before);

    // 6. garbage and over-long payloads
    await w.bot.handleUpdate(callbackUpdate(user(2), "a:x"));
    await w.bot.handleUpdate(callbackUpdate(user(2), "a:".padEnd(80, "x")));
    expect(w.fake.lastToast()).toBe("This button is no longer valid.");
    expect(w.metrics.get("callbacks_rejected_total")).toBe(3);
  });

  it("only the starter or a chat admin can start or cancel; banned users cannot join", async () => {
    const w = makeWorld();
    await w.bot.handleUpdate(commandUpdate(user(1), "/quiz"));
    const b = w.fake.lobbyButtons();
    await w.bot.handleUpdate(callbackUpdate(user(2), b.ready));
    await w.bot.handleUpdate(callbackUpdate(user(2), b.start));
    expect(w.fake.lastToast()).toBe("Only the game starter or a group admin can do that.");
    await w.repo.upsertUser({ tgUserId: "1003", firstName: "P3" });
    w.repo.users.get("1003")!.banned = true;
    await w.bot.handleUpdate(callbackUpdate(user(3), b.ready));
    expect(w.fake.lastToast()).toBe("You are not allowed to play.");
    // user 2 was cached as non-admin when pressing Start; a fresh admin (user 4) can cancel.
    w.fake.admins.add("1004");
    await w.bot.handleUpdate(callbackUpdate(user(2), b.cancel));
    expect(w.fake.lastToast()).toBe("Only the game starter or a group admin can do that.");
    await w.bot.handleUpdate(callbackUpdate(user(4), b.cancel));
    await settle();
    expect(gameOf(w).status).toBe("CANCELLED");
  });
});

describe("crash recovery (acceptance 4, R8)", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-11T10:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  it("kill during question 4, restart within 60 s → question 4 re-opens, earlier answers intact", async () => {
    const w1 = makeWorld();
    const players = [1, 2, 3];
    await openLobbyWith(w1, players);
    for (let q = 0; q < 3; q++) await playQuestion(w1, q, players);
    await until(
      w1,
      () => w1.fake.answerButtons(3) !== null && gameOf(w1).questions[3]?.openedAt !== undefined,
    );
    await w1.bot.handleUpdate(callbackUpdate(user(1), w1.fake.answerButtons(3)![0]!));
    expect(w1.repo.answers.filter((a) => a.qIndex === 3)).toHaveLength(1);

    w1.runtime.crash();
    await vi.advanceTimersByTimeAsync(30_000);

    const w2 = makeWorld({ repo: w1.repo, snapshots: w1.snapshots, fake: w1.fake });
    const sentBefore = w2.fake.byMethod("sendPhoto").length;
    expect(await w2.runtime.recover()).toEqual({ resumed: 1, aborted: 0 });
    await until(w2, () => w2.fake.byMethod("sendPhoto").length === sentBefore + 1);
    expect(w2.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("Question 4 is re-opened");
    // Earlier answers intact, interrupted question's answers discarded.
    for (let q = 0; q < 3; q++) expect(w2.repo.answers.filter((a) => a.qIndex === q)).toHaveLength(3);
    expect(w2.repo.answers.filter((a) => a.qIndex === 3)).toHaveLength(0);

    for (let q = 3; q < 10; q++) await playQuestion(w2, q, players);
    await until(w2, () => gameOf(w2).status === "FINISHED");
    await until(w2, () => w2.fake.calls.at(-1)?.method === "sendPhoto");
    const results = w2.repo.results.get(gameOf(w2).id)!;
    expect(results).toHaveLength(3);
    expect(results.reduce((s, r) => s + r.answered, 0)).toBe(30);
  });

  it("aborts a game whose snapshot is older than 2 minutes, with an apology and no results", async () => {
    const w1 = makeWorld();
    await openLobbyWith(w1, [1, 2, 3]);
    await until(w1, () => w1.fake.answerButtons(0) !== null);
    w1.runtime.crash();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    const w2 = makeWorld({ repo: w1.repo, snapshots: w1.snapshots, fake: w1.fake });
    expect(await w2.runtime.recover()).toEqual({ resumed: 0, aborted: 1 });
    await settle();
    expect(gameOf(w2).status).toBe("ABORTED");
    expect(w2.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("interrupted");
    expect(w2.repo.results.size).toBe(0);
    expect(w2.snapshots.data.size).toBe(0);
  });
});
