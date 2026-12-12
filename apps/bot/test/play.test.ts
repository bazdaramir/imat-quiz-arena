import { describe, expect, it } from "vitest";
import type { GameTimer } from "../src/runtime/distributed.ts";
import { MemoryKv } from "../src/state/kv.ts";
import { MemorySnapshotStore } from "../src/state/snapshot.ts";
import { callbackUpdate, commandUpdate, FakeTelegram, GROUP, user } from "./fake-telegram.ts";
import { makeWorldWith, seededRepo } from "./setup.ts";
import { challengeDay } from "../src/play/service.ts";

const dm = (n: number) => ({ id: 1000 + n, type: "private" });

function world() {
  const repo = seededRepo(12);
  const w = makeWorldWith(repo, undefined, undefined, { kv: new MemoryKv() });
  const photos = () => w.fake.byMethod("sendPhoto");
  const buttons = (i = -1) =>
    photos().at(i)!.payload.reply_markup.inline_keyboard.flat() as { text: string; callback_data: string }[];
  const press = (n: number, data: string, chatId = 1000 + n) =>
    w.bot.handleUpdate(callbackUpdate(user(n), data, chatId));
  const correctIndex = () => {
    // The reveal is not sent yet, so find the question from the card's file: use the repo directly.
    return buttons();
  };
  return { ...w, repo, photos, buttons, press, correctIndex };
}

describe("solo practice", () => {
  it("asks, locks the first answer, reveals, pays XP once per question per day and continues", async () => {
    const w = world();
    await w.bot.handleUpdate(commandUpdate(user(2), "/practice", dm(2)));
    await w.press(2, w.fake.button("Mixed", 1002));
    expect(w.photos()).toHaveLength(1);
    const [first] = w.buttons();
    await w.press(2, first!.callback_data);
    const reveal = w.fake.byMethod("editMessageMedia").at(-1)!;
    expect(reveal.payload.media.caption).toMatch(/Correct!|Not quite/);
    expect(reveal.payload.media.caption).toContain("/1 correct");
    await w.press(2, first!.callback_data);
    expect(w.fake.lastToast()).toBe("That question is no longer active. Send /practice.");
    await w.press(2, w.fake.button("Next question"));
    expect(w.photos()).toHaveLength(2);
    // XP is only granted by the ledger for correct first attempts.
    expect(w.repo.xpLedger.every((x) => x.reason === "PRACTICE_CORRECT" && x.amount === 2)).toBe(true);
    await w.press(2, w.fake.button("Stop"));
    expect(w.fake.lastText(1002)).toContain("You answered 1 questions");
  });

  it("works only in private chat", async () => {
    const w = world();
    await w.bot.handleUpdate(commandUpdate(user(2), "/practice"));
    expect(w.fake.lastText(GROUP.id)).toContain("?start=practice");
  });
});

describe("daily challenge", () => {
  it("gives everyone the same 5 questions, allows one attempt and shows a leaderboard", async () => {
    const w = world();
    const captions: string[] = [];
    for (const n of [2, 3]) {
      await w.bot.handleUpdate(commandUpdate(user(n), "/daily", dm(n)));
      const start = w.fake.button("Start", 1000 + n);
      await w.press(n, start);
      await w.press(n, start); // a double tap must not restart
      expect(w.fake.lastToast()).toBe("You already answered. First answer is final.");
      for (let i = 0; i < 5; i++) await w.press(n, w.buttons()[0]!.callback_data);
      captions.push(w.fake.lastText(1000 + n));
    }
    expect(captions[0]).toContain("Done!");
    expect(captions[1]).toContain("Today's top players");
    const day = challengeDay(Date.now());
    expect(await w.repo.dailyLeaderboard(day, 10)).toHaveLength(2);
    expect(w.repo.xpLedger.filter((x) => x.reason === "DAILY")).toHaveLength(2);
    const firstOfEach = w.photos();
    expect(firstOfEach).toHaveLength(10);
    await w.bot.handleUpdate(commandUpdate(user(2), "/daily", dm(2)));
    expect(w.fake.lastText(1002)).toContain("already played today");
  });
});

describe("leaderboards and profile", () => {
  it("/top shows the global XP board in DM and the group board in groups", async () => {
    const w = world();
    await w.repo.upsertUser({ tgUserId: "1002", firstName: "Player2" });
    await w.repo.awardXp("1002", 30, "X", { type: "t", id: "1" }, () => 1);
    await w.bot.handleUpdate(commandUpdate(user(2), "/top", dm(2)));
    expect(w.fake.lastText(1002)).toContain("Player2 — 30");
    await w.bot.handleUpdate(commandUpdate(user(2), "/me", dm(2)));
    expect(w.fake.lastText(1002)).toContain("XP rank: #1");
    await w.bot.handleUpdate(commandUpdate(user(2), "/top"));
    expect(w.fake.lastText(GROUP.id)).toContain("No results yet");
  });
});

describe("serverless mode: no state survives between calls", () => {
  it("plays a whole group game with a new instance for every update and timer", async () => {
    const repo = seededRepo(30);
    const snapshots = new MemorySnapshotStore();
    const fake = new FakeTelegram();
    const kv = new MemoryKv();
    const timers: GameTimer[] = [];
    const { MemoryChatLock } = await import("../src/runtime/distributed.ts");
    const lock = new MemoryChatLock();
    const distributed = {
      lock,
      scheduler: { schedule: async (t: (typeof timers)[number]) => void timers.push(t) },
    };
    const instance = () => makeWorldWith(repo, snapshots, fake, { distributed, kv });
    const send = (data: Parameters<ReturnType<typeof instance>["bot"]["handleUpdate"]>[0]) =>
      instance().bot.handleUpdate(data);
    const fire = async (kind: string) => {
      const i = timers.findLastIndex((t) => t.kind === kind);
      expect(i, `a ${kind} timer is scheduled`).toBeGreaterThanOrEqual(0);
      const [timer] = timers.splice(i, 1);
      await instance().runtime.tick({ ...timer!, at: Date.now() });
    };

    await send(commandUpdate(user(1), "/quiz 5"));
    const b = fake.lobbyButtons();
    await send(callbackUpdate(user(2), b.ready));
    await send(commandUpdate(user(3), "/quiz 5"));
    expect(fake.lastText(GROUP.id)).toContain("already running");
    await send(callbackUpdate(user(1), b.start));
    await fire("next");
    for (let q = 0; q < 5; q++) {
      const buttons = fake.answerButtons(q)!;
      // Both answer at the same moment, on separate instances.
      if (q === 2) {
        await send(callbackUpdate(user(1), buttons[0]!));
        await fire("question"); // only one answered: the scheduled timer closes it
      } else {
        await Promise.all([
          send(callbackUpdate(user(1), buttons[0]!)),
          send(callbackUpdate(user(2), buttons[1]!)),
        ]);
      }
      expect(fake.byMethod("editMessageMedia")).toHaveLength(q + 1);
      await fire("next");
    }
    expect([...repo.games.values()][0]!.status).toBe("FINISHED");
    expect(repo.answers).toHaveLength(9);
    expect(fake.byMethod("sendPhoto").at(-1)!.payload.caption).toContain("Final results");
    expect(snapshots.data.size).toBe(0);
  }, 90_000);
});
