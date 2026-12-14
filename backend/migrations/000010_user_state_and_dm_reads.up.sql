-- Phase 9: User Last-Visited Workspace State & Direct Message Read Receipts
CREATE TABLE IF NOT EXISTS user_workspace_state (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_group_id UUID REFERENCES work_groups(id) ON DELETE SET NULL,
    last_tab TEXT NOT NULL DEFAULT 'chat',
    last_channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
    last_page_id UUID REFERENCES pages(id) ON DELETE SET NULL,
    startup_mode TEXT NOT NULL DEFAULT 'last_visited' CHECK (startup_mode IN ('last_visited', 'public_chat')),
    extra_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS channel_reads (
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_reads_user ON channel_reads(user_id);
