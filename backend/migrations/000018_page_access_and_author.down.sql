DROP INDEX IF EXISTS idx_pages_access_scope;

ALTER TABLE pages
    DROP COLUMN IF EXISTS edit_role_ids,
    DROP COLUMN IF EXISTS edit_min_role_position,
    DROP COLUMN IF EXISTS edit_scope,
    DROP COLUMN IF EXISTS allowed_role_ids,
    DROP COLUMN IF EXISTS min_role_position,
    DROP COLUMN IF EXISTS access_scope;
