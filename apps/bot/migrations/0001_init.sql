-- IMAT Quiz Arena — initial schema (all tables from the build prompt §5, some used from later stages).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS ltree;

CREATE TYPE admin_role AS ENUM ('OWNER', 'ADMIN', 'MODERATOR');
CREATE TYPE question_status AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED', 'RETIRED');
CREATE TYPE question_source AS ENUM ('ADMIN', 'USER', 'IMPORT');
CREATE TYPE game_mode AS ENUM ('CLASSIC', 'MINIAPP');
CREATE TYPE game_status AS ENUM ('LOBBY', 'RUNNING', 'FINISHED', 'CANCELLED', 'ABORTED');
CREATE TYPE flag_status AS ENUM ('OPEN', 'CLEARED', 'CONFIRMED');
CREATE TYPE report_status AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');
CREATE TYPE season_status AS ENUM ('PLANNED', 'ACTIVE', 'CLOSED');

CREATE TABLE users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tg_user_id    BIGINT NOT NULL UNIQUE,
  username      TEXT,
  first_name    TEXT NOT NULL DEFAULT '',
  last_name     TEXT,
  language_code TEXT,
  xp            INT NOT NULL DEFAULT 0 CHECK (xp >= 0),
  level         INT NOT NULL DEFAULT 1,
  is_banned     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE groups (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tg_chat_id BIGINT NOT NULL UNIQUE,
  title      TEXT NOT NULL DEFAULT '',
  type       TEXT NOT NULL,
  settings   JSONB NOT NULL DEFAULT '{}'::jsonb,
  timezone   TEXT NOT NULL DEFAULT 'Asia/Tehran',
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  added_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE group_members_seen (
  group_id      BIGINT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE admins (
  user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  role    admin_role NOT NULL
);

CREATE TABLE topics (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  parent_id   BIGINT REFERENCES topics(id),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL,
  path        LTREE NOT NULL UNIQUE,
  sort_order  INT NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ
);
CREATE INDEX topics_path_gist ON topics USING GIST (path);

CREATE TABLE media (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sha256      TEXT NOT NULL UNIQUE,
  mime        TEXT NOT NULL,
  bytes       INT NOT NULL,
  width       INT,
  height      INT,
  storage_key TEXT NOT NULL,
  tg_file_id  TEXT
);

CREATE TABLE questions (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic_id           BIGINT NOT NULL REFERENCES topics(id),
  status             question_status NOT NULL DEFAULT 'DRAFT',
  source             question_source NOT NULL,
  author_user_id     BIGINT REFERENCES users(id),
  current_version_id BIGINT,
  difficulty         SMALLINT CHECK (difficulty BETWEEN 1 AND 5),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX questions_topic_status ON questions (topic_id, status);

CREATE TABLE question_versions (
  id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id       BIGINT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  version           INT NOT NULL,
  text              TEXT NOT NULL,
  text_normalized   TEXT NOT NULL,
  image_media_id    BIGINT REFERENCES media(id),
  options           JSONB NOT NULL, -- [{id, text}] 3..7
  correct_option_id TEXT NOT NULL,
  explanation       TEXT,
  created_by        BIGINT REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (question_id, version),
  CHECK (jsonb_typeof(options) = 'array' AND jsonb_array_length(options) BETWEEN 3 AND 7)
);
CREATE INDEX question_versions_trgm ON question_versions USING GIN (text_normalized gin_trgm_ops);
ALTER TABLE questions
  ADD CONSTRAINT questions_current_version_fk FOREIGN KEY (current_version_id) REFERENCES question_versions(id);

CREATE TABLE question_stats (
  question_id  BIGINT PRIMARY KEY REFERENCES questions(id) ON DELETE CASCADE,
  shown        INT NOT NULL DEFAULT 0,
  correct      INT NOT NULL DEFAULT 0,
  avg_ms       INT NOT NULL DEFAULT 0,
  reports_open INT NOT NULL DEFAULT 0
);

CREATE TABLE question_reports (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  question_id BIGINT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  reason      TEXT NOT NULL,
  status      report_status NOT NULL DEFAULT 'OPEN',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE render_cache (
  key        TEXT PRIMARY KEY, -- hash(question_version, option_order, variant, theme)
  tg_file_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE seasons (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name      TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at   TIMESTAMPTZ NOT NULL,
  status    season_status NOT NULL DEFAULT 'PLANNED'
);

CREATE TABLE games (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  short_id         TEXT NOT NULL UNIQUE,
  group_id         BIGINT NOT NULL REFERENCES groups(id),
  mode             game_mode NOT NULL DEFAULT 'CLASSIC',
  status           game_status NOT NULL DEFAULT 'LOBBY',
  settings         JSONB NOT NULL,
  starter_user_id  BIGINT NOT NULL REFERENCES users(id),
  lobby_message_id BIGINT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  rated            BOOLEAN NOT NULL DEFAULT FALSE,
  season_id        BIGINT REFERENCES seasons(id),
  end_reason       TEXT
);
CREATE INDEX games_group_status ON games (group_id, status);

CREATE TABLE game_players (
  game_id       BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id       BIGINT NOT NULL REFERENCES users(id),
  joined_at     TIMESTAMPTZ NOT NULL,
  final_rank    INT,
  points        INT NOT NULL DEFAULT 0,
  correct       INT NOT NULL DEFAULT 0,
  answered      INT NOT NULL DEFAULT 0,
  avg_ms        INT,
  xp_gained     INT NOT NULL DEFAULT 0,
  rating_before JSONB,
  rating_after  JSONB,
  PRIMARY KEY (game_id, user_id)
);
CREATE INDEX game_players_user ON game_players (user_id, game_id DESC);

CREATE TABLE game_questions (
  game_id             BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  q_index             INT NOT NULL,
  question_version_id BIGINT NOT NULL REFERENCES question_versions(id),
  option_order        JSONB NOT NULL,
  opened_at           TIMESTAMPTZ,
  closed_at           TIMESTAMPTZ,
  message_id          BIGINT,
  PRIMARY KEY (game_id, q_index)
);

CREATE TABLE answers (
  game_id     BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  q_index     INT NOT NULL,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  option_id   TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  latency_ms  INT NOT NULL,
  correct     BOOLEAN NOT NULL,
  points      INT NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, q_index, user_id) -- first answer wins
);

CREATE TABLE game_events (
  id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  game_id BIGINT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  type    TEXT NOT NULL,
  payload JSONB NOT NULL,
  at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX game_events_game ON game_events (game_id, id);

CREATE TABLE ratings (
  user_id        BIGINT NOT NULL REFERENCES users(id),
  season_id      BIGINT NOT NULL REFERENCES seasons(id),
  mu             DOUBLE PRECISION NOT NULL,
  sigma          DOUBLE PRECISION NOT NULL,
  ordinal        DOUBLE PRECISION NOT NULL,
  rated_games    INT NOT NULL DEFAULT 0,
  placement_done BOOLEAN NOT NULL DEFAULT FALSE,
  tier           TEXT,
  division       SMALLINT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, season_id)
);

CREATE TABLE season_results (
  season_id  BIGINT NOT NULL REFERENCES seasons(id),
  user_id    BIGINT NOT NULL REFERENCES users(id),
  final_rank INT NOT NULL,
  tier       TEXT,
  badges     JSONB NOT NULL DEFAULT '[]'::jsonb,
  PRIMARY KEY (season_id, user_id)
);

CREATE TABLE badges (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE user_badges (
  user_id    BIGINT NOT NULL REFERENCES users(id),
  badge_id   BIGINT NOT NULL REFERENCES badges(id),
  awarded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, badge_id)
);

CREATE TABLE user_flags (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  kind        TEXT NOT NULL,
  evidence    JSONB NOT NULL DEFAULT '{}'::jsonb,
  status      flag_status NOT NULL DEFAULT 'OPEN',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by BIGINT REFERENCES users(id)
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
