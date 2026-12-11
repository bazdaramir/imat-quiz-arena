import { describe, expect, it } from "vitest";
import {
  submissionTransition,
  SUBMISSION_STATUSES,
  type SubmissionAction,
  type SubmissionState,
  type SubmissionStatus,
} from "../src/index.ts";

const MOD = new Set(["submission.review", "submission.decide"]);
const ADMIN = new Set(["submission.review", "submission.decide", "user.moderate"]);
const EDITOR = new Set(["question.write"]);
const author = { userId: "u1", permissions: new Set<string>() };
const mod = { userId: "m1", permissions: MOD };
const mod2 = { userId: "m2", permissions: MOD };
const admin = { userId: "a1", permissions: ADMIN };
const st = (status: SubmissionStatus, assigneeId: string | null = null): SubmissionState => ({
  status,
  authorId: "u1",
  assigneeId,
});

describe("submission lifecycle", () => {
  it("author: submit from DRAFT or NEEDS_REVISION, edit, withdraw", () => {
    expect(submissionTransition(st("DRAFT"), "submit", author)).toMatchObject({
      ok: true,
      state: { status: "PENDING_REVIEW" },
      effects: [{ type: "Notify", kind: "received" }],
    });
    expect(submissionTransition(st("NEEDS_REVISION"), "submit", author)).toMatchObject({
      ok: true,
      state: { status: "PENDING_REVIEW" },
    });
    expect(submissionTransition(st("PENDING_REVIEW"), "submit", author)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(submissionTransition(st("DRAFT"), "submit", mod)).toEqual({ ok: false, error: "not_allowed" });
    expect(submissionTransition(st("DRAFT"), "author_edit", author)).toMatchObject({
      ok: true,
      state: { status: "DRAFT" },
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "author_edit", author)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(submissionTransition(st("DRAFT"), "author_edit", mod)).toEqual({
      ok: false,
      error: "not_allowed",
    });
    expect(submissionTransition(st("PENDING_REVIEW"), "withdraw", author)).toMatchObject({
      ok: true,
      state: { status: "ARCHIVED" },
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "withdraw", author)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(submissionTransition(st("DRAFT"), "withdraw", mod)).toEqual({ ok: false, error: "not_allowed" });
  });

  it("claim / unclaim with assignee rules", () => {
    expect(submissionTransition(st("PENDING_REVIEW"), "claim", mod)).toMatchObject({
      ok: true,
      state: { status: "UNDER_REVIEW", assigneeId: "m1" },
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "claim", mod)).toMatchObject({ ok: true });
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "claim", mod2)).toEqual({
      ok: false,
      error: "not_assignee",
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "claim", admin)).toMatchObject({
      ok: true,
      state: { assigneeId: "a1" },
    });
    expect(submissionTransition(st("DRAFT"), "claim", mod)).toEqual({ ok: false, error: "wrong_status" });
    expect(submissionTransition(st("PENDING_REVIEW"), "claim", { userId: "e", permissions: EDITOR })).toEqual(
      { ok: false, error: "not_allowed" },
    );
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "unclaim", mod)).toMatchObject({
      ok: true,
      state: { status: "PENDING_REVIEW", assigneeId: null },
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "unclaim", mod2)).toEqual({
      ok: false,
      error: "not_assignee",
    });
    expect(submissionTransition(st("PENDING_REVIEW"), "unclaim", mod)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(
      submissionTransition(st("UNDER_REVIEW", "m1"), "unclaim", { userId: "e", permissions: EDITOR }),
    ).toEqual({ ok: false, error: "not_allowed" });
  });

  it("staff edit, revision request, approve and reject", () => {
    expect(submissionTransition(st("PENDING_REVIEW"), "staff_edit", mod)).toMatchObject({ ok: true });
    expect(submissionTransition(st("UNDER_REVIEW", "m2"), "staff_edit", mod)).toEqual({
      ok: false,
      error: "not_assignee",
    });
    expect(submissionTransition(st("APPROVED", "m1"), "staff_edit", mod)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(
      submissionTransition(st("PENDING_REVIEW"), "staff_edit", { userId: "e", permissions: EDITOR }),
    ).toEqual({ ok: false, error: "not_allowed" });

    expect(
      submissionTransition(st("UNDER_REVIEW", "m1"), "request_revision", mod, { message: "Fix option C" }),
    ).toMatchObject({
      ok: true,
      state: { status: "NEEDS_REVISION", assigneeId: null },
      effects: [{ type: "Notify", kind: "needs_revision" }],
    });
    expect(
      submissionTransition(st("UNDER_REVIEW", "m1"), "request_revision", mod, { message: "  " }),
    ).toEqual({ ok: false, error: "message_required" });
    expect(submissionTransition(st("UNDER_REVIEW", "m2"), "request_revision", mod, { message: "x" })).toEqual(
      { ok: false, error: "not_assignee" },
    );
    expect(submissionTransition(st("PENDING_REVIEW"), "request_revision", mod, { message: "x" })).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(
      submissionTransition(
        st("UNDER_REVIEW", "m1"),
        "request_revision",
        { userId: "e", permissions: EDITOR },
        { message: "x" },
      ),
    ).toEqual({ ok: false, error: "not_allowed" });

    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "approve", mod)).toEqual({
      ok: true,
      state: { status: "APPROVED", authorId: "u1", assigneeId: "m1" },
      effects: [
        { type: "PublishQuestion" },
        { type: "AwardContributionXp" },
        { type: "Notify", kind: "approved" },
      ],
    });
    expect(submissionTransition(st("PENDING_REVIEW"), "approve", mod)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m2"), "approve", mod)).toEqual({
      ok: false,
      error: "not_assignee",
    });
    expect(submissionTransition(st("UNDER_REVIEW", "m2"), "approve", admin)).toMatchObject({ ok: true });
    expect(
      submissionTransition(st("UNDER_REVIEW", "m1"), "approve", {
        userId: "m1",
        permissions: new Set(["submission.review"]),
      }),
    ).toEqual({ ok: false, error: "not_allowed" });

    expect(submissionTransition(st("PENDING_REVIEW"), "reject", mod, { message: "duplicate" })).toMatchObject(
      { ok: true, state: { status: "REJECTED" } },
    );
    expect(submissionTransition(st("UNDER_REVIEW", "m1"), "reject", mod, { message: "wrong" })).toMatchObject(
      { ok: true },
    );
    expect(submissionTransition(st("UNDER_REVIEW", "m2"), "reject", mod, { message: "wrong" })).toEqual({
      ok: false,
      error: "not_assignee",
    });
    expect(submissionTransition(st("PENDING_REVIEW"), "reject", mod)).toEqual({
      ok: false,
      error: "message_required",
    });
    expect(submissionTransition(st("APPROVED"), "reject", mod, { message: "x" })).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(
      submissionTransition(
        st("PENDING_REVIEW"),
        "reject",
        { userId: "e", permissions: EDITOR },
        { message: "x" },
      ),
    ).toEqual({ ok: false, error: "not_allowed" });
  });

  it("never lets anyone review their own submission — not even a super admin", () => {
    const selfAdmin = { userId: "u1", permissions: new Set([...ADMIN]) };
    for (const a of [
      "claim",
      "unclaim",
      "staff_edit",
      "request_revision",
      "approve",
      "reject",
    ] as SubmissionAction[]) {
      expect(submissionTransition(st("UNDER_REVIEW", "u1"), a, selfAdmin, { message: "x" })).toEqual({
        ok: false,
        error: "own_submission",
      });
    }
  });

  it("notes and archive", () => {
    for (const s of SUBMISSION_STATUSES) expect(submissionTransition(st(s), "note", mod).ok).toBe(true);
    expect(submissionTransition(st("DRAFT"), "note", author)).toEqual({ ok: false, error: "not_allowed" });
    expect(submissionTransition(st("APPROVED"), "archive", admin)).toMatchObject({
      ok: true,
      state: { status: "ARCHIVED" },
    });
    expect(submissionTransition(st("ARCHIVED"), "archive", admin)).toEqual({
      ok: false,
      error: "wrong_status",
    });
    expect(submissionTransition(st("REJECTED"), "archive", mod)).toEqual({ ok: false, error: "not_allowed" });
  });
});
