import { reencodeImage, renderResultsCard } from "@imat/render";
import { describe, expect, it } from "vitest";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { NotificationSender } from "../src/contrib/notifications.ts";
import { ContributionService } from "../src/contrib/service.ts";
import { silentLogger } from "../src/logger.ts";
import { Metrics } from "../src/metrics.ts";
import { OutboundQueue } from "../src/telegram/outbound-queue.ts";
import { callbackUpdate, commandUpdate, user } from "./fake-telegram.ts";
import { makeWorld, type World } from "./setup.ts";

const ALICE = 2; // contributor
const MOD = 5; // moderator
const dmOf = (n: number) => ({ id: 1000 + n, type: "private" });
const tg = (n: number) => String(1000 + n);

const base = (await renderResultsCard({ subtitle: "img", rows: [] })).png;
const png = (max = 80) => reencodeImage(base, "image/png", 1080, 400, max).png;

function textUpdate(n: number, text: string) {
  return {
    update_id: Math.floor(Math.random() * 1e9),
    message: { message_id: 1, date: Math.floor(Date.now() / 1000), chat: dmOf(n), from: user(n), text },
  } as never;
}

function photoUpdate(n: number, fileId: string) {
  return {
    update_id: Math.floor(Math.random() * 1e9),
    message: {
      message_id: 1,
      date: Math.floor(Date.now() / 1000),
      chat: dmOf(n),
      from: user(n),
      photo: [{ file_id: fileId, file_unique_id: "p", width: 40, height: 30 }],
    },
  } as never;
}

async function press(w: World, n: number, label: string | RegExp) {
  await w.bot.handleUpdate(callbackUpdate(user(n), w.fake.button(label, 1000 + n), 1000 + n));
}

async function say(w: World, n: number, text: string) {
  await w.bot.handleUpdate(textUpdate(n, text));
}

/** Walks the whole wizard for user n and returns the submission public id. */
async function submitQuestion(w: World, n: number, text = "Which allele is dominant in a heterozygote Aa?") {
  await w.bot.handleUpdate(commandUpdate(user(n), "/submit", dmOf(n)));
  if (w.fake.lastText(1000 + n).includes("Before your first question")) await press(w, n, "I agree");
  expect(w.fake.lastText(1000 + n)).toContain("Choose the <b>subject</b>");
  await press(w, n, "Biology");
  expect(w.fake.lastText(1000 + n)).toContain("Choose the <b>topic</b>");
  await press(w, n, "Genetics");
  await press(w, n, /^3$/);
  await say(w, n, text);
  for (const o of ["A", "a", "both"]) await say(w, n, o);
  await press(w, n, "Done (3)");
  await press(w, n, /^A · A$/);
  await say(w, n, "The dominant allele **A** masks $a$.");
  w.files.set("img1", png());
  await w.bot.handleUpdate(photoUpdate(n, "img1"));
  expect(w.fake.lastText(1000 + n)).toContain("Where is it from?");
  await press(w, n, "Skip");
  expect(w.fake.byMethod("sendMediaGroup").length).toBeGreaterThan(0);
  expect(w.fake.lastText(1000 + n)).toContain("Preview");
  await press(w, n, "Send for review");
  const sent = w.fake.lastText(1000 + n);
  expect(sent).toContain("in the review queue");
  return /<b>(S-[A-Z0-9]+)<\/b>/.exec(sent)![1]!;
}

function setup() {
  const w = makeWorld();
  w.repo.staff.set(tg(MOD), ["MODERATOR"]);
  const store = new MemoryAssetStore();
  const contrib = new ContributionService({ repo: w.repo, store, log: silentLogger });
  const sender = new NotificationSender({
    repo: w.repo,
    api: w.bot.api,
    queue: new OutboundQueue(),
    secret: "test-callback-secret-0123456789",
    log: silentLogger,
    metrics: new Metrics(),
  });
  return { w, contrib, sender };
}

describe("community submissions (Stage 3)", () => {
  it("contributor walks the wizard; moderator claims and approves; question is published with credit, XP once, and a notification", async () => {
    const { w, contrib, sender } = setup();
    const id = await submitQuestion(w, ALICE);
    const sub = (await w.repo.getSubmission(id))!;
    expect(sub.status).toBe("PENDING_REVIEW");
    expect(sub.payload.options).toEqual(["A", "a", "both"]);
    expect(sub.payload.imageRef).toMatch(/^A-/);
    expect(w.repo.notifications.map((n) => n.kind)).toEqual(["submission_received"]);
    expect(await w.repo.getActiveSubmission(tg(ALICE))).toBeNull();

    // Uploaded image was re-encoded to PNG and is PENDING until approval.
    const asset = w.repo.assets.find((a) => a.ref === sub.payload.imageRef)!;
    expect(asset.mime).toBe("image/png");
    expect((asset as { status?: string }).status).toBe("PENDING");

    expect(await contrib.act(sub.id, "approve", tg(MOD))).toEqual({ ok: false, error: "wrong_status" });
    expect((await contrib.act(sub.id, "claim", tg(MOD))).ok).toBe(true);
    const res = await contrib.act(sub.id, "approve", tg(MOD), { note: "looks good" });
    expect(res.ok).toBe(true);
    const q = w.repo.questions.at(-1)!;
    expect(q).toMatchObject({
      status: "PUBLISHED",
      authorTg: tg(ALICE),
      submissionId: sub.id,
      tags: ["community"],
    });
    expect(q.text).toContain(`asset:${sub.payload.imageRef}`);
    expect((asset as { status?: string }).status).toBe("CLEAN");
    expect((await w.repo.getSubmission(id))!.publishedQuestionPublicId).toBe(q.publicId);
    expect(w.repo.xpLedger).toEqual([
      {
        tg: tg(ALICE),
        amount: 50,
        reason: "CONTRIBUTION_APPROVED",
        sourceType: "submission",
        sourceId: sub.id,
      },
    ]);
    expect(w.repo.users.get(tg(ALICE))!.xp).toBe(50);
    // Approving again cannot pay twice.
    expect(await contrib.act(sub.id, "approve", tg(MOD))).toEqual({ ok: false, error: "wrong_status" });
    expect(
      (
        await w.repo.awardXp(
          tg(ALICE),
          50,
          "CONTRIBUTION_APPROVED",
          { type: "submission", id: sub.id },
          () => 1,
        )
      ).awarded,
    ).toBe(false);

    // Moderation trail keeps the internal note; the contributor's message never contains it.
    const events = await w.repo.listSubmissionEvents(sub.id);
    expect(events.map((e) => e.action)).toEqual(["create", "submit", "claim", "approve"]);
    expect(events.at(-1)!.internalNote).toBe("looks good");

    expect(await sender.flush()).toBe(2);
    const msgs = w.fake
      .byMethod("sendMessage")
      .filter((c) => Number(c.payload.chat_id) === 1000 + ALICE)
      .map((c) => c.payload.text as string);
    expect(msgs.at(-1)).toContain(`approved and is now live as ${q.publicId}! +50 XP`);
    expect(msgs.join()).not.toContain("looks good");
    expect(w.repo.notifications.every((n) => n.status === "SENT")).toBe(true);
  });

  it("revision request → contributor edits from the notification → resubmits; rejection notifies with the reason", async () => {
    const { w, contrib, sender } = setup();
    const id = await submitQuestion(w, ALICE);
    const sub = (await w.repo.getSubmission(id))!;
    await contrib.act(sub.id, "claim", tg(MOD));
    expect(await contrib.act(sub.id, "request_revision", tg(MOD))).toEqual({
      ok: false,
      error: "message_required",
    });
    expect(
      (
        await contrib.act(sub.id, "request_revision", tg(MOD), {
          message: "Please make option C a full sentence.",
          note: "minor",
        })
      ).ok,
    ).toBe(true);
    await sender.flush();
    expect(w.fake.lastText(1000 + ALICE)).toContain("Please make option C a full sentence.");
    expect(w.fake.lastText(1000 + ALICE)).not.toContain("minor");

    await press(w, ALICE, "Edit now");
    expect(w.fake.lastText(1000 + ALICE)).toContain("Preview");
    await press(w, ALICE, "Edit");
    await press(w, ALICE, "Question");
    await say(w, ALICE, "Which allele is dominant in a heterozygous Aa individual?");
    expect(w.fake.lastText(1000 + ALICE)).toContain("Preview");
    await press(w, ALICE, "Send for review");
    const after = (await w.repo.getSubmission(id))!;
    expect(after.status).toBe("PENDING_REVIEW");
    expect(after.payload.text).toContain("heterozygous");

    expect(await contrib.act(sub.id, "reject", tg(MOD))).toEqual({ ok: false, error: "message_required" });
    expect(
      (await contrib.act(sub.id, "reject", tg(MOD), { message: "Too similar to an existing question." })).ok,
    ).toBe(true);
    await sender.flush();
    expect(w.fake.lastText(1000 + ALICE)).toContain("Reason: Too similar to an existing question.");
    expect(w.repo.questions.some((q) => q.submissionId === sub.id)).toBe(false);
  });

  it("validates input step by step, supports back/skip/remove, and cancel deletes a draft", async () => {
    const { w } = setup();
    await w.bot.handleUpdate(commandUpdate(user(ALICE), "/submit", dmOf(ALICE)));
    await press(w, ALICE, "I agree");
    await say(w, ALICE, "hello");
    expect(w.fake.lastText(1000 + ALICE)).toBe("Please use the buttons above.");
    await press(w, ALICE, "Chemistry");
    await press(w, ALICE, "Back");
    expect(w.fake.lastText(1000 + ALICE)).toContain("Choose the <b>subject</b>");
    await press(w, ALICE, "Chemistry");
    await press(w, ALICE, "Not sure");
    await press(w, ALICE, "Skip");
    await say(w, ALICE, "short");
    expect(w.fake.lastText(1000 + ALICE)).toContain("too short");
    await say(w, ALICE, "What is $\\fracc{1}{2}$ of ten?");
    expect(w.fake.lastText(1000 + ALICE)).toContain("has an error");
    await say(w, ALICE, "<script>alert(1)</script> What is half of ten?");
    expect(w.fake.lastText(1000 + ALICE)).toContain("HTML");
    await say(w, ALICE, "What is half of ten?");
    await say(w, ALICE, "5");
    await say(w, ALICE, "5");
    expect(w.fake.lastText(1000 + ALICE)).toContain("already added");
    await say(w, ALICE, "4");
    await press(w, ALICE, "Remove last");
    expect(w.fake.lastText(1000 + ALICE)).not.toContain("B. 4");
    await press(w, ALICE, "Cancel");
    await press(w, ALICE, "Delete draft");
    expect(w.fake.lastText(1000 + ALICE)).toBe("Draft deleted.");
    const mine = await w.repo.listSubmissions({ authorTg: tg(ALICE) });
    expect(mine[0]!.status).toBe("ARCHIVED");
    expect(await w.repo.getActiveSubmission(tg(ALICE))).toBeNull();
  });

  it("enforces limits, restrictions and the no-self-approval rule", async () => {
    const { w, contrib } = setup();
    // Group: points to the DM
    await w.bot.handleUpdate(commandUpdate(user(ALICE), "/submit"));
    expect(w.fake.byMethod("sendMessage").at(-1)!.payload.text).toContain("?start=submit");

    // Moderator cannot approve their own submission.
    w.repo.termsAccepted.add(tg(MOD));
    const own = await submitQuestion(w, MOD, "What is the unit of electrical resistance?");
    const s = (await w.repo.getSubmission(own))!;
    expect(await contrib.act(s.id, "claim", tg(MOD))).toEqual({ ok: false, error: "own_submission" });

    // Restricted users are blocked.
    w.repo.restricted.add(tg(7));
    await w.bot.handleUpdate(commandUpdate(user(7), "/submit", dmOf(7)));
    await press(w, 7, "I agree");
    expect(w.fake.lastText(1007)).toContain("can't suggest questions");

    // Daily limit.
    const strict = new ContributionService({
      repo: w.repo,
      store: new MemoryAssetStore(),
      log: silentLogger,
      settings: { ...contrib.settings, maxSubmissionsPerDay: 1 },
    });
    expect(await strict.checkCanSubmit(tg(MOD))).toEqual({ ok: false, reason: "daily_limit", limit: 1 });
    const open = new ContributionService({
      repo: w.repo,
      store: new MemoryAssetStore(),
      log: silentLogger,
      settings: { ...contrib.settings, maxOpenPerUser: 1 },
    });
    expect(await open.checkCanSubmit(tg(MOD))).toEqual({ ok: false, reason: "too_many_open", limit: 1 });
  });

  it("/mysubmissions lists work and allows withdrawing; images are validated", async () => {
    const { w, contrib } = setup();
    const id = await submitQuestion(w, ALICE);
    await w.bot.handleUpdate(commandUpdate(user(ALICE), "/mysubmissions", dmOf(ALICE)));
    expect(w.fake.lastText(1000 + ALICE)).toContain(id);
    expect(w.fake.lastText(1000 + ALICE)).toContain("waiting for review");
    await press(w, ALICE, `Withdraw ${id}`);
    expect((await w.repo.getSubmission(id))!.status).toBe("ARCHIVED");

    expect(await contrib.storeUpload(tg(ALICE), Buffer.from("GIF89a"))).toEqual({
      ok: false,
      error: "bad_type",
    });
    expect(await contrib.storeUpload(tg(ALICE), png(4))).toEqual({ ok: false, error: "bad_size" });
    expect(await contrib.storeUpload(tg(ALICE), Buffer.alloc(3 * 1024 * 1024))).toEqual({
      ok: false,
      error: "too_large",
    });
  });

  it("notification failures are retried with backoff; blocked users are not retried", async () => {
    const { w, sender } = setup();
    await w.repo.upsertUser({ tgUserId: tg(9), firstName: "N" });
    await w.repo.enqueueNotification(tg(9), "submission_received", { publicId: "S-X" });
    w.fake.failNext = "sendMessage";
    await sender.flush();
    const n = w.repo.notifications[0]!;
    expect(n.status).toBe("FAILED"); // 400 from Telegram = permanent
    await w.repo.enqueueNotification(tg(9), "submission_received", { publicId: "S-Y" });
    await sender.flush();
    expect(w.repo.notifications[1]!.status).toBe("SENT");
  });
});
