import { describe, expect, it } from "vitest";
import { createServer, WEBHOOK_PATH } from "../src/http/server.ts";
import { Metrics } from "../src/metrics.ts";
import { commandUpdate, user } from "./fake-telegram.ts";
import { makeWorld } from "./setup.ts";

describe("HTTP server", () => {
  it("serves health and metrics, and checks the webhook secret token", async () => {
    const w = makeWorld();
    const metrics = new Metrics();
    metrics.inc("telegram_429_total", 2);
    metrics.observe("render_ms", 120);
    const app = createServer({
      bot: w.bot,
      metrics,
      webhookSecret: "s3cr3t-s3cr3t-s3cr3t",
      health: async () => ({ db: true, redis: false }),
      gauges: () => ({ active_games: 3 }),
    });
    const health = await app.inject({ method: "GET", url: "/healthz" });
    expect(health.statusCode).toBe(503);
    expect(health.json()).toEqual({ ok: false, db: true, redis: false });
    const m = await app.inject({ method: "GET", url: "/metrics" });
    expect(m.body).toContain("imat_telegram_429_total 2");
    expect(m.body).toContain("imat_render_ms_count 1");
    expect(m.body).toContain("imat_active_games 3");

    const update = commandUpdate(user(1), "/privacy", { id: 1001, type: "private" });
    const bad = await app.inject({
      method: "POST",
      url: WEBHOOK_PATH,
      payload: update,
      headers: { "x-telegram-bot-api-secret-token": "wrong" },
    });
    expect(bad.statusCode).toBe(401);
    expect(w.fake.calls).toHaveLength(0);
    const ok = await app.inject({
      method: "POST",
      url: WEBHOOK_PATH,
      payload: update,
      headers: { "x-telegram-bot-api-secret-token": "s3cr3t-s3cr3t-s3cr3t" },
    });
    expect(ok.statusCode).toBe(200);
    expect(w.fake.byMethod("sendMessage")[0]!.payload.text).toContain("Privacy");
    await app.close();
  });

  it("answers DM commands: /start, /start me, /help, /stats (admin) and /settings (group admin)", async () => {
    const w = makeWorld();
    const dm = { id: 1001, type: "private" };
    await w.bot.handleUpdate(commandUpdate(user(1), "/start", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.reply_markup.inline_keyboard[0][0].url).toContain(
      "startgroup=true",
    );
    await w.bot.handleUpdate(commandUpdate(user(1), "/start me", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("Level 1");
    await w.bot.handleUpdate(commandUpdate(user(1), "/help", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("Biology");
    await w.bot.handleUpdate(commandUpdate(user(1), "/stats", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("Questions (approved): 30");
    await w.bot.handleUpdate(commandUpdate(user(2), "/stats", { id: 1002, type: "private" }));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toBe("Admins only.");
    await w.bot.handleUpdate(commandUpdate(user(1), "/import", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("CSV or JSON");
    await w.bot.handleUpdate(commandUpdate(user(2), "/settings"));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toBe("Only group admins can view settings.");
    w.fake.admins.add("1003");
    await w.bot.handleUpdate(commandUpdate(user(3), "/settings"));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("Time per question: 20s");
    await w.bot.handleUpdate(commandUpdate(user(3), "/quiz", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("works in groups");
  });
});
