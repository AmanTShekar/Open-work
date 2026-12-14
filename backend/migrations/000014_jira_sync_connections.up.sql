CREATE TABLE IF NOT EXISTS jira_connections (
    work_group_id UUID PRIMARY KEY REFERENCES work_groups(id) ON DELETE CASCADE,
    site_url TEXT NOT NULL,
    account_email TEXT NOT NULL,
    api_token_enc BYTEA NOT NULL,
    project_key TEXT NOT NULL,
    jql_filter TEXT NOT NULL DEFAULT '',
    auto_push BOOLEAN NOT NULL DEFAULT false,
    webhook_secret TEXT NOT NULL DEFAULT '',
    last_synced_at TIMESTAMPTZ,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
