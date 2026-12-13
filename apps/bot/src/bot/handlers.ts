import { ALLOWED_QUESTION_COUNTS, escapeHtml, t, type GroupSettings } from "@imat/shared";
import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import type { BotFullInfo } from "grammy/types";
import { TOPIC_ALIASES } from "../db/seed-data.ts";
import { LocalAssetStore, type AssetStore } from "../assets/store.ts";
import { exportQuestions } from "../import/exporter.ts";
import { commitImport, previewImport, type ImportFormat, type ImportReport } from "../import/importer.ts";
import type { Logger } from "../logger.ts";
import type { Metrics } from "../metrics.ts";
import type { Repo, TopicRow } from "../repo/types.ts";
import type { GameRuntime } from "../runtime/game-runtime.ts";
import { signCallback, verifyCallback } from "../telegram/callback.ts";
import { displayName } from "../telegram/texts.ts";
import type { QuestionCardInput } from "@imat/render";
import { ContributionService } from "../contrib/service.ts";
import type { Kv } from "../state/kv.ts";
import { SubmissionWizard } from "./wizard.ts";
import { PlayService } from "../play/service.ts";
import { CardService, defaultRenderer } from "../runtime/cards.ts";
import { MemoryKv } from "../state/kv.ts";
import { ProgressService } from "../progress/service.ts";
import { registerExtraCommands } from "./extra-commands.ts";

export interface BotDeps {
  token: string;
  botInfo?: BotFullInfo;
  /** Bot API root (tests / local fake server). */
  apiRoot?: string;
  /** Session store for practice and daily challenge (default: in memory). */
  kv?: Kv;
  /** Ranked rating, achievements and missions. */
  progress?: ProgressService;
  /** Card service for practice and daily questions. */
  cards?: CardService;
  runtime: GameRuntime;
  repo: Repo;
  log: Logger;
  metrics: Metrics;
  callbackSecret: string;
  ownerTgId: string;
  defaultTz: string;
  mediaDir: string;
  /** Where imported images are stored (default: local disk under mediaDir). */
  assetStore?: AssetStore;
  /** Image downloader override for imports (tests). */
  fetchImage?: (url: string) => Promise<{ bytes: Buffer; contentType: string }>;
  /** Downloads a Telegram file by file_id (injected so tests need no network). */
  downloadFile?: (fileId: string) => Promise<Buffer>;
  /** Renders a question card PNG for submission previews (worker pool in production). */
  renderPreview?: (input: QuestionCardInput) => Promise<Buffer>;
  /** Contribution logic (created from repo + asset store when omitted). */
  contrib?: ContributionService;
  /** Public URL of the admin dashboard, used for /admin login links. */
  adminUrl?: string;
  /** Creates a one-time dashboard login link for a staff member (Stage 3). */
  createLoginLink?: (tgUserId: string) => Promise<string>;
}

type Ctx = Context & { receivedAt?: number };

const ADMIN_STATUSES = new Set(["administrator", "creator"]);

/** Resolves a topic query ("bio", "genetics", "mixed") to a topic row; null = mixed. */
export function resolveTopic(query: string, topics: TopicRow[]): TopicRow | null | undefined {
  const q = query.trim().toLowerCase();
  if (!q || q === "mixed" || q === "all") return null;
  const alias = TOPIC_ALIASES[q];
  if (alias) return topics.find((t) => t.path === alias);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const nq = norm(q);
  const matches = topics.filter(
    (t) => t.slug === q || norm(t.name).startsWith(nq) || norm(t.slug).startsWith(nq),
  );
  matches.sort((a, b) => a.path.split(".").length - b.path.split(".").length);
  return matches[0];
}

export function formatImportReport(r: ImportReport): string {
  const issues = [
    ...r.invalid.map((e) => ({ ...e, kind: "✖" })),
    ...r.warnings.map((e) => ({ ...e, kind: "⚠" })),
  ]
    .sort((a, b) => a.row - b.row)
    .slice(0, 20)
    .map((e) => `${e.kind} row ${e.row}${e.field ? ` (${e.field})` : ""}: ${escapeHtml(e.error)}`);
  const dups = r.duplicates
    .slice(0, 10)
    .map((d) => `≈ row ${d.row} duplicates ${escapeHtml(d.matches.join(", "))}`);
  const more =
    r.invalid.length + r.warnings.length > 20
      ? `\n…and ${r.invalid.length + r.warnings.length - 20} more`
      : "";
  return (
    [
      t("import.preview", {
        format: r.format.toUpperCase(),
        total: r.total,
        creates: r.creates,
        updates: r.updates,
        invalid: new Set(r.invalid.map((e) => e.row)).size,
        duplicates: r.duplicates.length,
      }),
      ...(issues.length || dups.length ? ["", ...issues, ...dups] : []),
    ].join("\n") + more
  );
}

export function parseQuizArgs(text: string): { count?: number; topic: string; badCount: boolean } {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  let count: number | undefined;
  let badCount = false;
  const rest: string[] = [];
  for (const p of parts) {
    if (/^\d+$/.test(p) && count === undefined) {
      const n = Number(p);
      if ((ALLOWED_QUESTION_COUNTS as readonly number[]).includes(n)) count = n;
      else badCount = true;
    } else rest.push(p);
  }
  return { count, topic: rest.join(" "), badCount };
}

export function createBot(d: BotDeps): Bot<Ctx> {
  const bot = new Bot<Ctx>(d.token, {
    ...(d.botInfo ? { botInfo: d.botInfo } : {}),
    ...(d.apiRoot ? { client: { apiRoot: d.apiRoot } } : {}),
  });
  const adminCache = new Map<string, { ok: boolean; at: number }>();
  const seenUsers = new Map<string, number>();
  const rate = new Map<string, { n: number; since: number }>();
  const pendingImport = new Map<string, number>();
  const kv = d.kv ?? new MemoryKv();
  const progress = d.progress ?? new ProgressService(d.repo, kv);
  const play = new PlayService({
    progress,
    repo: d.repo,
    cards: d.cards ?? new CardService(d.repo, defaultRenderer, d.log, d.metrics),
    kv,
    secret: d.callbackSecret,
  });
  /** Solo modes only work in private chats; groups get a link. */
  const dmOnly = async (ctx: Ctx, start: string, run: () => Promise<void>) => {
    if (ctx.chat?.type === "private") return run();
    await ctx.reply(t("play.dmOnly", { link: `https://t.me/${ctx.me.username}?start=${start}` }), {
      link_preview_options: { is_disabled: true },
    });
  };

  const assetStore = d.assetStore ?? new LocalAssetStore(d.mediaDir);
  const contrib = d.contrib ?? new ContributionService({ repo: d.repo, store: assetStore, log: d.log });
  const wizard = new SubmissionWizard({
    repo: d.repo,
    contrib,
    secret: d.callbackSecret,
    botUsername: () => bot.botInfo.username ?? "",
    log: d.log,
    renderPreview: d.renderPreview ?? (async () => Buffer.alloc(0)),
    downloadFile: d.downloadFile,
  });

  const isChatAdmin = async (chatId: string, userId: string): Promise<boolean> => {
    const key = `${chatId}:${userId}`;
    const hit = adminCache.get(key);
    if (hit && Date.now() - hit.at < 5 * 60_000) return hit.ok;
    const m = await bot.api.getChatMember(chatId, Number(userId)).catch(() => null);
    const ok = !!m && ADMIN_STATUSES.has(m.status);
    adminCache.set(key, { ok, at: Date.now() });
    return ok;
  };

  const isBotAdmin = async (userId: string) =>
    userId === d.ownerTgId ||
    (await d.repo.getStaffRoles(userId)).some(
      (r) => r === "SUPER_ADMIN" || r === "ADMIN" || r === "MODERATOR",
    );

  const groupOf = async (ctx: Ctx): Promise<{ groupId: string; settings: GroupSettings }> => {
    const chat = ctx.chat!;
    return d.repo.upsertGroup(
      { tgChatId: String(chat.id), title: "title" in chat ? (chat.title ?? "") : "", type: chat.type },
      d.defaultTz,
    );
  };

  // Server receive time is captured before anything else touches the update (A1).
  bot.use(async (ctx, next) => {
    ctx.receivedAt = Date.now();
    await next();
  });

  // Keep users fresh (but never on the hot answer path; players were upserted when they pressed Ready).
  bot.use(async (ctx, next) => {
    const u = ctx.from;
    const isAnswer = ctx.callbackQuery?.data?.startsWith("a:") ?? false;
    if (u && !u.is_bot && !isAnswer) {
      const id = String(u.id);
      const last = seenUsers.get(id) ?? 0;
      if (Date.now() - last > 10 * 60_000 || ctx.callbackQuery || ctx.message?.text?.startsWith("/")) {
        await d.repo.upsertUser({
          tgUserId: id,
          username: u.username ?? null,
          firstName: u.first_name,
          lastName: u.last_name ?? null,
          languageCode: u.language_code ?? null,
        });
        seenUsers.set(id, Date.now());
        if (seenUsers.size > 50_000) seenUsers.clear();
      }
    }
    await next();
  });

  bot.on("my_chat_member", async (ctx) => {
    if (ctx.chat.type === "group" || ctx.chat.type === "supergroup") await groupOf(ctx);
  });

  bot.command("start", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    if (ctx.match === "me") return sendMe(ctx);
    if (ctx.match === "submit") return wizard.start(ctx);
    if (ctx.match === "practice") return play.practiceMenu(ctx);
    if (ctx.match === "daily") return play.dailyMenu(ctx);
    if (ctx.match === "survival") return play.survivalStart(ctx);
    if (ctx.match.startsWith("report_"))
      return play.reportGame(ctx, await d.repo.gameQuestionIds(ctx.match.slice("report_".length)));
    await ctx.reply(t("start.welcome"), {
      parse_mode: "HTML",
      reply_markup: wizard
        .menuKeyboard()
        .row()
        .url(t("start.addToGroup"), `https://t.me/${ctx.me.username}?startgroup=true`),
    });
  });

  bot.command("submit", async (ctx) => {
    if (ctx.chat.type !== "private") {
      return ctx.reply(t("submit.dmOnly", { link: `https://t.me/${ctx.me.username}?start=submit` }), {
        link_preview_options: { is_disabled: true },
      });
    }
    await wizard.start(ctx);
  });
  bot.command("mysubmissions", async (ctx) => {
    if (ctx.chat.type === "private") await wizard.mine(ctx);
  });
  bot.command("guide", (ctx) => wizard.guide(ctx));
  bot.command("practice", (ctx) => dmOnly(ctx, "practice", () => play.practiceMenu(ctx)));
  bot.command("daily", (ctx) => dmOnly(ctx, "daily", () => play.dailyMenu(ctx)));
  bot.command("top", (ctx) => play.top(ctx));
  bot.command("survival", (ctx) => dmOnly(ctx, "survival", () => play.survivalStart(ctx)));
  const extras = registerExtraCommands(bot, {
    repo: d.repo,
    get runtime() {
      return d.runtime;
    },
    progress,
    secret: d.callbackSecret,
    groupOf,
    isChatAdmin,
  });

  bot.command("admin", async (ctx) => {
    if (ctx.chat.type !== "private") return ctx.reply(t("dm.only"));
    const uid = String(ctx.from!.id);
    const roles = await d.repo.getStaffRoles(uid);
    if (!roles.length || !d.createLoginLink) return ctx.reply(t("admin.only"));
    const link = await d.createLoginLink(uid);
    await ctx.reply(t("admin.loginLink", { link }), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  });

  bot.command("help", async (ctx) => {
    const topics = (await d.repo.listTopics()).filter((x) => !x.path.includes(".")).map((x) => x.name);
    await ctx.reply(t("help.text", { topics: escapeHtml(topics.join(", ")) }), { parse_mode: "HTML" });
  });

  bot.command("privacy", (ctx) => ctx.reply(t("privacy.text"), { parse_mode: "HTML" }));

  const profileExtras = async (tg: string): Promise<string> => {
    const out: string[] = [];
    const tier = await progress.rankLabel(tg);
    if (tier) out.push(t("me.rankTier", { tier }));
    const badges = await progress.achievementList(tg);
    if (badges.length) out.push(t("me.achievements", { list: escapeHtml(badges.join(", ")) }));
    const topics = (await d.repo.topicStats(tg)).slice(0, 6);
    if (topics.length) {
      const list = topics
        .map(
          (x) => `• ${escapeHtml(x.topic)}: ${Math.round((100 * x.correct) / x.answered)}% of ${x.answered}`,
        )
        .join("\n");
      out.push(t("me.topics", { list }));
    }
    return out.length ? `\n${out.join("\n")}` : "";
  };

  const sendMe = async (ctx: Ctx) => {
    const s = await d.repo.getUserSummary(String(ctx.from!.id));
    await ctx.reply(
      t("me.text", {
        name: escapeHtml(s?.name || ctx.from!.first_name),
        level: s?.level ?? 1,
        xp: s?.xp ?? 0,
        games: s?.games ?? 0,
        correct: s?.correct ?? 0,
        answered: s?.answered ?? 0,
      }) +
        (s?.answered ? `\n${t("me.accuracy", { pct: Math.round((100 * s.correct) / s.answered) })}` : "") +
        (await d.repo.xpRank(String(ctx.from!.id)).then((r) => (r ? `\n${t("me.rank", { rank: r })}` : ""))) +
        (await profileExtras(String(ctx.from!.id))),
      { parse_mode: "HTML" },
    );
  };
  bot.command("me", sendMe);

  bot.command("quiz", async (ctx) => {
    if (ctx.chat.type !== "group" && ctx.chat.type !== "supergroup") return ctx.reply(t("group.only"));
    const args = parseQuizArgs(ctx.match ?? "");
    if (args.badCount) return ctx.reply(t("lobby.badCount", { allowed: ALLOWED_QUESTION_COUNTS.join(", ") }));
    const topics = await d.repo.listTopics();
    const topic = resolveTopic(args.topic, topics);
    if (topic === undefined) {
      const roots = topics.filter((x) => !x.path.includes(".")).map((x) => x.slug);
      return ctx.reply(
        t("lobby.unknownTopic", { topic: escapeHtml(args.topic), topics: ["mixed", ...roots].join(", ") }),
        {
          parse_mode: "HTML",
        },
      );
    }
    const group = await groupOf(ctx);
    await d.repo.markMemberSeen(group.groupId, String(ctx.from!.id)).catch(() => undefined);
    const res = await d.runtime.startLobby({
      chatId: String(ctx.chat.id),
      groupId: group.groupId,
      groupSettings: group.settings,
      starter: { tgUserId: String(ctx.from!.id), name: displayName(ctx.from!) },
      questionCount: args.count,
      topic: topic ? { id: topic.id, label: topic.label } : null,
    });
    if (res.kind === "running") {
      await ctx.reply(t("lobby.alreadyRunning", { link: res.link || "↑" }), {
        link_preview_options: { is_disabled: true },
      });
    } else if (res.kind === "no_questions") {
      await ctx.reply(t("lobby.noQuestions"));
    }
  });

  bot.command("cancel", async (ctx) => {
    if (ctx.chat.type === "private") return;
    const chatId = String(ctx.chat.id);
    const userId = String(ctx.from!.id);
    await d.runtime.cancelByCommand(chatId, { tgUserId: userId, name: displayName(ctx.from!) }, () =>
      isChatAdmin(chatId, userId),
    );
  });

  bot.command("stats", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    if (!(await isBotAdmin(String(ctx.from!.id)))) return ctx.reply(t("admin.only"));
    const s = await d.repo.getStats();
    await ctx.reply(t("stats.text", { ...s, active: d.runtime.activeCount }), { parse_mode: "HTML" });
  });

  const runImport = async (ctx: Ctx, fileId: string, fileName: string) => {
    if (!d.downloadFile) return;
    try {
      const content = await d.downloadFile(fileId);
      const { importId, report } = await previewImport(d.repo, content, fileName, {
        store: assetStore,
        createdByTg: String(ctx.from!.id),
        fetchImage: d.fetchImage,
      });
      const kb = new InlineKeyboard();
      if (report.valid > 0)
        kb.text(
          t("import.btn.commit", { n: report.valid }),
          signCallback(d.callbackSecret, { kind: "m", shortId: importId }),
        );
      kb.text(t("import.btn.discard"), signCallback(d.callbackSecret, { kind: "x", shortId: importId }));
      await ctx.reply(formatImportReport(report), { parse_mode: "HTML", reply_markup: kb });
    } catch (err) {
      d.log.warn({ err }, "import failed");
      await ctx.reply(t("import.failed", { error: (err as Error).message }));
    }
  };

  bot.command("import", async (ctx) => {
    if (ctx.chat.type !== "private") return ctx.reply(t("dm.only"));
    if (!(await isBotAdmin(String(ctx.from!.id)))) return ctx.reply(t("admin.only"));
    const doc = ctx.message?.document ?? ctx.message?.reply_to_message?.document;
    if (doc) return runImport(ctx, doc.file_id, doc.file_name ?? "import");
    pendingImport.set(String(ctx.from!.id), Date.now());
    await ctx.reply(t("import.prompt"));
  });

  bot.command("export", async (ctx) => {
    if (ctx.chat.type !== "private") return ctx.reply(t("dm.only"));
    if (!(await isBotAdmin(String(ctx.from!.id)))) return ctx.reply(t("admin.only"));
    const args = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
    const format = (["csv", "json", "xlsx"].includes(args[0] ?? "") ? args.shift() : "csv") as ImportFormat;
    const topicQuery = args.join(" ");
    const topic = topicQuery ? resolveTopic(topicQuery, await d.repo.listTopics()) : null;
    if (topic === undefined)
      return ctx.reply(t("lobby.unknownTopic", { topic: escapeHtml(topicQuery), topics: "" }));
    const out = await exportQuestions(d.repo, format, { topicId: topic?.id ?? null });
    await d.repo.appendAudit({
      actorTg: String(ctx.from!.id),
      action: "question.export",
      entityType: "export",
      entityId: out.fileName,
      after: { count: out.count, format },
    });
    await ctx.replyWithDocument(new InputFile(out.data, out.fileName), {
      caption: t("export.done", { n: out.count }),
    });
  });

  // Submission wizard input (after all commands, so /commands still work mid-wizard).
  bot.on("message:photo", async (ctx, next) => {
    if (ctx.chat.type !== "private") return next();
    const largest = ctx.message.photo[ctx.message.photo.length - 1]!;
    if (!(await wizard.onImage(ctx, largest.file_id))) await next();
  });

  bot.on("message:document", async (ctx, next) => {
    if (ctx.chat.type !== "private") return next();
    const mime = ctx.message.document.mime_type ?? "";
    if ((mime === "image/png" || mime === "image/jpeg") && !ctx.message.caption?.startsWith("/import")) {
      if (await wizard.onImage(ctx, ctx.message.document.file_id)) return;
    }
    await next();
  });

  bot.on("message:document", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    const uid = String(ctx.from.id);
    const pending = pendingImport.get(uid);
    const captioned = ctx.message.caption?.trim().startsWith("/import") ?? false;
    if (!captioned && !(pending && Date.now() - pending < 10 * 60_000)) return;
    if (!(await isBotAdmin(uid))) return ctx.reply(t("admin.only"));
    pendingImport.delete(uid);
    await runImport(ctx, ctx.message.document.file_id, ctx.message.document.file_name ?? "import");
  });

  bot.on("callback_query:data", async (ctx) => {
    const receivedAt = ctx.receivedAt ?? Date.now();
    const data = verifyCallback(d.callbackSecret, ctx.callbackQuery.data);
    const chat = ctx.callbackQuery.message?.chat;
    if (!data || !chat) {
      d.metrics.inc("callbacks_rejected_total");
      return ctx.answerCallbackQuery({ text: t("toast.badButton") });
    }
    const uid = String(ctx.from.id);
    // Rate limit game buttons (answer spam / bots). Wizard and import buttons are DM-only and paced by the
    // conversation itself.
    const r = rate.get(uid);
    const isGameButton = data.kind !== "w" && data.kind !== "m" && data.kind !== "x";
    if (isGameButton && r && receivedAt - r.since < 3_000) {
      r.n++;
      if (r.n > 8) {
        d.metrics.inc("callbacks_rate_limited_total");
        return ctx.answerCallbackQuery({ text: t("toast.slowDown") });
      }
    } else if (isGameButton) rate.set(uid, { n: 1, since: receivedAt });
    if (rate.size > 50_000) rate.clear();

    const chatId = String(chat.id);
    if (data.kind === "w" && (data.action === "gst" || data.action === "del")) {
      const toast = await extras.onCallback(ctx, data.action, data.arg);
      return ctx.answerCallbackQuery(toast ? { text: toast } : {});
    }
    if (data.kind === "w" && data.action.startsWith("x")) {
      const toast = await play.onCallback(ctx, data.action, data.arg, receivedAt);
      return ctx.answerCallbackQuery(toast ? { text: toast } : {});
    }
    if (data.kind === "w") {
      if (chat.type !== "private") return ctx.answerCallbackQuery({ text: t("toast.badButton") });
      // Answer first: rendering a preview can take a moment.
      await ctx.answerCallbackQuery().catch(() => undefined);
      const toast = await wizard.onCallback(ctx, data.action, data.arg);
      if (toast) await ctx.reply(toast);
      return;
    }
    if (data.kind === "m" || data.kind === "x") {
      if (chat.type !== "private" || !(await isBotAdmin(uid)))
        return ctx.answerCallbackQuery({ text: t("admin.only") });
      const rec = await d.repo.getImport(data.shortId);
      if (!rec || rec.status !== "PREVIEW") return ctx.answerCallbackQuery({ text: t("import.gone") });
      if (data.kind === "x") {
        await d.repo.setImportStatus(data.shortId, "DISCARDED");
        await ctx.answerCallbackQuery({ text: t("import.discarded") });
        return ctx.reply(t("import.discarded"));
      }
      await ctx.answerCallbackQuery({ text: t("import.committing") });
      try {
        const results = await commitImport(d.repo, data.shortId, uid);
        const created = results.filter((r) => r.created).length;
        const updated = results.filter((r) => !r.created && !r.unchanged).length;
        await ctx.reply(
          t("import.committed", { created, updated, unchanged: results.length - created - updated }),
        );
      } catch (err) {
        await ctx.reply(t("import.failed", { error: (err as Error).message }));
      }
      return;
    }
    let toasted = false;
    const answer = async (text: string) => {
      if (toasted) return;
      toasted = true;
      await ctx.answerCallbackQuery(text ? { text } : {});
    };
    const text = await d.runtime.onCallback(
      data,
      { tgUserId: uid, name: displayName(ctx.from) },
      chatId,
      receivedAt,
      () => isChatAdmin(chatId, uid),
      () => groupOf(ctx),
      answer,
    );
    await answer(text);
  });

  bot.on("message:text", async (ctx) => {
    if (ctx.chat.type !== "private" || ctx.message.text.startsWith("/")) return;
    await wizard.onText(ctx, ctx.message.text);
  });

  bot.catch((err) => {
    d.log.error({ err: err.error, update: err.ctx.update.update_id }, "bot handler error");
  });

  return bot;
}
