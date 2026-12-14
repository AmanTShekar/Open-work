-- Phase 7: Channel message pinning & enhanced chat search
ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS pinned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_messages_pinned
    ON messages(channel_id, pinned_at DESC)
    WHERE is_pinned = TRUE AND deleted_at IS NULL;
