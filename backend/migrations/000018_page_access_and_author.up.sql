-- Granular Visibility & Role/Author Edit Rights on Notion Docs & Sheets
ALTER TABLE pages
    ADD COLUMN IF NOT EXISTS access_scope TEXT NOT NULL DEFAULT 'group' CHECK (access_scope IN ('group', 'role_level', 'author_only')),
    ADD COLUMN IF NOT EXISTS min_role_position INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS allowed_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS edit_scope TEXT NOT NULL DEFAULT 'group' CHECK (edit_scope IN ('group', 'roles', 'author_only')),
    ADD COLUMN IF NOT EXISTS edit_min_role_position INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS edit_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_pages_access_scope
    ON pages(work_group_id, access_scope)
    WHERE deleted_at IS NULL;
