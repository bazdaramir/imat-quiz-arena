/** Speed round, missions, editable group settings and data deletion. */
import { escapeHtml, t, type GroupSettings } from "@imat/shared";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { ProgressService } from "../progress/service.ts";
import type { Repo } from "../repo/types.ts";
import type { GameRuntime } from "../runtime/game-runtime.ts";
import { signCallback } from "../telegram/callback.ts";
import { displayName } from "../telegram/texts.ts";
import { resolveTopic } from "./handlers.ts";

export interface ExtraDeps {
  repo: Repo;
  runtime: GameRuntime;
  progress: ProgressService;
  secret: string;
  groupOf: (ctx: Context) => Promise<{ groupId: string; settings: GroupSettings }>;
  isChatAdmin: (chatId: string, userId: string) => Promise<boolean>;
}

const COUNTS = [5, 10, 15, 20] as const;
const TIMES = [10, 15, 20, 30, 45, 60];
const next = <T>(list: readonly T[], current: T): T => list[(list.indexOf(current) + 1) % list.length]!;

/** One tap changes one group setting to its next value. */
export function cycleSetting(s: GroupSettings, key: string): Partial<GroupSettings> | null {
  switch (key) {
    case "count":
      return { questionCount: next(COUNTS, s.questionCount) };
    case "time":
      return { questionTimeSec: next(TIMES, s.questionTimeSec) };
    case "late":
      return { lateJoin: !s.lateJoin };
    case "acc":
      return { accuracyMode: !s.accuracyMode };
    case "streak":
      return { streakBonus: !s.streakBonus };
    case "digest":
      return { weeklyDigest: !s.weeklyDigest };
    default:
      return null;
  }
}

export function registerExtraCommands<C extends Context>(bot: Bot<C>, d: ExtraDeps) {
  const cb = (action: string, arg: string) => signCallback(d.secret, { kind: "w", action, arg });

  const settingsKeyboard = (s: GroupSettings) => {
    const onOff = (b: boolean) => t(b ? "on" : "off");
    return new InlineKeyboard()
      .text(`❓ ${s.questionCount}`, cb("gst", "count"))
      .text(`⏱ ${s.questionTimeSec}s`, cb("gst", "time"))
      .row()
      .text(`Late join: ${onOff(s.lateJoin)}`, cb("gst", "late"))
      .text(`Accuracy: ${onOff(s.accuracyMode)}`, cb("gst", "acc"))
      .row()
      .text(`Streak: ${onOff(s.streakBonus)}`, cb("gst", "streak"))
      .text(`Digest: ${onOff(s.weeklyDigest)}`, cb("gst", "digest"));
  };

  bot.command("settings", async (ctx) => {
    if (ctx.chat.type === "private") return ctx.reply(t("group.only"));
    if (!(await d.isChatAdmin(String(ctx.chat.id), String(ctx.from!.id))))
      return ctx.reply(t("settings.adminsOnly"));
    const { settings } = await d.groupOf(ctx);
    await ctx.reply(t("settings.edit"), { reply_markup: settingsKeyboard(settings) });
  });

  bot.command("speed", async (ctx) => {
    if (ctx.chat.type !== "group" && ctx.chat.type !== "supergroup") return ctx.reply(t("group.only"));
    const topics = await d.repo.listTopics();
    const query = (ctx.match ?? "").toString();
    const topic = resolveTopic(query, topics);
    if (topic === undefined)
      return ctx.reply(t("lobby.unknownTopic", { topic: escapeHtml(query), topics: "mixed" }));
    const group = await d.groupOf(ctx);
    const res = await d.runtime.startLobby({
      chatId: String(ctx.chat.id),
      groupId: group.groupId,
      groupSettings: { ...group.settings, questionTimeSec: 10, revealPauseSec: 3 },
      starter: { tgUserId: String(ctx.from!.id), name: displayName(ctx.from!) },
      questionCount: 10,
      topic: topic ? { id: topic.id, label: topic.label } : null,
    });
    if (res.kind === "running") await ctx.reply(t("toast.running"));
    else if (res.kind === "no_questions") await ctx.reply(t("lobby.noQuestions"));
  });

  bot.command("missions", async (ctx) => {
    const list = (await d.progress.missions(String(ctx.from!.id)))
      .map((m) => `${m.value >= m.target ? "✅" : "▫️"} ${m.name} — ${m.value}/${m.target} (+${m.xp} XP)`)
      .join("\n");
    await ctx.reply(t("missions.title", { list }), { parse_mode: "HTML" });
  });

  bot.command("deletemydata", async (ctx) => {
    if (ctx.chat.type !== "private") return ctx.reply(t("dm.only"));
    await ctx.reply(t("delete.confirm"), {
      reply_markup: new InlineKeyboard().text(t("delete.yes"), cb("del", "yes")),
    });
  });

  return {
    /** `gst` (group settings) and `del` (data deletion) buttons. Returns the toast. */
    async onCallback(ctx: Context, action: string, arg: string): Promise<string> {
      const chat = ctx.callbackQuery!.message!.chat;
      const uid = String(ctx.from!.id);
      if (action === "del") {
        if (chat.type !== "private" || arg !== "yes") return t("toast.badButton");
        await d.repo.anonymizeUser(uid);
        await ctx.editMessageText(t("delete.done"));
        return "";
      }
      if (chat.type === "private" || !(await d.isChatAdmin(String(chat.id), uid)))
        return t("settings.adminsOnly");
      const { settings } = await d.groupOf(ctx);
      const patch = cycleSetting(settings, arg);
      if (!patch) return t("toast.badButton");
      await d.repo.updateGroupSettings(String(chat.id), patch);
      await ctx.editMessageReplyMarkup({ reply_markup: settingsKeyboard({ ...settings, ...patch }) });
      return t("settings.saved");
    },
  };
}
