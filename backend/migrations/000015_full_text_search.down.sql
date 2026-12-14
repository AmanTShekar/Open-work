DROP INDEX IF EXISTS idx_users_name_trgm;
DROP INDEX IF EXISTS idx_assets_name_trgm;
DROP INDEX IF EXISTS idx_tasks_title_trgm;
DROP INDEX IF EXISTS idx_pages_title_trgm;
DROP INDEX IF EXISTS idx_messages_fts;
DROP INDEX IF EXISTS idx_task_comments_fts;
DROP INDEX IF EXISTS idx_tasks_fts;
DROP INDEX IF EXISTS idx_pages_fts;

DROP FUNCTION IF EXISTS ow_extract_task_tags(JSONB);
DROP FUNCTION IF EXISTS ow_extract_page_text(JSONB);
