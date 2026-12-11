import { createHash } from "node:crypto";
import {
  levelForXp,
  OPEN_SUBMISSION_STATUSES,
  submissionTransition,
  type SubmissionAction,
  type SubmissionActor,
  type SubmissionError,
  type SubmissionStatus,
} from "@imat/core";
import { hasRtl, mathOf, normalizeForDuplicates, validateContent, type ContentField } from "@imat/content";
import { reencodeImage, texToSvg } from "@imat/render";
import { DEFAULT_GLOBAL_SETTINGS, permissionsOf, type StaffRole } from "@imat/shared";
import type { AssetStore } from "../assets/store.ts";
import { sniffImage } from "../import/importer.ts";
import type { Logger } from "../logger.ts";
import type { QuestionWrite, Repo, SubmissionPayload, SubmissionRow } from "../repo/types.ts";

export interface ContributionSettings {
  maxOpenPerUser: number;
  maxSubmissionsPerDay: number;
  rejectionCooldown: {
    windowDays: number;
    minRejections: number;
    maxApprovalRate: number;
    cooldownDays: number;
  };
  draftExpiryDays: number;
  duplicateWarnSimilarity: number;
  duplicateBlockSimilarity: number;
  maxImageBytes: number;
  termsVersion: number;
}

export const EMPTY_PAYLOAD: SubmissionPayload = {
  topicId: null,
  difficulty: null,
  text: "",
  options: [],
  correctIndex: null,
  explanation: null,
  sourceRef: null,
  imageAssetId: null,
  imageRef: null,
};

export type StartCheck =
  | { ok: true }
  | { ok: false; reason: "restricted" | "too_many_open" | "daily_limit" | "cooldown"; limit?: number };

export interface FieldIssue {
  field: "topic" | "difficulty" | "text" | "options" | "correct" | "explanation" | "source";
  message: string;
}

export type ActResult =
  | { ok: true; submission: SubmissionRow; publishedQuestionId?: string }
  | { ok: false; error: SubmissionError | "not_found" | "conflict" | "invalid"; issues?: FieldIssue[] };

const DAY = 24 * 3600 * 1000;

/**
 * Community contributions (COMMUNITY-CONTRIBUTIONS.md): limits, validation, duplicate checks and the
 * moderation actions with their effects (publish, XP, notifications, audit trail). Used by the bot
 * wizard and the admin API.
 */
export class ContributionService {
  readonly settings: ContributionSettings;

  constructor(
    private readonly d: {
      repo: Repo;
      store: AssetStore;
      log: Logger;
      settings?: ContributionSettings;
      approvedXp?: number;
      now?: () => number;
    },
  ) {
    this.settings = d.settings ?? DEFAULT_GLOBAL_SETTINGS.contributions;
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  // ───────────── contributor side ─────────────

  async checkCanSubmit(tg: string): Promise<StartCheck> {
    const { repo } = this.d;
    const s = this.settings;
    if (await repo.isRestricted(tg)) return { ok: false, reason: "restricted" };
    const open = await repo.countSubmissions(tg, { statuses: [...OPEN_SUBMISSION_STATUSES] });
    if (open >= s.maxOpenPerUser) return { ok: false, reason: "too_many_open", limit: s.maxOpenPerUser };
    const today = await repo.countSubmissions(tg, { submittedSinceMs: this.now() - DAY });
    if (today >= s.maxSubmissionsPerDay)
      return { ok: false, reason: "daily_limit", limit: s.maxSubmissionsPerDay };
    const c = s.rejectionCooldown;
    const since = this.now() - c.windowDays * DAY;
    const rejected = await repo.countSubmissions(tg, { statuses: ["REJECTED"], decidedSinceMs: since });
    if (rejected >= c.minRejections) {
      const approved = await repo.countSubmissions(tg, { statuses: ["APPROVED"], decidedSinceMs: since });
      if (approved / (approved + rejected) < c.maxApprovalRate) {
        const recent = await repo.countSubmissions(tg, {
          statuses: ["REJECTED"],
          decidedSinceMs: this.now() - c.cooldownDays * DAY,
        });
        if (recent > 0) return { ok: false, reason: "cooldown", limit: c.cooldownDays };
      }
    }
    return { ok: true };
  }

  /** Validates one free-text field with the content rules and TeX compilation. */
  validateField(src: string, field: ContentField): string[] {
    const v = validateContent(src, field);
    const out = v.issues.filter((i) => i.severity === "error").map((i) => i.message);
    for (const m of mathOf(v.doc)) {
      const r = texToSvg(m.tex, m.display, "#000");
      if (r.error)
        out.push(
          `Formula ${m.display ? "$$" : "$"}${m.tex}${m.display ? "$$" : "$"} has an error: ${r.error}`,
        );
    }
    return out;
  }

  /** Full check before submitting/approving. Returns per-field problems (empty = complete and valid). */
  validatePayload(p: SubmissionPayload): FieldIssue[] {
    const out: FieldIssue[] = [];
    if (!p.topicId) out.push({ field: "topic", message: "Choose a subject and topic." });
    if (p.difficulty !== null && (p.difficulty < 1 || p.difficulty > 5))
      out.push({ field: "difficulty", message: "Difficulty must be 1–5." });
    if (p.text.trim().length < 10)
      out.push({ field: "text", message: "The question is too short (at least 10 characters)." });
    else for (const m of this.validateField(p.text, "body")) out.push({ field: "text", message: m });
    if (p.options.length < 3) out.push({ field: "options", message: "Add at least 3 answer options." });
    if (p.options.length > 7) out.push({ field: "options", message: "At most 7 options." });
    if (new Set(p.options.map((o) => o.trim())).size !== p.options.length)
      out.push({ field: "options", message: "Options must all be different." });
    p.options.forEach((o, i) => {
      for (const m of this.validateField(o, "option"))
        out.push({ field: "options", message: `Option ${String.fromCharCode(65 + i)}: ${m}` });
    });
    if (p.correctIndex === null || p.correctIndex < 0 || p.correctIndex >= p.options.length)
      out.push({ field: "correct", message: "Choose the correct answer." });
    if (p.explanation)
      for (const m of this.validateField(p.explanation, "explanation"))
        out.push({ field: "explanation", message: m });
    if (p.sourceRef && p.sourceRef.length > 500)
      out.push({ field: "source", message: "The source is too long (max 500 characters)." });
    return out;
  }

  /** Body text as it will be published (image appended as an asset reference). */
  bodyOf(p: SubmissionPayload): string {
    return p.imageRef && !p.text.includes(`asset:${p.imageRef}`)
      ? `${p.text}\n\n![](asset:${p.imageRef})`
      : p.text;
  }

  async findDuplicates(
    p: SubmissionPayload,
    threshold = this.settings.duplicateWarnSimilarity,
  ): Promise<string[]> {
    return this.d.repo.findDuplicates(normalizeForDuplicates(p.text), threshold, null);
  }

  /** Stores an uploaded image (re-encoded PNG, metadata removed) as a PENDING asset. */
  async storeUpload(
    tg: string,
    bytes: Buffer,
  ): Promise<{ ok: true; assetId: string; ref: string } | { ok: false; error: string }> {
    if (bytes.length > this.settings.maxImageBytes) return { ok: false, error: "too_large" };
    const info = sniffImage(bytes);
    if (!info) return { ok: false, error: "bad_type" };
    if (info.width < 16 || info.height < 16 || info.width > 8000 || info.height > 8000)
      return { ok: false, error: "bad_size" };
    let png: Buffer;
    let width: number;
    let height: number;
    try {
      ({ png, width, height } = reencodeImage(bytes, info.mime, info.width, info.height));
    } catch {
      return { ok: false, error: "bad_type" };
    }
    const sha = createHash("sha256").update(png).digest("hex");
    const key = `${sha}.png`;
    await this.d.store.put(key, png, "image/png");
    const a = await this.d.repo.saveAsset({
      sha256: sha,
      mime: "image/png",
      bytes: png.length,
      width,
      height,
      storageKey: key,
      storage: this.d.store.kind,
      uploadedByTg: tg,
    });
    await this.d.repo.setAssetStatus(a.id, "PENDING");
    return { ok: true, assetId: a.id, ref: a.ref };
  }

  /** Loads the uploaded image for previews, keyed by its asset ref. */
  async previewAssets(
    p: SubmissionPayload,
  ): Promise<Record<string, { dataUri: string; width: number; height: number }>> {
    if (!p.imageAssetId) return {};
    const a = await this.d.repo.getAssetById(p.imageAssetId);
    if (!a) return {};
    const bytes = await this.d.store.get(a.storageKey);
    if (!bytes) return {};
    return {
      [a.ref]: {
        dataUri: `data:${a.mime};base64,${bytes.toString("base64")}`,
        width: a.width,
        height: a.height,
      },
    };
  }

  // ───────────── shared action executor ─────────────

  async actorFor(tg: string): Promise<SubmissionActor & { roles: StaffRole[] }> {
    const roles = await this.d.repo.getStaffRoles(tg);
    return { userId: tg, roles, permissions: permissionsOf(roles) as ReadonlySet<string> };
  }

  /**
   * Applies an action to a submission: checks the state machine, validates when needed, writes the
   * new state with an optimistic status check, records the event and executes effects.
   */
  async act(
    submissionId: string,
    action: SubmissionAction,
    actorTg: string,
    opts: {
      message?: string | null;
      note?: string | null;
      payload?: SubmissionPayload;
      revision?: number;
    } = {},
  ): Promise<ActResult> {
    const { repo } = this.d;
    const sub = await repo.getSubmission(submissionId);
    if (!sub) return { ok: false, error: "not_found" };
    const actor = await this.actorFor(actorTg);
    const tr = submissionTransition(
      { status: sub.status, authorId: sub.authorTg, assigneeId: sub.assigneeTg },
      action,
      actor,
      {
        message: opts.message ?? null,
      },
    );
    if (!tr.ok) return { ok: false, error: tr.error };

    const payload = opts.payload ?? sub.payload;
    if (
      action === "submit" ||
      action === "approve" ||
      ((action === "staff_edit" || action === "author_edit") && opts.payload)
    ) {
      const issues = action === "author_edit" ? [] : this.validatePayload(payload);
      if (issues.length) return { ok: false, error: "invalid", issues };
    }

    const effects = tr.effects;
    const patch: Parameters<Repo["updateSubmission"]>[1] = {};
    if (tr.state.status !== sub.status) patch.status = tr.state.status;
    if (tr.state.assigneeId !== sub.assigneeTg) patch.assigneeTg = tr.state.assigneeId;
    if (opts.payload) patch.payload = { ...opts.payload, step: undefined, returnToPreview: undefined };
    if (action === "submit") {
      patch.submittedAt = this.now();
      patch.duplicateOf = await this.findDuplicates(payload);
    }
    if (action === "approve" || action === "reject") patch.decidedByTg = actorTg;

    let publishedQuestionId: string | undefined;
    if (effects.some((e) => e.type === "PublishQuestion")) {
      const write = this.toQuestionWrite(sub, payload);
      const [res] = await repo.saveQuestions([write], actorTg);
      publishedQuestionId = res!.publicId;
      if (payload.imageAssetId) await repo.setAssetStatus(payload.imageAssetId, "CLEAN");
    }

    const updated = await repo.updateSubmission(sub.id, patch, {
      status: sub.status,
      ...(opts.revision !== undefined ? { revision: opts.revision } : {}),
    });
    if (!updated) return { ok: false, error: "conflict" };

    await repo.addSubmissionEvent({
      submissionId: sub.id,
      actorTg,
      action,
      fromStatus: sub.status,
      toStatus: updated.status,
      publicMessage: opts.message ?? null,
      internalNote: opts.note ?? null,
      diff: opts.payload ? { before: sub.payload, after: opts.payload } : undefined,
    });

    for (const e of effects) {
      if (e.type === "AwardContributionXp") {
        await repo.awardXp(
          sub.authorTg,
          this.d.approvedXp ?? DEFAULT_GLOBAL_SETTINGS.rewards.approvedQuestionXp,
          "CONTRIBUTION_APPROVED",
          { type: "submission", id: sub.id },
          (xp) => levelForXp(xp),
        );
      } else if (e.type === "Notify") {
        await repo.enqueueNotification(sub.authorTg, `submission_${e.kind}`, {
          submissionId: sub.id,
          publicId: sub.publicId,
          message: opts.message ?? null,
          questionPublicId: publishedQuestionId ?? null,
          xp:
            e.kind === "approved"
              ? (this.d.approvedXp ?? DEFAULT_GLOBAL_SETTINGS.rewards.approvedQuestionXp)
              : null,
        });
      }
    }
    if (action === "submit" || action === "withdraw") await repo.setActiveSubmission(sub.authorTg, null);
    this.d.log.info(
      { submission: sub.publicId, action, by: actorTg, to: updated.status },
      "submission action",
    );
    return { ok: true, submission: updated, publishedQuestionId };
  }

  toQuestionWrite(sub: SubmissionRow, p: SubmissionPayload): QuestionWrite {
    const text = this.bodyOf(p);
    const all = [text, ...p.options, p.explanation ?? ""].join(" ");
    return {
      publicId: null,
      topicId: p.topicId!,
      title: null,
      text,
      options: p.options,
      correctIndex: p.correctIndex!,
      explanation: p.explanation,
      difficulty: p.difficulty,
      tags: ["community"],
      sourceRef: p.sourceRef,
      status: "PUBLISHED",
      source: "USER",
      lang: hasRtl(all) ? (/[A-Za-z]{3,}/.test(all) ? "mixed" : "fa") : "en",
      assetIds: p.imageAssetId ? [p.imageAssetId] : [],
      textNormalized: normalizeForDuplicates(text),
      contentHash: createHash("md5")
        .update(JSON.stringify([text, p.options, p.correctIndex, p.explanation ?? ""]))
        .digest("hex"),
      changeNote: `from submission ${sub.publicId}`,
      authorTg: sub.authorTg,
      submissionId: sub.id,
    };
  }

  /** Statuses a contributor can still edit in the bot. */
  static editable(status: SubmissionStatus): boolean {
    return status === "DRAFT" || status === "NEEDS_REVISION";
  }
}
