-- Phase 8: Granular Upload Access Levels (Channel-Member Scoping & Role Hierarchy Rules)
ALTER TABLE assets
    ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS access_scope TEXT NOT NULL DEFAULT 'group' CHECK (access_scope IN ('group', 'channel', 'role_level')),
    ADD COLUMN IF NOT EXISTS min_role_position INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS allowed_role_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS edit_min_role_position INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_assets_channel_id
    ON assets(channel_id)
    WHERE deleted_at IS NULL AND channel_id IS NOT NULL;

-- Backfill PermViewAssets (1<<16 = 65536) and PermEditAssets (1<<17 = 131072) on existing roles
UPDATE roles
SET permissions = permissions | 65536
WHERE (permissions & 1) <> 0 AND (permissions & 65536) = 0;

UPDATE roles
SET permissions = permissions | 131072
WHERE (permissions & 512) <> 0 AND position >= 60 AND (permissions & 131072) = 0;
