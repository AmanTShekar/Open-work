-- Phase 3: Group Channels (Text/Voice/DM), Threaded Messages, Reactions & Live Voice

CREATE TABLE channels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_group_id UUID REFERENCES work_groups(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('text', 'voice', 'dm', 'git_feed')),
    visibility TEXT NOT NULL DEFAULT 'open' CHECK (visibility IN ('open', 'private')),
    name TEXT NOT NULL,
    topic TEXT NOT NULL DEFAULT '',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_channels_work_group ON channels(work_group_id, created_at ASC);

CREATE TABLE channel_members (
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX idx_channel_members_user ON channel_members(user_id);

CREATE TABLE messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    parent_message_id UUID REFERENCES messages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'system', 'git_event', 'asset_share')),
    body TEXT NOT NULL,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    edited_at TIMESTAMPTZ,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_messages_channel ON messages(channel_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_messages_parent ON messages(parent_message_id, created_at ASC) WHERE deleted_at IS NULL AND parent_message_id IS NOT NULL;

CREATE TABLE message_reactions (
    message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id, emoji)
);

-- Seed starter #general text channel and General Voice room for existing Work Groups
INSERT INTO channels (work_group_id, kind, visibility, name, topic, created_by)
SELECT wg.id, 'text', 'open', 'general', 'Team chat and updates', wg.created_by
FROM work_groups wg
WHERE NOT EXISTS (SELECT 1 FROM channels c WHERE c.work_group_id = wg.id AND c.kind = 'text');

INSERT INTO channels (work_group_id, kind, visibility, name, topic, created_by)
SELECT wg.id, 'voice', 'open', 'General Voice', 'Drop-in audio, video & screen sharing', wg.created_by
FROM work_groups wg
WHERE NOT EXISTS (SELECT 1 FROM channels c WHERE c.work_group_id = wg.id AND c.kind = 'voice');
