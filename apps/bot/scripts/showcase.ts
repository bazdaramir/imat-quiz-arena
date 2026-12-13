/**
 * Portfolio mockups. Plays a demo game through the real handlers, engine and card renderer (in-memory
 * data, fake Telegram, fictional players), places the bot's actual messages in generic phone frames
 * and screenshots them with an installed Edge or Chrome.
 *
 *   pnpm --filter @imat/bot showcase [outDir]      (default: docs/showcase)
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { renderQuestionCard, renderResultsCard } from "@imat/render";
import { createBot } from "../src/bot/handlers.ts";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { importQuestionsFile } from "../src/import/importer.ts";
import { silentLogger } from "../src/logger.ts";
import { Metrics } from "../src/metrics.ts";
import { ProgressService } from "../src/progress/service.ts";
import { MemoryRepo } from "../src/repo/memory.ts";
import { CardService } from "../src/runtime/cards.ts";
import { MemoryChatLock, type GameTimer } from "../src/runtime/distributed.ts";
import { GameRuntime } from "../src/runtime/game-runtime.ts";
import { MemoryKv } from "../src/state/kv.ts";
import { MemorySnapshotStore } from "../src/state/snapshot.ts";
import { OutboundQueue } from "../src/telegram/outbound-queue.ts";
import { BOT_INFO, callbackUpdate, commandUpdate, FakeTelegram, GROUP } from "../test/fake-telegram.ts";

const out = resolve(process.argv[2] ?? fileURLToPath(new URL("../../../docs/showcase/", import.meta.url)));
const work = join(tmpdir(), "imat-showcase");
mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });

// ── demo world ──
const store = new MemoryAssetStore();
const repo = new MemoryRepo();
repo.assetBytes = store.data;
const sample = readFileSync(new URL("../../../samples/questions.sample.csv", import.meta.url));
await importQuestionsFile(repo, sample, "questions.sample.csv", { store, createdByTg: null });

const kv = new MemoryKv();
const metrics = new Metrics();
const progress = new ProgressService(repo, kv);
const cards = new CardService(
  repo,
  { question: (i) => renderQuestionCard(i), results: (i) => renderResultsCard(i) },
  silentLogger,
  metrics,
);
const timers: GameTimer[] = [];
const fake = new FakeTelegram();
const holder: { runtime?: GameRuntime } = {};
const snapshotStore = new MemorySnapshotStore();
const secret = "showcase-callback-secret-000000";
const bot = createBot({
  token: "123:DEMO",
  botInfo: BOT_INFO,
  get runtime() {
    return holder.runtime!;
  },
  repo,
  cards,
  kv,
  progress,
  log: silentLogger,
  metrics,
  callbackSecret: secret,
  ownerTgId: "0",
  defaultTz: "Europe/Rome",
  mediaDir: join(work, "media"),
  assetStore: store,
});
fake.install(bot);
holder.runtime = new GameRuntime({
  api: bot.api,
  repo,
  snapshots: snapshotStore,
  queue: new OutboundQueue(undefined, metrics),
  cards,
  progress,
  distributed: {
    lock: new MemoryChatLock(),
    scheduler: { schedule: async (t: GameTimer) => void timers.push(t) },
  },
  log: silentLogger,
  metrics,
  callbackSecret: secret,
  botUsername: "imat_quiz_bot",
  lobbyEditIntervalMs: 50,
  defaultTz: "Europe/Rome",
});

const NAMES = ["Sofia", "Luca", "Nora", "Marta", "Yusuf"];
const player = (i: number) => ({
  id: 2000 + i,
  is_bot: false,
  first_name: NAMES[i]!,
  username: NAMES[i]!.toLowerCase(),
});
const dm = (i: number) => ({ id: 2000 + i, type: "private" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const press = (i: number, data: string, chatId: number = GROUP.id) =>
  bot.handleUpdate(callbackUpdate(player(i), data, chatId));
const command = (i: number, text: string, chat?: { id: number; type: string }) =>
  bot.handleUpdate(commandUpdate(player(i), text, chat));
async function fire(kind: GameTimer["kind"]) {
  const i = timers.findLastIndex((t) => t.kind === kind);
  const [timer] = timers.splice(i, 1);
  await holder.runtime!.tick({ ...timer!, at: Date.now() });
}

// ── reading what the bot sent ──
type Call = (typeof fake.calls)[number];
const dataUri = (file: unknown) =>
  `data:image/png;base64,${Buffer.from((file as { fileData: Uint8Array }).fileData).toString("base64")}`;
const lastCall = (method: string, chatId: number = GROUP.id) =>
  fake.calls.findLast((c) => c.method === method && Number(c.payload.chat_id) === chatId)!;
const buttonsOf = (c: Call) =>
  (c.payload.reply_markup?.inline_keyboard ?? []) as { text: string; callback_data?: string }[][];

// ── frames ──
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const keyboard = (rows: { text: string }[][]) =>
  rows.map((r) => `<div class="kb">${r.map((b) => `<span>${esc(b.text)}</span>`).join("")}</div>`).join("");
/** Bot texts are already Telegram HTML produced (and escaped) by our own code. */
const bubble = (html: string, rows: { text: string }[][] = [], image?: string) =>
  `<div class="msg"><div class="bubble${image ? " photo" : ""}">${image ? `<img src="${image}">` : ""}${
    html ? `<div class="text">${html.replace(/\n/g, "<br>")}</div>` : ""
  }</div>${keyboard(rows)}</div>`;
const mine = (text: string) => `<div class="me">${esc(text)}</div>`;
const toast = (text: string) => `<div class="toast">${esc(text)}</div>`;
const textBubble = (c: Call) => bubble(c.payload.text as string, buttonsOf(c));
const photoBubble = (c: Call) =>
  bubble((c.payload.caption as string) ?? "", buttonsOf(c), dataUri(c.payload.photo));
const revealBubble = (c: Call) =>
  bubble((c.payload.media.caption as string) ?? "", buttonsOf(c), dataUri(c.payload.media.media));

const phone = (title: string, subtitle: string, body: string, overlay = "") => `
<div class="phone">
  <div class="bar"><span class="avatar">IQ</span><div><b>${title}</b><small>${subtitle}</small></div></div>
  <div class="chat">${body}</div>
  ${overlay}
</div>`;

const CSS = `
*{box-sizing:border-box;margin:0}
body{width:100vw;height:100vh;overflow:hidden;background:radial-gradient(1200px 700px at 70% -10%,#3a2c0c 0,#0d0b07 60%);
  color:#f5edd8;font-family:Inter,"Segoe UI",system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px}
h1{font-size:46px;font-weight:600;letter-spacing:-.03em;text-align:center}
h1 em{font-style:normal;background:linear-gradient(135deg,#f7d774,#e9b949 45%,#b97b12);-webkit-background-clip:text;color:transparent}
p.lead{color:#c4b89c;font-size:19px;text-align:center}
.phones{display:flex;gap:44px;align-items:flex-start}
.phone{position:relative;width:390px;height:780px;border-radius:46px;border:10px solid #050402;background:#14110a;overflow:hidden;
  box-shadow:0 40px 90px -30px #000,0 0 0 1px #4a3f24;display:flex;flex-direction:column}
.bar{display:flex;gap:10px;align-items:center;padding:16px 18px 12px;background:#1b170e;border-bottom:1px solid #342d1e;z-index:1}
.bar b{display:block;font-size:15px}.bar small{color:#968a70;font-size:12px}
.avatar{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:14px;color:#1a1300;
  background:linear-gradient(135deg,#f7d774,#b97b12)}
.chat{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;gap:10px;padding:12px;overflow:hidden}
.chat>*{flex-shrink:0}
.msg{display:flex;flex-direction:column;gap:4px;width:318px}
.bubble{background:#241f13;border-radius:16px 16px 16px 6px;overflow:hidden}
.bubble img{display:block;width:100%}
.text{padding:9px 12px;font-size:13.5px;line-height:1.45}
.kb{display:flex;gap:4px}
.kb span{flex:1;text-align:center;padding:8px 4px;border-radius:9px;background:#332b17;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden}
.me{align-self:flex-end;background:linear-gradient(135deg,#e9b949,#c9921f);color:#1a1300;font-weight:600;font-size:13.5px;padding:8px 13px;border-radius:16px 16px 6px 16px}
.toast{position:absolute;left:50%;top:240px;transform:translateX(-50%);white-space:nowrap;background:rgba(0,0,0,.82);border:1px solid #6b5a2a;
  padding:11px 20px;border-radius:14px;font-weight:700;font-size:15px}
.note{position:fixed;bottom:12px;right:18px;font-size:12px;color:#968a70}
`;

const shots: { name: string; width: number; height: number }[] = [];
function page(name: string, width: number, height: number, body: string) {
  writeFileSync(
    join(work, `${name}.html`),
    `<!doctype html><meta charset="utf-8"><style>${CSS}</style><body>${body}<div class="note">Product mockup · demo data · fictional players</div></body>`,
  );
  shots.push({ name, width, height });
}

// ── play a 5-question group game ──
const groupChat = { id: GROUP.id, type: "supergroup", title: GROUP.title };
await command(0, "/quiz 5", groupChat);
const lobbyFirst = lastCall("sendMessage");
const lobbyRows = buttonsOf(lobbyFirst);
for (let i = 1; i < NAMES.length; i++) await press(i, lobbyRows[0]![0]!.callback_data!);
// Lobby edits are throttled; wait for the one that lists everyone.
// Throttled lobby edits are delivered by a timer; fire it so the list shows everyone.
if (timers.some((t) => t.kind === "lobbyEdit")) await fire("lobbyEdit");
await sleep(300);
const lobbyNow = fake.calls.findLast((c) => c.method === "editMessageText") ?? lobbyFirst;
const lobbyHtml = bubble(lobbyNow.payload.text as string, lobbyRows);
await press(0, lobbyRows[1]![0]!.callback_data!);
await fire("next");

let questionShot = "";
let answerToast = "";
let revealShot = "";
/** Which players answer correctly in each round (a believable spread). */
const RIGHT = [
  [0, 1, 2],
  [0, 2, 4],
  [0, 3],
  [0, 1, 2, 4],
  [2, 0],
];
for (let q = 0; q < 5; q++) {
  const photo = lastCall("sendPhoto");
  const buttons = buttonsOf(photo)[0]!;
  const state = (await snapshotStore.getByChat(String(GROUP.id)))!.state;
  const prepared = state.questions[q]!;
  const correct = prepared.optionIds.indexOf(prepared.correctOptionId);
  for (const [order, i] of [2, 0, 4, 1, 3].entries()) {
    await sleep(350 + order * 150);
    await press(i, buttons[RIGHT[q]!.includes(i) ? correct : (correct + 1) % buttons.length]!.callback_data!);
    if (q === 0 && i === 0) answerToast = fake.lastToast();
  }
  if (q === 0) {
    questionShot = photoBubble(photo);
    revealShot = revealBubble(lastCall("editMessageMedia"));
  }
  await fire("next");
}
const resultsShot = photoBubble(lastCall("sendPhoto"));

// ── solo modes and profile ──
await command(0, "/practice", dm(0));
await press(0, fake.button("Mixed", 2000), 2000);
const practice = lastCall("sendPhoto", 2000);
const session = await kv.get<{ current: { optionIds: string[]; correctOptionId: string } }>("practice:2000");
const right = session!.current.optionIds.indexOf(session!.current.correctOptionId);
await press(0, buttonsOf(practice).flat()[right]!.callback_data!, 2000);
const practiceReveal = revealBubble(lastCall("editMessageMedia", 2000));
await command(0, "/me", dm(0));
const me = textBubble(lastCall("sendMessage", 2000));
await command(0, "/missions", dm(0));
const missions = textBubble(lastCall("sendMessage", 2000));

const group = (body: string, overlay = "") => phone("IMAT Prep Group", "quiz bot · 5 playing", body, overlay);
const direct = (body: string) => phone("IMAT Quiz Arena", "bot", body);
const lobbyPhone = group(mine("/quiz 5") + lobbyHtml);
const questionPhone = group(questionShot, toast(answerToast));
const revealPhone = group(revealShot);
const resultsPhone = group(resultsShot);

page(
  "01-cover",
  1600,
  1000,
  `<div><h1>IMAT Quiz <em>Arena</em></h1><p class="lead">A real-time Telegram quiz game for medical-school candidates</p></div>
   <div class="phones">${lobbyPhone}${questionPhone}${resultsPhone}</div>`,
);
page(
  "02-live-question",
  1000,
  1000,
  `<h1>Live group <em>questions</em></h1><div class="phones">${lobbyPhone}${questionPhone}</div>`,
);
page(
  "03-reveal-and-results",
  1000,
  1000,
  `<h1>Instant <em>answers</em> and ranking</h1><div class="phones">${revealPhone}${resultsPhone}</div>`,
);
page(
  "04-solo-and-profile",
  1000,
  1000,
  `<h1>Practice, <em>ranks</em> and missions</h1><div class="phones">${direct(mine("/practice") + practiceReveal)}${direct(
    mine("/me") + me + mine("/missions") + missions,
  )}</div>`,
);

// ── screenshots ──
const browser = [
  process.env.BROWSER_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => p && existsSync(p));
if (!browser) throw new Error("No Edge/Chrome found; set BROWSER_PATH.");
for (const s of shots) {
  execFileSync(
    browser,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=2",
      `--user-data-dir=${join(work, "profile")}`,
      `--window-size=${s.width},${s.height}`,
      `--screenshot=${join(out, `${s.name}.png`)}`,
      pathToFileURL(join(work, `${s.name}.html`)).href,
    ],
    { stdio: "ignore", timeout: 60_000 },
  );
  console.log(join(out, `${s.name}.png`));
}
rmSync(join(work, "profile"), { recursive: true, force: true });
process.exit(0);
