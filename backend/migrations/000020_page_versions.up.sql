CREATE TABLE IF NOT EXISTS page_versions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id        UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  work_group_id  UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
  title          TEXT NOT NULL,
  icon           TEXT NOT NULL DEFAULT 'doc',
  doc_type       TEXT NOT NULL DEFAULT 'doc',
  content_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
  saved_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  saved_by_name  TEXT NOT NULL DEFAULT '',
  reason         TEXT NOT NULL DEFAULT 'manual',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_page_versions_page_created
  ON page_versions (page_id, created_at DESC);
