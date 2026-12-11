# Admin dashboard — features, roles and permissions

Date: 2026-12-11. **Status: Stage 3 slice built** — login via Telegram one-time link, sessions, RBAC, Moderation Center (§2.3: queue tabs, review screen with card previews, edit, claim/release, request revision, approve, reject with reason, notes, similar questions, contributor stats, history), light/dark theme, mobile layout. Everything else below is Stage 4. Stack: React + Vite SPA served by Caddy, talking to `/api/v1` (ARCHITECTURE-V2.md). Design follows the Exam Abad website: warm near-black/cream themes, gold accent, Inter, rounded cards, light and dark mode, RTL-aware (`dir="auto"` on user content, logical CSS properties).

## 1. Navigation

Overview · Questions · Moderation · Imports/Exports · Users · Games & Rules · Events (challenges, tournaments, announcements) · Leaderboards · Audit log · Settings (roles, rewards, limits).

## 2. Screens

### 2.1 Overview

Cards: total users, active users (24 h / 7 d / 30 d), questions by status, pending submissions (with oldest age), games played (today/7 d), active games now, popular subjects (chart), recent activity feed (approvals, imports, bans), contribution stats (submitted/approved/rejected this week), system health (`/healthz`, queue depths, 429 count, render p95, disk %, last backup time).

### 2.2 Questions

- Table with search (full text + trigram), filters (subject/topic tree picker, difficulty, tags, status, source, author, has image, observed difficulty), column chooser, saved views, bulk select.
- Bulk actions: set topic, add/remove tags, set difficulty, publish, archive, export selection.
- Editor: split view — CodeMirror Markdown/LaTeX editor with toolbar (fraction, root, sub/sup, Greek, `\ce{}`, matrix, table, image) and autocomplete for common macros; **live preview** (debounced call to `/render/preview`) showing the Telegram card, reveal card and HTML; inline error markers from validation; options editor with drag-to-reorder and correct-answer radio; image upload (drag & drop); metadata panel; "Save as new version" with change note; optimistic-lock conflict dialog.
- Version history: list, diff between versions, restore as new version.
- Duplicate, archive, view usage statistics (per-option pick rate, correct %, avg time, games, reports).

### 2.3 Moderation Center

As in COMMUNITY-CONTRIBUTIONS.md §4: queues, claim, review screen with similar questions and contributor history, edit, request revision, approve, reject, notes, keyboard shortcuts.

### 2.4 Imports / Exports

Upload CSV/JSON/XLSX → validation report (row-level errors with field and message) → preview table with rendered cards for a sample → duplicates list (skip/import anyway per row) → fix in place or download an error CSV → confirm → import report stored and downloadable. Export with current filters to CSV/JSON/XLSX.

### 2.5 Users

Search by username/name/Telegram id; profile (level, XP ledger, games, accuracy by subject, contributions, reports, flags); actions: restrict (cannot submit/chat features), suspend (cannot play), unsuspend, adjust XP (with reason, ledger entry), manage staff roles (Super Admin only).

### 2.6 Games & Rules

Edit `settings` keys with schema-driven forms: scoring (base points, reading grace, streak rules, accuracy mode default), XP rules, time limits, mode availability, group defaults, contribution limits and rewards, daily challenge config. Every change writes the audit log with before/after.

### 2.7 Events

Daily challenge calendar (auto-generated, override), topic challenges, tournaments (schedule, registration window, capacity, rules, rewards, results), announcements (draft → schedule → broadcast via the notification queue, respecting Telegram limits and showing an ETA).

### 2.8 Leaderboards

View global/season/group/contributor boards; reset season (with confirmation); hide a user from public boards.

### 2.9 Audit log

Filter by actor, entity, action, date; before/after JSON diff.

## 3. Roles and permissions (enforced on the backend)

| Permission                                                   | Super Admin | Admin |  Question Moderator  | Question Editor |        Analyst         |
| ------------------------------------------------------------ | :---------: | :---: | :------------------: | :-------------: | :--------------------: |
| stats.read, audit.read (own area)                            |      ✓      |   ✓   |          ✓           |        ✓        |           ✓            |
| question.read                                                |      ✓      |   ✓   |          ✓           |        ✓        |           ✓            |
| question.write (create/edit/duplicate, drafts)               |      ✓      |   ✓   |          ✓           |        ✓        |                        |
| question.publish / question.archive                          |      ✓      |   ✓   |          ✓           |                 |                        |
| question.import / question.export                            |      ✓      |   ✓   |          ✓           |   export only   |      export only       |
| submission.review (claim, edit, request revision, notes)     |      ✓      |   ✓   |          ✓           |                 |                        |
| submission.decide (approve/reject) — never on own submission |      ✓      |   ✓   |          ✓           |                 |                        |
| user.read                                                    |      ✓      |   ✓   | ✓ (contributor view) |                 | ✓ (no personal fields) |
| user.moderate (restrict/suspend, XP adjust)                  |      ✓      |   ✓   |    restrict only     |                 |                        |
| settings.manage, event.manage, announcements                 |      ✓      |   ✓   |                      |                 |                        |
| role.manage                                                  |      ✓      |       |                      |                 |                        |
| audit.read (all)                                             |      ✓      |   ✓   |                      |                 |                        |

Rules: a Question Editor's own questions are created as DRAFT and need a Moderator/Admin to publish; nobody approves their own submission; role changes and suspensions require a reason; at least one Super Admin must remain. Permissions are constants in `packages/shared` used by both API guards and UI (UI only hides; the API decides).

## 4. Quality bar

Responsive down to 360 px (moderation is often done on phones), WCAG AA contrast in both themes, keyboard navigation, loading/empty/error states, no layout shift in tables, p95 API latency < 200 ms for list endpoints at scenario D data volume.
