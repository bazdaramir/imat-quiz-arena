# Product requirements — IMAT Quiz Arena (v2)

Date: 2026-12-11. Status legend used across the v2 docs: **[Built]** exists and is tested, **[Partial]**, **[Planned]**. Requirement IDs are traced in `REQUIREMENTS-TRACE-V2.md`.

## 1. Vision

An educational multiplayer quiz game and community question bank for IMAT-related subjects. It is **not** an exam platform: no candidate registration, proctoring, official scores or certification. Statistics are for self-improvement and must never be presented as an official IMAT score or a prediction of one.

Primary product: the **Telegram bot**. Second: a **web admin dashboard** for content and community management. A student-facing web app is optional (see §10). Visual identity follows the Exam Abad website (warm dark, gold accents, cream exam-paper cards).

The long-term asset is a **high-quality, growing question bank**, fed by admins, imports and moderated community submissions.

## 2. Users and roles

| Actor                    | Needs                                                                                                                          |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Player (Telegram user)   | play with friends in groups, practise alone, learn from explanations, see progress, compete on leaderboards, suggest questions |
| Contributor (any player) | submit questions easily (with or without LaTeX), get feedback, earn recognition                                                |
| Group admin (Telegram)   | start/stop games, set group defaults                                                                                           |
| Staff (web dashboard)    | Super Admin, Admin, Question Moderator, Question Editor, Analyst — see ADMIN-DASHBOARD.md                                      |

No separate account is required to play; the Telegram account is the identity.

## 3. Functional requirements

### 3.1 Question bank (QB)

- QB-1 Subjects: Biology, Chemistry, Physics, Mathematics, Logical Reasoning, Reading & General Knowledge; topic → subtopic tree of any depth. [Partial: tree exists]
- QB-2 Question fields: stable public id, optional title, content (rich source), 3–7 options, exactly one correct option, explanation (rich), subject/topic/subtopic, difficulty 1–5, tags, images/diagrams, source & references, author/contributor, created/updated timestamps, status. [Partial]
- QB-3 Statuses: DRAFT, PUBLISHED (eligible for games), ARCHIVED; submissions have their own lifecycle (§3.3). [Partial]
- QB-4 Revisions: every edit creates an immutable version; games reference the exact version played. [Built]
- QB-5 Admin operations: create, edit, archive (no hard delete once played), duplicate, preview, search, filter (subject/topic/difficulty/tags/status/source/author), bulk edit (tags, topic, difficulty, status), import, export, duplicate detection, usage statistics. [Planned]
- QB-6 Content reusable in every mode; never tied to a game. [Built]

### 3.2 Rich content (RC) — see QUESTION-BANK.md

- RC-1 Source format: a safe Markdown subset + LaTeX (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`) + mhchem (`\ce{}`) + images by asset reference + GFM tables. [Partial: math only]
- RC-2 One rendering pipeline for Telegram question/reveal/result cards, admin previews, optional web views and PDF export. [Partial]
- RC-3 The editable source is always stored; renders are caches. [Built]
- RC-4 Untrusted content: no raw HTML/JS, bounded render time and memory, size limits. [Planned]
- RC-5 Mixed English/Persian, RTL/LTR handled (see QUESTION-BANK.md §6). [Planned]
- RC-6 Visual regression tests on Linux in CI. [Built, extend]

### 3.3 Community submissions (CS) — see COMMUNITY-CONTRIBUTIONS.md

- CS-1 "Suggest a question" in the bot menu; guided multi-step flow (subject, topic, difficulty, statement, options, correct answer, explanation, optional image, optional source). [Planned]
- CS-2 Plain text or raw LaTeX; inline formatting guide with examples; rendered preview before submitting; edit any field, back, cancel, save draft. [Planned]
- CS-3 Statuses: DRAFT, PENDING_REVIEW, UNDER_REVIEW, NEEDS_REVISION, APPROVED, REJECTED, ARCHIVED. Never auto-published. [Planned]
- CS-4 Moderation: preview, edit, request revision, approve, reject with reason, internal notes, duplicate check, contributor history, full audit trail; approval creates a published question linked to the submission and records approver and time. [Planned]
- CS-5 Contributor notifications (submitted, approved, rejected, revision requested) without internal notes. [Planned]
- CS-6 Rewards for approved and useful contributions only; configurable; anti-spam, anti-duplicate, no self-approval. [Planned]

### 3.4 Import/export (IE)

- IE-1 CSV and JSON [Built]; XLSX [Planned].
- IE-2 Workflow: upload → validate → preview → duplicates → errors per row → fix → confirm → save → report. Nothing silently dropped. [Partial: validate + report]
- IE-3 Export to the same documented formats (round-trip). [Planned]

### 3.5 Admin dashboard (AD) — see ADMIN-DASHBOARD.md

Overview, question management with LaTeX editor and live preview, moderation center, user management, game/scoring configuration, challenges/tournaments, announcements, RBAC enforced on the backend, audit log, responsive, accessible, RTL-aware. [Planned]

### 3.6 Telegram bot (TB)

- TB-1 Onboarding (`/start`) and a compact main menu: Play, Practice, Daily, Suggest a question, Profile, Leaderboard, Help. [Partial]
- TB-2 Persistent profiles keyed by Telegram user id. [Built]
- TB-3 Group games [Built]; other modes per GAME-MODES.md [Planned].
- TB-4 Submission status notifications, game history, help. [Planned]
- TB-5 Languages: English UI shipped; Persian UI planned (strings already externalised). [Partial]

### 3.7 Game modes (GM) — see GAME-MODES.md

Group Game [Built], Solo Practice, Topic Challenge, Private Room, Daily Challenge, Speed Round, Survival, Tournament, Quick Match. [Planned, ordered in the roadmap]

### 3.8 Gamification (GF)

XP and levels [Built], streaks (in-game [Built], daily [Planned]), achievements/badges, daily/weekly missions, seasonal/global/friends/group/contributor leaderboards. Scoring accounts for correctness, speed, difficulty, streak and mode; configurable; auditable via an XP ledger; duplicate answers never earn XP. [Planned]

### 3.9 Profiles and analytics (PA)

Profile: name/username, Telegram photo (if available), level, XP, achievements, games played/won, accuracy, contributions, recent activity. Analytics: answered, correct, incorrect, accuracy, average response time, per subject/topic, history, hardest topics, favourite modes. Private by default; framed as practice statistics. [Planned]

### 3.10 Companion web app (WA)

Optional. Recommended later as a **Telegram Mini App** (profile, history, analytics, large-scale solo/daily play) rather than a separate website with accounts. [Planned, optional]

## 4. Non-functional requirements

| ID                   | Requirement                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| NF-1 Fairness        | server-authoritative timing and scoring; correct answer never sent before close [Built]                                      |
| NF-2 Capacity        | planning scenarios A–D (20 → 1 000 concurrent users), see INFRASTRUCTURE-REQUIREMENTS.md                                     |
| NF-3 Telegram limits | ≤ 20 msgs/min per group, ~1 msg/s per chat, ~30 msgs/s global without paid broadcasts [Built for groups]                     |
| NF-4 Reliability     | resume within 2 min after a crash [Built]; daily off-site backups; tested restore [Planned]                                  |
| NF-5 Security        | RBAC, audit log, input validation, safe rendering, secret management — SECURITY-REVIEW.md                                    |
| NF-6 Privacy         | store only Telegram id, names, username, language, game and contribution data; GDPR-style export/delete on request [Partial] |
| NF-7 Maintainability | modular monolith, TypeScript strict, tests with every change, CI gate                                                        |
| NF-8 Cost            | single VPS until scenario C; no managed services without a reason — COST-ESTIMATE.md                                         |
| NF-9 Design          | Exam Abad visual language across cards, dashboard and any web view                                                           |

## 5. Out of scope

Official exam administration, registration, proctoring, certification, payments/prizes handling (prize rules may come later as a separate decision), native mobile apps, microservices.
