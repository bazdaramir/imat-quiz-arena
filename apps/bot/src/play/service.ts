/**
 * Solo modes in private chat (Practice, Daily challenge) and leaderboards. No in-process state: the
 * session lives in the KV store, so it works across serverless invocations and restarts.
 */
import { createHash } from "node:crypto";
import {
  basePointsFor,
  DEFAULT_RATING,
  levelForXp,
  mulberry32,
  optionPermutation,
  seasonKey,
  shuffle,
  MAX_OPTION_PERMUTATIONS,
} from "@imat/core";
import { escapeHtml, t } from "@imat/shared";
import { InlineKeyboard, InputMediaBuilder, type Context } from "grammy";
import type { Repo, LeaderRow } from "../repo/types.ts";
import type { CardRef, CardService } from "../runtime/cards.ts";
import type { Kv } from "../state/kv.ts";
import type { ProgressService } from "../progress/service.ts";
import { signCallback } from "../telegram/callback.ts";
import { LETTERS } from "../telegram/texts.ts";

interface Asked {
  questionId: string;
  versionId: string;
  optionIds: string[];
  correctOptionId: string;
  sentAt: number;
}

interface PracticeSession {
  topicId: string | null;
  seq: number;
  current: Asked | null;
  answered: number;
  correct: number;
  seen: string[];
}

interface DailySession {
  i: number;
  current: Asked | null;
  points: number;
  correct: number;
  totalMs: number;
}

interface SurvivalSession {
  seq: number;
  current: Asked | null;
  score: number;
  lives: number;
  seen: string[];
}

export const REPORT_REASONS = {
  w: "Wrong answer key",
  t: "Typo or unclear",
  d: "Duplicate",
  o: "Other",
} as const;

const SURVIVAL_LIVES = 3;
const SURVIVAL_XP_CAP = 40;
const DAILY_SIZE = 5;
const DAILY_TIME_MS = 30_000;
const DAY_TTL = 48 * 3600;
const SESSION_TTL = 6 * 3600;
const PRACTICE_XP = 2;
const DAILY_XP_CORRECT = 5;
const DAILY_XP_DONE = 20;

export interface PlayDeps {
  repo: Repo;
  cards: CardService;
  kv: Kv;
  secret: string;
  progress: ProgressService;
  /** Open reports that auto-suspend a question (default 3). */
  reportThreshold?: number;
  now?: () => number;
}

/** The daily challenge follows the Italian calendar day (where IMAT is held). */
export function challengeDay(now: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function leaderList(rows: LeaderRow[]): string {
  return rows
    .map((r, i) => `${["🥇", "🥈", "🥉"][i] ?? `${i + 1}.`} ${escapeHtml(r.name || "Player")} — ${r.points}`)
    .join("\n");
}

export class PlayService {
  constructor(private readonly d: PlayDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private cb(action: string, arg = "0"): string {
    return signCallback(this.d.secret, { kind: "w", action, arg });
  }

  private async asked(questionId: string, versionId: string): Promise<Asked | null> {
    const c = (await this.d.cards.loadContents([versionId])).get(versionId);
    if (!c) return null;
    return {
      questionId,
      versionId,
      optionIds: optionPermutation(
        versionId,
        c.options.map((o) => o.id),
        Math.floor(Math.random() * MAX_OPTION_PERMUTATIONS),
      ),
      correctOptionId: c.correctOptionId,
      sentAt: 0,
    };
  }

  private async sendCard(
    ctx: Context,
    q: Asked,
    n: number,
    total: number,
    action: string,
    seq: number,
    extra: InlineKeyboard | null = null,
  ): Promise<void> {
    const ref: CardRef = { versionId: q.versionId, optionIds: q.optionIds };
    const photo = await this.d.cards.photo(ref, n, total, "question");
    const kb = new InlineKeyboard();
    q.optionIds.forEach((_, i) => kb.text(LETTERS[i]!, this.cb(action, `${seq}-${i}`)));
    if (extra) for (const row of extra.inline_keyboard) kb.row(...row);
    const msg = await ctx.replyWithPhoto(photo.input, { reply_markup: kb });
    await this.d.cards.remember(photo, msg);
  }

  private async reveal(
    ctx: Context,
    q: Asked,
    n: number,
    total: number,
    caption: string,
    kb?: InlineKeyboard,
  ): Promise<void> {
    const photo = await this.d.cards.photo(
      { versionId: q.versionId, optionIds: q.optionIds },
      n,
      total,
      "reveal",
    );
    const res = await ctx.editMessageMedia(
      InputMediaBuilder.photo(photo.input, { caption, parse_mode: "HTML" }),
      {
        ...(kb ? { reply_markup: kb } : {}),
      },
    );
    if (res !== true) await this.d.cards.remember(photo, res);
  }

  // ───────────── practice ─────────────

  async practiceMenu(ctx: Context): Promise<void> {
    const roots = (await this.d.repo.listTopics()).filter((x) => !x.path.includes("."));
    const kb = new InlineKeyboard();
    roots.forEach((r, i) => {
      kb.text(r.name, this.cb("xsu", r.id));
      if (i % 2 === 1) kb.row();
    });
    kb.row().text(t("practice.mixed"), this.cb("xsu", "all"));
    await ctx.reply(t("practice.pick"), { parse_mode: "HTML", reply_markup: kb });
  }

  private async practiceNext(ctx: Context, tg: string, s: PracticeSession): Promise<void> {
    const all = await this.d.repo.listCandidates(s.topicId);
    if (!all.length) {
      await ctx.reply(t("practice.none"));
      return;
    }
    let pool = all.filter((c) => !s.seen.includes(c.questionId));
    if (!pool.length) {
      s.seen = [];
      pool = all;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)]!;
    const q = await this.asked(pick.questionId, pick.questionVersionId);
    if (!q) return;
    s.seq += 1;
    s.current = q;
    s.seen = [...s.seen, q.questionId].slice(-50);
    await this.sendCard(
      ctx,
      q,
      1,
      0,
      "xan",
      s.seq,
      new InlineKeyboard().text(t("practice.stop"), this.cb("xst")),
    );
    q.sentAt = this.now();
    await this.d.kv.set(`practice:${tg}`, s, SESSION_TTL);
  }

  private async practiceAnswer(ctx: Context, tg: string, arg: string): Promise<string> {
    const [seqRaw, iRaw] = arg.split("-");
    const s = await this.d.kv.get<PracticeSession>(`practice:${tg}`);
    const q = s?.current;
    if (!s || !q || s.seq !== Number(seqRaw)) return t("practice.stale");
    const chosen = q.optionIds[Number(iRaw)];
    if (!chosen) return t("toast.badButton");
    if (!(await this.d.kv.once(`practice-answer:${tg}:${q.questionId}:${s.seq}`, SESSION_TTL)))
      return t("toast.alreadyAnswered");
    const correct = chosen === q.correctOptionId;
    s.answered += 1;
    if (correct) s.correct += 1;
    s.current = null;
    await this.d.kv.set(`practice:${tg}`, s, SESSION_TTL);
    let xp = "";
    // Only the first attempt of a question each day can earn XP (no farming).
    const first = await this.d.kv.once(
      `practice-xp:${tg}:${q.questionId}:${challengeDay(this.now())}`,
      DAY_TTL,
    );
    if (first && correct) {
      const res = await this.d.repo.awardXp(
        tg,
        PRACTICE_XP,
        "PRACTICE_CORRECT",
        { type: "question-day", id: `${q.questionId}:${challengeDay(this.now())}` },
        (x) => levelForXp(x),
      );
      if (res.awarded) xp = ` +${PRACTICE_XP} XP`;
    }
    await this.d.repo.addQuestionStats([
      {
        questionId: q.questionId,
        shown: 1,
        correct: correct ? 1 : 0,
        totalMs: Math.min(this.now() - q.sentAt, 600_000),
      },
    ]);
    const publicId = await this.recordSolo(tg, q, correct, this.now() - q.sentAt);
    const letter = LETTERS[q.optionIds.indexOf(q.correctOptionId)]!;
    const caption = `${correct ? t("practice.correct", { xp }) : t("practice.wrong", { letter })}\n${t("practice.session", { correct: s.correct, answered: s.answered })}`;
    await this.reveal(
      ctx,
      q,
      1,
      0,
      caption,
      new InlineKeyboard()
        .text(t("practice.next"), this.cb("xnx"))
        .text(t("practice.stop"), this.cb("xst"))
        .row()
        .text(t("report.btn"), this.cb("xrp", publicId)),
    );
    return "";
  }

  // ───────────── daily challenge ─────────────

  /** The same questions for everyone on a day: chosen once, then frozen. */
  async dailySet(day: string): Promise<{ questionId: string; versionId: string }[]> {
    const key = `daily-set:${day}`;
    const saved = await this.d.kv.get<{ questionId: string; versionId: string }[]>(key);
    if (saved) return saved;
    const all = (await this.d.repo.listCandidates(null)).sort(
      (a, b) => Number(a.questionId) - Number(b.questionId),
    );
    const seed = createHash("sha256").update(day).digest().readUInt32BE(0);
    const set = shuffle(all, mulberry32(seed))
      .slice(0, DAILY_SIZE)
      .map((c) => ({ questionId: c.questionId, versionId: c.questionVersionId }));
    if (set.length) await this.d.kv.set(key, set, DAY_TTL);
    return set;
  }

  async dailyMenu(ctx: Context): Promise<void> {
    const tg = String(ctx.from!.id);
    const day = challengeDay(this.now());
    const done = await this.d.repo.getDailyResult(day, tg);
    if (done) {
      await ctx.reply(
        `${t("daily.already", { points: done.points, correct: done.correct, total: done.total })}\n\n${await this.dailyBoard(day)}`,
        { parse_mode: "HTML" },
      );
      return;
    }
    const set = await this.dailySet(day);
    if (!set.length) {
      await ctx.reply(t("practice.none"));
      return;
    }
    await ctx.reply(t("daily.intro", { day, n: set.length }), {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text(t("daily.start"), this.cb("xda", day)),
    });
  }

  private async dailyBoard(day: string): Promise<string> {
    const rows = await this.d.repo.dailyLeaderboard(day, 10);
    return rows.length ? t("daily.board", { list: leaderList(rows) }) : t("daily.boardEmpty");
  }

  private async dailyNext(ctx: Context, tg: string, day: string, s: DailySession): Promise<void> {
    const set = await this.dailySet(day);
    const item = set[s.i];
    if (!item) return;
    const q = await this.asked(item.questionId, item.versionId);
    if (!q) return;
    s.current = q;
    await this.sendCard(ctx, q, s.i + 1, set.length, "xdn", s.i);
    q.sentAt = this.now();
    await this.d.kv.set(`daily:${day}:${tg}`, s, DAY_TTL);
  }

  private async dailyStart(ctx: Context, tg: string, day: string): Promise<string> {
    if (day !== challengeDay(this.now())) return t("practice.stale");
    if (await this.d.repo.getDailyResult(day, tg)) return t("toast.alreadyAnswered");
    // A second tap (or a second device) must not reset the attempt.
    if (!(await this.d.kv.once(`daily-start:${day}:${tg}`, DAY_TTL))) return t("toast.alreadyAnswered");
    await this.dailyNext(ctx, tg, day, { i: 0, current: null, points: 0, correct: 0, totalMs: 0 });
    return "";
  }

  private async dailyAnswer(ctx: Context, tg: string, arg: string, receivedAt: number): Promise<string> {
    const day = challengeDay(this.now());
    const [iRaw, optRaw] = arg.split("-");
    const s = await this.d.kv.get<DailySession>(`daily:${day}:${tg}`);
    const q = s?.current;
    if (!s || !q || s.i !== Number(iRaw)) return t("practice.stale");
    const chosen = q.optionIds[Number(optRaw)];
    if (!chosen) return t("toast.badButton");
    if (!(await this.d.kv.once(`daily-answer:${day}:${tg}:${s.i}`, DAY_TTL)))
      return t("toast.alreadyAnswered");
    const latency = Math.max(0, receivedAt - q.sentAt);
    const correct = chosen === q.correctOptionId;
    if (correct) {
      s.correct += 1;
      s.points += basePointsFor(latency, DAILY_TIME_MS, {
        basePoints: 1000,
        readingGraceMs: 0,
        accuracyMode: false,
        streak: { enabled: false, perStep: 0, fromStreak: 3, cap: 0 },
      });
    }
    s.totalMs += Math.min(latency, 600_000);
    const set = await this.dailySet(day);
    const n = s.i + 1;
    s.i = n;
    s.current = null;
    await this.d.kv.set(`daily:${day}:${tg}`, s, DAY_TTL);
    await this.d.repo.addQuestionStats([
      { questionId: q.questionId, shown: 1, correct: correct ? 1 : 0, totalMs: Math.min(latency, 600_000) },
    ]);
    await this.recordSolo(tg, q, correct, latency);
    const letter = LETTERS[q.optionIds.indexOf(q.correctOptionId)]!;
    await this.reveal(
      ctx,
      q,
      n,
      set.length,
      correct ? t("practice.correct", { xp: "" }) : t("practice.wrong", { letter }),
    );
    if (n < set.length) {
      await this.dailyNext(ctx, tg, day, s);
      return "";
    }
    const xp = s.correct * DAILY_XP_CORRECT + DAILY_XP_DONE;
    const stored = await this.d.repo.saveDailyResult(day, tg, {
      points: s.points,
      correct: s.correct,
      total: set.length,
      totalMs: s.totalMs,
    });
    if (stored) {
      await this.d.repo.awardXp(tg, xp, "DAILY", { type: "day", id: day }, (x) => levelForXp(x));
      await this.d.progress.bumpMission(tg, "daily", 1);
      const fresh = await this.d.progress.award(tg);
      if (fresh.length) await ctx.reply(t("achievement.unlocked", { list: fresh.join(", ") }));
    }
    await ctx.reply(
      `${t("daily.result", { points: s.points, correct: s.correct, total: set.length, xp })}\n\n${await this.dailyBoard(day)}`,
      { parse_mode: "HTML" },
    );
    return "";
  }

  private async recordSolo(tg: string, q: Asked, correct: boolean, ms: number): Promise<string> {
    const c = (await this.d.cards.loadContents([q.versionId])).get(q.versionId);
    await this.d.progress.onSoloAnswer(tg, c?.topicLabel ?? "Other", correct, ms);
    return c?.publicId ?? "Q-UNKNOWN";
  }

  // ───────────── survival ─────────────

  async survivalStart(ctx: Context): Promise<void> {
    const tg = String(ctx.from!.id);
    await ctx.reply(t("survival.intro", { lives: SURVIVAL_LIVES }), { parse_mode: "HTML" });
    await this.survivalNext(ctx, tg, { seq: 0, current: null, score: 0, lives: SURVIVAL_LIVES, seen: [] });
  }

  /** Difficulty ramps up with the score. */
  private async survivalNext(ctx: Context, tg: string, s: SurvivalSession): Promise<void> {
    const all = await this.d.repo.listCandidates(null);
    let pool = all.filter((c) => !s.seen.includes(c.questionId));
    if (!pool.length) {
      await this.survivalEnd(ctx, tg, s);
      return;
    }
    const level = Math.min(5, 1 + Math.floor(s.score / 3));
    const near = pool.filter((c) => Math.abs((c.difficulty ?? 3) - level) <= 1);
    if (near.length) pool = near;
    const pick = pool[Math.floor(Math.random() * pool.length)]!;
    const q = await this.asked(pick.questionId, pick.questionVersionId);
    if (!q) return;
    s.seq += 1;
    s.current = q;
    s.seen.push(q.questionId);
    await this.sendCard(ctx, q, 1, 0, "xvn", s.seq);
    q.sentAt = this.now();
    await this.d.kv.set(`survival:${tg}`, s, SESSION_TTL);
  }

  private async survivalEnd(ctx: Context, tg: string, s: SurvivalSession): Promise<void> {
    await this.d.kv.del(`survival:${tg}`);
    const best = await this.d.repo.saveSurvival(tg, s.score);
    const xp = Math.min(SURVIVAL_XP_CAP, s.score * 2);
    // One XP payment per day, so restarting cannot farm.
    if (xp > 0) {
      await this.d.repo.awardXp(tg, xp, "SURVIVAL", { type: "day", id: challengeDay(this.now()) }, (x) =>
        levelForXp(x),
      );
    }
    const fresh = await this.d.progress.award(tg);
    const rows = await this.d.repo.survivalBoard(5);
    const head =
      t("survival.over", { score: s.score }) + (best && s.score > 0 ? ` ${t("survival.best")}` : "");
    const parts = [
      head,
      fresh.length ? t("achievement.unlocked", { list: fresh.join(", ") }) : "",
      rows.length ? leaderList(rows) : "",
    ];
    await ctx.reply(parts.filter(Boolean).join("\n\n"), { parse_mode: "HTML" });
  }

  private async survivalAnswer(ctx: Context, tg: string, arg: string): Promise<string> {
    const [seqRaw, iRaw] = arg.split("-");
    const s = await this.d.kv.get<SurvivalSession>(`survival:${tg}`);
    const q = s?.current;
    if (!s || !q || s.seq !== Number(seqRaw)) return t("practice.stale");
    const chosen = q.optionIds[Number(iRaw)];
    if (!chosen) return t("toast.badButton");
    if (!(await this.d.kv.once(`survival-answer:${tg}:${q.questionId}:${s.seq}`, SESSION_TTL)))
      return t("toast.alreadyAnswered");
    const correct = chosen === q.correctOptionId;
    if (correct) s.score += 1;
    else s.lives -= 1;
    s.current = null;
    await this.d.kv.set(`survival:${tg}`, s, SESSION_TTL);
    await this.recordSolo(tg, q, correct, this.now() - q.sentAt);
    const letter = LETTERS[q.optionIds.indexOf(q.correctOptionId)]!;
    const verdict = correct ? t("practice.correct", { xp: "" }) : t("practice.wrong", { letter });
    const status = t("survival.status", { score: s.score, lives: "❤️".repeat(Math.max(0, s.lives)) || "—" });
    await this.reveal(ctx, q, 1, 0, `${verdict}\n${status}`);
    if (s.lives <= 0) await this.survivalEnd(ctx, tg, s);
    else await this.survivalNext(ctx, tg, s);
    return "";
  }

  // ───────────── question reports ─────────────

  async reportMenu(ctx: Context, publicId: string): Promise<void> {
    const kb = new InlineKeyboard();
    for (const [code, label] of Object.entries(REPORT_REASONS))
      kb.text(label, this.cb("xrr", `${publicId}-${code}`)).row();
    await ctx.reply(t("report.pick", { id: publicId }), { reply_markup: kb });
  }

  /** Lists the questions of a finished game so a player can report one (deep link from results). */
  async reportGame(ctx: Context, publicIds: string[]): Promise<void> {
    if (!publicIds.length) {
      await ctx.reply(t("report.none"));
      return;
    }
    const kb = new InlineKeyboard();
    publicIds.forEach((id, i) => kb.text(`Q${i + 1} · ${id}`, this.cb("xrp", id)).row());
    await ctx.reply(t("report.which"), { reply_markup: kb });
  }

  private async report(tg: string, arg: string): Promise<string> {
    const code = arg.slice(-1) as keyof typeof REPORT_REASONS;
    const publicId = arg.slice(0, -2);
    const reason = REPORT_REASONS[code];
    if (!reason) return t("toast.badButton");
    const open = await this.d.repo.createReport(publicId, tg, reason);
    if (open === null) return t("report.duplicate");
    if (open >= (this.d.reportThreshold ?? 3)) {
      await this.d.repo.setQuestionStatus(publicId, "DRAFT");
      await this.d.repo.appendAudit({
        actorTg: null,
        action: "question.auto_suspend",
        entityType: "question",
        entityId: publicId,
        after: { reports: open },
      });
    }
    return t("report.thanks");
  }

  // ───────────── leaderboards ─────────────

  private async groupBoard(chatId: string, week: boolean): Promise<{ text: string; kb: InlineKeyboard }> {
    const since = week ? this.now() - 7 * 24 * 3600_000 : null;
    const rows = await this.d.repo.groupLeaderboard(chatId, since, 10);
    const text = rows.length
      ? t("top.group", { period: t(week ? "top.week" : "top.all"), list: leaderList(rows) })
      : t("top.empty");
    const kb = new InlineKeyboard()
      .text(t("top.btn.week"), this.cb("xtp", "w"))
      .text(t("top.btn.all"), this.cb("xtp", "a"));
    return { text, kb };
  }

  async top(ctx: Context): Promise<void> {
    if (ctx.chat?.type === "private") {
      const season = seasonKey(this.now());
      const ranked = await this.d.repo.seasonBoard(season, DEFAULT_RATING.placementGames, 10);
      const lines = await Promise.all(
        ranked.map(
          async (r, i) =>
            `${i + 1}. ${escapeHtml(r.name)} — ${(await this.d.progress.rankLabel(r.tg)) ?? "—"}`,
        ),
      );
      const rows = await this.d.repo.xpLeaderboard(10);
      const parts = [
        lines.length ? t("top.season", { season, list: lines.join("\n") }) : "",
        rows.length ? t("top.global", { list: leaderList(rows) }) : "",
      ].filter(Boolean);
      await ctx.reply(parts.join("\n\n") || t("top.empty"), { parse_mode: "HTML" });
      return;
    }
    const b = await this.groupBoard(String(ctx.chat!.id), false);
    await ctx.reply(b.text, { parse_mode: "HTML", reply_markup: b.kb });
  }

  // ───────────── buttons ─────────────

  /** Handles play buttons (`x??` actions). Returns the toast text. */
  async onCallback(ctx: Context, action: string, arg: string, receivedAt: number): Promise<string> {
    const tg = String(ctx.from!.id);
    if (action === "xtp") {
      const b = await this.groupBoard(String(ctx.chat!.id), arg === "w");
      await ctx.editMessageText(b.text, { parse_mode: "HTML", reply_markup: b.kb }).catch(() => undefined);
      return "";
    }
    if (ctx.chat?.type !== "private") return t("toast.badButton");
    switch (action) {
      case "xsu": {
        const topic = arg === "all" ? null : (await this.d.repo.listTopics()).find((x) => x.id === arg);
        if (topic === undefined) return t("toast.badButton");
        await this.practiceNext(ctx, tg, {
          topicId: topic?.id ?? null,
          seq: 0,
          current: null,
          answered: 0,
          correct: 0,
          seen: [],
        });
        return "";
      }
      case "xan":
        return this.practiceAnswer(ctx, tg, arg);
      case "xnx": {
        const s = await this.d.kv.get<PracticeSession>(`practice:${tg}`);
        if (!s) return t("practice.stale");
        if (!(await this.d.kv.once(`practice-next:${tg}:${s.seq}`, SESSION_TTL))) return "";
        await this.practiceNext(ctx, tg, s);
        return "";
      }
      case "xst": {
        const s = await this.d.kv.get<PracticeSession>(`practice:${tg}`);
        await this.d.kv.del(`practice:${tg}`);
        await ctx.reply(t("practice.done", { answered: s?.answered ?? 0, correct: s?.correct ?? 0 }));
        return "";
      }
      case "xda":
        return this.dailyStart(ctx, tg, arg);
      case "xdn":
        return this.dailyAnswer(ctx, tg, arg, receivedAt);
      case "xvn":
        return this.survivalAnswer(ctx, tg, arg);
      case "xrp":
        await this.reportMenu(ctx, arg);
        return "";
      case "xrr":
        return this.report(tg, arg);
      default:
        return t("toast.badButton");
    }
  }
}
