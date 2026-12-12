-- Serverless deployments have no persistent disk: images can live in Postgres.
CREATE TABLE asset_blobs (
  key        TEXT PRIMARY KEY,
  bytes      BYTEA NOT NULL,
  mime       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE assets DROP CONSTRAINT assets_storage_check;
ALTER TABLE assets ADD CONSTRAINT assets_storage_check CHECK (storage IN ('local', 's3', 'db'));

-- Daily Challenge: one finished attempt per player per day.
CREATE TABLE daily_results (
  day         DATE NOT NULL,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  points      INT NOT NULL,
  correct     INT NOT NULL,
  total       INT NOT NULL,
  total_ms    INT NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, user_id)
);
CREATE INDEX daily_results_board ON daily_results (day, points DESC, total_ms);
