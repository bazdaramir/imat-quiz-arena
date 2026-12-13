import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { loginLinkFactory, SESSION_COOKIE } from "../src/api/admin.ts";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { ContributionService, EMPTY_PAYLOAD } from "../src/contrib/service.ts";
import { createServer } from "../src/http/server.ts";
import { silentLogger } from "../src/logger.ts";
import { Metrics } from "../src/metrics.ts";
import type { MemoryRepo } from "../src/repo/memory.ts";
import { makeWorld } from "./setup.ts";

const ORIGIN = "https://quiz.example.com";
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");

async function setup() {
  const w = makeWorld();
  const repo: MemoryRepo = w.repo;
  for (const [n, roles] of [
    ["10", ["MODERATOR"]],
    ["11", ["MODERATOR"]],
    ["12", ["EDITOR"]],
    ["13", ["ADMIN"]],
  ] as const) {
    await repo.upsertUser({ tgUserId: n, firstName: `Staff${n}` });
    repo.staff.set(n, [...roles]);
  }
  await repo.upsertUser({ tgUserId: "20", firstName: "Alice", username: "alice" });
  await repo.upsertUser({ tgUserId: "21", firstName: "Nobody" });
  const contrib = new ContributionService({ repo, store: new MemoryAssetStore(), log: silentLogger });
  // Trailing separator on purpose: the production path (fileURLToPath of a dir URL) ends with one.
  const staticDir = mkdtempSync(join(tmpdir(), "imat-admin-")) + sep;
  writeFileSync(join(staticDir, "index.html"), "<!doctype html><title>Dashboard</title>");
  writeFileSync(join(staticDir, "app.js"), "console.log(1)");
  const app = createServer({
    bot: w.bot,
    metrics: new Metrics(),
    health: async () => ({ ok: true }),
    gauges: () => ({}),
    admin: {
      repo,
      contrib,
      log: silentLogger,
      renderPreview: async () => PNG,
      publicOrigin: ORIGIN,
      cookieSecure: true,
      staticDir,
    },
  });
  const link = loginLinkFactory(repo, ORIGIN);

  async function login(tg: string) {
    const url = await link(tg);
    const tokenValue = url.split("#login=")[1]!;
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/exchange",
      payload: { token: tokenValue },
      headers: { origin: ORIGIN },
    });
    const cookie = String(res.headers["set-cookie"] ?? "").split(";")[0]!;
    return {
      res,
      cookie,
      csrf: res.statusCode === 200 ? (res.json() as { csrf: string }).csrf : "",
      token: tokenValue,
    };
  }

  async function newSubmission(author = "20", text = "Which organelle produces most of the cell's ATP?") {
    const topic = repo.topics.find((t) => t.path === "biology.cell")!;
    const sub = await repo.createSubmission(author, {
      ...EMPTY_PAYLOAD,
      topicId: topic.id,
      difficulty: 2,
      text,
      options: ["Mitochondrion", "Ribosome", "Nucleus"],
      correctIndex: 0,
      explanation: "Oxidative phosphorylation.",
    });
    const r = await contrib.act(sub.id, "submit", author);
    expect(r.ok).toBe(true);
    return sub;
  }

  return { w, repo, app, contrib, login, newSubmission };
}

describe("admin API (Stage 3)", () => {
  it("exchanges a one-time login link for a secure session cookie", async () => {
    const { app, login, repo } = await setup();
    const { res, cookie, csrf, token } = await login("10");
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["set-cookie"])).toMatch(
      new RegExp(`^${SESSION_COOKIE}=[\\w-]+; Path=/; HttpOnly; SameSite=Strict; Max-Age=\\d+; Secure$`),
    );
    expect(csrf.length).toBeGreaterThan(20);
    expect(res.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(res.headers["cache-control"]).toBe("no-store");
    // Single use
    const again = await app.inject({
      method: "POST",
      url: "/api/v1/auth/exchange",
      payload: { token },
      headers: { origin: ORIGIN },
    });
    expect(again.statusCode).toBe(401);
    // Non-staff
    expect((await login("21")).res.statusCode).toBe(403);
    // Cross-origin exchange
    const url = await loginLinkFactory(repo, ORIGIN)("10");
    const x = await app.inject({
      method: "POST",
      url: "/api/v1/auth/exchange",
      payload: { token: url.split("#login=")[1] },
      headers: { origin: "https://evil.example" },
    });
    expect(x.statusCode).toBe(403);
    // Expired tokens
    const expired = loginLinkFactory(repo, ORIGIN, () => Date.now() - 10 * 60_000);
    const old = await expired("10");
    const e = await app.inject({
      method: "POST",
      url: "/api/v1/auth/exchange",
      payload: { token: old.split("#login=")[1] },
    });
    expect(e.statusCode).toBe(401);

    const me = await app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ tg: "10", roles: ["MODERATOR"] });
    expect((me.json() as { permissions: string[] }).permissions).toContain("submission.decide");
    expect(repo.audit.some((a) => a.action === "auth.login" && a.entityId === "10")).toBe(true);

    expect((await app.inject({ method: "GET", url: "/api/v1/me" })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/v1/me",
          headers: { cookie: `${SESSION_COOKIE}=forged` },
        })
      ).statusCode,
    ).toBe(401);

    // Logout needs CSRF and kills the session.
    expect(
      (await app.inject({ method: "POST", url: "/api/v1/auth/logout", headers: { cookie } })).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          headers: { cookie, "x-csrf-token": csrf },
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie } })).statusCode).toBe(
      401,
    );
  });

  it("moderation through the API: list, detail, card, claim, edit with conflict detection, approve", async () => {
    const { app, login, newSubmission, repo } = await setup();
    const sub = await newSubmission();
    const draft = await repo.createSubmission("20", { ...EMPTY_PAYLOAD });
    const { cookie, csrf } = await login("10");
    const h = { cookie, "x-csrf-token": csrf, origin: ORIGIN };

    const list = await app.inject({ method: "GET", url: "/api/v1/submissions", headers: { cookie } });
    expect(list.statusCode).toBe(200);
    const items = (
      list.json() as { items: { publicId: string; topic: string; author: { username: string } }[] }
    ).items;
    expect(items.map((i) => i.publicId)).toEqual([sub.publicId]);
    expect(items[0]).toMatchObject({ topic: "Biology › Cell Biology", author: { username: "alice" } });
    // Drafts are private
    expect(
      (await app.inject({ method: "GET", url: `/api/v1/submissions/${draft.id}`, headers: { cookie } }))
        .statusCode,
    ).toBe(404);

    const detail = (
      await app.inject({ method: "GET", url: `/api/v1/submissions/${sub.publicId}`, headers: { cookie } })
    ).json() as Record<string, unknown>;
    expect(detail).toMatchObject({
      status: "PENDING_REVIEW",
      canReview: true,
      canDecide: true,
      issues: [],
      contributor: { pending: 1 },
    });
    expect((detail.events as { action: string }[]).map((e) => e.action)).toEqual(["submit"]);

    const card = await app.inject({
      method: "GET",
      url: `/api/v1/submissions/${sub.id}/card.png?variant=reveal`,
      headers: { cookie },
    });
    expect(card.statusCode).toBe(200);
    expect(card.headers["content-type"]).toBe("image/png");

    const act = (body: object, headers: Record<string, string> = h) =>
      app.inject({ method: "POST", url: `/api/v1/submissions/${sub.id}/actions`, payload: body, headers });
    expect((await act({ action: "claim" }, { cookie })).statusCode).toBe(403); // no CSRF
    expect((await act({ action: "claim" }, { ...h, origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await act({ action: "hack" })).statusCode).toBe(400);
    const claimed = await act({ action: "claim" });
    expect(claimed.json()).toMatchObject({ ok: true, status: "UNDER_REVIEW" });

    // A second moderator can't take it over or approve it.
    const other = await login("11");
    const oh = { cookie: other.cookie, "x-csrf-token": other.csrf };
    const stolen = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub.id}/actions`,
      payload: { action: "approve" },
      headers: oh,
    });
    expect(stolen.statusCode).toBe(409);

    // Staff edit with optimistic revision check.
    const rev = (claimed.json() as { revision: number }).revision;
    const payload = { ...sub.payload, text: "Which organelle produces most of the ATP in eukaryotic cells?" };
    const edited = await act({ action: "staff_edit", payload, revision: rev, note: "clarified" });
    expect(edited.statusCode).toBe(200);
    const stale = await act({ action: "staff_edit", payload, revision: rev });
    expect(stale.statusCode).toBe(409);
    const invalid = await act({ action: "staff_edit", payload: { ...payload, options: ["only one"] } });
    expect(invalid.statusCode).toBe(422);
    expect((invalid.json() as { issues: { field: string }[] }).issues.map((i) => i.field)).toContain(
      "options",
    );

    expect((await act({ action: "request_revision" })).statusCode).toBe(400); // message required
    const approved = await act({ action: "approve", note: "great" });
    expect(approved.json()).toMatchObject({ ok: true, status: "APPROVED" });
    const q = repo.questions.at(-1)!;
    expect(q.text).toContain("eukaryotic");
    expect(q.authorTg).toBe("20");
    expect(repo.audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["submission.claim", "submission.staff_edit", "submission.approve"]),
    );
    expect(repo.notifications.map((n) => n.kind)).toEqual(["submission_received", "submission_approved"]);
  });

  it("enforces roles on the backend and refuses self-approval", async () => {
    const { app, login, newSubmission, repo } = await setup();
    const editor = await login("12");
    const sub = await newSubmission();
    const r = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${sub.id}/actions`,
      payload: { action: "claim" },
      headers: { cookie: editor.cookie, "x-csrf-token": editor.csrf },
    });
    expect(r.statusCode).toBe(403);
    // Editors can read the queue but not decide.
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/submissions", headers: { cookie: editor.cookie } }))
        .statusCode,
    ).toBe(200);

    // Moderator 10 submitted a question; neither they nor an admin can be bypassed for own submission.
    repo.termsAccepted.add("10");
    const own = await newSubmission("10", "What is the SI unit of electric charge?");
    const mod = await login("10");
    const self = await app.inject({
      method: "POST",
      url: `/api/v1/submissions/${own.id}/actions`,
      payload: { action: "claim" },
      headers: { cookie: mod.cookie, "x-csrf-token": mod.csrf },
    });
    expect(self.statusCode).toBe(403);
    expect((self.json() as { title: string }).title).toContain("your own");
    const detail = (
      await app.inject({
        method: "GET",
        url: `/api/v1/submissions/${own.id}`,
        headers: { cookie: mod.cookie },
      })
    ).json() as { canReview: boolean };
    expect(detail.canReview).toBe(false);

    // Removing staff roles ends the session on the next request.
    await repo.setStaffRoles("10", [], null);
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/me", headers: { cookie: mod.cookie } })).statusCode,
    ).toBe(401);
  });

  it("serves the dashboard with security headers and blocks path traversal", async () => {
    const { app } = await setup();
    const index = await app.inject({ method: "GET", url: "/admin/" });
    expect(index.statusCode).toBe(200);
    expect(index.body).toContain("Dashboard");
    expect(index.headers["x-frame-options"]).toBe("DENY");
    const js = await app.inject({ method: "GET", url: "/admin/app.js" });
    expect(js.headers["content-type"]).toContain("text/javascript");
    const spa = await app.inject({ method: "GET", url: "/admin/queue/123" });
    expect(spa.body).toContain("Dashboard");
    const trav = await app.inject({ method: "GET", url: "/admin/..%2f..%2fpackage.json" });
    expect(trav.body).not.toContain('"name"');
    expect((await app.inject({ method: "GET", url: "/admin" })).statusCode).toBe(302);
  });
});

describe("admin API: question bank", () => {
  it("searches, previews, edits with a new version and enforces publish rights", async () => {
    const { app, login, repo } = await setup();
    const q = repo.addQuestion({
      topicPath: "physics",
      text: "What is the unit of power?",
      options: ["Watt", "Joule", "Newton"],
    });
    const { cookie, csrf } = await login("10");
    const h = { cookie, "x-csrf-token": csrf };
    const list = await app.inject({
      method: "GET",
      url: "/api/v1/questions?q=unit%20of%20power",
      headers: { cookie },
    });
    expect((list.json() as { items: { publicId: string }[] }).items.map((i) => i.publicId)).toEqual([
      q.publicId,
    ]);
    const detail = (
      await app.inject({ method: "GET", url: `/api/v1/questions/${q.publicId}`, headers: { cookie } })
    ).json() as {
      topicId: string;
    };
    expect(
      (
        await app.inject({
          method: "GET",
          url: `/api/v1/questions/${q.publicId}/card.png`,
          headers: { cookie },
        })
      ).statusCode,
    ).toBe(200);
    const payload = {
      topicId: detail.topicId,
      difficulty: 1,
      text: "What is the SI unit of power?",
      options: ["Watt", "Joule", "Newton"],
      correctIndex: 0,
      explanation: null,
      sourceRef: null,
      imageAssetId: null,
      imageRef: null,
    };
    const body = { payload, status: "PUBLISHED", title: null, tags: [] };
    const editor = await login("12");
    const refused = await app.inject({
      method: "PUT",
      url: `/api/v1/questions/${q.publicId}`,
      payload: body,
      headers: { cookie: editor.cookie, "x-csrf-token": editor.csrf },
    });
    expect(refused.statusCode).toBe(403);
    const invalid = await app.inject({
      method: "PUT",
      url: `/api/v1/questions/${q.publicId}`,
      payload: { ...body, payload: { ...payload, options: ["a"] } },
      headers: h,
    });
    expect(invalid.statusCode).toBe(422);
    const ok = await app.inject({
      method: "PUT",
      url: `/api/v1/questions/${q.publicId}`,
      payload: body,
      headers: h,
    });
    expect(ok.json()).toEqual({ ok: true, unchanged: false });
    expect(q.text).toBe("What is the SI unit of power?");
    expect(q.versions).toHaveLength(2);
    await app.inject({
      method: "PUT",
      url: `/api/v1/questions/${q.publicId}`,
      payload: { ...body, status: "ARCHIVED" },
      headers: h,
    });
    expect(await repo.listCandidates(null)).not.toContainEqual(expect.objectContaining({ questionId: q.id }));
  });
});

describe("administration pages", () => {
  it("serves overview, users, reports, announcements and audit with role checks", async () => {
    const { repo, app, login } = await setup();
    const admin = await login("13");
    const editor = await login("12");
    const call = (who: typeof admin, method: "GET" | "POST", url: string, payload?: object) =>
      app.inject({
        method,
        url: `/api/v1${url}`,
        payload,
        headers: { cookie: who.cookie, "x-csrf-token": who.csrf, origin: ORIGIN },
      });

    expect((await call(admin, "GET", "/overview")).json()).toMatchObject({ questions: 30 });
    expect((await call(editor, "GET", "/users")).statusCode).toBe(403);
    expect((await call(admin, "GET", "/users?q=alice")).json().items).toHaveLength(1);
    expect((await call(admin, "POST", "/users/20", { banned: true })).statusCode).toBe(200);
    expect(repo.users.get("20")!.banned).toBe(true);
    // An admin cannot touch other staff or hand out roles.
    expect((await call(admin, "POST", "/users/10", { banned: true })).statusCode).toBe(403);
    expect((await call(admin, "POST", "/users/20", { roles: ["ADMIN"] })).statusCode).toBe(403);

    const id = repo.questions[0]!.publicId;
    await repo.createReport(id, "20", "Duplicate");
    expect((await call(admin, "GET", "/reports")).json().items[0]).toMatchObject({ publicId: id, count: 1 });
    expect((await call(admin, "POST", `/reports/${id}`, { action: "suspend" })).statusCode).toBe(200);
    expect(repo.questions[0]!.status).toBe("DRAFT");

    await repo.upsertGroup({ tgChatId: "-100", title: "G", type: "supergroup" }, "Europe/Rome");
    expect((await call(admin, "POST", "/announcements", { text: "Hello <all>" })).json()).toMatchObject({
      groups: 1,
    });
    expect((await call(admin, "POST", "/announcements", { text: "x" })).statusCode).toBe(400);
    const actions = (await call(admin, "GET", "/audit"))
      .json()
      .items.map((a: { action: string }) => a.action);
    expect(actions).toContain("announcement.send");
  });
});
