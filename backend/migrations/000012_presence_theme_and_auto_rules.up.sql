ALTER TABLE users
    ADD COLUMN IF NOT EXISTS status_source TEXT NOT NULL DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS custom_status_expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS presence_settings JSONB NOT NULL DEFAULT '{}'::jsonb;
