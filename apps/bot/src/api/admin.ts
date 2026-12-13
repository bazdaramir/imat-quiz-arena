import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { SUBMISSION_STATUSES, type SubmissionAction, type SubmissionStatus } from "@imat/core";
import { normalizeForDuplicates, toPlainText } from "@imat/content";
import type { QuestionCardInput } from "@imat/render";
import { permissionsOf, STAFF_ROLES, type Permission, type StaffRole } from "@imat/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { EMPTY_PAYLOAD, type ContributionService } from "../contrib/service.ts";
import { announcementHtml } from "../progress/maintenance.ts";
import type { Logger } from "../logger.ts";
import type { Repo, SubmissionRow } from "../repo/types.ts";

export interface AdminApiDeps {
  repo: Repo;
  contrib: ContributionService;
  log: Logger;
  renderPreview: (input: QuestionCardInput) => Promise<Buffer>;
  /** Public origin of the dashboard, e.g. https://quiz.example.com (used for Origin checks and links). */
  publicOrigin: string;
  /** Set the Secure flag on the session cookie (true behind HTTPS). */
  cookieSecure: boolean;
  /** Directory with the built dashboard (apps/admin/dist). Optional. */
  staticDir?: string;
  sessionIdleMs?: number;
  now?: () => number;
}

export const SESSION_COOKIE = "imat_admin";
const LOGIN_TOKEN_TTL_MS = 5 * 60_000;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const token = () => randomBytes(32).toString("base64url");

interface Auth {
  tg: string;
  roles: StaffRole[];
  permissions: Set<Permission>;
  csrf: string;
  sessionHash: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: Auth;
  }
}

/** Creates a single-use dashboard login link (sent to staff by the bot's /admin command). */
export function loginLinkFactory(repo: Repo, publicOrigin: string, now: () => number = Date.now) {
  return async (tgUserId: string): Promise<string> => {
    const raw = token();
    await repo.createLoginToken(tgUserId, sha256(raw), now() + LOGIN_TOKEN_TTL_MS);
    // The token travels in the URL fragment, so it never reaches server or proxy logs.
    return `${publicOrigin.replace(/\/$/, "")}/admin/#login=${raw}`;
  };
}

function problem(reply: FastifyReply, status: number, title: string, extra: Record<string, unknown> = {}) {
  return reply
    .code(status)
    .type("application/problem+json")
    .send({ type: "about:blank", title, status, requestId: reply.request.id, ...extra });
}

function readCookie(req: FastifyRequest, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return null;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const payloadSchema = z.object({
  topicId: z.string().regex(/^\d+$/).nullable(),
  difficulty: z.number().int().min(1).max(5).nullable(),
  text: z.string().max(4000),
  options: z.array(z.string().max(300)).max(7),
  correctIndex: z.number().int().min(0).max(6).nullable(),
  explanation: z.string().max(4000).nullable(),
  sourceRef: z.string().max(500).nullable(),
  imageAssetId: z.string().regex(/^\d+$/).nullable(),
  imageRef: z.string().max(20).nullable(),
});

const actionSchema = z.object({
  action: z.enum([
    "claim",
    "unclaim",
    "staff_edit",
    "request_revision",
    "approve",
    "reject",
    "note",
    "archive",
  ]),
  message: z.string().trim().max(1000).optional(),
  note: z.string().trim().max(2000).optional(),
  payload: payloadSchema.optional(),
  revision: z.number().int().min(0).optional(),
});

const ACTION_ERRORS: Record<string, [number, string]> = {
  not_allowed: [403, "You don't have permission for this action."],
  own_submission: [403, "You can't review your own submission."],
  not_assignee: [409, "Another moderator is reviewing this submission."],
  wrong_status: [409, "This action isn't possible in the submission's current status."],
  conflict: [409, "The submission was changed by someone else. Reload and try again."],
  message_required: [400, "A message for the contributor is required."],
  invalid: [422, "The question is incomplete or invalid."],
  not_found: [404, "Submission not found."],
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

const SECURITY_HEADERS = {
  "content-security-policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

export function registerAdminApi(app: FastifyInstance, d: AdminApiDeps): void {
  const now = d.now ?? Date.now;
  const idle = d.sessionIdleMs ?? 12 * 3600_000;
  const rate = new Map<string, { n: number; since: number }>();
  const origin = new URL(d.publicOrigin).origin;

  const cookie = (value: string, maxAgeSec: number) =>
    `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${d.cookieSecure ? "; Secure" : ""}`;

  /** Session + roles + CSRF + origin + rate limit for every /api/v1 route except the login exchange. */
  async function authenticate(req: FastifyRequest, reply: FastifyReply): Promise<Auth | null> {
    const raw = readCookie(req, SESSION_COOKIE);
    if (!raw) {
      problem(reply, 401, "Not logged in.");
      return null;
    }
    const sessionHash = sha256(raw);
    const s = await d.repo.getSession(sessionHash);
    if (!s || s.expiresAt <= now()) {
      if (s) await d.repo.deleteSession(sessionHash);
      problem(reply, 401, "Session expired. Log in again with /admin in the bot.");
      return null;
    }
    const roles = await d.repo.getStaffRoles(s.tg);
    if (!roles.length) {
      await d.repo.deleteSession(sessionHash);
      problem(reply, 401, "Your staff access was removed.");
      return null;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      const reqOrigin = req.headers.origin;
      if (reqOrigin && reqOrigin !== origin) {
        problem(reply, 403, "Cross-origin request refused.");
        return null;
      }
      const csrf = String(req.headers["x-csrf-token"] ?? "");
      if (!csrf || !safeEqual(csrf, s.csrf)) {
        problem(reply, 403, "Missing or invalid CSRF token.");
        return null;
      }
    }
    const r = rate.get(sessionHash);
    if (r && now() - r.since < 60_000) {
      if (++r.n > 300) {
        problem(reply, 429, "Too many requests.");
        return null;
      }
    } else rate.set(sessionHash, { n: 1, since: now() });
    if (rate.size > 10_000) rate.clear();
    if (now() - s.lastSeenAt > 60_000) await d.repo.touchSession(sessionHash, now() + idle);
    return { tg: s.tg, roles, permissions: permissionsOf(roles), csrf: s.csrf, sessionHash };
  }

  const guard = (perm: Permission | null) => async (req: FastifyRequest, reply: FastifyReply) => {
    const auth = await authenticate(req, reply);
    if (!auth) return reply;
    if (perm && !auth.permissions.has(perm))
      return problem(reply, 403, "You don't have permission for this.");
    req.auth = auth;
  };

  app.addHook("onSend", async (req, reply) => {
    if (req.url.startsWith("/api/") || req.url.startsWith("/admin")) {
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
      if (req.url.startsWith("/api/")) reply.header("cache-control", "no-store");
    }
  });

  // ── auth ──
  app.post("/api/v1/auth/exchange", async (req, reply) => {
    const body = z.object({ token: z.string().min(20).max(100) }).safeParse(req.body);
    if (!body.success) return problem(reply, 400, "Invalid login link.");
    const reqOrigin = req.headers.origin;
    if (reqOrigin && reqOrigin !== origin) return problem(reply, 403, "Cross-origin request refused.");
    const tg = await d.repo.consumeLoginToken(sha256(body.data.token), now());
    if (!tg)
      return problem(
        reply,
        401,
        "This login link is invalid, expired or already used. Send /admin to the bot for a new one.",
      );
    const roles = await d.repo.getStaffRoles(tg);
    if (!roles.length) return problem(reply, 403, "You are not a staff member.");
    const raw = token();
    const csrf = token();
    await d.repo.createSession({
      idHash: sha256(raw),
      tg,
      csrf,
      expiresAt: now() + idle,
      userAgent: String(req.headers["user-agent"] ?? "").slice(0, 200) || null,
    });
    await d.repo.appendAudit({ actorTg: tg, action: "auth.login", entityType: "user", entityId: tg });
    reply.header("set-cookie", cookie(raw, Math.floor(idle / 1000)));
    return { csrf, roles, permissions: [...permissionsOf(roles)] };
  });

  app.post("/api/v1/auth/logout", { preHandler: guard(null) }, async (req, reply) => {
    await d.repo.deleteSession(req.auth!.sessionHash);
    reply.header("set-cookie", cookie("", 0));
    return { ok: true };
  });

  app.get("/api/v1/me", { preHandler: guard(null) }, async (req) => {
    const a = req.auth!;
    const s = await d.repo.getUserSummary(a.tg);
    return { tg: a.tg, name: s?.name ?? "", roles: a.roles, permissions: [...a.permissions], csrf: a.csrf };
  });

  app.get("/api/v1/topics", { preHandler: guard("submission.read") }, async () => {
    return (await d.repo.listTopics()).map((t) => ({ id: t.id, name: t.name, path: t.path, label: t.label }));
  });

  // ── submissions ──
  const summary = (s: SubmissionRow, labels: Map<string, string>) => ({
    id: s.id,
    publicId: s.publicId,
    status: s.status,
    author: { name: s.authorName, username: s.authorUsername },
    topic: s.payload.topicId ? (labels.get(s.payload.topicId) ?? null) : null,
    snippet: toPlainText(s.payload.text).replace(/\s+/g, " ").slice(0, 140),
    hasImage: !!s.payload.imageAssetId,
    assignee: s.assigneeTg,
    duplicates: s.duplicateOf.length,
    submittedAt: s.submittedAt,
    updatedAt: s.updatedAt,
    revision: s.revision,
  });

  app.get("/api/v1/submissions", { preHandler: guard("submission.read") }, async (req, reply) => {
    const q = z
      .object({
        status: z.string().optional(),
        mine: z.enum(["1", "0"]).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        before: z.string().regex(/^\d+$/).optional(),
      })
      .safeParse(req.query);
    if (!q.success) return problem(reply, 400, "Invalid query.");
    const statuses = (q.data.status ?? "PENDING_REVIEW,UNDER_REVIEW")
      .split(",")
      .filter((x): x is SubmissionStatus => (SUBMISSION_STATUSES as readonly string[]).includes(x));
    const rows = await d.repo.listSubmissions({
      statuses: statuses.filter((s) => s !== "DRAFT"), // drafts are private to their author
      assigneeTg: q.data.mine === "1" ? req.auth!.tg : undefined,
      limit: q.data.limit ?? 50,
      beforeId: q.data.before,
    });
    const labels = new Map((await d.repo.listTopics()).map((t) => [t.id, t.label]));
    return { items: rows.filter((r) => r.status !== "DRAFT").map((r) => summary(r, labels)) };
  });

  const load = async (req: FastifyRequest, reply: FastifyReply) => {
    const id = (req.params as { id: string }).id;
    const s = /^(\d+|S-[0-9A-Z]{4,8})$/.test(id) ? await d.repo.getSubmission(id) : null;
    if (!s || s.status === "DRAFT") {
      problem(reply, 404, "Submission not found.");
      return null;
    }
    return s;
  };

  app.get("/api/v1/submissions/:id", { preHandler: guard("submission.read") }, async (req, reply) => {
    const s = await load(req, reply);
    if (!s) return reply;
    const labels = new Map((await d.repo.listTopics()).map((t) => [t.id, t.label]));
    const [events, contributor, similar] = await Promise.all([
      d.repo.listSubmissionEvents(s.id),
      d.repo.contributorStats(s.authorTg),
      d.contrib.findDuplicates(s.payload),
    ]);
    return {
      ...summary(s, labels),
      payload: s.payload,
      issues: d.contrib.validatePayload(s.payload),
      authorTg: s.authorTg,
      publishedQuestion: s.publishedQuestionPublicId,
      events,
      contributor,
      // The question published from this submission is not a duplicate of itself.
      similar: similar.filter((q) => q !== s.publishedQuestionPublicId),
      canReview: s.authorTg !== req.auth!.tg && req.auth!.permissions.has("submission.review"),
      canDecide: s.authorTg !== req.auth!.tg && req.auth!.permissions.has("submission.decide"),
    };
  });

  app.get(
    "/api/v1/submissions/:id/card.png",
    { preHandler: guard("submission.read") },
    async (req, reply) => {
      const s = await load(req, reply);
      if (!s) return reply;
      const variant = (req.query as { variant?: string }).variant === "reveal" ? "reveal" : "question";
      const labels = new Map((await d.repo.listTopics()).map((t) => [t.id, t.name]));
      const p = s.payload;
      try {
        const png = await d.renderPreview({
          number: 1,
          total: 1,
          topic: (p.topicId && labels.get(p.topicId)) || "—",
          text: d.contrib.bodyOf(p),
          options: p.options,
          assets: await d.contrib.previewAssets(p),
          author: s.authorUsername,
          reveal:
            variant === "reveal" ? { correctIndex: p.correctIndex ?? -1, explanation: p.explanation } : null,
        });
        return reply.type("image/png").header("cache-control", "private, max-age=30").send(png);
      } catch (err) {
        d.log.warn({ err, submission: s.publicId }, "admin preview render failed");
        return problem(reply, 422, "The card could not be rendered.");
      }
    },
  );

  app.post(
    "/api/v1/submissions/:id/actions",
    { preHandler: guard("submission.read") },
    async (req, reply) => {
      const s = await load(req, reply);
      if (!s) return reply;
      const body = actionSchema.safeParse(req.body);
      if (!body.success)
        return problem(reply, 400, "Invalid request.", { issues: body.error.issues.map((i) => i.message) });
      const { action, message, note, payload, revision } = body.data;
      const res = await d.contrib.act(s.id, action as SubmissionAction, req.auth!.tg, {
        message: message ?? null,
        note: note ?? null,
        payload: payload ? { ...s.payload, ...payload } : undefined,
        revision,
      });
      if (!res.ok) {
        const [status, title] = ACTION_ERRORS[res.error] ?? [400, "Action failed."];
        return problem(reply, status, title, res.issues ? { issues: res.issues } : {});
      }
      await d.repo.appendAudit({
        actorTg: req.auth!.tg,
        action: `submission.${action}`,
        entityType: "submission",
        entityId: s.publicId,
        after: { status: res.submission.status, published: res.publishedQuestionId ?? null },
      });
      return {
        ok: true,
        status: res.submission.status,
        revision: res.submission.revision,
        publishedQuestion: res.publishedQuestionId ?? null,
      };
    },
  );

  // ── question bank ──
  const questionBody = z.object({
    payload: payloadSchema,
    status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
    title: z.string().trim().max(200).nullable(),
    tags: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
      )
      .max(20),
  });
  const oneQuestion = async (id: string) =>
    /^Q-[0-9A-Z]{4,8}$/.test(id)
      ? ((await d.repo.exportQuestions({ publicId: id, limit: 1 }))[0] ?? null)
      : null;

  app.get("/api/v1/questions", { preHandler: guard("question.read") }, async (req, reply) => {
    const q = z
      .object({
        q: z.string().max(100).optional(),
        status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
      })
      .safeParse(req.query);
    if (!q.success) return problem(reply, 400, "Invalid query.");
    const rows = await d.repo.exportQuestions({
      search: q.data.q || undefined,
      status: q.data.status ?? null,
      limit: 100,
      newestFirst: true,
    });
    return {
      items: rows.map((r) => ({
        publicId: r.publicId,
        topicPath: r.topicPath,
        status: r.status,
        difficulty: r.difficulty,
        tags: r.tags,
        snippet: toPlainText(r.text).replace(/\s+/g, " ").slice(0, 140),
      })),
    };
  });

  app.get("/api/v1/questions/:id", { preHandler: guard("question.read") }, async (req, reply) => {
    const r = await oneQuestion((req.params as { id: string }).id);
    if (!r) return problem(reply, 404, "Question not found.");
    const topic = (await d.repo.listTopics()).find((x) => x.path === r.topicPath);
    return { ...r, topicId: topic?.id ?? null };
  });

  app.get("/api/v1/questions/:id/card.png", { preHandler: guard("question.read") }, async (req, reply) => {
    const r = await oneQuestion((req.params as { id: string }).id);
    if (!r) return problem(reply, 404, "Question not found.");
    const topic = (await d.repo.listTopics()).find((x) => x.path === r.topicPath);
    const refs = [...r.text.matchAll(/\(asset:([A-Za-z0-9-]+)\)/g)].map((m) => m[1]!);
    const assets: QuestionCardInput["assets"] = {};
    for (const [ref, a] of await d.repo.getAssetsByRef(refs)) {
      Object.assign(
        assets,
        await d.contrib.previewAssets({ ...EMPTY_PAYLOAD, imageAssetId: a.id, imageRef: ref }),
      );
    }
    const reveal = (req.query as { variant?: string }).variant === "reveal";
    try {
      const png = await d.renderPreview({
        number: 1,
        total: 1,
        topic: topic?.name ?? "—",
        text: r.text,
        options: r.options,
        assets,
        reveal: reveal ? { correctIndex: r.correctIndex, explanation: r.explanation } : null,
      });
      return reply.type("image/png").header("cache-control", "private, max-age=30").send(png);
    } catch (err) {
      d.log.warn({ err }, "question preview failed");
      return problem(reply, 422, "The card could not be rendered.");
    }
  });

  app.put("/api/v1/questions/:id", { preHandler: guard("question.write") }, async (req, reply) => {
    const r = await oneQuestion((req.params as { id: string }).id);
    if (!r) return problem(reply, 404, "Question not found.");
    const body = questionBody.safeParse(req.body);
    if (!body.success)
      return problem(reply, 400, "Invalid request.", { issues: body.error.issues.map((i) => i.message) });
    const { payload, status, title, tags } = body.data;
    // Anything that changes what players see needs publish rights.
    if ((status !== r.status || r.status === "PUBLISHED") && !req.auth!.permissions.has("question.publish")) {
      return problem(reply, 403, "You don't have permission to change published questions.");
    }
    const issues = d.contrib.validatePayload({ ...payload, imageAssetId: null, imageRef: null });
    if (issues.length) return problem(reply, 422, "The question is incomplete or invalid.", { issues });
    const refs = [...payload.text.matchAll(/\(asset:([A-Za-z0-9-]+)\)/g)].map((m) => m[1]!);
    const known = await d.repo.getAssetsByRef(refs);
    if (refs.some((x) => !known.has(x)))
      return problem(reply, 422, "The text refers to an image that doesn't exist.");
    const [saved] = await d.repo.saveQuestions(
      [
        {
          publicId: r.publicId,
          topicId: payload.topicId!,
          title,
          text: payload.text,
          options: payload.options,
          correctIndex: payload.correctIndex!,
          explanation: payload.explanation,
          difficulty: payload.difficulty,
          tags,
          sourceRef: payload.sourceRef,
          status,
          source: "ADMIN",
          lang: "en",
          assetIds: [...known.values()].map((a) => a.id),
          textNormalized: normalizeForDuplicates(payload.text),
          contentHash: createHash("md5")
            .update(
              JSON.stringify([
                payload.text,
                payload.options,
                payload.correctIndex,
                payload.explanation ?? "",
              ]),
            )
            .digest("hex"),
          changeNote: "dashboard edit",
        },
      ],
      req.auth!.tg,
    );
    return { ok: true, unchanged: saved!.unchanged };
  });

  // ── overview, users, reports, announcements, audit ──
  app.get("/api/v1/overview", { preHandler: guard("stats.read") }, async () =>
    d.repo.overview(now() - 7 * 24 * 3600_000),
  );

  app.get("/api/v1/users", { preHandler: guard("user.read") }, async (req) => {
    const q = String((req.query as { q?: string }).q ?? "").slice(0, 60);
    return { items: await d.repo.searchUsers(q, 50) };
  });

  const userPatch = z.object({
    banned: z.boolean().optional(),
    restricted: z.boolean().optional(),
    clearFlags: z.boolean().optional(),
    roles: z.array(z.enum(STAFF_ROLES)).optional(),
  });
  app.post("/api/v1/users/:id", { preHandler: guard("user.moderate") }, async (req, reply) => {
    const tg = (req.params as { id: string }).id;
    const body = userPatch.safeParse(req.body);
    if (!/^\d{1,20}$/.test(tg) || !body.success) return problem(reply, 400, "Invalid request.");
    const { banned, restricted, clearFlags, roles } = body.data;
    const target = await d.repo.getStaffRoles(tg);
    if (target.length && !req.auth!.permissions.has("role.manage")) {
      return problem(reply, 403, "Only a super admin can change staff members.");
    }
    if (roles) {
      if (!req.auth!.permissions.has("role.manage"))
        return problem(reply, 403, "Only a super admin can change roles.");
      // Never lock yourself out.
      if (tg === req.auth!.tg && !roles.includes("SUPER_ADMIN"))
        return problem(reply, 409, "You can't remove your own super admin role.");
      await d.repo.setStaffRoles(tg, roles, req.auth!.tg);
      await d.repo.deleteUserSessions(tg);
    }
    if (banned !== undefined || restricted !== undefined) {
      if (tg === req.auth!.tg) return problem(reply, 409, "You can't restrict yourself.");
      await d.repo.setUserRestrictions(tg, { banned, restricted });
    }
    if (clearFlags) await d.repo.clearFlags(tg);
    await d.repo.appendAudit({
      actorTg: req.auth!.tg,
      action: "user.update",
      entityType: "user",
      entityId: tg,
      after: body.data,
    });
    return { ok: true };
  });

  app.get("/api/v1/reports", { preHandler: guard("submission.review") }, async () => ({
    items: await d.repo.listReports(),
  }));

  app.post("/api/v1/reports/:id", { preHandler: guard("question.publish") }, async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const body = z.object({ action: z.enum(["dismiss", "suspend", "restore"]) }).safeParse(req.body);
    if (!(await oneQuestion(id)) || !body.success) return problem(reply, 400, "Invalid request.");
    const { action } = body.data;
    if (action === "suspend") await d.repo.setQuestionStatus(id, "DRAFT");
    if (action === "restore") await d.repo.setQuestionStatus(id, "PUBLISHED");
    await d.repo.resolveReports(id, action === "suspend" ? "RESOLVED" : "DISMISSED");
    await d.repo.appendAudit({
      actorTg: req.auth!.tg,
      action: `report.${action}`,
      entityType: "question",
      entityId: id,
    });
    return { ok: true };
  });

  app.post("/api/v1/announcements", { preHandler: guard("settings.manage") }, async (req, reply) => {
    const body = z.object({ text: z.string().trim().min(3).max(800) }).safeParse(req.body);
    if (!body.success) return problem(reply, 400, "Write 3 to 800 characters.");
    const groups = await d.repo.activeGroups();
    for (const g of groups)
      await d.repo.enqueueChatNotification(g.chatId, "announcement", {
        html: announcementHtml(body.data.text),
      });
    await d.repo.appendAudit({
      actorTg: req.auth!.tg,
      action: "announcement.send",
      entityType: "announcement",
      entityId: String(now()),
      after: { groups: groups.length },
    });
    return { ok: true, groups: groups.length };
  });

  app.get("/api/v1/audit", { preHandler: guard("audit.read") }, async () => ({
    items: await d.repo.listAudit(100),
  }));

  // ── dashboard static files ──
  if (d.staticDir) {
    const root = normalize(d.staticDir).replace(/[\\/]+$/, "");
    const serve = async (req: FastifyRequest, reply: FastifyReply) => {
      const rel = decodeURIComponent((req.params as { "*"?: string })["*"] ?? "").replace(/^\/+/, "");
      let file = normalize(join(root, rel || "index.html"));
      if (!file.startsWith(root + sep) && file !== root) return problem(reply, 404, "Not found.");
      let data: Buffer;
      try {
        data = await readFile(file);
      } catch {
        file = join(root, "index.html"); // SPA fallback
        data = await readFile(file).catch(() =>
          Buffer.from("Dashboard not built. Run: pnpm --filter @imat/admin build"),
        );
      }
      const ext = extname(file);
      return reply
        .type(MIME[ext] ?? "application/octet-stream")
        .header("cache-control", ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable")
        .send(data);
    };
    app.get("/admin", (_req, reply) => reply.redirect("/admin/"));
    app.get("/admin/*", serve);
  }
}
