ALTER TABLE users
    ADD COLUMN IF NOT EXISTS user_tag TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS tag_change_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS pronouns TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS accent_color TEXT NOT NULL DEFAULT '#6366f1',
    ADD COLUMN IF NOT EXISTS banner_color TEXT NOT NULL DEFAULT '#1e1b4b',
    ADD COLUMN IF NOT EXISTS avatar_badge TEXT NOT NULL DEFAULT '';

WITH numbered AS (
    SELECT id, ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC) AS rn
    FROM users
    WHERE user_tag = ''
)
UPDATE users u
SET user_tag = LPAD(((1000 + numbered.rn)::int)::text, 4, '0')
FROM numbered
WHERE u.id = numbered.id;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_user_tag_unique ON users (UPPER(user_tag));
