/**
 * Serverless entry (Vercel). Telegram calls the webhook, timers arrive from QStash on /api/tick, and
 * the admin API runs on the same function. No state survives between calls except Postgres/Redis.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { autoRetry } from "@grammyjs/auto-retry";
import { renderQuestionCard, type QuestionCardInput } from "@imat/render";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { loginLinkFactory } from "../api/admin.ts";
import { PgAssetStore } from "../assets/store.ts";
import { createBot } from "../bot/handlers.ts";
import { NotificationSender } from "../contrib/notifications.ts";
import { ContributionService } from "../contrib/service.ts";
import { createDb } from "../db/client.ts";
import { createServer, WEBHOOK_PATH } from "../http/server.ts";
import { runMaintenance } from "../progress/maintenance.ts";
import { createLogger } from "../logger.ts";
import { Metrics } from "../metrics.ts";
import { PgRepo } from "../repo/pg.ts";
import { CardService, defaultRenderer } from "../runtime/cards.ts";
import { RedisChatLock } from "../runtime/distributed.ts";
import { GameRuntime } from "../runtime/game-runtime.ts";
import { RedisKv } from "../state/kv.ts";
import { ProgressService } from "../progress/service.ts";
import { RedisSnapshotStore } from "../state/snapshot.ts";
import { OutboundQueue } from "../telegram/outbound-queue.ts";
import { readServerlessEnv } from "./env.ts";
import { QStashScheduler, registerTickRoute } from "./qstash.ts";

const CRON_PATH = "/api/cron";

async function build(): Promise<FastifyInstance> {
  const env = readServerlessEnv();
  const log = createLogger(env.logLevel);
  const metrics = new Metrics();
  const { db, pool } = createDb(env.databaseUrl, 3);
  const redis = new Redis(env.redisUrl, { maxRetriesPerRequest: 3 });
  const assetStore = new PgAssetStore(pool);
  const repo = new PgRepo(db, assetStore);
  const queue = new OutboundQueue(undefined, metrics);
  const cards = new CardService(repo, defaultRenderer, log, metrics);
  const renderPreview = async (input: QuestionCardInput) => (await renderQuestionCard(input)).png;
  const contrib = new ContributionService({ repo, store: assetStore, log });

  const progress = new ProgressService(repo, new RedisKv(redis));
  let runtime: GameRuntime | null = null;
  const bot = createBot({
    token: env.botToken,
    apiRoot: env.apiRoot,
    get runtime() {
      return runtime!;
    },
    repo,
    log,
    metrics,
    callbackSecret: env.callbackSecret,
    ownerTgId: env.ownerTgId,
    defaultTz: env.defaultTz,
    mediaDir: "/tmp/media",
    assetStore,
    contrib,
    renderPreview,
    kv: new RedisKv(redis),
    progress,
    cards,
    createLoginLink: loginLinkFactory(repo, env.appUrl),
    downloadFile: async (fileId) => {
      const file = await bot.api.getFile(fileId);
      const res = await fetch(`${env.apiRoot}/file/bot${env.botToken}/${file.file_path}`);
      if (!res.ok) throw new Error(`download failed (${res.status})`);
      return Buffer.from(await res.arrayBuffer());
    },
  });
  bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 20 }));
  await bot.init();

  runtime = new GameRuntime({
    progress,
    api: bot.api,
    repo,
    snapshots: new RedisSnapshotStore(redis),
    queue,
    cards,
    log,
    metrics,
    callbackSecret: env.callbackSecret,
    botUsername: bot.botInfo.username ?? "",
    defaultTz: env.defaultTz,
    distributed: { lock: new RedisChatLock(redis), scheduler: new QStashScheduler(env) },
  });

  const notifications = new NotificationSender({
    repo,
    api: bot.api,
    queue,
    secret: env.callbackSecret,
    log,
    metrics,
  });

  const app = createServer({
    bot,
    metrics,
    webhookSecret: env.webhookSecret,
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
    gauges: () => ({}),
    admin: {
      repo,
      contrib,
      log,
      renderPreview,
      publicOrigin: env.appUrl,
      cookieSecure: env.appUrl.startsWith("https://"),
    },
    extra: (server) => {
      registerTickRoute(server, env, log, (timer) => runtime!.tick(timer));
      // Daily Vercel cron: weekly digest, draft expiry, anti-cheat flags, queued notifications.
      server.get(CRON_PATH, async (req, reply) => {
        const secret = process.env.CRON_SECRET;
        if (secret && req.headers.authorization !== `Bearer ${secret}`)
          return reply.code(401).send({ ok: false });
        const result = await runMaintenance(repo, new RedisKv(redis));
        await notifications.flush();
        return { ok: true, ...result };
      });
      // No background loop here: deliver queued notifications before the response goes out.
      server.addHook("onSend", async (req) => {
        if (req.method === "POST" && (req.url === WEBHOOK_PATH || req.url.startsWith("/api/v1/"))) {
          await notifications.flush().catch((err) => log.warn({ err }, "notification flush failed"));
        }
      });
    },
  });
  await app.ready();
  return app;
}

let ready: Promise<FastifyInstance> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let app: FastifyInstance;
  try {
    ready ??= build();
    app = await ready;
  } catch (err) {
    ready = null;
    // Configuration errors name the missing variables, never their values.
    process.stderr.write(`startup failed: ${err instanceof Error ? err.message : String(err)}\n`);
    res.statusCode = 500;
    res.end("startup failed - see the function logs");
    return;
  }
  const done = new Promise<void>((resolve) => {
    res.once("finish", resolve);
    res.once("close", resolve);
  });
  app.server.emit("request", req, res);
  await done;
}
