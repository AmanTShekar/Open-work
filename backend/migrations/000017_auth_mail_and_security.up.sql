-- Robust Email Verification, Password Reset Tokens, and Encrypted Org Mail Service Config

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;

-- Existing accounts created prior to this migration stay verified so current logins are unaffected.
UPDATE users SET email_verified = TRUE, email_verified_at = COALESCE(email_verified_at, created_at) WHERE email_verified = FALSE;

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS smtp_config_enc BYTEA,
    ADD COLUMN IF NOT EXISTS require_email_verification BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE auth_email_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('password_reset', 'email_verify')),
    code_hash TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    attempts INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_auth_email_tokens_lookup ON auth_email_tokens(email, purpose, created_at DESC);
CREATE INDEX idx_auth_email_tokens_token ON auth_email_tokens(token_hash);
