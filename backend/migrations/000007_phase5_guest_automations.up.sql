-- Phase 5: Client Guest Review Links, Guest Feedback Columns, and Workflow Automations

ALTER TABLE media_annotations
    ADD COLUMN IF NOT EXISTS guest_name TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS guest_share_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    token TEXT NOT NULL UNIQUE,
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    asset_id UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    allow_comments BOOLEAN NOT NULL DEFAULT TRUE,
    allow_download BOOLEAN NOT NULL DEFAULT FALSE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    view_count INT NOT NULL DEFAULT 0,
    last_viewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guest_shares_asset ON guest_share_links(asset_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_guest_shares_token ON guest_share_links(token) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS automation_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    trigger_event TEXT NOT NULL CHECK (trigger_event IN ('git.pr_merged', 'git.push', 'asset.approved', 'asset.in_review', 'task.created', 'task.status_changed')),
    condition_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    action_type TEXT NOT NULL CHECK (action_type IN ('post_channel_message', 'move_linked_tasks_status', 'notify_members')),
    action_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    last_triggered_at TIMESTAMPTZ,
    run_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_automation_rules_group ON automation_rules(work_group_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id UUID NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    trigger_event TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('ok', 'error')),
    summary TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_automation_runs_group ON automation_runs(work_group_id, created_at DESC);
