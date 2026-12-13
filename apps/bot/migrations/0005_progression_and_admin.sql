-- Ranked seasons: one row per player per month.
CREATE TABLE season_ratings (
  season      TEXT NOT NULL,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mu          DOUBLE PRECISION NOT NULL,
  sigma       DOUBLE PRECISION NOT NULL,
  ordinal     DOUBLE PRECISION NOT NULL,
  rated_games INT NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (season, user_id)
);
CREATE INDEX season_ratings_board ON season_ratings (season, ordinal DESC);

CREATE TABLE user_achievements (
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code       TEXT NOT NULL,
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, code)
);

CREATE TABLE user_topic_stats (
  user_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  topic    TEXT NOT NULL,
  answered INT NOT NULL DEFAULT 0,
  correct  INT NOT NULL DEFAULT 0,
  total_ms BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, topic)
);

CREATE TABLE survival_bests (
  user_id    BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  best       INT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Notifications can also target a chat (weekly digest, announcements).
ALTER TABLE notifications ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE notifications ADD COLUMN chat_id BIGINT;
ALTER TABLE notifications ADD CONSTRAINT notifications_target CHECK (user_id IS NOT NULL OR chat_id IS NOT NULL);

-- One open report per user and question.
CREATE UNIQUE INDEX question_reports_one_open ON question_reports (question_id, user_id) WHERE status = 'OPEN';
