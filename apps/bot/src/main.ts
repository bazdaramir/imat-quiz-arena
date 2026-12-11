import { autoRetry } from "@grammyjs/auto-retry";
import { Redis } from "ioredis";
import { createBot } from "./bot/handlers.ts";
import { loadConfig } from "./config.ts";
import { createDb } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { seed } from "./db/seed.ts";
import { createServer, WEBHOOK_PATH } from "./http/server.ts";
import { createLogger } from "./logger.ts";
import { Metrics } from "./metrics.ts";
import { PgRepo } from "./repo/pg.ts";
import { RenderPool } from "@imat/render";
import { LocalAssetStore } from "./assets/store.ts";
import { CardService, poolRenderer } from "./runtime/cards.ts";
import { fileURLToPath } from "node:url";
import { loginLinkFactory } from "./api/admin.ts";
import { NotificationSender } from "./contrib/notifications.ts";
import { ContributionService } from "./contrib/service.ts";
import { GameRuntime } from "./runtime/game-runtime.ts";
import { RedisSnapshotStore } from "./state/snapshot.ts";
import { OutboundQueue } from "./telegram/outbound-queue.ts";

const config = loadConfig();
const log = createLogger(config.LOG_LEVEL);
const metrics = new Metrics();

const { db, pool } = createDb(config.DATABASE_URL);
const applied = await runMigrations(pool);
if (applied.length) log.info({ applied }, "migrations applied");
await seed(pool, config.OWNER_TG_ID);

const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 });
const assetStore = new LocalAssetStore(config.MEDIA_DIR);
const repo = new PgRepo(db, assetStore);
// Rendering runs in worker threads with a per-card time limit (SECURITY-REVIEW S3).
const renderPool = new RenderPool({ size: config.RENDER_THREADS, timeoutMs: config.RENDER_TIMEOUT_MS });
await renderPool.warmup();
const queue = new OutboundQueue(undefined, metrics);
const cards = new CardService(repo, poolRenderer(renderPool), log, metrics);
const renderPreview = async (input: Parameters<typeof renderPool.renderQuestion>[0]) =>
  (await renderPool.renderQuestion(input)).png;
const contrib = new ContributionService({ repo, store: assetStore, log });
const adminOrigin =
  config.ADMIN_ORIGIN ??
  (config.WEBHOOK_URL ? new URL(config.WEBHOOK_URL).origin : `http://localhost:${config.PORT}`);

// eslint-disable-next-line prefer-const
let runtime: GameRuntime;
const bot = createBot({
  token: config.BOT_TOKEN,
  get runtime() {
    return runtime;
  },
  repo,
  log,
  metrics,
  callbackSecret: config.CALLBACK_HMAC_SECRET,
  ownerTgId: config.OWNER_TG_ID,
  defaultTz: config.DEFAULT_TZ,
  mediaDir: config.MEDIA_DIR,
  assetStore,
  contrib,
  renderPreview,
  createLoginLink: loginLinkFactory(repo, adminOrigin),
  downloadFile: async (fileId) => {
    const file = await bot.api.getFile(fileId);
    const res = await fetch(`https://api.telegram.org/file/bot${config.BOT_TOKEN}/${file.file_path}`);
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  },
});

// 429 handling: retry after `retry_after` (N2). Count them for metrics.
bot.api.config.use(async (prev, method, payload, signal) => {
  const res = await prev(method, payload, signal);
  if (!res.ok && res.error_code === 429) metrics.inc("telegram_429_total");
  return res;
});
bot.api.config.use(autoRetry({ maxRetryAttempts: 5, maxDelaySeconds: 60 }));

runtime = new GameRuntime({
  api: bot.api,
  repo,
  snapshots: new RedisSnapshotStore(redis),
  queue,
  cards,
  log,
  metrics,
  callbackSecret: config.CALLBACK_HMAC_SECRET,
  botUsername: config.BOT_USERNAME,
  defaultTz: config.DEFAULT_TZ,
});

await bot.init();
await bot.api.setMyCommands([
  { command: "quiz", description: "Start a quiz lobby: /quiz [count] [topic]" },
  { command: "cancel", description: "Cancel the running game (starter/admin)" },
  { command: "me", description: "Your stats" },
  { command: "submit", description: "Suggest a question" },
  { command: "mysubmissions", description: "Your suggested questions" },
  { command: "guide", description: "How to format formulas" },
  { command: "settings", description: "Group settings (admins)" },
  { command: "help", description: "How to play" },
  { command: "privacy", description: "What data we store" },
]);
await runtime.recover();

const server = createServer({
  bot,
  metrics,
  webhookSecret: config.WEBHOOK_URL ? config.WEBHOOK_SECRET : undefined,
  health: async () => ({
    db: await pool.query("SELECT 1").then(
      () => true,
      () => false,
    ),
    redis: await redis.ping().then(
      (r) => r === "PONG",
      () => false,
    ),
  }),
  admin: {
    repo,
    contrib,
    log,
    renderPreview,
    publicOrigin: adminOrigin,
    cookieSecure: adminOrigin.startsWith("https://"),
    staticDir: fileURLToPath(new URL("../../admin/dist/", import.meta.url)),
  },
  gauges: () => ({
    active_games: runtime.activeCount,
    render_queue: renderPool.queueLength,
    render_timeouts: renderPool.stats.timeouts,
    render_worker_restarts: renderPool.stats.restarts,
  }),
});
await server.listen({ host: "0.0.0.0", port: config.PORT });

const notifications = new NotificationSender({
  repo,
  api: bot.api,
  queue,
  secret: config.CALLBACK_HMAC_SECRET,
  log,
  metrics,
});
notifications.start();

if (config.WEBHOOK_URL) {
  await bot.api.setWebhook(`${config.WEBHOOK_URL.replace(/\/$/, "")}${WEBHOOK_PATH}`, {
    secret_token: config.WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query", "my_chat_member"],
    drop_pending_updates: false,
  });
  log.info({ port: config.PORT }, "webhook mode");
} else {
  await bot.api.deleteWebhook();
  void bot.start({
    allowed_updates: ["message", "callback_query", "my_chat_member"],
    onStart: () => log.info("long polling (dev)"),
  });
}

const shutdown = async (signal: string) => {
  log.info({ signal }, "shutting down");
  await bot.stop().catch(() => undefined);
  notifications.stop();
  await runtime.idle();
  await server.close();
  await renderPool.close();
  await redis.quit();
  await pool.end();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
