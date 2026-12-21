"use client";

import React, { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  ExternalLink,
  GitCommit,
  Maximize2,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { ISSUE_TYPE_META, STORY_POINT_PRESETS } from "@/lib/jiraHelpers";
import type {
  IssueType,
  SprintDTO,
  TaskCommentDTO,
  TaskDTO,
  TaskGitLinkDTO,
  TaskPriority,
  TaskStatus,
  UserSummary,
} from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { JiraIssueIcon } from "./JiraIssueIcon";

const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: "backlog", label: "Backlog" },
  { key: "todo", label: "To Do" },
  { key: "in_progress", label: "In Progress" },
  { key: "in_review", label: "In Review" },
  { key: "done", label: "Done" },
];

function toLocalInputValue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const off = d.getTimezoneOffset();
  const local = new Date(d.getTime() - off * 60000);
  return local.toISOString().slice(0, 16);
}

interface JiraIssueModalProps {
  groupId: string;
  task: TaskDTO;
  allTasks: TaskDTO[];
  sprints: SprintDTO[];
  users: UserSummary[];
  canManage: boolean;
  jiraConnected?: boolean;
  layout?: "modal" | "side";
  onSwitchLayout?: () => void;
  onTasksChanged: () => void;
  onOpenTaskMedia?: (taskId: string) => void;
  onSelectIssue?: (task: TaskDTO) => void;
  onClose: () => void;
}

export function JiraIssueModal({
  groupId,
  task,
  allTasks,
  sprints,
  users,
  canManage,
  jiraConnected = false,
  layout = "modal",
  onSwitchLayout,
  onTasksChanged,
  onOpenTaskMedia,
  onSelectIssue,
  onClose,
}: JiraIssueModalProps) {
  const [title, setTitle] = useState(task.title);
  const [desc, setDesc] = useState(task.description);
  const [issueType, setIssueType] = useState<IssueType>(task.issue_type || "task");
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [storyPoints, setStoryPoints] = useState<string>(
    task.story_points !== null && task.story_points !== undefined ? String(task.story_points) : ""
  );
  const [sprintId, setSprintId] = useState<string>(task.sprint_id || "");
  const [parentTaskId, setParentTaskId] = useState<string>(task.parent_task_id || "");
  const [dueAt, setDueAt] = useState(toLocalInputValue(task.due_at));
  const [recurrence, setRecurrence] = useState(task.recurrence_rule);
  const [tagsRaw, setTagsRaw] = useState((task.tags || []).join(", "));
  const [assignees, setAssignees] = useState<string[]>(task.assignee_ids || []);
  const [blockedBy, setBlockedBy] = useState<string[]>(task.blocked_by_ids || []);
  const [extKey, setExtKey] = useState(task.external_jira_key || "");
  const [extUrl, setExtUrl] = useState(task.external_jira_url || "");

  const [gitLinks, setGitLinks] = useState<TaskGitLinkDTO[]>([]);
  const [comments, setComments] = useState<TaskCommentDTO[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [sendingComment, setSendingComment] = useState(false);

  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [pushingJira, setPushingJira] = useState(false);
  const [pushMessage, setPushMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setTitle(task.title);
    setDesc(task.description);
    setIssueType(task.issue_type || "task");
    setStatus(task.status);
    setPriority(task.priority);
    setStoryPoints(task.story_points !== null && task.story_points !== undefined ? String(task.story_points) : "");
    setSprintId(task.sprint_id || "");
    setParentTaskId(task.parent_task_id || "");
    setDueAt(toLocalInputValue(task.due_at));
    setRecurrence(task.recurrence_rule);
    setTagsRaw((task.tags || []).join(", "));
    setAssignees(task.assignee_ids || []);
    setBlockedBy(task.blocked_by_ids || []);
    setExtKey(task.external_jira_key || "");
    setExtUrl(task.external_jira_url || "");
    setPushMessage("");
    setError("");
    api.listTaskGitLinks(groupId, task.id).then((r) => setGitLinks(r.git_links)).catch(() => {});
    api.listTaskComments(groupId, task.id).then((r) => setComments(r.comments)).catch(() => {});
  }, [groupId, task]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const subtasks = allTasks.filter((t) => t.parent_task_id === task.id);
  const subtasksDone = subtasks.filter((s) => s.status === "done").length;
  const parentCandidates = allTasks.filter(
    (t) => t.id !== task.id && (t.issue_type === "epic" || t.issue_type === "story" || t.issue_type === "task")
  );
  const reporter = task.reporter_id ? userMap.get(task.reporter_id) : undefined;

  async function handleSaveIssue(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setError("");
    setSaving(true);
    try {
      const parsedPts = storyPoints.trim() === "" ? null : Number(storyPoints);
      await api.updateTask(groupId, task.id, {
        title: title.trim(),
        description: desc,
        issue_type: issueType,
        status,
        priority,
        story_points: parsedPts,
        clear_story_points: parsedPts === null,
        sprint_id: sprintId || null,
        clear_sprint_id: !sprintId,
        parent_task_id: parentTaskId || null,
        clear_parent_task_id: !parentTaskId,
        external_jira_key: extKey,
        external_jira_url: extUrl,
        due_at: dueAt ? new Date(dueAt).toISOString() : null,
        clear_due_at: !dueAt,
        recurrence_rule: recurrence,
        tags: tagsRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        has_tags: true,
        assignee_ids: assignees,
        has_assignees: true,
        blocked_by_ids: blockedBy,
        has_dependencies: true,
      });
      onTasksChanged();
      if (layout === "modal") {
        onClose();
      }
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to save issue");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddSubtask(e: React.FormEvent) {
    e.preventDefault();
    if (!subtaskTitle.trim() || !canManage) return;
    setAddingSubtask(true);
    setError("");
    try {
      await api.createTask(groupId, {
        title: subtaskTitle.trim(),
        issue_type: "subtask",
        status: "todo",
        priority: task.priority,
        parent_task_id: task.id,
        sprint_id: task.sprint_id || null,
      });
      setSubtaskTitle("");
      onTasksChanged();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to create subtask");
    } finally {
      setAddingSubtask(false);
    }
  }

  async function handleToggleSubtaskDone(sub: TaskDTO) {
    if (!canManage) return;
    try {
      await api.updateTask(groupId, sub.id, {
        status: sub.status === "done" ? "todo" : "done",
      });
      onTasksChanged();
    } catch {}
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentDraft.trim()) return;
    setSendingComment(true);
    try {
      const res = await api.createTaskComment(groupId, task.id, commentDraft.trim());
      setComments((prev) => [...prev, res.comment]);
      setCommentDraft("");
      onTasksChanged();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to post comment");
    } finally {
      setSendingComment(false);
    }
  }

  async function handleDeleteComment(commentId: string) {
    try {
      await api.deleteTaskComment(groupId, task.id, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      onTasksChanged();
    } catch {}
  }

  function copyIssueKey() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(task.code).catch(() => {});
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 1600);
    }
  }

  async function handlePushToJira() {
    setPushingJira(true);
    setError("");
    setPushMessage("");
    try {
      const res = await api.pushTaskToJira(groupId, task.id);
      setExtKey(res.external_jira_key || "");
      setExtUrl(res.external_jira_url || "");
      setPushMessage(`Synced as ${res.external_jira_key}`);
      onTasksChanged();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to push issue to Jira");
    } finally {
      setPushingJira(false);
    }
  }

  function toggleList(list: string[], setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  const isSide = layout === "side";

  const panelBody = (
      <div
        onClick={isSide ? undefined : (e) => e.stopPropagation()}
        className={
          isSide
            ? "w-full h-full bg-[#0b0b10] text-zinc-100 flex flex-col overflow-hidden"
            : "w-full max-w-5xl max-h-[92vh] rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl flex flex-col overflow-hidden"
        }
      >
        {/* Top Jira Breadcrumb & Actions Bar */}
        <div className="px-4 sm:px-5 py-3 border-b border-zinc-800/80 bg-zinc-900/60 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <JiraIssueIcon issueType={issueType} className="w-4 h-4 shrink-0" />
            <button
              type="button"
              onClick={copyIssueKey}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 px-2.5 py-1 text-xs font-mono font-semibold text-indigo-300 transition"
              title="Copy issue key"
            >
              <span>{task.code}</span>
              {copiedKey ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-zinc-400" />}
            </button>
            {extKey && (
              <span className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-mono text-sky-300">
                Jira: {extKey}
                {extUrl && (
                  <a
                    href={extUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-white"
                    title="Open in external Jira"
                  >
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenTaskMedia && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenTaskMedia(task.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 transition"
              >
                <Paperclip className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Linked Files</span>
              </button>
            )}
            {onSwitchLayout && (
              <button
                type="button"
                onClick={onSwitchLayout}
                title={isSide ? "Open in center dialog" : "Dock as adjustable side panel"}
                className="hidden lg:inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 transition"
              >
                {isSide ? <Maximize2 className="w-3.5 h-3.5 text-indigo-300" /> : <Columns2 className="w-3.5 h-3.5 text-sky-400" />}
                <span>{isSide ? "Dialog" : "Side View"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close issue panel"
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-xs text-red-200 shrink-0">
            {error}
          </div>
        )}

        {/* Main Jira Layout: 2 Columns in modal, crisp vertical flow in Side Inspector */}
        <form
          onSubmit={handleSaveIssue}
          className={
            isSide
              ? "flex-1 min-h-0 flex flex-col overflow-y-auto ow-scroll-gutter"
              : "flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden"
          }
        >
          {/* Main Content (Title, Description, Subtasks, Git, Comments) */}
          <div className={isSide ? "p-4 sm:p-5 space-y-5" : "flex-1 lg:overflow-y-auto ow-scroll-gutter p-5 sm:p-6 space-y-6"}>
            <div>
              <input
                type="text"
                required
                disabled={!canManage}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-3.5 py-2.5 text-base font-semibold text-white focus:border-zinc-500 focus:outline-none disabled:opacity-80"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                Description
              </label>
              <textarea
                rows={4}
                disabled={!canManage}
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="Add acceptance criteria, reproduction steps, or context..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/50 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none disabled:opacity-80"
              />
            </div>

            {/* Child Issues / Subtasks Section */}
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Subtasks &amp; Child Issues ({subtasksDone}/{subtasks.length})
                </span>
                {subtasks.length > 0 && (
                  <div className="w-28 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${Math.round((subtasksDone / subtasks.length) * 100)}%` }}
                    />
                  </div>
                )}
              </div>

              {subtasks.length > 0 && (
                <div className="space-y-1.5">
                  {subtasks.map((sub) => (
                    <div
                      key={sub.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={() => void handleToggleSubtaskDone(sub)}
                          title={sub.status === "done" ? "Reopen subtask" : "Mark done"}
                          className={`p-0.5 rounded transition ${
                            sub.status === "done" ? "text-emerald-400" : "text-zinc-500 hover:text-zinc-200"
                          }`}
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                        <span className="font-mono text-zinc-500 shrink-0">{sub.code}</span>
                        <button
                          type="button"
                          onClick={() => onSelectIssue?.(sub)}
                          className={`truncate text-left hover:underline ${
                            sub.status === "done" ? "line-through text-zinc-500" : "text-zinc-100"
                          }`}
                        >
                          {sub.title}
                        </button>
                      </div>
                      <span className="text-[10px] uppercase rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 text-zinc-400 shrink-0">
                        {sub.status.replace("_", " ")}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {canManage && task.issue_type !== "subtask" && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={subtaskTitle}
                    onChange={(e) => setSubtaskTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleAddSubtask(e);
                      }
                    }}
                    placeholder="Add a subtask or child issue..."
                    className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={addingSubtask || !subtaskTitle.trim()}
                    onClick={handleAddSubtask}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 px-2.5 py-1.5 text-xs text-zinc-100"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              )}
            </div>

            {/* Linked Git Commits & PRs */}
            {gitLinks.length > 0 && (
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 space-y-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                  <GitCommit className="w-3.5 h-3.5" /> Development (Git Commits &amp; PRs)
                </p>
                <div className="space-y-1.5">
                  {gitLinks.map((gl) => (
                    <div
                      key={gl.id}
                      className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs flex items-center justify-between gap-2 text-zinc-300"
                    >
                      <span className="truncate">
                        <span className="font-mono text-indigo-300">{gl.repo_name}</span>{" "}
                        {gl.pr_number ? `PR #${gl.pr_number}` : gl.commit_sha.slice(0, 7)}: {gl.commit_message}
                      </span>
                      <span className="text-[11px] text-zinc-500 shrink-0">@{gl.author_username}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Issue Comments & Activity */}
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                <MessageSquare className="w-3.5 h-3.5 text-zinc-400" /> Comments ({comments.length})
              </p>

              <div className="space-y-2">
                {comments.map((cm) => (
                  <div key={cm.id} className="rounded-xl border border-zinc-800/80 bg-zinc-950/80 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-200">
                        {cm.author_name || cm.author_username || "Member"}{" "}
                        <span className="font-mono text-zinc-500 font-normal">@{cm.author_username}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-zinc-500">
                          {new Date(cm.created_at).toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteComment(cm.id)}
                          title="Delete comment"
                          className="text-zinc-500 hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <p className="text-zinc-300 whitespace-pre-wrap leading-relaxed">{cm.body}</p>
                  </div>
                ))}
                {comments.length === 0 && (
                  <p className="text-xs text-zinc-500">No comments yet. Discuss specs, blockers, or QA notes below.</p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handlePostComment(e);
                    }
                  }}
                  placeholder="Write a comment..."
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={sendingComment || !commentDraft.trim()}
                  onClick={handlePostComment}
                  className="inline-flex items-center gap-1 rounded-xl bg-zinc-800 hover:bg-indigo-600 disabled:opacity-40 px-3 py-2 text-xs font-medium text-white transition"
                >
                  <Send className="w-3.5 h-3.5" /> Comment
                </button>
              </div>
            </div>
          </div>

          {/* Metadata Details Sidebar */}
          <aside
            className={
              isSide
                ? "w-full border-t border-zinc-800/80 bg-zinc-900/35 p-4 sm:p-5 space-y-4 text-xs"
                : "w-full lg:w-80 shrink-0 border-t lg:border-t-0 lg:border-l border-zinc-800/80 bg-zinc-900/35 lg:overflow-y-auto ow-scroll-gutter p-5 space-y-4 text-xs"
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Status</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Issue status"
                  value={status}
                  onChange={(val) => setStatus(val as TaskStatus)}
                  options={COLUMNS.map((c) => ({ value: c.key, label: c.label }))}
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Issue Type</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Issue type"
                  value={issueType}
                  onChange={(val) => setIssueType(val as IssueType)}
                  options={ISSUE_TYPE_META.map((it) => ({
                    value: it.type,
                    label: it.label,
                  }))}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Priority</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Issue priority"
                  value={priority}
                  onChange={(val) => setPriority(val as TaskPriority)}
                  options={[
                    { value: "low", label: "Low", dotClass: "bg-zinc-400" },
                    { value: "medium", label: "Medium", dotClass: "bg-sky-400" },
                    { value: "high", label: "High", dotClass: "bg-amber-400" },
                    { value: "urgent", label: "Urgent", dotClass: "bg-red-400" },
                  ]}
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Sprint</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Issue sprint"
                  value={sprintId}
                  onChange={setSprintId}
                  options={[
                    { value: "", label: "Backlog" },
                    ...sprints.map((s) => ({
                      value: s.id,
                      label: s.name,
                      badge: s.status,
                    })),
                  ]}
                />
              </div>
            </div>

            {/* Story Points */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-zinc-400">Story Points</label>
                {storyPoints !== "" && canManage && (
                  <button
                    type="button"
                    onClick={() => setStoryPoints("")}
                    className="text-[10px] text-zinc-500 hover:text-zinc-200"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1 mb-1.5">
                {STORY_POINT_PRESETS.map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    disabled={!canManage}
                    onClick={() => setStoryPoints(String(pt))}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-mono transition ${
                      storyPoints === String(pt)
                        ? "border-indigo-500 bg-indigo-500/20 text-white font-semibold"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white"
                    }`}
                  >
                    {pt}
                  </button>
                ))}
              </div>
              <input
                type="number"
                min={0}
                max={100}
                disabled={!canManage}
                value={storyPoints}
                onChange={(e) => setStoryPoints(e.target.value)}
                placeholder="Custom points (0-100)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs font-mono text-zinc-100"
              />
            </div>

            {/* Parent / Epic Link */}
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Parent / Epic</label>
              <CustomSelect
                disabled={!canManage}
                size="sm"
                ariaLabel="Parent or Epic issue"
                value={parentTaskId}
                onChange={setParentTaskId}
                searchable="auto"
                options={[
                  { value: "", label: "None (Top-level issue)" },
                  ...parentCandidates.map((p) => ({
                    value: p.id,
                    label: p.title,
                    badge: p.code,
                  })),
                ]}
              />
            </div>

            {/* Assignees */}
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Assignees</label>
              <div className="flex flex-wrap gap-1">
                {users.map((u) => {
                  const active = assignees.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      disabled={!canManage}
                      onClick={() => toggleList(assignees, setAssignees, u.id)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] border transition ${
                        active
                          ? "border-indigo-500 bg-indigo-500/20 text-indigo-100"
                          : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      @{u.username}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Labels & Schedule */}
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Labels (comma separated)</label>
              <input
                type="text"
                disabled={!canManage}
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="frontend, sprint, auth"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-2">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Due Date</label>
                <input
                  type="datetime-local"
                  disabled={!canManage}
                  value={dueAt}
                  onChange={(e) => setDueAt(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Recurrence</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Issue recurrence"
                  value={recurrence}
                  onChange={setRecurrence}
                  options={[
                    { value: "", label: "One-time" },
                    { value: "daily", label: "Daily" },
                    { value: "weekly", label: "Weekly" },
                    { value: "monthly", label: "Monthly" },
                  ]}
                />
              </div>
            </div>

            {/* Blocked By */}
            {allTasks.length > 1 && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Blocked By</label>
                <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                  {allTasks
                    .filter((t) => t.id !== task.id)
                    .map((dep) => {
                      const picked = blockedBy.includes(dep.id);
                      return (
                        <button
                          key={dep.id}
                          type="button"
                          disabled={!canManage}
                          onClick={() => toggleList(blockedBy, setBlockedBy, dep.id)}
                          className={`rounded px-2 py-0.5 text-[10px] font-mono border transition ${
                            picked
                              ? "border-amber-500 bg-amber-500/20 text-amber-200"
                              : "border-zinc-800 bg-zinc-950 text-zinc-400"
                          }`}
                        >
                          {dep.code}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            {/* External Jira Bridge */}
            <div className="pt-2 border-t border-zinc-800/80 space-y-2">
              <p className="text-[11px] font-medium text-zinc-300">External Jira Reference (Optional)</p>
              <input
                type="text"
                disabled={!canManage}
                value={extKey}
                onChange={(e) => setExtKey(e.target.value.toUpperCase())}
                placeholder="External Key (e.g. PROJ-421)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs font-mono text-zinc-100"
              />
              <input
                type="url"
                disabled={!canManage}
                value={extUrl}
                onChange={(e) => setExtUrl(e.target.value)}
                placeholder="https://company.atlassian.net/browse/PROJ-421"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
              />
              {canManage && jiraConnected ? (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={pushingJira}
                    onClick={handlePushToJira}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-medium text-sky-200 transition"
                  >
                    <RefreshCw className={`w-3 h-3 ${pushingJira ? "animate-spin" : ""}`} />
                    {pushingJira
                      ? "Pushing..."
                      : extKey
                      ? `Sync ${extKey} to Jira`
                      : "Push to Jira"}
                  </button>
                  {pushMessage && (
                    <span className="text-[11px] text-emerald-400 truncate">{pushMessage}</span>
                  )}
                </div>
              ) : (
                <p className="text-[10px] text-zinc-500">
                  Use Jira Sync in the board header to connect Atlassian Cloud and push directly.
                </p>
              )}
            </div>

            <div className="pt-2 border-t border-zinc-800/80 text-[11px] text-zinc-500 space-y-0.5">
              {reporter && <p>Reporter: @{reporter.username}</p>}
              <p>Created: {new Date(task.created_at).toLocaleDateString()}</p>
            </div>

            {canManage && (
              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 rounded-xl border border-zinc-800 py-2 text-xs text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2 text-xs font-semibold text-zinc-950 transition"
                >
                  {saving ? "Saving..." : "Save Changes"}
                </button>
              </div>
            )}
          </aside>
        </form>
      </div>
  );

  if (isSide) {
    return panelBody;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Issue ${task.code}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-5"
      onClick={onClose}
    >
      {panelBody}
    </div>
  );
}
