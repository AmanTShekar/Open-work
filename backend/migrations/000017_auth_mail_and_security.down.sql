DROP TABLE IF EXISTS auth_email_tokens;
ALTER TABLE organizations
    DROP COLUMN IF EXISTS require_email_verification,
    DROP COLUMN IF EXISTS smtp_config_enc;
ALTER TABLE users
    DROP COLUMN IF EXISTS email_verified_at,
    DROP COLUMN IF EXISTS email_verified;
