-- Organizations, Shareable/Email Invites, and Discord-style Channel Role Permissions

CREATE TABLE organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    industry TEXT NOT NULL DEFAULT 'Engineering & Product',
    team_size TEXT NOT NULL DEFAULT '1-10',
    accent_color TEXT NOT NULL DEFAULT '#6366f1',
    registration_mode TEXT NOT NULL DEFAULT 'invite_only' CHECK (registration_mode IN ('invite_only', 'open')),
    default_group_id UUID REFERENCES work_groups(id) ON DELETE SET NULL,
    owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE org_invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    work_group_id UUID REFERENCES work_groups(id) ON DELETE CASCADE,
    role_id UUID REFERENCES roles(id) ON DELETE SET NULL,
    email TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    channel_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    max_uses INT NOT NULL DEFAULT 0,
    use_count INT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ,
    email_status TEXT NOT NULL DEFAULT 'link_only' CHECK (email_status IN ('link_only', 'sent', 'manual', 'failed')),
    email_error TEXT NOT NULL DEFAULT '',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_org_invites_code ON org_invites(code);
CREATE INDEX idx_org_invites_group ON org_invites(work_group_id, created_at DESC);

CREATE TABLE channel_roles (
    channel_id UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (channel_id, role_id)
);
CREATE INDEX idx_channel_roles_role ON channel_roles(role_id);
