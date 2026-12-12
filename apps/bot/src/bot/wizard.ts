import type { QuestionCardInput } from "@imat/render";
import { escapeHtml, t, type I18nKey } from "@imat/shared";
import { InlineKeyboard, InputFile, InputMediaBuilder, type Context } from "grammy";
import { ContributionService, EMPTY_PAYLOAD } from "../contrib/service.ts";
import type { Logger } from "../logger.ts";
import type { Repo, SubmissionPayload, SubmissionRow, TopicRow } from "../repo/types.ts";
import { signCallback } from "../telegram/callback.ts";

/**
 * "Suggest a question" wizard (COMMUNITY-CONTRIBUTIONS.md §2). Progress is stored on the submission
 * itself (payload.step) and the user's active draft pointer, so a restart loses nothing.
 */
export const STEPS = [
  "subject",
  "topic",
  "difficulty",
  "text",
  "options",
  "correct",
  "explanation",
  "image",
  "source",
  "preview",
] as const;
export type Step = (typeof STEPS)[number];

const FIELD_STEP: Record<string, Step> = {
  sub: "subject",
  dif: "difficulty",
  txt: "text",
  opt: "options",
  cor: "correct",
  exp: "explanation",
  img: "image",
  src: "source",
};

export interface WizardDeps {
  repo: Repo;
  contrib: ContributionService;
  secret: string;
  botUsername: () => string;
  log: Logger;
  renderPreview: (input: QuestionCardInput) => Promise<Buffer>;
  downloadFile?: (fileId: string) => Promise<Buffer>;
}

const LETTERS = "ABCDEFG";
const snippet = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export class SubmissionWizard {
  /** Last preview render per user: renders are throttled so the preview button can't be spammed. */
  private lastRender = new Map<string, number>();

  constructor(private readonly d: WizardDeps) {}

  private cb(action: string, arg: string | number = "0"): string {
    return signCallback(this.d.secret, { kind: "w", action, arg: String(arg) });
  }

  menuKeyboard(): InlineKeyboard {
    return new InlineKeyboard()
      .url("🎯 Practice", `https://t.me/${this.d.botUsername()}?start=practice`)
      .url("📅 Daily", `https://t.me/${this.d.botUsername()}?start=daily`)
      .row()
      .text(t("menu.suggest"), this.cb("new"))
      .row()
      .text(t("menu.mine"), this.cb("mys"))
      .text(t("menu.guide"), this.cb("gud"));
  }

  // ───────────── entry points ─────────────

  async start(ctx: Context): Promise<void> {
    const tg = String(ctx.from!.id);
    const { repo, contrib } = this.d;
    if (!(await repo.hasAcceptedContributionTerms(tg))) {
      await ctx.reply(t("submit.terms"), {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text(t("submit.termsAccept"), this.cb("trm")),
      });
      return;
    }
    const activeId = await repo.getActiveSubmission(tg);
    const active = activeId ? await repo.getSubmission(activeId) : null;
    if (active && ContributionService.editable(active.status)) return this.resume(ctx, active);
    const check = await contrib.checkCanSubmit(tg);
    if (!check.ok) {
      await ctx.reply(t(`submit.blocked.${check.reason}` as I18nKey, { limit: check.limit ?? 0 }));
      return;
    }
    const sub = await repo.createSubmission(tg, { ...EMPTY_PAYLOAD, step: "subject" });
    await repo.setActiveSubmission(tg, sub.id);
    await repo.addSubmissionEvent({
      submissionId: sub.id,
      actorTg: tg,
      action: "create",
      fromStatus: null,
      toStatus: "DRAFT",
    });
    await ctx.reply(t("submit.start", { id: sub.publicId }), { parse_mode: "HTML" });
    await this.ask(ctx, sub);
  }

  async guide(ctx: Context): Promise<void> {
    await ctx.reply(t("submit.guide"), { parse_mode: "HTML" });
  }

  async mine(ctx: Context): Promise<void> {
    const tg = String(ctx.from!.id);
    const rows = await this.d.repo.listSubmissions({ authorTg: tg, limit: 10 });
    const visible = rows.filter((r) => r.status !== "ARCHIVED");
    if (visible.length === 0) {
      await ctx.reply(t("submit.mine.empty"), { reply_markup: this.menuKeyboard() });
      return;
    }
    const stats = await this.d.repo.contributorStats(tg);
    const icon: Record<string, string> = {
      DRAFT: "📝",
      PENDING_REVIEW: "⏳",
      UNDER_REVIEW: "🔎",
      NEEDS_REVISION: "✏️",
      APPROVED: "✅",
      REJECTED: "✖️",
    };
    const lines = visible.map((r) =>
      t("submit.mine.line", {
        icon: icon[r.status] ?? "•",
        id: r.publicId,
        status: t(`submit.status.${r.status}` as I18nKey),
        snippet: escapeHtml(snippet(r.payload.text || "…", 50)),
      }),
    );
    const kb = new InlineKeyboard();
    for (const r of visible) {
      if (ContributionService.editable(r.status))
        kb.text(t("submit.btn.continue", { id: r.publicId }), this.cb("cnt", r.id));
      if (r.status === "DRAFT" || r.status === "PENDING_REVIEW" || r.status === "NEEDS_REVISION")
        kb.text(t("submit.btn.withdraw", { id: r.publicId }), this.cb("wdr", r.id)).row();
    }
    await ctx.reply(
      [t("submit.mine.title", { stats: t("submit.mine.stats", { ...stats }) }), "", ...lines].join("\n"),
      {
        parse_mode: "HTML",
        reply_markup: kb,
      },
    );
  }

  // ───────────── state helpers ─────────────

  private async active(ctx: Context): Promise<SubmissionRow | null> {
    const tg = String(ctx.from!.id);
    const id = await this.d.repo.getActiveSubmission(tg);
    if (!id) return null;
    const sub = await this.d.repo.getSubmission(id);
    if (!sub || sub.authorTg !== tg || !ContributionService.editable(sub.status)) {
      await this.d.repo.setActiveSubmission(tg, null);
      return null;
    }
    return sub;
  }

  private async save(sub: SubmissionRow, payload: SubmissionPayload): Promise<SubmissionRow> {
    const updated = await this.d.repo.updateSubmission(sub.id, { payload }, { status: sub.status });
    if (!updated) throw new Error("submission changed");
    return updated;
  }

  private firstMissing(p: SubmissionPayload): Step {
    if (!p.topicId) return "subject";
    if (p.text.trim().length < 10) return "text";
    if (p.options.length < 3) return "options";
    if (p.correctIndex === null || p.correctIndex >= p.options.length) return "correct";
    return "preview";
  }

  private nextStep(step: Step): Step {
    return STEPS[Math.min(STEPS.indexOf(step) + 1, STEPS.length - 1)]!;
  }

  /** Moves on after a completed step (back to the preview when editing a single field). */
  private async advance(
    ctx: Context,
    sub: SubmissionRow,
    patch: Partial<SubmissionPayload>,
    from: Step,
  ): Promise<void> {
    const p = { ...sub.payload, ...patch };
    let step = p.returnToPreview ? "preview" : this.nextStep(from);
    if (step === "topic" && !(await this.childrenOf(p.topicId)).length) step = "difficulty";
    if (step === "preview") step = this.firstMissing(p) === "preview" ? "preview" : this.firstMissing(p);
    const saved = await this.save(sub, {
      ...p,
      step,
      returnToPreview: step === "preview" ? false : p.returnToPreview,
    });
    await this.ask(ctx, saved);
  }

  private async resume(ctx: Context, sub: SubmissionRow): Promise<void> {
    const step = (sub.payload.step as Step | undefined) ?? this.firstMissing(sub.payload);
    await this.ask(ctx, { ...sub, payload: { ...sub.payload, step } });
  }

  private async topics(): Promise<TopicRow[]> {
    return this.d.repo.listTopics();
  }

  private async childrenOf(topicId: string | null): Promise<TopicRow[]> {
    if (!topicId) return [];
    const all = await this.topics();
    const t0 = all.find((x) => x.id === topicId);
    if (!t0) return [];
    const root = t0.path.split(".")[0]!;
    return all.filter((x) => x.path.startsWith(`${root}.`) && x.path.split(".").length === 2);
  }

  private nav(kb: InlineKeyboard, opts: { back?: boolean; skip?: boolean } = {}): InlineKeyboard {
    kb.row();
    if (opts.back !== false) kb.text(t("submit.btn.back"), this.cb("bak"));
    if (opts.skip) kb.text(t("submit.btn.skip"), this.cb("skp"));
    kb.text(t("submit.btn.cancel"), this.cb("cnl"));
    return kb;
  }

  /** Sends the prompt for the submission's current step. */
  async ask(ctx: Context, sub: SubmissionRow): Promise<void> {
    const p = sub.payload;
    const step = (p.step as Step | undefined) ?? "subject";
    const html = { parse_mode: "HTML" as const };
    switch (step) {
      case "subject": {
        const roots = (await this.topics()).filter((x) => !x.path.includes("."));
        const kb = new InlineKeyboard();
        roots.forEach((r, i) => {
          kb.text(r.name, this.cb("sub", r.id));
          if (i % 2 === 1) kb.row();
        });
        await ctx.reply(t("submit.step.subject"), { ...html, reply_markup: this.nav(kb, { back: false }) });
        return;
      }
      case "topic": {
        const kids = await this.childrenOf(p.topicId);
        const kb = new InlineKeyboard();
        kids.forEach((c, i) => {
          kb.text(c.name, this.cb("top", c.id));
          if (i % 2 === 1) kb.row();
        });
        kb.row().text(t("submit.notSure"), this.cb("top", "none"));
        await ctx.reply(t("submit.step.topic"), { ...html, reply_markup: this.nav(kb) });
        return;
      }
      case "difficulty": {
        const kb = new InlineKeyboard();
        for (let n = 1; n <= 5; n++) kb.text(t("submit.difficulty", { n }), this.cb("dif", n));
        await ctx.reply(t("submit.step.difficulty"), { ...html, reply_markup: this.nav(kb, { skip: true }) });
        return;
      }
      case "text":
        await ctx.reply(t("submit.step.text"), {
          ...html,
          reply_markup: this.nav(new InlineKeyboard().text(t("menu.guide"), this.cb("gud"))),
        });
        return;
      case "options": {
        const list = p.options.length
          ? p.options.map((o, i) => `${LETTERS[i]}. ${escapeHtml(o)}`).join("\n")
          : t("submit.optionsNone");
        const kb = new InlineKeyboard();
        if (p.options.length >= 3) kb.text(t("submit.optionsDone", { n: p.options.length }), this.cb("odn"));
        if (p.options.length) kb.text(t("submit.optionsUndo"), this.cb("oun"));
        await ctx.reply(t("submit.step.options", { list }), { ...html, reply_markup: this.nav(kb) });
        return;
      }
      case "correct": {
        const kb = new InlineKeyboard();
        p.options.forEach((o, i) => kb.text(`${LETTERS[i]} · ${snippet(o, 28)}`, this.cb("cor", i)).row());
        await ctx.reply(t("submit.step.correct"), { ...html, reply_markup: this.nav(kb) });
        return;
      }
      case "explanation":
        await ctx.reply(t("submit.step.explanation"), {
          ...html,
          reply_markup: this.nav(new InlineKeyboard(), { skip: true }),
        });
        return;
      case "image": {
        const kb = new InlineKeyboard();
        if (p.imageAssetId) kb.text("🗑", this.cb("rim"));
        await ctx.reply(t("submit.step.image"), { ...html, reply_markup: this.nav(kb, { skip: true }) });
        return;
      }
      case "source":
        await ctx.reply(t("submit.step.source"), {
          ...html,
          reply_markup: this.nav(new InlineKeyboard(), { skip: true }),
        });
        return;
      case "preview":
        await this.preview(ctx, sub);
        return;
    }
  }

  private async preview(ctx: Context, sub: SubmissionRow): Promise<void> {
    const p = sub.payload;
    const topics = await this.topics();
    const topic = topics.find((x) => x.id === p.topicId);
    const assets = await this.d.contrib.previewAssets(p);
    const base: QuestionCardInput = {
      number: 1,
      total: 1,
      topic: topic?.name ?? "—",
      text: this.d.contrib.bodyOf(p),
      options: p.options,
      assets,
      author: ctx.from?.username ?? null,
    };
    const tgUser = String(ctx.from!.id);
    const last = this.lastRender.get(tgUser) ?? 0;
    const throttled = Date.now() - last < 3_000;
    if (!throttled) this.lastRender.set(tgUser, Date.now());
    if (this.lastRender.size > 10_000) this.lastRender.clear();
    if (!throttled)
      try {
        const [q, r] = await Promise.all([
          this.d.renderPreview(base),
          this.d.renderPreview({
            ...base,
            reveal: { correctIndex: p.correctIndex ?? -1, explanation: p.explanation },
          }),
        ]);
        await ctx.replyWithMediaGroup([
          InputMediaBuilder.photo(new InputFile(q, "question.png")),
          InputMediaBuilder.photo(new InputFile(r, "reveal.png")),
        ]);
      } catch (err) {
        this.d.log.warn({ err, submission: sub.publicId }, "preview render failed");
      }
    const problems = this.d.contrib.validatePayload(p);
    const similar = problems.length ? [] : await this.d.contrib.findDuplicates(p);
    const text =
      t("submit.preview", {
        id: sub.publicId,
        topic: escapeHtml(topic?.label ?? "—"),
        difficulty: p.difficulty ?? "—",
        letter: p.correctIndex === null ? "—" : (LETTERS[p.correctIndex] ?? "—"),
        source: escapeHtml(p.sourceRef ?? "—"),
        problems: problems.length
          ? t("submit.problems", { list: problems.map((x) => `• ${escapeHtml(x.message)}`).join("\n") })
          : "",
      }) + (similar.length ? t("submit.similar", { list: similar.join(", ") }) : "");
    const kb = new InlineKeyboard();
    if (!problems.length) kb.text(t("submit.btn.submit"), this.cb("sbm")).row();
    kb.text(t("submit.btn.edit"), this.cb("edt"))
      .text(t("submit.btn.draft"), this.cb("drf"))
      .row()
      .text(t("submit.btn.cancel"), this.cb("cnl"));
    await ctx.reply(text, { parse_mode: "HTML", reply_markup: kb });
  }

  // ───────────── input ─────────────

  /** Returns true when the message was consumed by the wizard. */
  async onText(ctx: Context, text: string): Promise<boolean> {
    const sub = await this.active(ctx);
    if (!sub) return false;
    const p = sub.payload;
    const step = (p.step as Step | undefined) ?? "subject";
    const fail = (errors: string[]) =>
      ctx.reply(t("submit.invalid", { errors: escapeHtml(errors.slice(0, 3).join("\n")) }));
    const value = text.trim();
    switch (step) {
      case "text": {
        const errors =
          value.length < 10
            ? ["The question is too short (at least 10 characters)."]
            : this.d.contrib.validateField(value, "body");
        if (errors.length) await fail(errors);
        else await this.advance(ctx, sub, { text: value }, "text");
        return true;
      }
      case "options": {
        const errors = this.d.contrib.validateField(value, "option");
        if (value.length > 300) errors.push("An option can have at most 300 characters.");
        if (p.options.includes(value)) errors.push("You already added this option.");
        if (errors.length) {
          await fail(errors);
          return true;
        }
        const options = [...p.options, value];
        if (options.length >= 7) await this.advance(ctx, sub, { options }, "options");
        else await this.ask(ctx, await this.save(sub, { ...p, options }));
        return true;
      }
      case "explanation": {
        const errors = this.d.contrib.validateField(value, "explanation");
        if (errors.length) await fail(errors);
        else await this.advance(ctx, sub, { explanation: value }, "explanation");
        return true;
      }
      case "source":
        if (value.length > 500) await fail(["The source is too long (max 500 characters)."]);
        else await this.advance(ctx, sub, { sourceRef: value }, "source");
        return true;
      case "image":
        await ctx.reply(t("submit.expectImage"));
        return true;
      default:
        await ctx.reply(t("submit.expectButtons"));
        return true;
    }
  }

  async onImage(ctx: Context, fileId: string): Promise<boolean> {
    const sub = await this.active(ctx);
    if (!sub || sub.payload.step !== "image" || !this.d.downloadFile) return false;
    const bytes = await this.d.downloadFile(fileId);
    const res = await this.d.contrib.storeUpload(String(ctx.from!.id), bytes);
    if (!res.ok) {
      await ctx.reply(t(`submit.imageError.${res.error}` as I18nKey));
      return true;
    }
    await ctx.reply(t("submit.imageSaved"));
    await this.advance(ctx, sub, { imageAssetId: res.assetId, imageRef: res.ref }, "image");
    return true;
  }

  // ───────────── buttons ─────────────

  /** Handles a wizard button. Returns the toast text. */
  async onCallback(ctx: Context, action: string, arg: string): Promise<string> {
    const tg = String(ctx.from!.id);
    const { repo, contrib } = this.d;
    switch (action) {
      case "new":
        await this.start(ctx);
        return "";
      case "trm":
        await repo.acceptContributionTerms(tg);
        await this.start(ctx);
        return "";
      case "mys":
        await this.mine(ctx);
        return "";
      case "gud":
        await this.guide(ctx);
        return "";
      case "cnt": {
        const sub = await repo.getSubmission(arg);
        if (!sub || sub.authorTg !== tg) return t("toast.badButton");
        if (!ContributionService.editable(sub.status))
          return t("submit.cannotEdit", { status: t(`submit.status.${sub.status}` as I18nKey) });
        await repo.setActiveSubmission(tg, sub.id);
        const step = this.firstMissing(sub.payload);
        await this.ask(ctx, await this.save(sub, { ...sub.payload, step, returnToPreview: false }));
        return "";
      }
      case "wdr": {
        const res = await contrib.act(arg, "withdraw", tg);
        if (!res.ok) return t("toast.badButton");
        await ctx.reply(t("submit.withdrawn", { id: res.submission.publicId }));
        return "";
      }
    }

    const sub = await this.active(ctx);
    if (!sub) return t("toast.badButton");
    const p = sub.payload;
    const step = (p.step as Step | undefined) ?? "subject";
    switch (action) {
      case "sub": {
        const topic = (await this.topics()).find((x) => x.id === arg && !x.path.includes("."));
        if (!topic || step !== "subject") return t("toast.badButton");
        await this.advance(ctx, sub, { topicId: topic.id }, "subject");
        return "";
      }
      case "top": {
        if (step !== "topic") return t("toast.badButton");
        if (arg !== "none") {
          const kids = await this.childrenOf(p.topicId);
          if (!kids.some((k) => k.id === arg)) return t("toast.badButton");
          await this.advance(ctx, sub, { topicId: arg }, "topic");
        } else await this.advance(ctx, sub, {}, "topic");
        return "";
      }
      case "dif": {
        const n = Number(arg);
        if (step !== "difficulty" || !(n >= 1 && n <= 5)) return t("toast.badButton");
        await this.advance(ctx, sub, { difficulty: n }, "difficulty");
        return "";
      }
      case "odn":
        if (step !== "options" || p.options.length < 3) return t("toast.badButton");
        await this.advance(
          ctx,
          sub,
          {
            correctIndex:
              p.correctIndex !== null && p.correctIndex < p.options.length ? p.correctIndex : null,
          },
          "options",
        );
        return "";
      case "oun":
        if (step !== "options") return t("toast.badButton");
        await this.ask(ctx, await this.save(sub, { ...p, options: p.options.slice(0, -1) }));
        return "";
      case "cor": {
        const i = Number(arg);
        if (step !== "correct" || !(i >= 0 && i < p.options.length)) return t("toast.badButton");
        await this.advance(ctx, sub, { correctIndex: i }, "correct");
        return "";
      }
      case "skp":
        if (!["difficulty", "explanation", "image", "source"].includes(step)) return t("toast.badButton");
        await this.advance(ctx, sub, {}, step);
        return "";
      case "rim":
        await this.ask(ctx, await this.save(sub, { ...p, imageAssetId: null, imageRef: null }));
        return "";
      case "bak": {
        if (p.returnToPreview) {
          await this.ask(ctx, await this.save(sub, { ...p, step: "preview", returnToPreview: false }));
          return "";
        }
        let prev = STEPS[Math.max(0, STEPS.indexOf(step) - 1)]!;
        if (prev === "topic" && !(await this.childrenOf(p.topicId)).length) prev = "subject";
        await this.ask(ctx, await this.save(sub, { ...p, step: prev }));
        return "";
      }
      case "prv":
        await this.ask(ctx, await this.save(sub, { ...p, step: "preview" }));
        return "";
      case "edt": {
        const kb = new InlineKeyboard();
        const fields: [string, I18nKey][] = [
          ["sub", "submit.field.subject"],
          ["dif", "submit.field.difficulty"],
          ["txt", "submit.field.text"],
          ["opt", "submit.field.options"],
          ["cor", "submit.field.correct"],
          ["exp", "submit.field.explanation"],
          ["img", "submit.field.image"],
          ["src", "submit.field.source"],
        ];
        fields.forEach(([code, key], i) => {
          kb.text(t(key), this.cb("efd", code));
          if (i % 2 === 1) kb.row();
        });
        kb.row().text(t("submit.btn.preview"), this.cb("prv"));
        await ctx.reply(t("submit.edit.title"), { reply_markup: kb });
        return "";
      }
      case "efd": {
        const target = FIELD_STEP[arg];
        if (!target) return t("toast.badButton");
        const patch: Partial<SubmissionPayload> =
          target === "options" ? { options: [], correctIndex: null } : {};
        await this.ask(
          ctx,
          await this.save(sub, {
            ...p,
            ...patch,
            step: target,
            returnToPreview: target !== "options" && target !== "subject",
          }),
        );
        return "";
      }
      case "drf":
        await repo.setActiveSubmission(tg, null);
        await ctx.reply(t("submit.saved", { id: sub.publicId }));
        return "";
      case "cnl":
        await ctx.reply(t("submit.cancelConfirm"), {
          reply_markup: new InlineKeyboard()
            .text(t("submit.cancelYes"), this.cb("cny"))
            .text(t("submit.cancelNo"), this.cb("cnn")),
        });
        return "";
      case "cny":
        if (sub.status === "DRAFT") await contrib.act(sub.id, "withdraw", tg);
        await repo.setActiveSubmission(tg, null);
        await ctx.reply(
          sub.status === "DRAFT" ? t("submit.cancelled") : t("submit.saved", { id: sub.publicId }),
        );
        return "";
      case "cnn":
        await this.ask(ctx, sub);
        return "";
      case "sbm": {
        const check = sub.status === "DRAFT" ? await contrib.checkCanSubmit(tg) : ({ ok: true } as const);
        if (!check.ok) {
          await ctx.reply(t(`submit.blocked.${check.reason}` as I18nKey, { limit: check.limit ?? 0 }));
          return "";
        }
        const res = await contrib.act(sub.id, "submit", tg);
        if (!res.ok) {
          if (res.error === "invalid") await this.preview(ctx, sub);
          return res.error === "invalid" ? "" : t("toast.badButton");
        }
        await ctx.reply(t("submit.sent", { id: res.submission.publicId }), { parse_mode: "HTML" });
        return "";
      }
      default:
        return t("toast.badButton");
    }
  }
}
