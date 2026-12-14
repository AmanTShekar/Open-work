-- Phase 2: Creative Media Assets, Versioning, Visual/Timestamp Annotations & Encrypted Drive Tokens

CREATE TABLE assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
    page_id UUID REFERENCES pages(id) ON DELETE SET NULL,
    version_group_id UUID NOT NULL DEFAULT gen_random_uuid(),
    version_number INT NOT NULL DEFAULT 1,
    source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'gdrive')),
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    size_bytes BIGINT NOT NULL DEFAULT 0,
    storage_key TEXT NOT NULL DEFAULT '',
    thumbnail_key TEXT NOT NULL DEFAULT '',
    drive_file_id TEXT NOT NULL DEFAULT '',
    drive_web_url TEXT NOT NULL DEFAULT '',
    approval_status TEXT NOT NULL DEFAULT 'draft' CHECK (approval_status IN ('draft', 'in_review', 'approved', 'changes_requested')),
    zip_manifest JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);
CREATE INDEX idx_assets_work_group ON assets(work_group_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_assets_task_id ON assets(task_id) WHERE deleted_at IS NULL AND task_id IS NOT NULL;
CREATE INDEX idx_assets_version_group ON assets(version_group_id, version_number DESC) WHERE deleted_at IS NULL;

CREATE TABLE media_annotations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('pin', 'timestamp', 'comment')),
    x_percent DOUBLE PRECISION,
    y_percent DOUBLE PRECISION,
    timestamp_ms BIGINT,
    body TEXT NOT NULL,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_media_annotations_asset ON media_annotations(asset_id, created_at ASC);

CREATE TABLE oauth_tokens (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    access_token_enc BYTEA NOT NULL,
    refresh_token_enc BYTEA NOT NULL DEFAULT ''::bytea,
    expires_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, provider)
);
