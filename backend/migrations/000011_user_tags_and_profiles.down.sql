DROP INDEX IF EXISTS idx_users_user_tag_unique;

ALTER TABLE users
    DROP COLUMN IF EXISTS avatar_badge,
    DROP COLUMN IF EXISTS banner_color,
    DROP COLUMN IF EXISTS accent_color,
    DROP COLUMN IF EXISTS pronouns,
    DROP COLUMN IF EXISTS bio,
    DROP COLUMN IF EXISTS tag_change_history,
    DROP COLUMN IF EXISTS user_tag;
