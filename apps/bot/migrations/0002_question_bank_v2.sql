-- Stage 2: question bank v2 (QUESTION-BANK.md, ARCHITECTURE-V2.md §5). Additive; legacy columns kept.

-- Question status becomes DRAFT / PUBLISHED / ARCHIVED (submission statuses move to `submissions` in Stage 3).
ALTER TABLE questions ALTER COLUMN status DROP DEFAULT;
ALTER TABLE questions ALTER COLUMN status TYPE TEXT USING (
  CASE status::text
    WHEN 'APPROVED' THEN 'PUBLISHED'
    WHEN 'RETIRED' THEN 'ARCHIVED'
    WHEN 'REJECTED' THEN 'ARCHIVED'
    WHEN 'PENDING_REVIEW' THEN 'DRAFT'
    ELSE status::text
  END
);
ALTER TABLE questions ALTER COLUMN status SET DEFAULT 'DRAFT';
ALTER TABLE questions ADD CONSTRAINT questions_status_check CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED'));
DROP TYPE question_status;

ALTER TABLE questions
  ADD COLUMN public_id TEXT,
  ADD COLUMN title TEXT,
  ADD COLUMN source_ref TEXT,
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN archived_at TIMESTAMPTZ,
  ADD COLUMN submission_id BIGINT; -- FK added with the submissions table (Stage 3)
UPDATE questions SET public_id = 'Q-' || lpad(upper(to_hex(id)), 6, '0') WHERE public_id IS NULL;
ALTER TABLE questions ALTER COLUMN public_id SET NOT NULL;
ALTER TABLE questions ADD CONSTRAINT questions_public_id_key UNIQUE (public_id);
UPDATE questions SET archived_at = now() WHERE status = 'ARCHIVED';

-- Versions: `text` holds the Markdown+LaTeX body source; options [{id, text}] hold Markdown too.
ALTER TABLE question_versions
  ADD COLUMN lang TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'fa', 'mixed')),
  ADD COLUMN content_hash TEXT,
  ADD COLUMN change_note TEXT;
UPDATE question_versions
  SET content_hash = md5(text || '|' || options::text || '|' || correct_option_id || '|' || coalesce(explanation, ''))
  WHERE content_hash IS NULL;
ALTER TABLE question_versions ALTER COLUMN content_hash SET NOT NULL;

-- Tags
CREATE TABLE tags (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug       TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE question_tags (
  question_id BIGINT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  tag_id      BIGINT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (question_id, tag_id)
);
CREATE INDEX question_tags_tag ON question_tags (tag_id);

-- Assets (formerly `media`): referenced from content as ![alt](asset:<ref>)
ALTER TABLE media RENAME TO assets;
ALTER TABLE assets
  ADD COLUMN ref TEXT,
  ADD COLUMN storage TEXT NOT NULL DEFAULT 'local' CHECK (storage IN ('local', 's3')),
  ADD COLUMN status TEXT NOT NULL DEFAULT 'CLEAN' CHECK (status IN ('PENDING', 'CLEAN', 'REJECTED')),
  ADD COLUMN uploaded_by BIGINT REFERENCES users(id),
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now();
UPDATE assets SET ref = 'A-' || lpad(upper(to_hex(id)), 6, '0') WHERE ref IS NULL;
ALTER TABLE assets ALTER COLUMN ref SET NOT NULL;
ALTER TABLE assets ADD CONSTRAINT assets_ref_key UNIQUE (ref);

CREATE TABLE question_version_assets (
  version_id BIGINT NOT NULL REFERENCES question_versions(id) ON DELETE CASCADE,
  asset_id   BIGINT NOT NULL REFERENCES assets(id),
  PRIMARY KEY (version_id, asset_id)
);
-- Legacy single image → asset link, and an explicit reference at the end of the body.
INSERT INTO question_version_assets (version_id, asset_id)
  SELECT id, image_media_id FROM question_versions WHERE image_media_id IS NOT NULL
  ON CONFLICT DO NOTHING;
UPDATE question_versions qv
  SET text = qv.text || E'\n\n![](asset:' || a.ref || ')'
  FROM assets a
  WHERE qv.image_media_id = a.id AND position('asset:' || a.ref IN qv.text) = 0;

-- Per-option pick counts (distractor quality)
ALTER TABLE question_stats ADD COLUMN option_picks JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Import previews (upload → validate → preview → commit)
CREATE TABLE question_imports (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uploaded_by  BIGINT REFERENCES users(id),
  file_name    TEXT NOT NULL,
  format       TEXT NOT NULL CHECK (format IN ('csv', 'json', 'xlsx')),
  status       TEXT NOT NULL DEFAULT 'PREVIEW' CHECK (status IN ('PREVIEW', 'COMMITTED', 'DISCARDED')),
  report       JSONB NOT NULL,
  items        JSONB NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  committed_at TIMESTAMPTZ
);

-- Append-only audit log
CREATE TABLE audit_log (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id BIGINT REFERENCES users(id),
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  before        JSONB,
  after         JSONB,
  ip_hash       TEXT,
  at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity ON audit_log (entity_type, entity_id, at DESC);
CREATE INDEX audit_log_actor ON audit_log (actor_user_id, at DESC);
CREATE FUNCTION audit_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE INDEX questions_status_topic ON questions (status, topic_id);
