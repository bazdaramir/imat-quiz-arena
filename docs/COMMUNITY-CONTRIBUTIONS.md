# Community contributions — submissions, moderation, rewards

Date: 2026-12-11. **Status: built in Stage 3** except where marked ⏳: staff Telegram-chat alerts (§4), keyboard shortcuts (§4), useful-question bonus, badges, contributor leaderboard and Trusted Contributor (§7), minimum-activity rule (§6), draft expiry clean-up. The wizard uses its own durable state machine instead of `@grammyjs/conversations` (ASSUMPTIONS #36).

## 1. Goals

Let any player suggest questions from the Telegram bot, keep publication quality under staff control, credit good contributors, and make abuse unrewarding.

## 2. Bot submission flow ("➕ Suggest a question")

Entry points: main-menu button, `/submit`, and a "Suggest a question" button under results and practice answers. DM only (in groups the bot replies with a deep link to the DM).

Built with `@grammyjs/conversations`; wizard state is stored in Redis and every completed step is also saved to the user's **draft** in Postgres, so nothing is lost if the user leaves.

| Step | Bot asks                                                         | Input                                              | Validation                                                                                               |
| ---- | ---------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| 0    | Intro: what makes a good question + "📘 Formatting guide" button | —                                                  | rate limits (§6)                                                                                         |
| 1    | Subject                                                          | inline buttons                                     |                                                                                                          |
| 2    | Topic                                                            | inline buttons (subtree of subject) + "Not sure"   |                                                                                                          |
| 3    | Difficulty                                                       | 1–5 buttons with labels (easy … very hard)         |                                                                                                          |
| 4    | Question statement                                               | text message                                       | 10–4 000 chars, Markdown/LaTeX parse + TeX compile; errors explained in plain words with the bad snippet |
| 5    | Answer choices                                                   | one message per option, "Done" after ≥ 3 (max 7)   | ≤ 300 chars each, no duplicates                                                                          |
| 6    | Correct answer                                                   | buttons A–G showing the first words of each option | exactly one                                                                                              |
| 7    | Explanation                                                      | text, or "Skip" (strongly encouraged)              | ≤ 4 000 chars                                                                                            |
| 8    | Image/diagram                                                    | photo or "Skip"                                    | jpeg/png/webp, ≤ 2 MB after Telegram compression; sent as photo or document                              |
| 9    | Source/reference                                                 | text or "Original / Skip"                          |                                                                                                          |
| 10   | **Preview**                                                      | rendered question card + reveal card + summary     | buttons: ✅ Submit · ✏️ Edit a field · 💾 Save draft · ✖️ Cancel                                         |

- **Edit a field** shows a field list; after editing, the preview is re-rendered.
- **Back** button on every step; **Cancel** asks for confirmation (draft kept unless "Delete draft").
- **Drafts**: `/mysubmissions` lists drafts and submitted items with status; drafts expire after 30 days of inactivity (configurable).
- **Formatting guide** (inline, short): `x^2` → x², `H_2O` → H₂O, fractions `$\frac{a}{b}$`, roots `$\sqrt{x}$`, chemistry `$\ce{2H2 + O2 -> 2H2O}$`, Greek `$\alpha$`, display math with `$$…$$`, and "you don't need LaTeX — plain text is fine; a moderator can format formulas for you".
- Users without LaTeX can type `x^2`, `H2O`, `->`; a "Format for me" suggestion converts common patterns to LaTeX in the preview (user confirms).

On submit: status `PENDING_REVIEW`, duplicate check runs, contributor gets "Thanks! Your question `S-4K2P` is in the review queue."

## 3. Statuses and transitions

```
DRAFT ──submit──▶ PENDING_REVIEW ──claim──▶ UNDER_REVIEW ──approve──▶ APPROVED (question published)
  ▲                    │   ▲                    │  │
  │                    │   └──resubmit──────────┘  ├──request revision──▶ NEEDS_REVISION ──(user edits)──▶ PENDING_REVIEW
  │                    │                           └──reject──▶ REJECTED
  └──────────── (user edits draft)       any non-final ──archive (staff or user withdraw)──▶ ARCHIVED
```

A submission is **never** published automatically. The transition table (who may do what) is a pure function in `packages/core` with exhaustive tests.

## 4. Moderation (dashboard "Moderation Center")

- Queues: Pending, Under review (mine / all), Needs revision, Approved, Rejected; sorted oldest first; filters by subject, contributor, duplicate risk.
- Review screen: rendered card + reveal card, raw source with diff against the previous revision, metadata, **similar questions** (trigram ≥ 0.6) side by side, contributor history (approval rate, past rejections), internal notes thread.
- Actions: **Claim** (sets UNDER_REVIEW + assignee, avoids double work) · **Edit** (moderator fixes formatting; stored as a new revision with author = moderator) · **Request revision** (public message required) · **Approve** (choose final topic/difficulty/tags) · **Reject** (reason from a list + optional public message) · **Archive** · **Add note** (internal only).
- Keyboard shortcuts (A approve, R reject, E edit, N next) for speed.
- Optional: staff Telegram chat receives a compact notification per new submission with a link to the dashboard (no approve buttons in Telegram for v1 — keeps all decisions in the audited dashboard).

**Approval transaction**: create `questions` + `question_versions` (status PUBLISHED, `submission_id`, `author_user_id` = contributor, `source = USER`), set `submissions.published_question_id`, write `submission_events` (actor, time), award XP through the ledger, enqueue the notification. The original submission payload and all revisions are kept.

**Self-approval is impossible**: the API rejects approve/reject by the submission's author, even for Super Admins (a second staff member must act). Editors who submit through the dashboard follow the same rule.

## 5. Data

`submissions`, `submission_events` (see ARCHITECTURE-V2.md §5). `submission_events` is append-only and doubles as the moderation audit trail; it stores both `public_message` (sent to the contributor) and `internal_note` (never sent).

## 6. Anti-spam and quality controls (all configurable in `settings.contributions`)

| Control                                                                 | Default                                                                                                             |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Max open submissions per user (pending + under review + needs revision) | 10                                                                                                                  |
| Max new submissions per user per day                                    | 5 (trusted contributors: 20)                                                                                        |
| Minimum account activity before submitting                              | played ≥ 1 game or answered ≥ 10 practice questions                                                                 |
| Duplicate guard                                                         | identical normalized text → blocked; similarity > 0.8 → warned to user and flagged for moderator                    |
| Repeated rejections                                                     | ≥ 5 rejections in 30 days with < 20 % approval → cooldown 7 days                                                    |
| Restricted/suspended users                                              | cannot submit                                                                                                       |
| Images                                                                  | type sniffing (magic bytes), size ≤ 2 MB, re-encoded to PNG/JPEG (strips metadata), stored privately until approved |

## 7. Rewards (configurable in `settings.rewards`)

Paid only through the XP ledger with a unique key per (user, reason, submission), so nothing pays twice.

| Event                                                                                                | Default reward                            |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Submission approved                                                                                  | +50 XP                                    |
| Approved question played in ≥ 50 answers with a healthy correct rate (15–90 %) and no upheld reports | +25 XP bonus ("useful question")          |
| Approved question later archived for being wrong                                                     | bonus not paid; contributor stats updated |
| Submitting (not approved)                                                                            | 0 XP                                      |

Badges: _First Question_ (1 approved), _Question Smith_ (10), _Question Master_ (50), subject badges (_Chemistry Author_ …). Contributor leaderboard ranks by approved + useful questions in the period, not by submissions. **Trusted Contributor**: ≥ 20 approved with ≥ 80 % approval rate → higher daily limit and a "trusted" badge in the queue (still reviewed). Staff can revoke.

## 8. Notifications to contributors

Submitted · Under review (optional) · Needs revision (with the public message and an "Edit now" button) · Approved (with public id and "Your question is now live 🎉") · Rejected (reason + public message, encouragement, guide link). Internal notes are never included. Sent through the notification queue within Telegram limits.

## 9. Content ownership

Before the first submission the user accepts a short contribution notice: they wrote the question or may share it, they grant the project a licence to use, edit and publish it, and credit will show as their Telegram username. Wording needs the client's approval (OPEN-DECISIONS.md).
