/**
 * Community submission lifecycle (COMMUNITY-CONTRIBUTIONS.md §3) as a pure transition function.
 * The server executes the returned effects in one transaction; nothing here performs I/O.
 */
export const SUBMISSION_STATUSES = [
  "DRAFT",
  "PENDING_REVIEW",
  "UNDER_REVIEW",
  "NEEDS_REVISION",
  "APPROVED",
  "REJECTED",
  "ARCHIVED",
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export type SubmissionAction =
  | "submit"
  | "author_edit"
  | "withdraw"
  | "claim"
  | "unclaim"
  | "staff_edit"
  | "request_revision"
  | "approve"
  | "reject"
  | "archive"
  | "note";

/** Permission names (see @imat/shared permissions). Kept as strings so core stays dependency-free. */
export interface SubmissionActor {
  userId: string;
  permissions: ReadonlySet<string>;
}

export interface SubmissionState {
  status: SubmissionStatus;
  authorId: string;
  assigneeId: string | null;
}

export type SubmissionEffect =
  | { type: "PublishQuestion" }
  | { type: "AwardContributionXp" }
  | { type: "Notify"; kind: "received" | "approved" | "rejected" | "needs_revision" }
  | { type: "Notice"; kind: "withdrawn" };

export type SubmissionError =
  "not_allowed" | "wrong_status" | "own_submission" | "not_assignee" | "message_required";

export type TransitionResult =
  { ok: true; state: SubmissionState; effects: SubmissionEffect[] } | { ok: false; error: SubmissionError };

const AUTHOR_EDITABLE: ReadonlySet<SubmissionStatus> = new Set(["DRAFT", "NEEDS_REVISION"]);
const OPEN_FOR_REVIEW: ReadonlySet<SubmissionStatus> = new Set(["PENDING_REVIEW", "UNDER_REVIEW"]);

export function submissionTransition(
  s: SubmissionState,
  action: SubmissionAction,
  actor: SubmissionActor,
  opts: { message?: string | null } = {},
): TransitionResult {
  const isAuthor = actor.userId === s.authorId;
  const can = (p: string) => actor.permissions.has(p);
  const fail = (error: SubmissionError): TransitionResult => ({ ok: false, error });
  const to = (
    status: SubmissionStatus,
    assigneeId: string | null,
    effects: SubmissionEffect[] = [],
  ): TransitionResult => ({
    ok: true,
    state: { ...s, status, assigneeId },
    effects,
  });
  const hasMessage = (opts.message ?? "").trim().length > 0;

  switch (action) {
    case "submit":
      if (!isAuthor) return fail("not_allowed");
      if (!AUTHOR_EDITABLE.has(s.status)) return fail("wrong_status");
      return to("PENDING_REVIEW", null, [{ type: "Notify", kind: "received" }]);
    case "author_edit":
      if (!isAuthor) return fail("not_allowed");
      if (!AUTHOR_EDITABLE.has(s.status)) return fail("wrong_status");
      return to(s.status, s.assigneeId);
    case "withdraw":
      if (!isAuthor) return fail("not_allowed");
      if (!(AUTHOR_EDITABLE.has(s.status) || s.status === "PENDING_REVIEW")) return fail("wrong_status");
      return to("ARCHIVED", null, [{ type: "Notice", kind: "withdrawn" }]);
    case "note":
      if (!can("submission.review")) return fail("not_allowed");
      return to(s.status, s.assigneeId);
    case "archive":
      if (!can("submission.decide") || !can("user.moderate")) return fail("not_allowed");
      if (s.status === "ARCHIVED") return fail("wrong_status");
      return to("ARCHIVED", null);
  }

  // Everything below is a review action: never on your own submission.
  if (isAuthor) return fail("own_submission");
  const isAdmin = can("user.moderate");

  switch (action) {
    case "claim":
      if (!can("submission.review")) return fail("not_allowed");
      if (s.status === "PENDING_REVIEW") return to("UNDER_REVIEW", actor.userId);
      if (s.status === "UNDER_REVIEW" && (s.assigneeId === actor.userId || isAdmin))
        return to("UNDER_REVIEW", actor.userId);
      return fail(s.status === "UNDER_REVIEW" ? "not_assignee" : "wrong_status");
    case "unclaim":
      if (!can("submission.review")) return fail("not_allowed");
      if (s.status !== "UNDER_REVIEW") return fail("wrong_status");
      if (s.assigneeId !== actor.userId && !isAdmin) return fail("not_assignee");
      return to("PENDING_REVIEW", null);
    case "staff_edit":
      if (!can("submission.review")) return fail("not_allowed");
      if (!OPEN_FOR_REVIEW.has(s.status)) return fail("wrong_status");
      if (s.status === "UNDER_REVIEW" && s.assigneeId !== actor.userId && !isAdmin)
        return fail("not_assignee");
      return to(s.status, s.assigneeId);
    case "request_revision":
      if (!can("submission.review")) return fail("not_allowed");
      if (s.status !== "UNDER_REVIEW") return fail("wrong_status");
      if (s.assigneeId !== actor.userId && !isAdmin) return fail("not_assignee");
      if (!hasMessage) return fail("message_required");
      return to("NEEDS_REVISION", null, [{ type: "Notify", kind: "needs_revision" }]);
    case "approve":
      if (!can("submission.decide")) return fail("not_allowed");
      if (s.status !== "UNDER_REVIEW") return fail("wrong_status");
      if (s.assigneeId !== actor.userId && !isAdmin) return fail("not_assignee");
      return to("APPROVED", s.assigneeId, [
        { type: "PublishQuestion" },
        { type: "AwardContributionXp" },
        { type: "Notify", kind: "approved" },
      ]);
    case "reject":
      if (!can("submission.decide")) return fail("not_allowed");
      if (!OPEN_FOR_REVIEW.has(s.status)) return fail("wrong_status");
      if (s.status === "UNDER_REVIEW" && s.assigneeId !== actor.userId && !isAdmin)
        return fail("not_assignee");
      if (!hasMessage) return fail("message_required");
      return to("REJECTED", s.assigneeId, [{ type: "Notify", kind: "rejected" }]);
    /* c8 ignore next 2 */
    default:
      return fail("not_allowed");
  }
}

/** Statuses that count against a contributor's open-submission limit. */
export const OPEN_SUBMISSION_STATUSES: ReadonlySet<SubmissionStatus> = new Set([
  "PENDING_REVIEW",
  "UNDER_REVIEW",
  "NEEDS_REVISION",
]);
