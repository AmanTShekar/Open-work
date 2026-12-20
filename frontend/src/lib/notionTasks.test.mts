import test from "node:test";
import assert from "node:assert/strict";
import type { TaskDTO } from "./types.ts";
import {
  buildCalendarMonthGrid,
  classifyDeadlineBucket,
  DEFAULT_NOTION_TASK_FILTERS,
  filterNotionTasks,
  formatDocChecklistLine,
  formatRelativeDeadline,
  getDeadlinePresetDate,
  getLinkedDocId,
  getVisibleTaskTags,
  isNotionTaskItem,
  localDateKey,
  makeDocTaskTag,
} from "./notionTasks.ts";

function makeTask(partial: Partial<TaskDTO> & { id: string; title: string }): TaskDTO {
  return {
    work_group_id: "wg1",
    code: "TASK-1",
    description: "",
    issue_type: "task",
    status: "todo",
    priority: "medium",
    story_points: null,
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
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-20T08:00:00Z",
    ...partial,
  };
}

test("classifyDeadlineBucket separates done, overdue, today, upcoming, later, and unscheduled", () => {
  const now = new Date(2026, 11, 20, 14, 0, 0);
  const past = new Date(2026, 11, 19, 18, 0, 0).toISOString();
  const laterToday = new Date(2026, 11, 20, 18, 0, 0).toISOString();
  const inThreeDays = new Date(2026, 11, 23, 18, 0, 0).toISOString();
  const nextMonth = new Date(2027, 0, 15, 18, 0, 0).toISOString();

  assert.equal(classifyDeadlineBucket(past, "done", now), "done");
  assert.equal(classifyDeadlineBucket(null, "todo", now), "unscheduled");
  assert.equal(classifyDeadlineBucket(past, "todo", now), "overdue");
  assert.equal(classifyDeadlineBucket(laterToday, "in_progress", now), "today");
  assert.equal(classifyDeadlineBucket(inThreeDays, "todo", now), "upcoming");
  assert.equal(classifyDeadlineBucket(nextMonth, "todo", now), "later");

  assert.equal(formatRelativeDeadline(past, "todo", now).tone, "danger");
  assert.equal(formatRelativeDeadline(laterToday, "todo", now).shortLabel, "Today");
  assert.equal(formatRelativeDeadline(null, "todo", now).tone, "muted");
});

test("getDeadlinePresetDate resolves today, tomorrow, in_3_days, and next_week consistently", () => {
  const sundayMorning = new Date(2026, 11, 20, 10, 0, 0);
  assert.equal(localDateKey(getDeadlinePresetDate("today", sundayMorning)), "2026-12-20");
  assert.equal(localDateKey(getDeadlinePresetDate("tomorrow", sundayMorning)), "2026-12-21");
  assert.equal(localDateKey(getDeadlinePresetDate("in_3_days", sundayMorning)), "2026-12-23");
  assert.equal(localDateKey(getDeadlinePresetDate("next_week", sundayMorning)), "2026-12-21");

  const mondayMorning = new Date(2026, 11, 21, 9, 0, 0);
  assert.equal(localDateKey(getDeadlinePresetDate("next_week", mondayMorning)), "2026-12-28");
});

test("buildCalendarMonthGrid places scheduled tasks into matching date cells", () => {
  const now = new Date(2026, 11, 20, 10, 0, 0);
  const t1 = makeTask({ id: "t1", title: "Ship build", due_at: new Date(2026, 11, 20, 18, 0, 0).toISOString() });
  const t2 = makeTask({ id: "t2", title: "No date", due_at: null });

  const cells = buildCalendarMonthGrid(2026, 11, [t1, t2], now);
  assert.equal(cells.length % 7, 0);
  const todayCell = cells.find((c) => c.dateKey === "2026-12-20");
  assert.ok(todayCell);
  assert.equal(todayCell.isToday, true);
  assert.equal(todayCell.tasks.length, 1);
  assert.equal(todayCell.tasks[0].id, "t1");
});

test("doc task tag helpers round-trip linked doc IDs cleanly and filter visible tags", () => {
  const docTag = makeDocTaskTag("page-123");
  const tags = [docTag, "design", "urgent"];
  assert.equal(getLinkedDocId(tags), "page-123");
  assert.deepEqual(getVisibleTaskTags(tags), ["design", "urgent"]);

  const line = formatDocChecklistLine("Record walkthrough", ["aman", "lino"], new Date(2026, 11, 22, 18, 0, 0).toISOString());
  assert.ok(line.includes("Record walkthrough"));
  assert.ok(line.includes("@aman, @lino"));
  assert.ok(line.includes("Due Dec 22"));
});

test("isNotionTaskItem and filterNotionTasks exclude Jira epics, stories, bugs, sprints, points, and subtasks", () => {
  const notionTask = makeTask({ id: "n1", title: "Draft Q1 roadmap", tags: ["planning", makeDocTaskTag("p1")] });
  const completedTask = makeTask({ id: "n2", title: "Book travel", status: "done", assignee_ids: ["u1"], priority: "high" });
  const jiraStory = makeTask({ id: "j1", title: "User auth flow", issue_type: "story" });
  const jiraBug = makeTask({ id: "j2", title: "Fix crash", issue_type: "bug" });
  const jiraEpic = makeTask({ id: "j3", title: "Platform launch", issue_type: "epic" });
  const subtask = makeTask({ id: "s1", title: "Write tests", issue_type: "subtask", parent_task_id: "n1" });
  const sprintTask = makeTask({ id: "j4", title: "Sprint deliverable", issue_type: "task", sprint_id: "sp1" });
  const extJiraTask = makeTask({ id: "j5", title: "Synced item", issue_type: "task", external_jira_key: "PROJ-9" });
  const pointedTask = makeTask({ id: "j6", title: "Estimated task", issue_type: "task", story_points: 5 });

  assert.equal(isNotionTaskItem(notionTask), true);
  assert.equal(isNotionTaskItem(completedTask), true);
  for (const excluded of [jiraStory, jiraBug, jiraEpic, subtask, sprintTask, extJiraTask, pointedTask]) {
    assert.equal(isNotionTaskItem(excluded), false, `expected ${excluded.id} to be excluded`);
  }

  const all = [notionTask, completedTask, jiraStory, jiraBug, jiraEpic, subtask, sprintTask, extJiraTask, pointedTask];
  assert.deepEqual(
    filterNotionTasks(all, DEFAULT_NOTION_TASK_FILTERS).map((t) => t.id),
    ["n1", "n2"]
  );
  assert.deepEqual(
    filterNotionTasks(all, { ...DEFAULT_NOTION_TASK_FILTERS, query: "planning" }).map((t) => t.id),
    ["n1"]
  );
  assert.deepEqual(
    filterNotionTasks(all, { ...DEFAULT_NOTION_TASK_FILTERS, assigneeId: "__unassigned__" }).map((t) => t.id),
    ["n1"]
  );
  assert.deepEqual(
    filterNotionTasks(all, { ...DEFAULT_NOTION_TASK_FILTERS, status: "done", priority: "high" }).map((t) => t.id),
    ["n2"]
  );
});
