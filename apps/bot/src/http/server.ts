import Fastify, { type FastifyInstance } from "fastify";
import { webhookCallback, type Bot } from "grammy";
import type { Metrics } from "../metrics.ts";
import { registerAdminApi, type AdminApiDeps } from "../api/admin.ts";

export interface ServerDeps {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bot: Bot<any>;
  metrics: Metrics;
  webhookSecret?: string;
  health: () => Promise<Record<string, boolean>>;
  gauges: () => Record<string, number>;
  /** Extra routes (serverless timer callbacks). */
  extra?: (app: FastifyInstance) => void;
  /** Admin dashboard API + static files (Stage 3). */
  admin?: AdminApiDeps;
}

export const WEBHOOK_PATH = "/telegram/webhook";

export function createServer(d: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024 });
  if (d.webhookSecret) {
    // grammY checks X-Telegram-Bot-Api-Secret-Token against secretToken and rejects mismatches with 401.
    app.post(
      WEBHOOK_PATH,
      webhookCallback(d.bot, "fastify", { secretToken: d.webhookSecret, timeoutMilliseconds: 55_000 }),
    );
  }
  app.get("/healthz", async (_req, reply) => {
    const checks = await d.health();
    const ok = Object.values(checks).every(Boolean);
    return reply.code(ok ? 200 : 503).send({ ok, ...checks });
  });
  if (d.admin) registerAdminApi(app, d.admin);
  d.extra?.(app);
  app.get("/metrics", async (_req, reply) =>
    reply.type("text/plain; version=0.0.4").send(d.metrics.render(d.gauges())),
  );
  return app;
}
