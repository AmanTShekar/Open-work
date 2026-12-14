-- Phase 1 Search Parity: PostgreSQL Full-Text Search (tsvector + GIN) & Trigram Indexes

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Extracts readable text leaves from TipTap JSON docs and FortuneSheet cells immutably for indexing.
CREATE OR REPLACE FUNCTION ow_extract_page_text(doc JSONB)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT trim(both ' ' from concat_ws(
    ' ',
    (SELECT string_agg(el, ' ') FROM jsonb_array_elements_text(jsonb_path_query_array(doc, '$.**.text ? (@.type() == "string")')) AS t(el) WHERE length(el) > 0),
    (SELECT string_agg(el, ' ') FROM jsonb_array_elements_text(jsonb_path_query_array(doc, '$.sheets[*].celldata[*].v.m ? (@.type() == "string")')) AS t2(el) WHERE length(el) > 0),
    (SELECT string_agg(el, ' ') FROM jsonb_array_elements_text(jsonb_path_query_array(doc, '$.sheets[*].celldata[*].v.v ? (@.type() == "string" || @.type() == "number")')) AS t3(el) WHERE length(el) > 0)
  ));
$$;

-- Joins JSONB task tags safely for full-text search indexing.
CREATE OR REPLACE FUNCTION ow_extract_task_tags(tags JSONB)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT coalesce((
    SELECT string_agg(el, ' ')
    FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(tags) = 'array' THEN tags ELSE '[]'::jsonb END) AS t(el)
  ), '');
$$;

CREATE INDEX IF NOT EXISTS idx_pages_fts
ON pages USING GIN ((
  setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(ow_extract_page_text(content_json), '')), 'B')
))
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_fts
ON tasks USING GIN ((
  setweight(to_tsvector('english', coalesce(code, '') || ' ' || coalesce(external_jira_key, '') || ' ' || coalesce(title, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(description, '') || ' ' || coalesce(ow_extract_task_tags(tags), '')), 'B')
))
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_task_comments_fts
ON task_comments USING GIN (to_tsvector('english', coalesce(body, '')))
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_messages_fts
ON messages USING GIN (to_tsvector('english', coalesce(body, '')))
WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_pages_title_trgm ON pages USING GIN (title gin_trgm_ops) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_title_trgm ON tasks USING GIN (title gin_trgm_ops) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_assets_name_trgm ON assets USING GIN (file_name gin_trgm_ops) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_users_name_trgm ON users USING GIN (display_name gin_trgm_ops);
