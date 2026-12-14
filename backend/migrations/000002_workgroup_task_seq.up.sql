ALTER TABLE work_groups
    ADD COLUMN IF NOT EXISTS task_seq INT NOT NULL DEFAULT 0;

UPDATE work_groups wg
SET task_seq = COALESCE((SELECT COUNT(*) FROM tasks t WHERE t.work_group_id = wg.id), 0);
