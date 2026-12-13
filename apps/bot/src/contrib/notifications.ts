import { escapeHtml, t, type I18nKey } from "@imat/shared";
import { GrammyError, InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../logger.ts";
import type { Metrics } from "../metrics.ts";
import type { NotificationJob, Repo } from "../repo/types.ts";
import { signCallback } from "../telegram/callback.ts";
import type { OutboundQueue } from "../telegram/outbound-queue.ts";

const MAX_ATTEMPTS = 5;

/**
 * Sends queued Telegram notifications (contributor updates…) through the outbound queue, so they
 * respect per-chat and global rate limits. Failed sends are retried with exponential backoff; users
 * who blocked the bot are not retried.
 */
export class NotificationSender {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly d: {
      repo: Repo;
      api: Api;
      queue: OutboundQueue;
      secret: string;
      log: Logger;
      metrics: Metrics;
      batch?: number;
      intervalMs?: number;
    },
  ) {}

  start(): void {
    this.timer = setInterval(
      () => void this.flush().catch((err) => this.d.log.error({ err }, "notification loop failed")),
      this.d.intervalMs ?? 2000,
    );
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Processes one batch of due notifications. Returns how many were attempted. */
  async flush(now = Date.now()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const jobs = await this.d.repo.claimNotifications(this.d.batch ?? 20, now);
      await Promise.all(jobs.map((j) => this.send(j, now)));
      return jobs.length;
    } finally {
      this.running = false;
    }
  }

  render(job: NotificationJob): { text: string; keyboard?: InlineKeyboard } {
    // Digests and announcements carry ready-made (already escaped) HTML.
    const html = (job.payload as { html?: string }).html;
    if (html) return { text: html };
    const p = job.payload as {
      publicId?: string;
      message?: string | null;
      questionPublicId?: string | null;
      xp?: number | null;
      submissionId?: string;
    };
    const text = t(`notify.${job.kind}` as I18nKey, {
      id: escapeHtml(p.publicId ?? ""),
      message: escapeHtml(p.message ?? "—"),
      question: escapeHtml(p.questionPublicId ?? ""),
      xp: p.xp ?? 0,
    });
    if (job.kind === "submission_needs_revision" && p.submissionId) {
      return {
        text,
        keyboard: new InlineKeyboard().text(
          t("notify.btn.edit"),
          signCallback(this.d.secret, { kind: "w", action: "cnt", arg: p.submissionId }),
        ),
      };
    }
    return { text };
  }

  private async send(job: NotificationJob, now: number): Promise<void> {
    const { text, keyboard } = this.render(job);
    try {
      await this.d.queue.run(job.tg, () =>
        this.d.api.sendMessage(job.tg, text, { parse_mode: "HTML", reply_markup: keyboard }),
      );
      await this.d.repo.completeNotification(job.id, { ok: true });
      this.d.metrics.inc("notifications_sent_total");
    } catch (err) {
      const blocked = err instanceof GrammyError && (err.error_code === 403 || err.error_code === 400);
      const retryAt = blocked || job.attempts >= MAX_ATTEMPTS ? null : now + 2 ** job.attempts * 30_000;
      await this.d.repo.completeNotification(job.id, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        retryAt,
      });
      this.d.metrics.inc("notifications_failed_total");
      this.d.log.warn({ err, notification: job.id, retryAt }, "notification failed");
    }
  }
}
