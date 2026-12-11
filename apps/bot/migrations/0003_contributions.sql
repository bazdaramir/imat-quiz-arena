-- Stage 3: community submissions, moderation, staff roles, admin sessions, notifications, XP ledger.

-- Staff roles (multi-role) replace `admins` (kept for backward compatibility, no longer read).
CREATE TABLE staff_roles (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'EDITOR', 'ANALYST')),
  granted_by BIGINT REFERENCES users(id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role)
);
INSERT INTO staff_roles (user_id, role)
  SELECT user_id, CASE role::text WHEN 'OWNER' THEN 'SUPER_ADMIN' ELSE role::text END FROM admins
  ON CONFLICT DO NOTHING;

ALTER TABLE users
  ADD COLUMN is_restricted BOOLEAN NOT NULL DEFAULT FALSE, -- cannot submit questions
  ADD COLUMN contribution_terms_at TIMESTAMPTZ,
  ADD COLUMN active_submission_id BIGINT;

-- Submissions: the contributor's payload is kept as submitted/edited; approval creates a question.
CREATE TABLE submissions (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  public_id             TEXT NOT NULL UNIQUE,
  user_id               BIGINT NOT NULL REFERENCES users(id),
  status                TEXT NOT NULL DEFAULT 'DRAFT'
                        CHECK (status IN ('DRAFT', 'PENDING_REVIEW', 'UNDER_REVIEW', 'NEEDS_REVISION', 'APPROVED', 'REJECTED', 'ARCHIVED')),
  payload               JSONB NOT NULL DEFAULT '{}'::jsonb,
  revision              INT NOT NULL DEFAULT 0,
  assigned_to           BIGINT REFERENCES users(id),
  duplicate_of          TEXT[] NOT NULL DEFAULT '{}',
  published_question_id BIGINT UNIQUE REFERENCES questions(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at          TIMESTAMPTZ,
  decided_at            TIMESTAMPTZ,
  decided_by            BIGINT REFERENCES users(id)
);
CREATE INDEX submissions_queue ON submissions (status, submitted_at) WHERE status IN ('PENDING_REVIEW', 'UNDER_REVIEW', 'NEEDS_REVISION');
CREATE INDEX submissions_user ON submissions (user_id, status, updated_at DESC);
ALTER TABLE users ADD CONSTRAINT users_active_submission_fk FOREIGN KEY (active_submission_id) REFERENCES submissions(id) ON DELETE SET NULL;
ALTER TABLE questions ADD CONSTRAINT questions_submission_fk FOREIGN KEY (submission_id) REFERENCES submissions(id);

-- Moderation trail: append-only. public_message is sent to the contributor, internal_note never is.
CREATE TABLE submission_events (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id  BIGINT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  actor_user_id  BIGINT REFERENCES users(id),
  action         TEXT NOT NULL,
  from_status    TEXT,
  to_status      TEXT,
  public_message TEXT,
  internal_note  TEXT,
  diff           JSONB,
  at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX submission_events_sub ON submission_events (submission_id, id);
CREATE TRIGGER submission_events_no_update BEFORE UPDATE OR DELETE ON submission_events
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- Admin dashboard authentication (one-time Telegram login links → server-side sessions)
CREATE TABLE login_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);
CREATE TABLE sessions (
  id_hash      TEXT PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  user_agent   TEXT
);
CREATE INDEX sessions_user ON sessions (user_id);

-- Outbound Telegram notifications (sent by a background loop within Telegram limits)
CREATE TABLE notifications (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
  status     TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED')),
  attempts   INT NOT NULL DEFAULT 0,
  send_after TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_due ON notifications (send_after) WHERE status = 'PENDING';

-- XP ledger: the same event can never pay twice (unique source key); users.xp is the cached sum.
CREATE TABLE xp_transactions (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount      INT NOT NULL,
  reason      TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, reason, source_type, source_id)
);
CREATE INDEX xp_transactions_user ON xp_transactions (user_id, created_at DESC);
