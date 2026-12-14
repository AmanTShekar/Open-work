import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_JIRA_FILTERS,
  computeSprintStats,
  filterJiraIssues,
  previewJiraCsv,
} from "./jiraHelpers.ts";
import type { TaskDTO } from "./types.ts";

const makeTask = (overrides: Partial<TaskDTO>): TaskDTO => ({
  id: "t1",
  work_group_id: "g1",
  code: "ENG-1",
  title: "Sample issue",
  description: "",
  issue_type: "task",
  status: "todo",
  priority: "medium",
  story_points: 3,
  sprint_id: null,
  position: 0,
  parent_task_id: null,
  reporter_id: null,
  external_jira_key: "",
  external_jira_url: "",
  due_at: null,
  recurrence_rule: "",
  tags: [],
  assignee_ids: [],
  blocked_by_ids: [],
  comment_count: 0,
  subtask_count: 0,
  subtask_done_count: 0,
  created_at: "2026-12-09T00:00:00Z",
  updated_at: "2026-12-09T00:00:00Z",
  ...overrides,
});

test("filterJiraIssues filters cleanly by code, external Jira key, type, sprint & assignee", () => {
  const list: TaskDTO[] = [
    makeTask({ id: "1", code: "ENG-1", issue_type: "epic", title: "Auth Epic", sprint_id: null }),
    makeTask({
      id: "2",
      code: "ENG-2",
      issue_type: "story",
      title: "OAuth login",
      sprint_id: "sp-1",
      parent_task_id: "1",
      assignee_ids: ["u-alice"],
      external_jira_key: "PROJ-42",
      status: "done",
      story_points: 5,
    }),
    makeTask({
      id: "3",
      code: "ENG-3",
      issue_type: "bug",
      title: "Fix cookie refresh",
      sprint_id: "sp-1",
      priority: "urgent",
      story_points: 2,
    }),
  ];

  assert.equal(filterJiraIssues(list, { ...DEFAULT_JIRA_FILTERS, query: "PROJ-42" }).length, 1);
  assert.equal(filterJiraIssues(list, { ...DEFAULT_JIRA_FILTERS, sprintScope: "backlog" }).length, 1);
  assert.equal(filterJiraIssues(list, { ...DEFAULT_JIRA_FILTERS, sprintScope: "sp-1" }).length, 2);
  assert.equal(filterJiraIssues(list, { ...DEFAULT_JIRA_FILTERS, issueType: "bug" }).length, 1);
  assert.equal(filterJiraIssues(list, { ...DEFAULT_JIRA_FILTERS, assigneeId: "__unassigned__" }).length, 2);
  assert.equal(filterJiraIssues(list, { ...DEFAULT_JIRA_FILTERS, epicId: "1" }).length, 2);
});

test("computeSprintStats computes completion percentage and points by status", () => {
  const list: TaskDTO[] = [
    makeTask({ id: "1", status: "done", story_points: 5 }),
    makeTask({ id: "2", status: "in_progress", story_points: 3 }),
    makeTask({ id: "3", status: "todo", story_points: 2 }),
  ];
  const stats = computeSprintStats(list);
  assert.equal(stats.totalIssues, 3);
  assert.equal(stats.doneIssues, 1);
  assert.equal(stats.totalPoints, 10);
  assert.equal(stats.donePoints, 5);
  assert.equal(stats.pctPoints, 50);
  assert.equal(stats.pointsByStatus.in_progress, 3);
});

test("previewJiraCsv parses quoted Jira exports", () => {
  const csv = `Summary,Issue Type,Issue key,Status,Priority,Story Points\n"Fix login, token bug",Bug,CORE-99,In Progress,Highest,5`;
  const parsed = previewJiraCsv(csv);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].title, "Fix login, token bug");
  assert.equal(parsed.rows[0].issueType, "bug");
  assert.equal(parsed.rows[0].status, "in_progress");
  assert.equal(parsed.rows[0].priority, "urgent");
  assert.equal(parsed.rows[0].storyPoints, 5);
  assert.equal(parsed.rows[0].externalKey, "CORE-99");
});
