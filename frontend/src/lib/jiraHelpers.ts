import type { IssueType, TaskDTO, TaskPriority, TaskStatus } from "./types";

export const ISSUE_TYPE_META: {
  type: IssueType;
  label: string;
  badgeClass: string;
  dotColor: string;
}[] = [
  {
    type: "epic",
    label: "Epic",
    badgeClass: "border-purple-500/40 bg-purple-500/15 text-purple-200",
    dotColor: "#a855f7",
  },
  {
    type: "story",
    label: "Story",
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
    dotColor: "#10b981",
  },
  {
    type: "task",
    label: "Task",
    badgeClass: "border-sky-500/40 bg-sky-500/15 text-sky-200",
    dotColor: "#0ea5e9",
  },
  {
    type: "bug",
    label: "Bug",
    badgeClass: "border-red-500/40 bg-red-500/15 text-red-200",
    dotColor: "#ef4444",
  },
  {
    type: "subtask",
    label: "Subtask",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    dotColor: "#a1a1aa",
  },
];

export const STORY_POINT_PRESETS = [1, 2, 3, 5, 8, 13, 21];

export function getIssueTypeMeta(type?: IssueType | string) {
  return ISSUE_TYPE_META.find((t) => t.type === type) || ISSUE_TYPE_META[2];
}

export interface JiraFilterState {
  query: string;
  issueType: "" | IssueType;
  priority: "" | TaskPriority;
  assigneeId: string;
  epicId: string;
  sprintScope: "all" | "backlog" | string; // "all", "backlog", or sprint UUID
}

export const DEFAULT_JIRA_FILTERS: JiraFilterState = {
  query: "",
  issueType: "",
  priority: "",
  assigneeId: "",
  epicId: "",
  sprintScope: "all",
};

export function filterJiraIssues(tasks: TaskDTO[], filters: JiraFilterState): TaskDTO[] {
  const q = filters.query.trim().toLowerCase();
  return tasks.filter((t) => {
    if (filters.sprintScope === "backlog") {
      if (t.sprint_id) return false;
    } else if (filters.sprintScope !== "all") {
      if (t.sprint_id !== filters.sprintScope) return false;
    }
    if (filters.issueType && (t.issue_type || "task") !== filters.issueType) return false;
    if (filters.priority && t.priority !== filters.priority) return false;
    if (filters.assigneeId) {
      if (filters.assigneeId === "__unassigned__") {
        if ((t.assignee_ids?.length || 0) > 0) return false;
      } else if (!(t.assignee_ids || []).includes(filters.assigneeId)) {
        return false;
      }
    }
    if (filters.epicId && t.parent_task_id !== filters.epicId && t.id !== filters.epicId) {
      return false;
    }
    if (q) {
      const hay = [
        t.code,
        t.title,
        t.external_jira_key || "",
        ...(t.tags || []),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface SprintStatsSummary {
  totalIssues: number;
  doneIssues: number;
  totalPoints: number;
  donePoints: number;
  pctPoints: number;
  pctIssues: number;
  pointsByStatus: Record<TaskStatus, number>;
}

export function computeSprintStats(tasks: TaskDTO[]): SprintStatsSummary {
  const pointsByStatus: Record<TaskStatus, number> = {
    backlog: 0,
    todo: 0,
    in_progress: 0,
    in_review: 0,
    done: 0,
  };
  let doneIssues = 0;
  let totalPoints = 0;
  let donePoints = 0;

  for (const t of tasks) {
    const pts = t.story_points ?? 0;
    totalPoints += pts;
    pointsByStatus[t.status] = (pointsByStatus[t.status] || 0) + pts;
    if (t.status === "done") {
      doneIssues += 1;
      donePoints += pts;
    }
  }

  return {
    totalIssues: tasks.length,
    doneIssues,
    totalPoints,
    donePoints,
    pctPoints: totalPoints > 0 ? Math.round((donePoints / totalPoints) * 100) : 0,
    pctIssues: tasks.length > 0 ? Math.round((doneIssues / tasks.length) * 100) : 0,
    pointsByStatus,
  };
}

export interface ParsedJiraCsvPreviewRow {
  title: string;
  issueType: IssueType;
  status: TaskStatus;
  priority: TaskPriority;
  storyPoints: number | null;
  externalKey: string;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

/** Lightweight client-side preview matching backend parseJiraCSV mappings. */
export function previewJiraCsv(csvText: string): { rows: ParsedJiraCsvPreviewRow[]; error?: string } {
  const clean = csvText.replace(/^\uFEFF/, "").trim();
  if (!clean) return { rows: [] };
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows: [], error: "Provide a CSV header row plus at least one issue row." };
  }
  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const findCol = (...names: string[]) => {
    for (const n of names) {
      const idx = headers.indexOf(n);
      if (idx >= 0) return idx;
    }
    return -1;
  };
  const sumIdx = findCol("summary", "title", "issue summary");
  if (sumIdx < 0) {
    return { rows: [], error: 'Missing required "Summary" or "Title" CSV column.' };
  }
  const typeIdx = findCol("issue type", "issuetype", "type");
  const keyIdx = findCol("issue key", "key", "external key");
  const statIdx = findCol("status", "state");
  const prioIdx = findCol("priority");
  const ptsIdx = findCol("story points", "custom field (story points)", "story_points", "points");

  const rows: ParsedJiraCsvPreviewRow[] = [];
  for (let i = 1; i < lines.length && rows.length < 50; i++) {
    const cells = splitCsvLine(lines[i]);
    const title = cells[sumIdx] || "";
    if (!title) continue;
    const rawType = (cells[typeIdx] || "").toLowerCase();
    const issueType: IssueType =
      rawType === "epic"
        ? "epic"
        : rawType.includes("story")
          ? "story"
          : rawType.includes("bug") || rawType.includes("defect")
            ? "bug"
            : rawType.includes("sub")
              ? "subtask"
              : "task";

    const rawSt = (cells[statIdx] || "").toLowerCase();
    const status: TaskStatus = rawSt.includes("backlog")
      ? "backlog"
      : rawSt.includes("progress") || rawSt.includes("doing")
        ? "in_progress"
        : rawSt.includes("review") || rawSt.includes("qa")
          ? "in_review"
          : rawSt.includes("done") || rawSt.includes("closed") || rawSt.includes("resolved")
            ? "done"
            : "todo";

    const rawPr = (cells[prioIdx] || "").toLowerCase();
    const priority: TaskPriority =
      rawPr.includes("highest") || rawPr.includes("critical") || rawPr.includes("urgent")
        ? "urgent"
        : rawPr.includes("high")
          ? "high"
          : rawPr.includes("low")
            ? "low"
            : "medium";

    const ptsRaw = Number(cells[ptsIdx]);
    const storyPoints =
      cells[ptsIdx] && !Number.isNaN(ptsRaw) && ptsRaw >= 0 && ptsRaw <= 100
        ? Math.floor(ptsRaw)
        : null;

    rows.push({
      title,
      issueType,
      status,
      priority,
      storyPoints,
      externalKey: (cells[keyIdx] || "").toUpperCase(),
    });
  }
  return { rows };
}
