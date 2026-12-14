DROP TABLE IF EXISTS task_comments;

DROP INDEX IF EXISTS idx_tasks_parent;
DROP INDEX IF EXISTS idx_tasks_sprint;

ALTER TABLE tasks
    DROP COLUMN IF EXISTS external_jira_url,
    DROP COLUMN IF EXISTS external_jira_key,
    DROP COLUMN IF EXISTS reporter_id,
    DROP COLUMN IF EXISTS story_points,
    DROP COLUMN IF EXISTS sprint_id,
    DROP COLUMN IF EXISTS issue_type;

DROP INDEX IF EXISTS idx_sprints_one_active;
DROP INDEX IF EXISTS idx_sprints_group;
DROP TABLE IF EXISTS sprints;
