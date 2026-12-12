import { Client, Receiver } from "@upstash/qstash";
import type { FastifyInstance } from "fastify";
import type { Logger } from "../logger.ts";
import type { GameTimer, TimerScheduler } from "../runtime/distributed.ts";
import type { ServerlessEnv } from "./env.ts";

export const TICK_PATH = "/api/tick";

/** Game timers as delayed HTTP calls (Upstash QStash) back to our own /api/tick. */
export class QStashScheduler implements TimerScheduler {
  private readonly client: Client;
  constructor(private readonly env: ServerlessEnv) {
    this.client = new Client({ token: env.qstashToken, baseUrl: env.qstashUrl });
  }

  async schedule(timer: GameTimer): Promise<void> {
    await this.client.publishJSON({
      url: `${this.env.appUrl}${TICK_PATH}`,
      body: timer,
      // Whole seconds: arrive slightly early and let the tick handler wait the remainder.
      notBefore: Math.floor(timer.at / 1000),
      retries: 2,
    });
  }
}

export function registerTickRoute(
  app: FastifyInstance,
  env: ServerlessEnv,
  log: Logger,
  onTick: (timer: GameTimer) => Promise<void>,
): void {
  const receiver = new Receiver({
    currentSigningKey: env.qstashCurrentKey,
    nextSigningKey: env.qstashNextKey,
  });
  void app.register(async (scope) => {
    // The signature covers the raw body, so do not let Fastify parse it first.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "string" }, (_req, body, done) => done(null, body));
    scope.post(TICK_PATH, async (req, reply) => {
      const signature = req.headers["upstash-signature"];
      const body = String(req.body ?? "");
      const ok =
        typeof signature === "string" &&
        (await receiver.verify({ signature, body, url: `${env.appUrl}${TICK_PATH}` }).catch(() => false));
      if (!ok) return reply.code(401).send({ ok: false });
      try {
        await onTick(JSON.parse(body) as GameTimer);
      } catch (err) {
        log.error({ err }, "tick failed");
        return reply.code(500).send({ ok: false }); // QStash retries
      }
      return { ok: true };
    });
  });
}
