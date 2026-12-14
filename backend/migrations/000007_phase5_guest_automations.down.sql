DROP TABLE IF EXISTS automation_runs;
DROP TABLE IF EXISTS automation_rules;
DROP TABLE IF EXISTS guest_share_links;
ALTER TABLE media_annotations DROP COLUMN IF EXISTS guest_name;
