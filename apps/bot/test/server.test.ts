import { describe, expect, it } from "vitest";
import { createServer, WEBHOOK_PATH } from "../src/http/server.ts";
import { Metrics } from "../src/metrics.ts";
import { callbackUpdate, commandUpdate, user } from "./fake-telegram.ts";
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
    const kb = w.fake.byMethod("sendMessage").at(-1)!.payload.reply_markup.inline_keyboard.flat() as {
      text: string;
      url?: string;
    }[];
    expect(kb.map((b) => b.text)).toEqual(
      expect.arrayContaining(["➕ Suggest a question", "📬 My submissions"]),
    );
    expect(kb.some((b) => b.url?.includes("startgroup=true"))).toBe(true);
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
    const panel = w.fake.byMethod("sendMessage").at(-1)!.payload.reply_markup.inline_keyboard.flat() as {
      text: string;
    }[];
    expect(panel.map((b) => b.text)).toContain("⏱ 20s");
    await w.bot.handleUpdate(commandUpdate(user(3), "/quiz", dm));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("works in groups");
  });
});

describe("admin import/export through the bot", () => {
  const dm = { id: 1001, type: "private" };
  const docUpdate = (fileId: string, fileName: string, caption?: string) =>
    ({
      update_id: Math.floor(Math.random() * 1e9),
      message: {
        message_id: 5,
        date: Math.floor(Date.now() / 1000),
        chat: dm,
        from: user(1),
        document: { file_id: fileId, file_unique_id: `u${fileId}`, file_name: fileName },
        ...(caption ? { caption } : {}),
      },
    }) as never;

  it("previews an upload, then imports it on the button press; discard and non-admins are handled", async () => {
    const w = makeWorld();
    const before = w.repo.questions.length;
    w.files.set(
      "f1",
      Buffer.from(
        "topic_path,text,option_1,option_2,option_3,correct_index,tags\nphysics,What is the SI unit of power?,Watt,Joule,Newton,0,units\nphysics,Broken $\\frac{1}{$,a,b,c,0,\n",
      ),
    );
    await w.bot.handleUpdate(docUpdate("f1", "q.csv", "/import"));
    const preview = w.fake.byMethod("sendMessage").at(-1)!;
    expect(preview.payload.text).toContain("Import preview");
    expect(preview.payload.text).toContain("New questions: 1");
    expect(preview.payload.text).toContain("row 2 (text)");
    expect(w.repo.questions.length).toBe(before);
    const [commitBtn, discardBtn] = preview.payload.reply_markup.inline_keyboard[0];
    expect(commitBtn.text).toBe("✅ Import 1");
    // A non-admin cannot commit.
    await w.bot.handleUpdate(callbackUpdate(user(2), commitBtn.callback_data, 1002));
    expect(w.fake.lastToast()).toBe("Admins only.");
    await w.bot.handleUpdate(callbackUpdate(user(1), commitBtn.callback_data, 1001));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("1 created");
    expect(w.repo.questions.length).toBe(before + 1);
    await w.bot.handleUpdate(callbackUpdate(user(1), discardBtn.callback_data, 1001));
    expect(w.fake.lastToast()).toBe("This import was already handled.");

    // Upload sent after /import without caption, then discarded.
    w.files.set(
      "f2",
      Buffer.from(
        JSON.stringify([
          {
            topic_path: "physics",
            text: "Unit of charge?",
            options: ["Coulomb", "Volt", "Ohm"],
            correct_index: 0,
          },
        ]),
      ),
    );
    await w.bot.handleUpdate(commandUpdate(user(1), "/import", dm));
    await w.bot.handleUpdate(docUpdate("f2", "q.json"));
    const p2 = w.fake.byMethod("sendMessage").at(-1)!;
    await w.bot.handleUpdate(
      callbackUpdate(user(1), p2.payload.reply_markup.inline_keyboard[0][1].callback_data, 1001),
    );
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toBe("Import discarded. Nothing was saved.");
    expect(w.repo.questions.length).toBe(before + 1);
  });

  it("/export sends a document and is admin-only", async () => {
    const w = makeWorld();
    await w.bot.handleUpdate(commandUpdate(user(1), "/export json bio", dm));
    const doc = w.fake.byMethod("sendDocument").at(-1)!;
    expect(doc.payload.caption).toMatch(/^📤 \d+ questions exported\.$/);
    expect(w.repo.audit.at(-1)).toMatchObject({ action: "question.export" });
    await w.bot.handleUpdate(commandUpdate(user(2), "/export", { id: 1002, type: "private" }));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toBe("Admins only.");
  });
});
