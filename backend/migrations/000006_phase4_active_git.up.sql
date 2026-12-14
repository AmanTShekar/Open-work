-- Phase 4: Active Git Hub (Gitea Sync, Per-Repo Scoped Access, Inline Code Remarks, Owner Push Audit & Task Linking)

CREATE TABLE git_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    gitea_username TEXT NOT NULL UNIQUE,
    gitea_user_id BIGINT NOT NULL DEFAULT 0,
    gitea_token_enc BYTEA NOT NULL DEFAULT ''::bytea,
    ssh_public_key TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE git_repos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    owner_name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    default_branch TEXT NOT NULL DEFAULT 'main',
    is_private BOOLEAN NOT NULL DEFAULT TRUE,
    protected_branches JSONB NOT NULL DEFAULT '["main"]'::jsonb,
    feed_channel_id UUID REFERENCES channels(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (work_group_id, name)
);
CREATE INDEX idx_git_repos_work_group ON git_repos(work_group_id);

CREATE TABLE git_repo_access (
    repo_id UUID NOT NULL REFERENCES git_repos(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    permission TEXT NOT NULL CHECK (permission IN ('read', 'write', 'maintain')),
    synced_at TIMESTAMPTZ,
    PRIMARY KEY (repo_id, user_id)
);

CREATE TABLE git_code_remarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repo_id UUID NOT NULL REFERENCES git_repos(id) ON DELETE CASCADE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    ref_type TEXT NOT NULL CHECK (ref_type IN ('commit', 'pr', 'file')),
    ref_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    line_number INT NOT NULL DEFAULT 0,
    body TEXT NOT NULL,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_git_remarks_repo_ref ON git_code_remarks(repo_id, ref_type, ref_id);

CREATE TABLE git_push_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    repo_id UUID NOT NULL REFERENCES git_repos(id) ON DELETE CASCADE,
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    actor_username TEXT NOT NULL,
    event_type TEXT NOT NULL,
    branch TEXT NOT NULL DEFAULT '',
    before_sha TEXT NOT NULL DEFAULT '',
    after_sha TEXT NOT NULL DEFAULT '',
    commit_count INT NOT NULL DEFAULT 0,
    commits_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    pr_number INT,
    pr_title TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_git_push_events_group ON git_push_events(work_group_id, created_at DESC);
CREATE INDEX idx_git_push_events_repo ON git_push_events(repo_id, created_at DESC);

CREATE TABLE task_git_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    repo_id UUID NOT NULL REFERENCES git_repos(id) ON DELETE CASCADE,
    commit_sha TEXT NOT NULL DEFAULT '',
    commit_message TEXT NOT NULL DEFAULT '',
    pr_number INT,
    author_username TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_task_git_links_task ON task_git_links(task_id, created_at DESC);
