ALTER TABLE users
    DROP COLUMN IF EXISTS presence_settings,
    DROP COLUMN IF EXISTS custom_status_expires_at,
    DROP COLUMN IF EXISTS status_source;
