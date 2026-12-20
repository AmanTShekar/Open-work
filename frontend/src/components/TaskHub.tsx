"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bell,
  Bug,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Film,
  GitBranch,
  Kanban,
  Layers,
  LayoutGrid,
  Link2,
  List as ListIcon,
  ListTodo,
  Maximize2,
  MessageSquare,
  Minimize2,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  filterNotionTasks,
  getVisibleTaskTags,
  isNotionTaskItem,
} from "@/lib/notionTasks";
import {
  DEFAULT_JIRA_FILTERS,
  ISSUE_TYPE_META,
  type JiraFilterState,
  STORY_POINT_PRESETS,
  computeSprintStats,
  filterJiraIssues,
} from "@/lib/jiraHelpers";
import type {
  IssueType,
  JiraConnectionDTO,
  SprintDTO,
  TaskDTO,
  TaskPriority,
  TaskStatus,
  UserSummary,
} from "@/lib/types";
import { IssueTypeBadge, JiraIssueIcon } from "./JiraIssueIcon";
import { JiraIssueModal } from "./JiraIssueModal";
import { JiraSyncModal } from "./JiraSyncModal";
import { NotionTaskModal } from "./NotionTaskModal";
import {
  DeadlinesCalendarHub,
  InlineAssigneePicker,
  InlineDeadlinePicker,
  NotionTaskDatabaseView,
} from "./NotionTaskViews";
import {
  CompleteSprintModal,
  ImportJiraCsvModal,
  StartSprintModal,
} from "./JiraSprintAndImportModals";

interface TaskHubProps {
  groupId: string;
  mode?: "notion" | "jira";
  tasks: TaskDTO[];
  users: UserSummary[];
  canManage: boolean;
  focusIssueRequest?: { issueId: string; seq: number } | null;
  onTasksChanged: () => void;
  onSwitchMode?: (mode: "notion" | "jira") => void;
  onOpenDoc?: (pageId: string) => void;
  onOpenTaskMedia?: (taskId: string) => void;
}

const COLUMNS: { key: TaskStatus; label: string; dotClass: string }[] = [
  { key: "backlog", label: "Backlog", dotClass: "bg-zinc-400" },
  { key: "todo", label: "To Do", dotClass: "bg-sky-400" },
  { key: "in_progress", label: "In Progress", dotClass: "bg-amber-400" },
  { key: "in_review", label: "In Review", dotClass: "bg-indigo-400" },
  { key: "done", label: "Done", dotClass: "bg-emerald-400" },
];

const PRIORITY_BADGE: Record<TaskPriority, string> = {
  low: "border-zinc-700 bg-zinc-900 text-zinc-200",
  medium: "border-sky-500/35 bg-sky-500/15 text-sky-200",
  high: "border-amber-500/35 bg-amber-500/15 text-amber-200",
  urgent: "border-red-500/40 bg-red-500/15 text-red-200",
};

export function TaskHub({
  groupId,
  mode = "notion",
  tasks,
  users,
  canManage,
  focusIssueRequest = null,
  onTasksChanged,
  onSwitchMode,
  onOpenDoc,
  onOpenTaskMedia,
}: TaskHubProps) {
  const [notionView, setNotionView] = useState<"notion" | "deadlines">("notion");
  const [jiraView, setJiraView] = useState<"kanban" | "backlog" | "list">("kanban");
  const [notionStatusFilter, setNotionStatusFilter] = useState<"" | TaskStatus>("");
  const view = mode === "jira" ? jiraView : notionView;

  function setView(next: "notion" | "deadlines" | "kanban" | "backlog" | "list") {
    if (next === "notion" || next === "deadlines") {
      setNotionView(next);
      if (mode !== "notion") onSwitchMode?.("notion");
    } else {
      setJiraView(next);
      if (mode !== "jira") onSwitchMode?.("jira");
    }
  }
  const [sprints, setSprints] = useState<SprintDTO[]>([]);
  const [filters, setFilters] = useState<JiraFilterState>(DEFAULT_JIRA_FILTERS);
  const [boardShowAll, setBoardShowAll] = useState(false);
  const [hideEmptyCols, setHideEmptyCols] = useState(false);
  const [collapseEmptyCols, setCollapseEmptyCols] = useState(true);
  const [colOverrides, setColOverrides] = useState<Partial<Record<TaskStatus, boolean>>>({});
  const [maximizedCol, setMaximizedCol] = useState<TaskStatus | null>(null);
  const [quickColKey, setQuickColKey] = useState<TaskStatus | null>(null);
  const [quickColTitle, setQuickColTitle] = useState("");
  const [swimlane, setSwimlane] = useState<"none" | "epic" | "assignee">("none");

  function isColMinimized(colKey: TaskStatus, itemCount: number): boolean {
    if (quickColKey === colKey) return false;
    const override = colOverrides[colKey];
    if (override !== undefined) return !override;
    return collapseEmptyCols && itemCount === 0;
  }

  function toggleColMinimized(colKey: TaskStatus, currentlyMinimized: boolean) {
    setColOverrides((prev) => ({ ...prev, [colKey]: currentlyMinimized }));
    if (!currentlyMinimized && maximizedCol === colKey) {
      setMaximizedCol(null);
    }
  }

  function openQuickAddInCol(colKey: TaskStatus) {
    setColOverrides((prev) => ({ ...prev, [colKey]: true }));
    setQuickColTitle("");
    setQuickColKey((cur) => (cur === colKey ? null : colKey));
  }

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [issueType, setIssueType] = useState<IssueType>("task");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [storyPoints, setStoryPoints] = useState<string>("");
  const [sprintId, setSprintId] = useState<string>("");
  const [parentTaskId, setParentTaskId] = useState<string>("");
  const [extKey, setExtKey] = useState("");
  const [extUrl, setExtUrl] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [recurrence, setRecurrence] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [blockedByIds, setBlockedByIds] = useState<string[]>([]);

  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [startingSprint, setStartingSprint] = useState<SprintDTO | null>(null);
  const [completingSprint, setCompletingSprint] = useState<SprintDTO | null>(null);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [showJiraSync, setShowJiraSync] = useState(false);
  const [jiraConn, setJiraConn] = useState<JiraConnectionDTO | null>(null);

  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);

  const [quickBacklogDrafts, setQuickBacklogDrafts] = useState<Record<string, string>>({});
  const [reminderTaskId, setReminderTaskId] = useState<string | null>(null);
  const [customRemindAt, setCustomRemindAt] = useState("");

  const loadSprints = useCallback(() => {
    api
      .listSprints(groupId)
      .then((res) => setSprints(res.sprints))
      .catch(() => {});
  }, [groupId]);

  useEffect(() => {
    if (mode !== "jira") return;
    loadSprints();
  }, [mode, loadSprints, tasks.length]);

  const loadJiraConnection = useCallback(() => {
    api
      .getJiraConnection(groupId)
      .then((res) => setJiraConn(res))
      .catch(() => {});
  }, [groupId]);

  useEffect(() => {
    if (mode !== "jira") return;
    loadJiraConnection();
  }, [mode, loadJiraConnection]);

  const refreshAll = useCallback(() => {
    onTasksChanged();
    if (mode === "jira") {
      loadSprints();
    }
  }, [mode, onTasksChanged, loadSprints]);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const epics = useMemo(() => tasks.filter((t) => t.issue_type === "epic"), [tasks]);

  const activeSprint = useMemo(() => sprints.find((s) => s.status === "active") || null, [sprints]);
  const plannedSprints = useMemo(() => sprints.filter((s) => s.status === "planned"), [sprints]);
  const completedSprints = useMemo(() => sprints.filter((s) => s.status === "completed"), [sprints]);

  const activeIssue = activeIssueId ? taskMap.get(activeIssueId) || null : null;
  const handledFocusSeqRef = useRef<number>(0);

  useEffect(() => {
    if (!focusIssueRequest || focusIssueRequest.seq === handledFocusSeqRef.current) return;
    if (taskMap.has(focusIssueRequest.issueId)) {
      handledFocusSeqRef.current = focusIssueRequest.seq;
      setActiveIssueId(focusIssueRequest.issueId);
    }
  }, [focusIssueRequest, taskMap]);

  const filteredIssues = useMemo(() => filterJiraIssues(tasks, filters), [tasks, filters]);
  const notionTasks = useMemo(() => tasks.filter(isNotionTaskItem), [tasks]);
  const filteredNotionTasks = useMemo(
    () =>
      filterNotionTasks(tasks, {
        query: filters.query,
        priority: filters.priority,
        assigneeId: filters.assigneeId,
        status: notionStatusFilter,
      }),
    [tasks, filters.query, filters.priority, filters.assigneeId, notionStatusFilter]
  );

  const boardIssues = useMemo(() => {
    if (view !== "kanban" || boardShowAll || filters.sprintScope !== "all" || !activeSprint) {
      return filteredIssues;
    }
    return filteredIssues.filter((t) => t.sprint_id === activeSprint.id);
  }, [view, boardShowAll, filters.sprintScope, activeSprint, filteredIssues]);

  const activeSprintStats = useMemo(() => {
    if (!activeSprint) return computeSprintStats(boardIssues);
    return computeSprintStats(tasks.filter((t) => t.sprint_id === activeSprint.id));
  }, [activeSprint, tasks, boardIssues]);

  function toggleItem(list: string[], setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  function isOverdue(t: TaskDTO) {
    return t.due_at && t.status !== "done" && new Date(t.due_at).getTime() < Date.now();
  }

  function hasActiveBlockers(t: TaskDTO) {
    return (t.blocked_by_ids || []).some((bid) => {
      const dep = taskMap.get(bid);
      return dep && dep.status !== "done";
    });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError("");
    try {
      const parsedPts = storyPoints.trim() === "" ? null : Number(storyPoints);
      await api.createTask(groupId, {
        title: title.trim(),
        description,
        issue_type: issueType,
        priority,
        status,
        story_points: parsedPts,
        sprint_id: sprintId || null,
        parent_task_id: parentTaskId || null,
        external_jira_key: extKey.trim(),
        external_jira_url: extUrl.trim(),
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        recurrence_rule: recurrence,
        tags: tagsRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        assignee_ids: assigneeIds,
        blocked_by_ids: blockedByIds,
      });
      setTitle("");
      setDescription("");
      setIssueType("task");
      setStoryPoints("");
      setParentTaskId("");
      setExtKey("");
      setExtUrl("");
      setDueAt("");
      setRecurrence("");
      setTagsRaw("");
      setAssigneeIds([]);
      setBlockedByIds([]);
      setCreating(false);
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to create issue");
    }
  }

  async function moveStatus(taskId: string, nextStatus: TaskStatus) {
    setError("");
    try {
      await api.updateTask(groupId, taskId, { status: nextStatus });
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to update status");
    }
  }

  async function assignToSprint(taskId: string, targetSprintId: string) {
    setError("");
    try {
      await api.updateTask(groupId, taskId, {
        sprint_id: targetSprintId || null,
        clear_sprint_id: !targetSprintId,
      });
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to move issue to sprint");
    }
  }

  async function deleteTask(taskId: string) {
    setError("");
    try {
      await api.deleteTask(groupId, taskId);
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to delete issue");
    }
  }

  async function handleCreateSprint() {
    setError("");
    try {
      await api.createSprint(groupId, {});
      loadSprints();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to create sprint");
    }
  }

  async function handleDeleteSprint(spId: string) {
    setError("");
    try {
      await api.deleteSprint(groupId, spId);
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to delete sprint");
    }
  }

  async function handleQuickBacklogCreate(bucketKey: string, targetSprintId: string | null) {
    const draftTitle = (quickBacklogDrafts[bucketKey] || "").trim();
    if (!draftTitle) return;
    setError("");
    try {
      await api.createTask(groupId, {
        title: draftTitle,
        issue_type: "story",
        status: targetSprintId ? "todo" : "backlog",
        priority: "medium",
        sprint_id: targetSprintId,
      });
      setQuickBacklogDrafts((prev) => ({ ...prev, [bucketKey]: "" }));
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to add issue");
    }
  }

  async function scheduleCustomReminder(e: React.FormEvent) {
    e.preventDefault();
    if (!reminderTaskId || !customRemindAt) return;
    setError("");
    try {
      await api.addReminder(groupId, reminderTaskId, new Date(customRemindAt).toISOString());
      setReminderTaskId(null);
      setCustomRemindAt("");
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to schedule reminder");
    }
  }

  async function handleQuickNotionCreate(payload: {
    title: string;
    assignee_ids: string[];
    due_at: string | null;
    priority: TaskPriority;
  }) {
    setError("");
    try {
      await api.createTask(groupId, {
        title: payload.title,
        issue_type: "task",
        status: "todo",
        priority: payload.priority,
        due_at: payload.due_at,
        assignee_ids: payload.assignee_ids,
      });
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to create task");
      throw ex;
    }
  }

  async function handleInlineTaskPatch(
    taskId: string,
    patch: {
      status?: TaskStatus;
      priority?: TaskPriority;
      assignee_ids?: string[];
      has_assignees?: boolean;
      due_at?: string | null;
      clear_due_at?: boolean;
    }
  ) {
    setError("");
    try {
      await api.updateTask(groupId, taskId, patch);
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to update task");
    }
  }

  async function handleQuickColumnCreate(colStatus: TaskStatus) {
    const draft = quickColTitle.trim();
    if (!draft) return;
    setError("");
    try {
      await api.createTask(groupId, {
        title: draft,
        issue_type: "task",
        status: colStatus,
        priority: "medium",
        sprint_id: view === "kanban" && activeSprint && !boardShowAll ? activeSprint.id : null,
      });
      setQuickColTitle("");
      setQuickColKey(null);
      refreshAll();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to create issue");
    }
  }

  function applyTaskTemplate(kind: "story" | "bug" | "sprint" | "shoot") {
    if (kind === "story") {
      setIssueType("story");
      setTitle("As a user, I can [capability]");
      setDescription("Acceptance Criteria:\n- [ ] Functional requirement\n- [ ] Verified in local build");
      setPriority("medium");
      setStoryPoints("3");
      setStatus("todo");
      setTagsRaw("story, product");
    } else if (kind === "bug") {
      setIssueType("bug");
      setTitle("Fix: [Short issue summary]");
      setDescription("Steps to reproduce:\n1. ...\nExpected vs actual behavior:\n...");
      setPriority("high");
      setStoryPoints("2");
      setStatus("todo");
      setTagsRaw("bug, triage");
    } else if (kind === "sprint") {
      setIssueType("task");
      setTitle("Sprint Task: [Deliverable]");
      setDescription("Acceptance criteria:\n- Tested locally\n- PR linked with #CODE-N");
      setPriority("medium");
      setStoryPoints("3");
      setStatus("todo");
      setTagsRaw("sprint, engineering");
    } else {
      setIssueType("task");
      setTitle("Video Shoot & Cut: [Campaign Asset]");
      setDescription("Deliverables:\n- Upload rough cut v1 to Media Hub\n- Share review link with client");
      setPriority("medium");
      setStatus("in_progress");
      setTagsRaw("video, review");
    }
  }

  function renderQuickColForm(colKey: TaskStatus, colLabel: string) {
    if (!canManage || quickColKey !== colKey) return null;
    return (
      <div className="rounded-xl border border-zinc-700 bg-zinc-950 p-2.5 space-y-2">
        <input
          type="text"
          autoFocus
          value={quickColTitle}
          onChange={(e) => setQuickColTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void handleQuickColumnCreate(colKey);
            } else if (e.key === "Escape") {
              setQuickColKey(null);
            }
          }}
          placeholder={`Add issue to ${colLabel}...`}
          aria-label={`New issue title for ${colLabel}`}
          className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[13px] text-white placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
        />
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={() => setQuickColKey(null)}
            className="rounded-lg px-2.5 py-1 text-xs text-zinc-300 hover:bg-zinc-800 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleQuickColumnCreate(colKey)}
            className="rounded-lg bg-white hover:bg-zinc-200 px-3 py-1 text-xs font-semibold text-zinc-950 transition"
          >
            Add
          </button>
        </div>
      </div>
    );
  }

  function renderIssueCard(t: TaskDTO) {
    const parentEpic = t.parent_task_id ? taskMap.get(t.parent_task_id) : undefined;
    return (
      <article
        key={t.id}
        draggable={canManage}
        onClick={() => setActiveIssueId(t.id)}
        onDragStart={() => setDragTaskId(t.id)}
        onDragEnd={() => {
          setDragTaskId(null);
          setDragOverCol(null);
        }}
        className={`rounded-2xl border border-zinc-800/90 bg-zinc-950 p-3 sm:p-3.5 space-y-2.5 hover:border-zinc-600 shadow-sm shadow-black/30 transition cursor-pointer ${
          canManage ? "active:cursor-grabbing" : ""
        } ${dragTaskId === t.id ? "opacity-50" : ""}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <JiraIssueIcon issueType={t.issue_type} className="w-4 h-4 shrink-0" />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIssueId(t.id);
              }}
              className="text-xs font-mono font-semibold text-sky-300 hover:text-white transition truncate focus-visible:outline-none focus-visible:underline"
            >
              {t.code}
            </button>
            {t.external_jira_key && (
              <span className="text-[10px] font-mono rounded-md bg-sky-500/12 border border-sky-500/30 px-1.5 py-0.5 text-sky-200 shrink-0">
                {t.external_jira_key}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {t.story_points !== null && t.story_points !== undefined && (
              <span className="text-[11px] font-mono rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">
                {t.story_points}
              </span>
            )}
            <span className={`text-[10px] border px-2 py-0.5 rounded-full uppercase font-semibold ${PRIORITY_BADGE[t.priority]}`}>
              {t.priority}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setActiveIssueId(t.id);
          }}
          className="block w-full text-left text-[14px] font-semibold text-white hover:text-zinc-200 leading-snug line-clamp-2 break-words focus-visible:outline-none focus-visible:underline"
        >
          {t.title}
        </button>

        {parentEpic && (
          <div className="inline-flex items-center gap-1.5 rounded-lg bg-purple-500/15 border border-purple-500/30 px-2 py-0.5 text-[11px] text-purple-200 max-w-full">
            <span className="font-mono shrink-0">{parentEpic.code}</span>
            <span className="truncate">{parentEpic.title}</span>
          </div>
        )}

        {hasActiveBlockers(t) && (
          <div className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[11px] text-amber-200">
            <Link2 className="w-3 h-3 shrink-0" /> Blocked by{" "}
            {(t.blocked_by_ids || [])
              .map((id) => taskMap.get(id)?.code)
              .filter(Boolean)
              .join(", ")}
          </div>
        )}

        {getVisibleTaskTags(t.tags).length > 0 && (
          <div className="flex flex-wrap gap-1">
            {getVisibleTaskTags(t.tags).map((tag) => (
              <span key={tag} className="rounded-md border border-indigo-500/25 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-200">
                #{tag}
              </span>
            ))}
          </div>
        )}

        {t.due_at && (
          <div className={`flex items-center gap-1.5 text-xs ${isOverdue(t) ? "text-red-300 font-semibold" : "text-zinc-300"}`}>
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>Due {new Date(t.due_at).toLocaleDateString()}</span>
          </div>
        )}

        {(t.subtask_count > 0 || t.comment_count > 0 || t.assignee_ids.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs text-zinc-300">
              {t.subtask_count > 0 && (
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="w-3.5 h-3.5 text-zinc-400" />
                  {t.subtask_done_count}/{t.subtask_count}
                </span>
              )}
              {t.comment_count > 0 && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="w-3.5 h-3.5 text-zinc-400" />
                  {t.comment_count}
                </span>
              )}
            </div>
            {t.assignee_ids.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {t.assignee_ids.map((aid) => (
                  <span key={aid} className="text-[11px] rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-zinc-200">
                    @{userMap.get(aid)?.username || "user"}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-800/80">
          <select
            aria-label={`Status for ${t.code} ${t.title}`}
            disabled={!canManage}
            value={t.status}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              e.stopPropagation();
              moveStatus(t.id, e.target.value as TaskStatus);
            }}
            className="rounded-lg bg-zinc-900 border border-zinc-800 px-2 py-1 text-xs font-medium text-zinc-100 focus:border-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            {COLUMNS.map((c) => (
              <option key={c.key} value={c.key}>{c.label}</option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            {t.external_jira_url && (
              <a
                href={t.external_jira_url}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => e.stopPropagation()}
                aria-label={`Open external Jira ticket for ${t.code}`}
                title="Open external Jira ticket"
                className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800 hover:text-sky-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            {onOpenTaskMedia && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenTaskMedia(t.id);
                }}
                aria-label={`Open media and files for ${t.code}`}
                title="Attached files, videos & .zip"
                className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800 hover:text-sky-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                <Paperclip className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setReminderTaskId(t.id);
              }}
              aria-label={`Add reminder for ${t.code}`}
              title="Add custom reminder"
              className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800 hover:text-indigo-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <Bell className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIssueId(t.id);
              }}
              aria-label={`Inspect details for ${t.code}`}
              title="Open issue details"
              className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/70 text-zinc-300 hover:bg-zinc-800 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <Edit3 className="w-3.5 h-3.5" />
            </button>
            {canManage && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteTask(t.id);
                }}
                aria-label={`Move ${t.code} to trash`}
                title="Move to trash"
                className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800/80 bg-zinc-900/70 text-zinc-300 hover:bg-red-500/15 hover:border-red-500/40 hover:text-red-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </article>
    );
  }

  function renderBoardColumns(laneTasks: TaskDTO[]) {
    const visibleCols = hideEmptyCols
      ? COLUMNS.filter((c) => laneTasks.some((t) => t.status === c.key))
      : COLUMNS;
    const colsToRender = visibleCols.length > 0 ? visibleCols : COLUMNS;
    const focusedCol = maximizedCol ? COLUMNS.find((c) => c.key === maximizedCol) || null : null;

    if (focusedCol) {
      const colTasks = laneTasks.filter((t) => t.status === focusedCol.key);
      const colPoints = colTasks.reduce((sum, t) => sum + (t.story_points ?? 0), 0);
      return (
        <div className="space-y-3">
          {/* Quick Column Switcher & Drop Strip */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-zinc-800/85 bg-[#0d0d11] p-2">
            <button
              type="button"
              onClick={() => setMaximizedCol(null)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-100 transition"
              title="Restore all columns"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-sky-400" />
              <span>All Columns</span>
            </button>
            <span className="h-4 w-px bg-zinc-800 mx-0.5 hidden sm:inline-block" />
            {COLUMNS.map((c) => {
              const count = laneTasks.filter((t) => t.status === c.key).length;
              const isActive = c.key === focusedCol.key;
              const isDropHot = dragOverCol === c.key;
              return (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setMaximizedCol(c.key)}
                  onDragOver={(e) => {
                    if (!canManage) return;
                    e.preventDefault();
                    setDragOverCol(c.key);
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === c.key) setDragOverCol(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverCol(null);
                    if (canManage && dragTaskId) {
                      void moveStatus(dragTaskId, c.key);
                    }
                    setDragTaskId(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    isDropHot
                      ? "border-white bg-white/15 text-white"
                      : isActive
                        ? "border-white bg-white text-zinc-950 font-semibold"
                        : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${c.dotClass}`} />
                  <span>{c.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                      isActive ? "bg-zinc-200 text-zinc-900" : "bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <section
            aria-label={`${focusedCol.label} maximized column (${colTasks.length} issues)`}
            className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-800/75">
              <div className="flex items-center gap-2">
                <span className={`w-2.5 h-2.5 rounded-full ${focusedCol.dotClass}`} />
                <h3 className="text-sm font-semibold text-white">{focusedCol.label}</h3>
                <span className="text-xs font-mono rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">
                  {colTasks.length}
                </span>
                {colPoints > 0 && (
                  <span className="text-[11px] font-mono rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-200">
                    {colPoints} pts
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {canManage && (
                  <button
                    type="button"
                    onClick={() => openQuickAddInCol(focusedCol.key)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 transition"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Issue
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMaximizedCol(null)}
                  aria-label="Restore board view"
                  title="Restore all columns"
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 transition"
                >
                  <Minimize2 className="w-3.5 h-3.5" /> Restore
                </button>
              </div>
            </div>

            {renderQuickColForm(focusedCol.key, focusedCol.label)}

            {colTasks.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {colTasks.map(renderIssueCard)}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-800/80 bg-zinc-950/40 px-4 py-6 text-center space-y-2">
                <p className="text-xs text-zinc-400">No issues in {focusedCol.label}</p>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => openQuickAddInCol(focusedCol.key)}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition"
                  >
                    <Plus className="w-3 h-3" /> Add Issue
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      );
    }

    return (
      <div className="flex flex-col md:flex-row gap-3 overflow-x-auto ow-scroll-gutter pb-2 snap-x">
        {colsToRender.map((col) => {
          const colTasks = laneTasks.filter((t) => t.status === col.key);
          const colPoints = colTasks.reduce((sum, t) => sum + (t.story_points ?? 0), 0);
          const isDropHot = dragOverCol === col.key;
          const minimized = isColMinimized(col.key, colTasks.length);

          if (minimized) {
            return (
              <section
                key={col.key}
                aria-label={`${col.label} minimized (${colTasks.length} issues)`}
                onDragOver={(e) => {
                  if (!canManage) return;
                  e.preventDefault();
                  setDragOverCol(col.key);
                }}
                onDragLeave={() => {
                  if (dragOverCol === col.key) setDragOverCol(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  if (canManage && dragTaskId) {
                    void moveStatus(dragTaskId, col.key);
                  }
                  setDragTaskId(null);
                }}
                className={`rounded-xl md:rounded-2xl border transition ${
                  isDropHot
                    ? "border-white/60 bg-white/[0.08]"
                    : "border-zinc-800/85 bg-[#0d0d11]/90 hover:border-zinc-700"
                } md:w-12 md:flex-none md:min-h-[240px] flex md:flex-col items-center justify-between px-3 py-2 md:px-1.5 md:py-3 gap-2`}
              >
                {/* Mobile Horizontal Minimized Strip */}
                <div className="flex md:hidden items-center justify-between w-full gap-2">
                  <button
                    type="button"
                    onClick={() => toggleColMinimized(col.key, true)}
                    className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    title={`Expand ${col.label}`}
                  >
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotClass}`} />
                    <span className="text-xs font-semibold uppercase tracking-wider text-zinc-200 truncate">
                      {col.label}
                    </span>
                    <span className="text-[11px] font-mono rounded-full border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
                      {colTasks.length}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openQuickAddInCol(col.key)}
                        aria-label={`Add issue to ${col.label}`}
                        className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setMaximizedCol(col.key)}
                      aria-label={`Maximize ${col.label}`}
                      className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Desktop Narrow Vertical Rail */}
                <div className="hidden md:flex flex-col items-center justify-between h-full w-full gap-2">
                  <button
                    type="button"
                    onClick={() => toggleColMinimized(col.key, true)}
                    aria-label={`Expand ${col.label} column`}
                    title={`Expand ${col.label}`}
                    className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleColMinimized(col.key, true)}
                    title={`Click to expand ${col.label} (${colTasks.length})`}
                    className="flex-1 flex flex-col items-center justify-center gap-2 py-2 w-full text-zinc-300 hover:text-white transition"
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotClass}`} />
                    <span className="text-[11px] font-mono rounded-full border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-200">
                      {colTasks.length}
                    </span>
                    <span className="text-[11px] font-semibold uppercase tracking-wider [writing-mode:vertical-rl] rotate-180 select-none">
                      {col.label}
                    </span>
                  </button>

                  {canManage && (
                    <button
                      type="button"
                      onClick={() => openQuickAddInCol(col.key)}
                      aria-label={`Quick add issue to ${col.label}`}
                      title={`Add issue in ${col.label}`}
                      className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </section>
            );
          }

          return (
            <section
              key={col.key}
              aria-label={`${col.label} column (${colTasks.length} issues)`}
              onDragOver={(e) => {
                if (!canManage) return;
                e.preventDefault();
                setDragOverCol(col.key);
              }}
              onDragLeave={() => {
                if (dragOverCol === col.key) setDragOverCol(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverCol(null);
                if (canManage && dragTaskId) {
                  void moveStatus(dragTaskId, col.key);
                }
                setDragTaskId(null);
              }}
              className={`min-w-0 md:min-w-[240px] flex-1 snap-start rounded-2xl border p-3 flex flex-col gap-2.5 transition ${
                isDropHot
                  ? "border-white/55 bg-white/[0.06]"
                  : "border-zinc-800/85 bg-[#0d0d11]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 px-0.5 border-b border-zinc-800/70 pb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${col.dotClass}`} />
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-200 truncate">
                    {col.label}
                  </span>
                  <span className="text-[11px] font-mono rounded-full border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-200 shrink-0">
                    {colTasks.length}
                  </span>
                  {colPoints > 0 && (
                    <span className="text-[10px] font-mono rounded-md border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-sky-200 shrink-0">
                      {colPoints}p
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => openQuickAddInCol(col.key)}
                      aria-label={`Quick add issue to ${col.label}`}
                      title={`Add issue in ${col.label}`}
                      className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMaximizedCol(col.key)}
                    aria-label={`Maximize ${col.label}`}
                    title={`Maximize ${col.label}`}
                    className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleColMinimized(col.key, false)}
                    aria-label={`Minimize ${col.label}`}
                    title={`Minimize ${col.label}`}
                    className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {renderQuickColForm(col.key, col.label)}

              <div className="space-y-2.5 flex-1">
                {colTasks.map(renderIssueCard)}
                {colTasks.length === 0 && (
                  <div className="rounded-xl border border-dashed border-zinc-800/80 bg-zinc-950/40 px-3 py-4 flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-500">Empty</span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => openQuickAddInCol(col.key)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2 py-1 text-[11px] font-medium text-zinc-200 transition"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    );
  }

  function renderBacklogIssueRow(t: TaskDTO) {
    const parentEpic = t.parent_task_id ? taskMap.get(t.parent_task_id) : undefined;
    return (
      <div
        key={t.id}
        className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-zinc-900/50 transition text-[13px]"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <JiraIssueIcon issueType={t.issue_type} className="w-4 h-4 shrink-0" />
          <button
            type="button"
            onClick={() => setActiveIssueId(t.id)}
            className="font-mono text-xs font-semibold text-sky-300 hover:text-white shrink-0 focus-visible:outline-none focus-visible:underline"
          >
            {t.code}
          </button>
          <button
            type="button"
            onClick={() => setActiveIssueId(t.id)}
            className={`font-medium text-left truncate hover:underline focus-visible:outline-none focus-visible:underline ${
              t.status === "done" ? "line-through text-zinc-400" : "text-white"
            }`}
          >
            {t.title}
          </button>
          {parentEpic && (
            <span className="hidden sm:inline-flex items-center rounded-md bg-purple-500/15 border border-purple-500/30 px-2 py-0.5 text-[11px] text-purple-200 shrink-0">
              {parentEpic.code}
            </span>
          )}
          {t.external_jira_key && (
            <span className="hidden md:inline rounded-md bg-sky-500/12 border border-sky-500/30 px-2 py-0.5 text-[11px] font-mono text-sky-200 shrink-0">
              {t.external_jira_key}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {t.story_points !== null && t.story_points !== undefined && (
            <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 font-mono text-[11px] text-zinc-200">
              {t.story_points} pts
            </span>
          )}
          <span className={`border px-2.5 py-0.5 rounded-full uppercase text-[10px] font-semibold ${PRIORITY_BADGE[t.priority]}`}>
            {t.priority}
          </span>
          <select
            aria-label={`Change status for ${t.code}`}
            disabled={!canManage}
            value={t.status}
            onChange={(e) => moveStatus(t.id, e.target.value as TaskStatus)}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            {COLUMNS.map((c) => (
              <option key={c.key} value={c.key}>{c.label}</option>
            ))}
          </select>
          {canManage && (
            <select
              aria-label={`Assign ${t.code} to sprint`}
              value={t.sprint_id || ""}
              onChange={(e) => assignToSprint(t.id, e.target.value)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-zinc-500 focus:outline-none"
            >
              <option value="">Backlog</option>
              {sprints
                .filter((s) => s.status !== "completed")
                .map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setActiveIssueId(t.id)}
            aria-label={`Open ${t.code}`}
            className="min-h-[30px] rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            Open
          </button>
        </div>
      </div>
    );
  }

  const hasActiveFilter =
    mode === "jira"
      ? filters.query !== "" ||
        filters.issueType !== "" ||
        filters.priority !== "" ||
        filters.assigneeId !== "" ||
        filters.epicId !== "" ||
        filters.sprintScope !== "all"
      : filters.query !== "" ||
        notionStatusFilter !== "" ||
        filters.priority !== "" ||
        filters.assigneeId !== "";

  const activeSourceTasks = mode === "jira" ? filteredIssues : filteredNotionTasks;
  const overdueCount = activeSourceTasks.filter(isOverdue).length;
  const dueCount = activeSourceTasks.filter((t) => Boolean(t.due_at)).length;
  const unassignedCount = (mode === "jira" ? tasks : notionTasks).filter(
    (t) => t.assignee_ids.length === 0
  ).length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-4 max-w-[1600px] mx-auto">
      {error && (
        <div role="alert" className="rounded-2xl border border-red-500/35 bg-red-500/12 px-4 py-3 text-[13px] text-red-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error" className="text-red-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header: strictly Tasks & Deadlines vs Jira Board & Sprints */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-zinc-800/85">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            {mode === "jira" ? "Jira Board & Sprints" : "Tasks & Deadlines"}
          </h1>
          <p className="text-sm text-zinc-300 max-w-2xl leading-relaxed">
            {mode === "jira"
              ? "Plan sprints, link Epics & subtasks, drag issues across columns, and sync with Jira Cloud or CSV."
              : "Manage tasks, checklists, assignees, and team deadlines."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {mode === "jira" && onSwitchMode && (
            <button
              type="button"
              onClick={() => onSwitchMode("notion")}
              className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-[13px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <ListTodo className="w-4 h-4 text-emerald-400" />
              <span>Tasks &amp; Deadlines</span>
            </button>
          )}
          {mode === "jira" && canManage && (
            <>
              <button
                type="button"
                onClick={() => setShowJiraSync(true)}
                className={`min-h-[40px] inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                  jiraConn?.connected
                    ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20"
                    : "border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
                }`}
              >
                <RefreshCw
                  className={`w-4 h-4 ${jiraConn?.connected ? "text-emerald-400" : "text-sky-400"}`}
                />
                <span>
                  {jiraConn?.connected && jiraConn.project_key
                    ? `Jira Sync (${jiraConn.project_key})`
                    : "Jira Sync"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setShowCsvImport(true)}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-[13px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                <FileSpreadsheet className="w-4 h-4 text-sky-400" />
                <span>Import Jira CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreating((v) => {
                    const next = !v;
                    if (next) {
                      setSprintId(view === "kanban" && activeSprint && !boardShowAll ? activeSprint.id : "");
                    }
                    return next;
                  });
                }}
                aria-expanded={creating}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Plus className="w-4 h-4" />
                <span>{creating ? "Close Form" : "Create Issue"}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Unified View Switcher + Quick Access Filters */}
      <div className="rounded-2xl border border-zinc-800/85 bg-[#0d0d11] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="tablist" aria-label={mode === "jira" ? "Jira views" : "Task views"} className="inline-flex flex-wrap rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-[13px] gap-1">
            {(mode === "jira"
              ? ([
                  ["kanban", "Board", Kanban, boardIssues.length],
                  ["backlog", "Backlog", Layers, filteredIssues.filter((t) => !t.sprint_id).length],
                  ["list", "Issue List", ListIcon, filteredIssues.length],
                ] as const)
              : ([
                  ["notion", "Tasks Table", ListTodo, filteredNotionTasks.length],
                  ["deadlines", "Deadlines & Calendar", Calendar, dueCount],
                ] as const)
            ).map(([k, lbl, Icon, count]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={view === k}
                onClick={() => setView(k)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                  view === k ? "bg-white text-zinc-950 font-semibold shadow-sm" : "text-zinc-300 hover:bg-zinc-900 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{lbl}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                    view === k ? "bg-zinc-200 text-zinc-900" : "bg-zinc-900 text-zinc-400"
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setFilters((f) => ({
                  ...f,
                  assigneeId: f.assigneeId === "__unassigned__" ? "" : "__unassigned__",
                }))
              }
              aria-pressed={filters.assigneeId === "__unassigned__"}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                filters.assigneeId === "__unassigned__"
                  ? "border-white bg-white text-zinc-950 font-semibold"
                  : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
              }`}
            >
              Unassigned ({unassignedCount})
            </button>
            {mode === "notion" && overdueCount > 0 && (
              <button
                type="button"
                onClick={() => setView("deadlines")}
                className="rounded-xl border border-red-500/35 bg-red-500/12 hover:bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
              >
                {overdueCount} Overdue
              </button>
            )}
            {view === "kanban" && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const next = !collapseEmptyCols;
                    setCollapseEmptyCols(next);
                    setColOverrides({});
                    if (maximizedCol) setMaximizedCol(null);
                  }}
                  aria-pressed={collapseEmptyCols}
                  title={collapseEmptyCols ? "Expand all empty workflow columns" : "Minimize empty workflow columns into slim rails"}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                    collapseEmptyCols
                      ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-100"
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                  }`}
                >
                  {collapseEmptyCols ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
                  <span>{collapseEmptyCols ? "Expand Empty" : "Minimize Empty"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHideEmptyCols((v) => !v)}
                  aria-pressed={hideEmptyCols}
                  title={hideEmptyCols ? "Show all 5 workflow columns" : "Hide columns with 0 issues completely"}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                    hideEmptyCols
                      ? "border-sky-500/45 bg-sky-500/15 text-sky-100"
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                  }`}
                >
                  {hideEmptyCols ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{hideEmptyCols ? "Show Empty" : "Hide Empty"}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-[13px] pt-2 border-t border-zinc-800/70">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label={mode === "jira" ? "Search issues by key, Jira key, title, or label" : "Search tasks by title, notes, or tag"}
              value={filters.query}
              onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
              placeholder={mode === "jira" ? "Search key (ENG-12), Jira key, title, #label..." : "Search tasks, notes, #tag..."}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 pl-9 pr-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
            />
          </div>

          {mode === "notion" && (
            <select
              aria-label="Filter by task status"
              value={notionStatusFilter}
              onChange={(e) => setNotionStatusFilter(e.target.value as "" | TaskStatus)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100 focus:border-zinc-500 focus:outline-none"
            >
              <option value="">All Statuses</option>
              {COLUMNS.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          )}

          {mode === "jira" && (
            <select
              aria-label="Filter by issue type"
              value={filters.issueType}
              onChange={(e) => setFilters((f) => ({ ...f, issueType: e.target.value as "" | IssueType }))}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100 focus:border-zinc-500 focus:outline-none"
            >
              <option value="">All Types</option>
              {ISSUE_TYPE_META.map((it) => (
                <option key={it.type} value={it.type}>{it.label}</option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by priority"
            value={filters.priority}
            onChange={(e) => setFilters((f) => ({ ...f, priority: e.target.value as "" | TaskPriority }))}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value="">All Priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Filter by assignee"
            value={filters.assigneeId}
            onChange={(e) => setFilters((f) => ({ ...f, assigneeId: e.target.value }))}
            className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value="">All Assignees</option>
            <option value="__unassigned__">Unassigned</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>@{u.username}</option>
            ))}
          </select>

          {mode === "jira" && epics.length > 0 && (
            <select
              aria-label="Filter by Epic"
              value={filters.epicId}
              onChange={(e) => setFilters((f) => ({ ...f, epicId: e.target.value }))}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100 focus:border-zinc-500 focus:outline-none"
            >
              <option value="">All Epics</option>
              {epics.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  [{ep.code}] {ep.title}
                </option>
              ))}
            </select>
          )}

          {mode === "jira" && view === "kanban" && (
            <select
              aria-label="Board swimlanes"
              value={swimlane}
              onChange={(e) => setSwimlane(e.target.value as "none" | "epic" | "assignee")}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-[13px] text-zinc-100 focus:border-zinc-500 focus:outline-none"
            >
              <option value="none">Swimlanes: Off</option>
              <option value="epic">Group by Epic</option>
              <option value="assignee">Group by Assignee</option>
            </select>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              onClick={() => {
                setFilters(DEFAULT_JIRA_FILTERS);
                setNotionStatusFilter("");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>
      </div>

      {/* Create Issue Panel (Jira mode) */}
      {creating && canManage && mode === "jira" && (
        <form onSubmit={handleCreate} className="rounded-2xl border border-zinc-800 bg-zinc-900/90 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/80">
            <span className="text-xs font-medium text-zinc-400">Issue Templates:</span>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <button type="button" onClick={() => applyTaskTemplate("story")} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 hover:bg-emerald-600/80 px-2.5 py-1 text-zinc-200 hover:text-white transition">
                <JiraIssueIcon issueType="story" /> User Story
              </button>
              <button type="button" onClick={() => applyTaskTemplate("sprint")} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 hover:bg-indigo-600 px-2.5 py-1 text-zinc-200 hover:text-white transition">
                <Rocket className="w-3.5 h-3.5 text-indigo-400" /> Sprint Deliverable
              </button>
              <button type="button" onClick={() => applyTaskTemplate("bug")} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 hover:bg-red-600/80 px-2.5 py-1 text-zinc-200 hover:text-white transition">
                <Bug className="w-3.5 h-3.5 text-red-400" /> Bug Report
              </button>
              <button type="button" onClick={() => applyTaskTemplate("shoot")} className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 hover:bg-pink-600/80 px-2.5 py-1 text-zinc-200 hover:text-white transition">
                <Film className="w-3.5 h-3.5 text-pink-400" /> Video Shoot
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Issue summary (e.g., Implement OAuth callback)"
              className="md:col-span-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-white focus:border-zinc-500 focus:outline-none"
            />
            <select
              value={issueType}
              onChange={(e) => setIssueType(e.target.value as IssueType)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
            >
              {ISSUE_TYPE_META.map((it) => (
                <option key={it.type} value={it.type}>{it.label}</option>
              ))}
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
            >
              <option value="low">Low Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="high">High Priority</option>
              <option value="urgent">Urgent</option>
            </select>
          </div>

          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Issue description, acceptance criteria, or reproduction steps..."
            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2 text-sm text-zinc-100 focus:border-zinc-500 focus:outline-none"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)} className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                {COLUMNS.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Sprint</label>
              <select value={sprintId} onChange={(e) => setSprintId(e.target.value)} className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                <option value="">Product Backlog</option>
                {sprints
                  .filter((s) => s.status !== "completed")
                  .map((s) => (
                    <option key={s.id} value={s.id}>{s.name} ({s.status})</option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Parent / Epic</label>
              <select value={parentTaskId} onChange={(e) => setParentTaskId(e.target.value)} className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                <option value="">None</option>
                {epics.map((ep) => (
                  <option key={ep.id} value={ep.id}>[{ep.code}] {ep.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Story Points</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={storyPoints}
                  onChange={(e) => setStoryPoints(e.target.value)}
                  placeholder="Pts"
                  className="w-16 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono"
                />
                <div className="flex gap-1 flex-wrap">
                  {STORY_POINT_PRESETS.slice(0, 4).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setStoryPoints(String(p))}
                      className={`px-1.5 rounded border text-[10px] font-mono ${
                        storyPoints === String(p) ? "border-indigo-500 bg-indigo-500/20 text-white" : "border-zinc-800 bg-zinc-950 text-zinc-400"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Labels</label>
              <input
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="api, auth"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Due Date</label>
              <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5" />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Recurrence</label>
              <select value={recurrence} onChange={(e) => setRecurrence(e.target.value)} className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5">
                <option value="">One-time</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">External Jira Key (Optional)</label>
              <input type="text" value={extKey} onChange={(e) => setExtKey(e.target.value.toUpperCase())} placeholder="PROJ-101" className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono" />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">External Jira URL (Optional)</label>
              <input type="url" value={extUrl} onChange={(e) => setExtUrl(e.target.value)} placeholder="https://..." className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5" />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1.5">Assignees</label>
              <div className="flex flex-wrap gap-1.5">
                {users.map((u) => {
                  const selected = assigneeIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleItem(assigneeIds, setAssigneeIds, u.id)}
                      className={`rounded-full px-2.5 py-1 text-xs border transition ${
                        selected ? "border-indigo-500 bg-indigo-500/20 text-indigo-200" : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      @{u.username}
                    </button>
                  );
                })}
              </div>
            </div>

            {tasks.length > 0 && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1.5">Blocked By</label>
                <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                  {tasks.map((dep) => {
                    const selected = blockedByIds.includes(dep.id);
                    return (
                      <button
                        key={dep.id}
                        type="button"
                        onClick={() => toggleItem(blockedByIds, setBlockedByIds, dep.id)}
                        className={`rounded px-2 py-0.5 text-[11px] font-mono border transition ${
                          selected ? "border-amber-500 bg-amber-500/20 text-amber-200" : "border-zinc-800 bg-zinc-950 text-zinc-400"
                        }`}
                      >
                        {dep.code}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCreating(false)} className="px-3 py-1.5 text-xs text-zinc-400">Cancel</button>
            <button type="submit" className="rounded-xl bg-white hover:bg-zinc-200 px-4 py-1.5 text-xs font-semibold text-zinc-950">Create Issue</button>
          </div>
        </form>
      )}

      {/* Custom Reminder Bar */}
      {reminderTaskId && (
        <form onSubmit={scheduleCustomReminder} className="rounded-xl border border-indigo-500/40 bg-zinc-900 p-4 flex flex-wrap items-center gap-3">
          <Bell className="w-4 h-4 text-indigo-400" />
          <span className="text-xs text-zinc-300">Schedule reminder:</span>
          <input type="datetime-local" required value={customRemindAt} onChange={(e) => setCustomRemindAt(e.target.value)} className="rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs" />
          <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1 text-xs text-white">Set Reminder</button>
          <button type="button" onClick={() => setReminderTaskId(null)} className="text-xs text-zinc-400">Cancel</button>
        </form>
      )}

      {/* Notion Tasks Inline Table & Quick Assign */}
      {mode === "notion" && view === "notion" && (
        <NotionTaskDatabaseView
          tasks={filteredNotionTasks}
          users={users}
          canManage={canManage}
          onQuickCreate={handleQuickNotionCreate}
          onUpdateTask={handleInlineTaskPatch}
          onOpenIssue={(id) => setActiveIssueId(id)}
          onOpenReminder={(id) => setReminderTaskId(id)}
          onOpenDoc={onOpenDoc}
          onDeleteTask={canManage ? deleteTask : undefined}
        />
      )}

      {/* Active Sprint Banner & Progress + Board View */}
      {view === "kanban" && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-zinc-800/85 bg-[#0d0d11] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-white">
                  {activeSprint && !boardShowAll ? activeSprint.name : "All Group Issues"}
                </span>
                {activeSprint && !boardShowAll && (
                  <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    Active Sprint
                  </span>
                )}
                {activeSprint?.end_date && !boardShowAll && (
                  <span className="text-[11px] text-zinc-400">
                    Ends {new Date(activeSprint.end_date).toLocaleDateString()}
                  </span>
                )}
              </div>
              {activeSprint?.goal && !boardShowAll && (
                <p className="text-xs text-zinc-400 truncate">Goal: {activeSprint.goal}</p>
              )}
              <div className="flex items-center gap-3 pt-1">
                <div className="w-48 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{
                      width: `${activeSprintStats.totalPoints > 0 ? activeSprintStats.pctPoints : activeSprintStats.pctIssues}%`,
                    }}
                  />
                </div>
                <span className="text-[11px] font-mono text-zinc-300">
                  {activeSprintStats.doneIssues}/{activeSprintStats.totalIssues} done
                  {activeSprintStats.totalPoints > 0
                    ? ` · ${activeSprintStats.donePoints}/${activeSprintStats.totalPoints} pts (${activeSprintStats.pctPoints}%)`
                    : ""}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeSprint && (
                <button
                  type="button"
                  onClick={() => setBoardShowAll((v) => !v)}
                  className="rounded-xl border border-zinc-700 bg-zinc-950 hover:bg-zinc-900 px-3 py-1.5 text-xs text-zinc-200 transition"
                >
                  {boardShowAll ? `Focus ${activeSprint.name}` : "Show All Issues"}
                </button>
              )}
              {canManage && activeSprint && (
                <button
                  type="button"
                  onClick={() => setCompletingSprint(activeSprint)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Complete Sprint
                </button>
              )}
              {canManage && !activeSprint && (
                <button
                  type="button"
                  onClick={() => setView("backlog")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-200 transition"
                >
                  <Play className="w-3.5 h-3.5" /> Plan / Start Sprint
                </button>
              )}
            </div>
          </div>

          {swimlane === "none" ? (
            renderBoardColumns(boardIssues)
          ) : swimlane === "epic" ? (
            <div className="space-y-5">
              {epics.map((ep) => {
                const kids = boardIssues.filter((t) => t.parent_task_id === ep.id || t.id === ep.id);
                if (kids.length === 0) return null;
                return (
                  <div key={ep.id} className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <JiraIssueIcon issueType="epic" />
                      <span className="font-mono text-xs text-purple-300">{ep.code}</span>
                      <span className="text-sm font-semibold text-zinc-100">{ep.title}</span>
                      <span className="text-xs text-zinc-500">({kids.length})</span>
                    </div>
                    {renderBoardColumns(kids)}
                  </div>
                );
              })}
              {(() => {
                const noEpic = boardIssues.filter(
                  (t) => t.issue_type !== "epic" && !epics.some((ep) => ep.id === t.parent_task_id)
                );
                if (noEpic.length === 0) return null;
                return (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 px-1">
                      Issues without Epic ({noEpic.length})
                    </p>
                    {renderBoardColumns(noEpic)}
                  </div>
                );
              })()}
            </div>
          ) : (
            <div className="space-y-5">
              {users.map((u) => {
                const mine = boardIssues.filter((t) => t.assignee_ids.includes(u.id));
                if (mine.length === 0) return null;
                return (
                  <div key={u.id} className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <span className="text-sm font-semibold text-zinc-100">{u.display_name}</span>
                      <span className="text-xs font-mono text-zinc-400">@{u.username}</span>
                      <span className="text-xs text-zinc-500">({mine.length})</span>
                    </div>
                    {renderBoardColumns(mine)}
                  </div>
                );
              })}
              {(() => {
                const unassigned = boardIssues.filter((t) => t.assignee_ids.length === 0);
                if (unassigned.length === 0) return null;
                return (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 px-1">
                      Unassigned ({unassigned.length})
                    </p>
                    {renderBoardColumns(unassigned)}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      )}

      {/* Jira Backlog & Sprint Planning View */}
      {view === "backlog" && (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-zinc-400">
              Move issues between Product Backlog and Planned/Active Sprints, then start your sprint when ready.
            </p>
            {canManage && (
              <button
                type="button"
                onClick={handleCreateSprint}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition"
              >
                <Plus className="w-3.5 h-3.5" /> Create Sprint
              </button>
            )}
          </div>

          {/* Active & Planned Sprint Containers */}
          {[...(activeSprint ? [activeSprint] : []), ...plannedSprints].map((sp) => {
            const spTasks = filteredIssues.filter((t) => t.sprint_id === sp.id);
            const stats = computeSprintStats(spTasks);
            return (
              <div key={sp.id} className="rounded-2xl border border-zinc-800 bg-zinc-900/45 overflow-hidden">
                <div className="px-4 py-3 border-b border-zinc-800/80 bg-zinc-900/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">{sp.name}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${
                          sp.status === "active"
                            ? "bg-emerald-500/15 border border-emerald-500/35 text-emerald-300"
                            : "bg-zinc-800 text-zinc-300"
                        }`}
                      >
                        {sp.status}
                      </span>
                      <span className="text-[11px] font-mono text-zinc-400">
                        {spTasks.length} issues · {stats.totalPoints} pts
                      </span>
                    </div>
                    {sp.goal && <p className="text-xs text-zinc-400">{sp.goal}</p>}
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-2">
                      {sp.status === "active" ? (
                        <button
                          type="button"
                          onClick={() => setCompletingSprint(sp)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-zinc-200 px-3 py-1 text-xs font-semibold text-zinc-950"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Complete Sprint
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(activeSprint)}
                            title={activeSprint ? "Complete the active sprint first" : "Start Sprint"}
                            onClick={() => setStartingSprint(sp)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1 text-xs font-medium text-white"
                          >
                            <Play className="w-3 h-3" /> Start Sprint
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSprint(sp.id)}
                            title="Delete sprint (issues return to backlog)"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-zinc-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="divide-y divide-zinc-800/70">
                  {spTasks.map(renderBacklogIssueRow)}
                  {spTasks.length === 0 && (
                    <p className="px-4 py-4 text-xs text-zinc-500">
                      Plan this sprint by moving issues from the Product Backlog below or quick-adding below.
                    </p>
                  )}
                </div>

                {canManage && (
                  <div className="px-4 py-2.5 border-t border-zinc-800/80 bg-zinc-950/60 flex items-center gap-2">
                    <input
                      type="text"
                      value={quickBacklogDrafts[sp.id] || ""}
                      onChange={(e) => setQuickBacklogDrafts((p) => ({ ...p, [sp.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleQuickBacklogCreate(sp.id, sp.id);
                        }
                      }}
                      placeholder={`+ Add issue to ${sp.name}...`}
                      className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleQuickBacklogCreate(sp.id, sp.id)}
                      className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200"
                    >
                      Add
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Product Backlog */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/35 overflow-hidden">
            <div className="px-4 py-3 border-b border-zinc-800/80 bg-zinc-900/60 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-zinc-100">Product Backlog</span>
                <span className="text-xs font-mono text-zinc-400">
                  {filteredIssues.filter((t) => !t.sprint_id).length} issues
                </span>
              </div>
            </div>
            <div className="divide-y divide-zinc-800/70">
              {filteredIssues.filter((t) => !t.sprint_id).map(renderBacklogIssueRow)}
              {filteredIssues.filter((t) => !t.sprint_id).length === 0 && (
                <p className="px-4 py-5 text-xs text-zinc-500">Product Backlog is empty.</p>
              )}
            </div>
            {canManage && (
              <div className="px-4 py-2.5 border-t border-zinc-800/80 bg-zinc-950/60 flex items-center gap-2">
                <input
                  type="text"
                  value={quickBacklogDrafts.backlog || ""}
                  onChange={(e) => setQuickBacklogDrafts((p) => ({ ...p, backlog: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleQuickBacklogCreate("backlog", null);
                    }
                  }}
                  placeholder="+ Quick add issue to Product Backlog..."
                  className="flex-1 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleQuickBacklogCreate("backlog", null)}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200"
                >
                  Add
                </button>
              </div>
            )}
          </div>

          {completedSprints.length > 0 && (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Completed Sprints ({completedSprints.length})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {completedSprints.map((cs) => (
                  <div key={cs.id} className="rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs">
                    <p className="font-semibold text-zinc-200">{cs.name}</p>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {cs.done_count}/{cs.issue_count} issues · {cs.done_points}/{cs.total_points} pts completed
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* List View: Mobile Cards + Desktop Table */}
      {view === "list" && (
        <>
          <div className="md:hidden space-y-2.5">
            {filteredIssues.map((t) => {
              const sp = t.sprint_id ? sprints.find((s) => s.id === t.sprint_id) : null;
              return (
                <div key={t.id} className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <IssueTypeBadge issueType={t.issue_type} />
                      <button type="button" onClick={() => setActiveIssueId(t.id)} className="font-mono text-xs font-semibold text-sky-300">
                        {t.code}
                      </button>
                      <span className={`border px-2 py-0.5 rounded-full uppercase text-[10px] font-semibold ${PRIORITY_BADGE[t.priority]}`}>
                        {t.priority}
                      </span>
                    </div>
                    {t.story_points !== null && t.story_points !== undefined && (
                      <span className="font-mono text-[11px] rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 text-zinc-200">
                        {t.story_points} pts
                      </span>
                    )}
                  </div>

                  <button type="button" onClick={() => setActiveIssueId(t.id)} className="block w-full text-left text-sm font-semibold text-white">
                    {t.title}
                  </button>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    <span>{sp ? sp.name : "Backlog"}</span>
                    <InlineAssigneePicker
                      assigneeIds={t.assignee_ids}
                      users={users}
                      disabled={!canManage}
                      compact
                      onSave={(next) =>
                        handleInlineTaskPatch(t.id, { assignee_ids: next, has_assignees: true })
                      }
                    />
                    <InlineDeadlinePicker
                      dueAt={t.due_at}
                      status={t.status}
                      disabled={!canManage}
                      onSave={(nextDue) =>
                        handleInlineTaskPatch(t.id, { due_at: nextDue, clear_due_at: nextDue === null })
                      }
                    />
                  </div>

                  <div className="flex items-center gap-2 pt-0.5">
                    <select
                      aria-label={`Change status for ${t.code}`}
                      disabled={!canManage}
                      value={t.status}
                      onChange={(e) => moveStatus(t.id, e.target.value as TaskStatus)}
                      className="flex-1 min-h-[40px] rounded-xl bg-zinc-900 border border-zinc-800 px-3 text-base sm:text-xs text-zinc-100"
                    >
                      {COLUMNS.map((c) => (
                        <option key={c.key} value={c.key}>{c.label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setActiveIssueId(t.id)}
                      className="min-h-[40px] inline-flex items-center rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3.5 text-xs font-medium text-zinc-100"
                    >
                      Open
                    </button>
                  </div>
                </div>
              );
            })}
            {filteredIssues.length === 0 && (
              <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-6 text-center text-sm text-zinc-400">
                No issues match the current filters.
              </div>
            )}
          </div>

          <div className="hidden md:block rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
          <table className="w-full text-left text-[13px] min-w-[820px]">
            <thead className="bg-zinc-900/90 text-zinc-300 border-b border-zinc-800">
              <tr>
                <th scope="col" className="px-4 py-3 font-semibold">Key</th>
                <th scope="col" className="px-4 py-3 font-semibold">Type</th>
                <th scope="col" className="px-4 py-3 font-semibold">Summary</th>
                <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                <th scope="col" className="px-4 py-3 font-semibold">Priority</th>
                <th scope="col" className="px-4 py-3 font-semibold">Pts</th>
                <th scope="col" className="px-4 py-3 font-semibold">Sprint</th>
                <th scope="col" className="px-4 py-3 font-semibold">Assignees</th>
                <th scope="col" className="px-4 py-3 font-semibold">Due Date</th>
                <th scope="col" className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/80">
              {filteredIssues.map((t) => {
                const sp = t.sprint_id ? sprints.find((s) => s.id === t.sprint_id) : null;
                return (
                  <tr key={t.id} className="hover:bg-zinc-900/50 transition-colors">
                    <td className="px-4 py-3 font-mono text-xs text-sky-300 whitespace-nowrap">
                      <button type="button" onClick={() => setActiveIssueId(t.id)} className="hover:text-white focus-visible:underline">
                        {t.code}
                      </button>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <IssueTypeBadge issueType={t.issue_type} />
                    </td>
                    <td className="px-4 py-3 font-medium text-white max-w-xs">
                      <button type="button" onClick={() => setActiveIssueId(t.id)} className="hover:underline text-left line-clamp-1">
                        {t.title}
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Change status for ${t.code}`}
                        disabled={!canManage}
                        value={t.status}
                        onChange={(e) => moveStatus(t.id, e.target.value as TaskStatus)}
                        className="rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 py-1 text-xs text-zinc-100"
                      >
                        {COLUMNS.map((c) => (
                          <option key={c.key} value={c.key}>{c.label}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`border px-2.5 py-0.5 rounded-full uppercase text-[10px] font-semibold ${PRIORITY_BADGE[t.priority]}`}>
                        {t.priority}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-zinc-200">
                      {t.story_points !== null && t.story_points !== undefined ? t.story_points : "—"}
                    </td>
                    <td className="px-4 py-3 text-zinc-300">{sp ? sp.name : "Backlog"}</td>
                    <td className="px-3 py-3 text-zinc-300">
                      <InlineAssigneePicker
                        assigneeIds={t.assignee_ids}
                        users={users}
                        disabled={!canManage}
                        compact
                        onSave={(next) =>
                          handleInlineTaskPatch(t.id, { assignee_ids: next, has_assignees: true })
                        }
                      />
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <InlineDeadlinePicker
                        dueAt={t.due_at}
                        status={t.status}
                        disabled={!canManage}
                        onSave={(nextDue) =>
                          handleInlineTaskPatch(t.id, { due_at: nextDue, clear_due_at: nextDue === null })
                        }
                      />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setActiveIssueId(t.id)}
                        className="min-h-[30px] inline-flex items-center rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 transition"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                );
              })}
              {filteredIssues.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center text-sm text-zinc-400">
                    No issues match the current filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
        </>
      )}

      {/* Notion-Style Deadlines Agenda & Team Calendar View */}
      {mode === "notion" && view === "deadlines" && (
        <DeadlinesCalendarHub
          tasks={filteredNotionTasks}
          users={users}
          canManage={canManage}
          onQuickCreate={handleQuickNotionCreate}
          onUpdateTask={handleInlineTaskPatch}
          onOpenIssue={(id) => setActiveIssueId(id)}
          onOpenReminder={(id) => setReminderTaskId(id)}
        />
      )}

      {/* Notion Task Detail Drawer / Modal */}
      {mode === "notion" && activeIssue && (
        <NotionTaskModal
          groupId={groupId}
          task={activeIssue}
          allTasks={tasks}
          users={users}
          canManage={canManage}
          onTasksChanged={refreshAll}
          onOpenDoc={onOpenDoc}
          onOpenTaskMedia={onOpenTaskMedia}
          onOpenReminder={(id) => setReminderTaskId(id)}
          onClose={() => setActiveIssueId(null)}
        />
      )}

      {/* Jira Issue Detail Drawer / Modal */}
      {mode === "jira" && activeIssue && (
        <JiraIssueModal
          groupId={groupId}
          task={activeIssue}
          allTasks={tasks}
          sprints={sprints}
          users={users}
          canManage={canManage}
          jiraConnected={Boolean(jiraConn?.connected)}
          onTasksChanged={refreshAll}
          onOpenTaskMedia={onOpenTaskMedia}
          onSelectIssue={(next) => setActiveIssueId(next.id)}
          onClose={() => setActiveIssueId(null)}
        />
      )}

      {/* Start Sprint Dialog */}
      {mode === "jira" && startingSprint && (
        <StartSprintModal
          groupId={groupId}
          sprint={startingSprint}
          onStarted={refreshAll}
          onClose={() => setStartingSprint(null)}
        />
      )}

      {/* Complete Sprint Dialog */}
      {mode === "jira" && completingSprint && (
        <CompleteSprintModal
          groupId={groupId}
          sprint={completingSprint}
          sprintTasks={tasks.filter((t) => t.sprint_id === completingSprint.id)}
          plannedSprints={plannedSprints}
          onCompleted={refreshAll}
          onClose={() => setCompletingSprint(null)}
        />
      )}

      {/* Import Jira CSV Dialog */}
      {mode === "jira" && showCsvImport && (
        <ImportJiraCsvModal
          groupId={groupId}
          sprints={sprints}
          onImported={refreshAll}
          onClose={() => setShowCsvImport(false)}
        />
      )}

      {/* Live Atlassian Jira Cloud Sync Modal */}
      {mode === "jira" && showJiraSync && (
        <JiraSyncModal
          groupId={groupId}
          connection={jiraConn}
          sprints={sprints}
          onChanged={() => {
            refreshAll();
            loadJiraConnection();
          }}
          onClose={() => setShowJiraSync(false)}
        />
      )}
    </div>
  );
}
