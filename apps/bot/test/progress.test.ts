import { describe, expect, it } from "vitest";
import { runMaintenance } from "../src/progress/maintenance.ts";
import { MemoryChatLock, type GameTimer } from "../src/runtime/distributed.ts";
import { signCallback } from "../src/telegram/callback.ts";
import type { MemoryRepo } from "../src/repo/memory.ts";
import { callbackUpdate, commandUpdate, GROUP, user } from "./fake-telegram.ts";
import { makeWorldWith, SECRET, seededRepo } from "./setup.ts";

const dm = (n: number) => ({ id: 1000 + n, type: "private" });

function make() {
  const timers: GameTimer[] = [];
  const distributed = {
    lock: new MemoryChatLock(),
    scheduler: { schedule: async (t: GameTimer) => void timers.push(t) },
  };
  const w = makeWorldWith(seededRepo(30), undefined, undefined, { distributed });
  const press = (n: number, data: string, chatId: number = GROUP.id) =>
    w.bot.handleUpdate(callbackUpdate(user(n), data, chatId));
  const command = (n: number, text: string, chat?: { id: number; type: string }) =>
    w.bot.handleUpdate(commandUpdate(user(n), text, chat));
  const fire = async (kind: string) => {
    const i = timers.findLastIndex((t) => t.kind === kind);
    expect(i, `a ${kind} timer is scheduled`).toBeGreaterThanOrEqual(0);
    const [timer] = timers.splice(i, 1);
    await w.runtime.tick({ ...timer!, at: Date.now() });
  };
  return { ...w, repo: w.repo as MemoryRepo, press, command, fire };
}

/** Plays a 5-question group game with three players. */
async function playGame(w: ReturnType<typeof make>, command = "/quiz 5", questions = 5) {
  await w.command(1, command);
  const b = w.fake.lobbyButtons();
  await w.press(2, b.ready);
  await w.press(3, b.ready);
  await w.press(1, b.start);
  await w.fire("next");
  for (let q = 0; q < questions; q++) {
    const buttons = w.fake.answerButtons(q)!;
    await w.press(1, buttons[0]!);
    await w.press(2, buttons[1]!);
    await w.press(3, buttons[2]!);
    await w.fire("next");
  }
}

const report = (publicId: string) => signCallback(SECRET, { kind: "w", action: "xrr", arg: `${publicId}-w` });

describe("ranked play and achievements", () => {
  it("rates a group game, records subjects and missions and shows them in /me and /top", async () => {
    const w = make();
    await playGame(w);
    const results = w.fake.byMethod("sendPhoto").at(-1)!;
    expect(results.payload.caption).toContain("Placement 1/5");
    expect(results.payload.caption).toContain("First Game");
    const buttons = results.payload.reply_markup.inline_keyboard.flat() as { url?: string }[];
    const link = buttons.find((x) => x.url?.includes("start=report_"))!.url!;
    expect(w.repo.ratings.size).toBe(3);
    expect(w.repo.ratedGames.size).toBe(1);
    await w.command(1, "/me", dm(1));
    expect(w.fake.lastText(1001)).toContain("Rank this season: Placement 1/5");
    expect(w.fake.lastText(1001)).toContain("By subject:");
    await w.command(1, "/missions", dm(1));
    expect(w.fake.lastText(1001)).toContain("Play a group game — 1/1");
    await w.command(1, `/start ${link.split("start=")[1]}`, dm(1));
    expect(w.fake.lastText(1001)).toContain("Which question");
    expect(() => w.fake.button("Q1 · ", 1001)).not.toThrow();
    // Finish the placement games without replaying them (the outbound queue paces group messages).
    for (const r of w.repo.ratings.values()) r.ratedGames = 5;
    await w.command(1, "/top", dm(1));
    expect(w.fake.lastText(1001)).toContain("Ranked season");
    expect(w.fake.lastText(1001)).toContain("Platinum III");
  }, 90_000);

  it("starts a 10-question speed round", async () => {
    const w = make();
    await w.command(1, "/speed");
    const state = (await w.snapshots.getByChat(String(GROUP.id)))!.state;
    expect(state.settings).toMatchObject({ questionCount: 10, questionTimeMs: 10_000 });
  });
});

describe("maintenance", () => {
  it("sends the weekly digest once on Sundays and announces nothing on other days", async () => {
    const w = make();
    await playGame(w);
    const sunday = Date.parse("2030-01-06T12:00:00Z");
    // The leaderboard window is relative to "now", so move the finished game into that week.
    w.repo.groupLeaderboard = async () => [{ tg: "1001", name: "Player1", points: 10, games: 1 }];
    expect((await runMaintenance(w.repo, w.kv, sunday - 24 * 3600_000)).digests).toBe(0);
    expect((await runMaintenance(w.repo, w.kv, sunday)).digests).toBe(1);
    expect((await runMaintenance(w.repo, w.kv, sunday)).digests).toBe(0);
  }, 60_000);
});

describe("survival", () => {
  it("ends after three mistakes and stores the best score", async () => {
    const w = make();
    await w.command(2, "/survival", dm(2));
    const current = async () =>
      (await w.kv.get<{
        seq: number;
        current: { optionIds: string[]; correctOptionId: string };
      }>("survival:1002"))!;
    const answer = async (right: boolean) => {
      const s = await current();
      const correct = s.current.optionIds.indexOf(s.current.correctOptionId);
      const i = right ? correct : (correct + 1) % s.current.optionIds.length;
      const data = w.fake.byMethod("sendPhoto").at(-1)!.payload.reply_markup.inline_keyboard.flat()[i]
        .callback_data as string;
      await w.press(2, data, 1002);
    };
    await answer(true);
    await answer(true);
    for (let i = 0; i < 3; i++) await answer(false);
    expect(w.fake.lastText(1002)).toContain("survived <b>2</b>");
    expect(w.repo.survival.get("1002")).toBe(2);
    expect(await w.kv.get("survival:1002")).toBeNull();
    expect((await w.repo.topicStats("1002")).reduce((s, t) => s + t.answered, 0)).toBe(5);
  });
});

describe("question reports", () => {
  it("suspends a question after three different players report it", async () => {
    const w = make();
    const id = w.repo.questions[0]!.publicId;
    for (const n of [2, 3, 4]) {
      await w.command(n, "/start", dm(n));
      await w.press(n, report(id), 1000 + n);
    }
    expect(w.repo.questions[0]!.status).toBe("DRAFT");
    await w.press(2, report(id), 1002);
    expect(w.fake.lastToast()).toBe("You already reported this question.");
  });
});

describe("group settings and data deletion", () => {
  it("lets only group admins change settings", async () => {
    const w = make();
    w.fake.admins.add("1001");
    await w.command(1, "/settings");
    const digest = w.fake.button("Digest");
    await w.press(2, digest);
    expect(w.fake.lastToast()).toContain("admin");
    await w.press(1, digest);
    expect(w.fake.lastToast()).toBe("Saved ✅");
    const [group] = await w.repo.activeGroups();
    expect((group!.settings as { weeklyDigest: boolean }).weeklyDigest).toBe(false);
  });

  it("removes personal data after confirmation", async () => {
    const w = make();
    await w.command(2, "/me", dm(2));
    await w.command(2, "/deletemydata", dm(2));
    await w.press(2, w.fake.button("Yes, delete", 1002), 1002);
    expect(w.repo.users.get("1002")).toMatchObject({ firstName: "Deleted user", username: null });
  });
});
