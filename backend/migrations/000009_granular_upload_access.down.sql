DROP INDEX IF EXISTS idx_assets_channel_id;

ALTER TABLE assets
    DROP COLUMN IF EXISTS edit_min_role_position,
    DROP COLUMN IF EXISTS allowed_role_ids,
    DROP COLUMN IF EXISTS min_role_position,
    DROP COLUMN IF EXISTS access_scope,
    DROP COLUMN IF EXISTS channel_id;
