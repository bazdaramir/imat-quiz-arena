/**
 * In-process load test: many group games at once on the real engine, runtime and handlers, with the
 * in-memory repository and a fake Telegram. Measures our own processing time per answer — it says
 * nothing about network, database or Telegram latency.
 *
 *   pnpm --filter @imat/bot load-test [games] [players]
 */
import type { GameTimer } from "../src/runtime/distributed.ts";
import { MemoryChatLock } from "../src/runtime/distributed.ts";
import { callbackUpdate, commandUpdate, FakeTelegram, user } from "../test/fake-telegram.ts";
import { makeWorldWith, seededRepo } from "../test/setup.ts";

const GAMES = Number(process.argv[2] ?? 50);
const PLAYERS = Number(process.argv[3] ?? 10);
const QUESTIONS = 5;

const timers: GameTimer[] = [];
const fake = new FakeTelegram();
const w = makeWorldWith(seededRepo(60), undefined, fake, {
  distributed: {
    lock: new MemoryChatLock(),
    scheduler: { schedule: async (t: GameTimer) => void timers.push(t) },
  },
});

const chats = Array.from({ length: GAMES }, (_, i) => ({
  id: -1002000000000 - i,
  type: "supergroup",
  title: `Load ${i}`,
}));
const answerMs: number[] = [];

function lastMessage(chatId: number, method: string) {
  return fake.calls.findLast((c) => c.method === method && Number(c.payload.chat_id) === chatId)!;
}

async function fire(chatId: number, kind: GameTimer["kind"]) {
  const i = timers.findLastIndex((t) => t.kind === kind && t.chatId === String(chatId));
  if (i < 0) throw new Error(`no ${kind} timer for ${chatId}`);
  const [timer] = timers.splice(i, 1);
  await w.runtime.tick({ ...timer!, at: Date.now() });
}

async function play(chat: (typeof chats)[number], index: number) {
  const base = index * 100;
  await w.bot.handleUpdate(commandUpdate(user(base + 1), `/quiz ${QUESTIONS}`, chat));
  const lobby = lastMessage(chat.id, "sendMessage").payload.reply_markup.inline_keyboard as {
    callback_data: string;
  }[][];
  for (let p = 2; p <= PLAYERS; p++) {
    await w.bot.handleUpdate(callbackUpdate(user(base + p), lobby[0]![0]!.callback_data, chat.id));
  }
  await w.bot.handleUpdate(callbackUpdate(user(base + 1), lobby[1]![0]!.callback_data, chat.id));
  await fire(chat.id, "next");
  for (let q = 0; q < QUESTIONS; q++) {
    const buttons = lastMessage(chat.id, "sendPhoto").payload.reply_markup.inline_keyboard[0] as {
      callback_data: string;
    }[];
    await Promise.all(
      Array.from({ length: PLAYERS }, async (_, p) => {
        const start = performance.now();
        await w.bot.handleUpdate(
          callbackUpdate(user(base + p + 1), buttons[p % buttons.length]!.callback_data, chat.id),
        );
        answerMs.push(performance.now() - start);
      }),
    );
    await fire(chat.id, "next");
  }
}

const started = performance.now();
await Promise.all(chats.map(play));
const seconds = (performance.now() - started) / 1000;
answerMs.sort((a, b) => a - b);
const pct = (p: number) =>
  answerMs[Math.min(answerMs.length - 1, Math.floor(p * answerMs.length))]!.toFixed(1);
const finished = [...w.repo.games.values()].filter((g) => g.status === "FINISHED").length;

console.log(
  JSON.stringify(
    {
      games: GAMES,
      playersPerGame: PLAYERS,
      finished,
      answers: w.repo.answers.length,
      expectedAnswers: GAMES * PLAYERS * QUESTIONS,
      seconds: Number(seconds.toFixed(1)),
      answerHandlingMs: { p50: pct(0.5), p95: pct(0.95), max: pct(1) },
      rssMb: Math.round(process.memoryUsage().rss / 1e6),
    },
    null,
    2,
  ),
);
process.exit(finished === GAMES && w.repo.answers.length === GAMES * PLAYERS * QUESTIONS ? 0 : 1);
