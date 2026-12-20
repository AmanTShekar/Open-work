import type { TaskDTO, TaskPriority, TaskStatus } from "./types.ts";

export type DeadlinePresetKey = "today" | "tomorrow" | "in_3_days" | "next_week";

export type DeadlineBucket =
  | "overdue"
  | "today"
  | "upcoming"
  | "later"
  | "unscheduled"
  | "done";

export interface CalendarCell {
  date: Date;
  dateKey: string;
  inCurrentMonth: boolean;
  isToday: boolean;
  tasks: TaskDTO[];
}

export const DOC_TASK_TAG_PREFIX = "doc:";

export interface NotionTaskFilterState {
  query: string;
  priority: "" | TaskPriority;
  assigneeId: string;
  status?: "" | TaskStatus;
}

export const DEFAULT_NOTION_TASK_FILTERS: NotionTaskFilterState = {
  query: "",
  priority: "",
  assigneeId: "",
  status: "",
};

/**
 * Returns true only for standalone Notion-style tasks (excluding Jira epics, stories,
 * bugs, subtasks, sprint-scheduled items, story-pointed items, and Jira-synced keys).
 */
export function isNotionTaskItem(task: TaskDTO): boolean {
  if ((task.issue_type || "task") !== "task") return false;
  if (task.sprint_id) return false;
  if (task.external_jira_key && task.external_jira_key.trim() !== "") return false;
  if (task.story_points !== null && task.story_points !== undefined) return false;
  return true;
}

/** Filters strictly Notion-style tasks by title/notes/tags, priority, assignee, and status. */
export function filterNotionTasks(
  tasks: TaskDTO[],
  filters: NotionTaskFilterState
): TaskDTO[] {
  const q = filters.query.trim().toLowerCase();
  return tasks.filter((t) => {
    if (!isNotionTaskItem(t)) return false;
    if (filters.status && t.status !== filters.status) return false;
    if (filters.priority && t.priority !== filters.priority) return false;
    if (filters.assigneeId) {
      if (filters.assigneeId === "__unassigned__") {
        if ((t.assignee_ids?.length || 0) > 0) return false;
      } else if (!(t.assignee_ids || []).includes(filters.assigneeId)) {
        return false;
      }
    }
    if (q) {
      const hay = [
        t.title,
        t.description || "",
        ...getVisibleTaskTags(t.tags),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function makeDocTaskTag(pageId: string): string {
  return `${DOC_TASK_TAG_PREFIX}${pageId}`;
}

export function getLinkedDocId(tags?: string[] | null): string | null {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (tag.startsWith(DOC_TASK_TAG_PREFIX) && tag.length > DOC_TASK_TAG_PREFIX.length) {
      return tag.slice(DOC_TASK_TAG_PREFIX.length);
    }
  }
  return null;
}

export function getVisibleTaskTags(tags?: string[] | null): string[] {
  if (!Array.isArray(tags)) return [];
  return tags.filter((tag) => !tag.startsWith(DOC_TASK_TAG_PREFIX));
}

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Converts an ISO timestamp to `YYYY-MM-DDTHH:mm` for `<input type="datetime-local" />`. */
export function toLocalDateTimeInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Resolves a YYYY-MM-DD date string to 18:00 local time ISO string. */
export function dateKeyToEndOfWorkdayIso(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return new Date().toISOString();
  const target = new Date(y, m - 1, d, 18, 0, 0, 0);
  return target.toISOString();
}

export function getDeadlinePresetDate(preset: DeadlinePresetKey, now = new Date()): Date {
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0, 0);
  if (preset === "today") {
    if (now.getHours() >= 18) {
      target.setHours(23, 59, 0, 0);
    }
    return target;
  }
  if (preset === "tomorrow") {
    target.setDate(target.getDate() + 1);
    return target;
  }
  if (preset === "in_3_days") {
    target.setDate(target.getDate() + 3);
    return target;
  }
  // next_week -> next Monday at 18:00 (or +7 days if today is Monday)
  const day = target.getDay();
  const daysUntilMonday = day === 1 ? 7 : (8 - day) % 7 || 7;
  target.setDate(target.getDate() + daysUntilMonday);
  return target;
}

export function getDeadlinePresetIso(preset: DeadlinePresetKey, now = new Date()): string {
  return getDeadlinePresetDate(preset, now).toISOString();
}

export function classifyDeadlineBucket(
  dueAt: string | null | undefined,
  status: TaskStatus,
  now = new Date()
): DeadlineBucket {
  if (status === "done") return "done";
  if (!dueAt) return "unscheduled";

  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return "unscheduled";

  if (due.getTime() < now.getTime()) return "overdue";

  const todayKey = localDateKey(now);
  if (localDateKey(due) === todayKey) return "today";

  const sevenDaysEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7, 23, 59, 59, 999);
  if (due.getTime() <= sevenDaysEnd.getTime()) return "upcoming";

  return "later";
}

export function formatRelativeDeadline(
  dueAt: string | null | undefined,
  status: TaskStatus,
  now = new Date()
): { label: string; shortLabel: string; tone: "danger" | "amber" | "sky" | "emerald" | "muted" } {
  if (!dueAt) {
    return { label: "No deadline", shortLabel: "Set date", tone: "muted" };
  }
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) {
    return { label: "No deadline", shortLabel: "Set date", tone: "muted" };
  }

  const dateText = due.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const timeText = due.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  if (status === "done") {
    return { label: `Completed (${dateText})`, shortLabel: dateText, tone: "emerald" };
  }

  const bucket = classifyDeadlineBucket(dueAt, status, now);
  if (bucket === "overdue") {
    return { label: `Overdue · ${dateText}`, shortLabel: `Overdue (${dateText})`, tone: "danger" };
  }
  if (bucket === "today") {
    return { label: `Today · ${timeText}`, shortLabel: "Today", tone: "amber" };
  }

  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (localDateKey(due) === localDateKey(tomorrow)) {
    return { label: `Tomorrow · ${timeText}`, shortLabel: "Tomorrow", tone: "sky" };
  }

  if (bucket === "upcoming") {
    const weekday = due.toLocaleDateString(undefined, { weekday: "short" });
    return { label: `${weekday}, ${dateText}`, shortLabel: `${weekday} ${dateText}`, tone: "sky" };
  }

  return { label: `${dateText} · ${timeText}`, shortLabel: dateText, tone: "muted" };
}

export function buildCalendarMonthGrid(
  year: number,
  monthIndex: number,
  tasks: TaskDTO[],
  now = new Date()
): CalendarCell[] {
  const todayKey = localDateKey(now);
  const byDate = new Map<string, TaskDTO[]>();
  for (const task of tasks) {
    if (!task.due_at) continue;
    const d = new Date(task.due_at);
    if (Number.isNaN(d.getTime())) continue;
    const key = localDateKey(d);
    const list = byDate.get(key) || [];
    list.push(task);
    byDate.set(key, list);
  }

  for (const list of byDate.values()) {
    list.sort((a, b) => new Date(a.due_at!).getTime() - new Date(b.due_at!).getTime());
  }

  const firstOfMonth = new Date(year, monthIndex, 1);
  const lastOfMonth = new Date(year, monthIndex + 1, 0);
  const startOffset = firstOfMonth.getDay(); // 0=Sun..6=Sat
  const totalDays = startOffset + lastOfMonth.getDate();
  const cellCount = Math.ceil(totalDays / 7) * 7;

  const gridStart = new Date(year, monthIndex, 1 - startOffset);
  const cells: CalendarCell[] = [];
  for (let i = 0; i < cellCount; i++) {
    const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    const key = localDateKey(cellDate);
    cells.push({
      date: cellDate,
      dateKey: key,
      inCurrentMonth: cellDate.getMonth() === monthIndex,
      isToday: key === todayKey,
      tasks: byDate.get(key) || [],
    });
  }
  return cells;
}

export function formatDocChecklistLine(
  title: string,
  assigneeHandles: string[],
  dueAt?: string | null
): string {
  const parts = [title.trim()];
  if (assigneeHandles.length > 0) {
    parts.push(`(${assigneeHandles.map((h) => `@${h}`).join(", ")})`);
  }
  if (dueAt) {
    const d = new Date(dueAt);
    if (!Number.isNaN(d.getTime())) {
      parts.push(`— Due ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`);
    }
  }
  return parts.join(" ");
}
