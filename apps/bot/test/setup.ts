import type { Bot } from "grammy";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { createBot } from "../src/bot/handlers.ts";
import { silentLogger } from "../src/logger.ts";
import { Metrics } from "../src/metrics.ts";
import { MemoryRepo } from "../src/repo/memory.ts";
import { CardService, type Renderer } from "../src/runtime/cards.ts";
import { GameRuntime } from "../src/runtime/game-runtime.ts";
import { MemorySnapshotStore, type SnapshotStore } from "../src/state/snapshot.ts";
import type { Repo } from "../src/repo/types.ts";
import { OutboundQueue } from "../src/telegram/outbound-queue.ts";
import { BOT_INFO, FakeTelegram } from "./fake-telegram.ts";
import type { Distributed } from "../src/runtime/distributed.ts";
import { MemoryKv, type Kv } from "../src/state/kv.ts";
import { ProgressService } from "../src/progress/service.ts";
import { mulberry32 } from "@imat/core";

export const SECRET = "test-callback-secret-0123456789";

/** Tiny 1×1 PNG: the integration tests exercise the flow, not the renderer. */
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
export const stubRenderer: Renderer = {
  question: async () => ({ png: PNG }),
  results: async () => ({ png: PNG }),
};

export interface World {
  repo: MemoryRepo;
  snapshots: MemorySnapshotStore;
  fake: FakeTelegram;
  bot: Bot;
  runtime: GameRuntime;
  metrics: Metrics;
  /** Telegram files the fake getFile/download returns, by file_id. */
  files: Map<string, Buffer>;
  kv: Kv;
  progress: ProgressService;
}

export function makeWorld(shared?: Pick<World, "repo" | "snapshots" | "fake">): World {
  const repo = shared?.repo ?? seededRepo(30);
  return makeWorldWith(repo, shared?.snapshots, shared?.fake) as World;
}

/** Same wiring with any Repo / SnapshotStore implementation (used by the Postgres/Redis e2e test). */
export function makeWorldWith(
  repo: Repo,
  snapshotsIn?: SnapshotStore,
  fakeIn?: FakeTelegram,
  extra: { distributed?: Distributed; kv?: Kv } = {},
) {
  const snapshots = snapshotsIn ?? new MemorySnapshotStore();
  const fake = fakeIn ?? new FakeTelegram();
  const metrics = new Metrics();
  const holder: { runtime?: GameRuntime } = {};
  const files = new Map<string, Buffer>();
  const cards = new CardService(repo, stubRenderer, silentLogger, metrics);
  const kv = extra.kv ?? new MemoryKv();
  const progress = new ProgressService(repo, kv);
  const bot = createBot({
    cards,
    kv,
    progress,
    token: "123:TEST",
    botInfo: BOT_INFO,
    get runtime() {
      return holder.runtime!;
    },
    repo,
    log: silentLogger,
    metrics,
    callbackSecret: SECRET,
    ownerTgId: "1001",
    defaultTz: "Asia/Tehran",
    mediaDir: "./data/test-media",
    assetStore: new MemoryAssetStore(),
    downloadFile: async (fileId) => files.get(fileId) ?? Buffer.from(""),
    renderPreview: async () => PNG,
  }) as unknown as Bot;
  fake.install(bot);
  holder.runtime = new GameRuntime({
    progress,
    api: bot.api,
    repo,
    snapshots,
    queue: new OutboundQueue(undefined, metrics),
    cards,
    distributed: extra.distributed,
    log: silentLogger,
    metrics,
    callbackSecret: SECRET,
    botUsername: BOT_INFO.username,
    defaultTz: "Asia/Tehran",
    rng: mulberry32(1234),
  });
  return { repo, snapshots, fake, bot, runtime: holder.runtime, metrics, files, kv, progress };
}

export function seededRepo(n: number): MemoryRepo {
  const repo = new MemoryRepo();
  for (let i = 0; i < n; i++) {
    repo.addQuestion({
      topicPath: i % 2 ? "biology.genetics" : "chemistry",
      text: `Sample question ${i}?`,
      options: ["alpha", "beta", "gamma", "delta", "epsilon"],
      correctIndex: i % 5,
      difficulty: (i % 5) + 1,
    });
  }
  return repo;
}
