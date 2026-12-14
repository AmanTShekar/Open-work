CREATE TABLE IF NOT EXISTS sprints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    work_group_id UUID NOT NULL REFERENCES work_groups(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'active', 'completed')),
    start_date TIMESTAMPTZ,
    end_date TIMESTAMPTZ,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_sprints_group ON sprints(work_group_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sprints_one_active ON sprints(work_group_id) WHERE status = 'active';

ALTER TABLE tasks
    ADD COLUMN IF NOT EXISTS issue_type TEXT NOT NULL DEFAULT 'task' CHECK (issue_type IN ('epic', 'story', 'task', 'bug', 'subtask')),
    ADD COLUMN IF NOT EXISTS sprint_id UUID REFERENCES sprints(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS story_points INT,
    ADD COLUMN IF NOT EXISTS reporter_id UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS external_jira_key TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS external_jira_url TEXT NOT NULL DEFAULT '';

UPDATE tasks
SET reporter_id = created_by
WHERE reporter_id IS NULL AND created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_sprint ON tasks(sprint_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_parent ON tasks(parent_task_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS task_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id, created_at) WHERE deleted_at IS NULL;
