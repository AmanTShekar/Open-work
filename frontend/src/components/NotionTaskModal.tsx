"use client";

import React, { useEffect, useState } from "react";
import {
  Bell,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Columns2,
  FileText,
  ListChecks,
  Maximize2,
  MessageSquare,
  Paperclip,
  Plus,
  Send,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  formatRelativeDeadline,
  getDeadlinePresetIso,
  getLinkedDocId,
  getVisibleTaskTags,
  makeDocTaskTag,
  toLocalDateTimeInput,
  type DeadlinePresetKey,
} from "@/lib/notionTasks";
import type {
  TaskCommentDTO,
  TaskDTO,
  TaskPriority,
  TaskStatus,
  UserSummary,
} from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { InlineAssigneePicker } from "./NotionTaskViews";

const STATUS_OPTIONS: { key: TaskStatus; label: string }[] = [
  { key: "backlog", label: "Backlog" },
  { key: "todo", label: "To Do" },
  { key: "in_progress", label: "In Progress" },
  { key: "in_review", label: "In Review" },
  { key: "done", label: "Done" },
];

const DEADLINE_PRESETS: { key: DeadlinePresetKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "in_3_days", label: "+3 Days" },
  { key: "next_week", label: "Next Mon" },
];

interface NotionTaskModalProps {
  groupId: string;
  task: TaskDTO;
  allTasks: TaskDTO[];
  users: UserSummary[];
  canManage: boolean;
  layout?: "modal" | "side";
  onSwitchLayout?: () => void;
  onTasksChanged: () => void;
  onOpenDoc?: (pageId: string) => void;
  onOpenTaskMedia?: (taskId: string) => void;
  onOpenReminder?: (taskId: string) => void;
  onClose: () => void;
}

export function NotionTaskModal({
  groupId,
  task,
  allTasks,
  users,
  canManage,
  layout = "modal",
  onSwitchLayout,
  onTasksChanged,
  onOpenDoc,
  onOpenTaskMedia,
  onOpenReminder,
  onClose,
}: NotionTaskModalProps) {
  const [title, setTitle] = useState(task.title);
  const [notes, setNotes] = useState(task.description);
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [dueLocal, setDueLocal] = useState(() => toLocalDateTimeInput(task.due_at));
  const [recurrence, setRecurrence] = useState(task.recurrence_rule);
  const [tagsRaw, setTagsRaw] = useState(() => getVisibleTaskTags(task.tags).join(", "));
  const [assignees, setAssignees] = useState<string[]>(task.assignee_ids || []);

  const [comments, setComments] = useState<TaskCommentDTO[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [sendingComment, setSendingComment] = useState(false);

  const [checklistDraft, setChecklistDraft] = useState("");
  const [addingChecklistItem, setAddingChecklistItem] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setTitle(task.title);
    setNotes(task.description);
    setStatus(task.status);
    setPriority(task.priority);
    setDueLocal(toLocalDateTimeInput(task.due_at));
    setRecurrence(task.recurrence_rule);
    setTagsRaw(getVisibleTaskTags(task.tags).join(", "));
    setAssignees(task.assignee_ids || []);
    setConfirmDelete(false);
    setError("");
    api.listTaskComments(groupId, task.id).then((r) => setComments(r.comments)).catch(() => {});
  }, [groupId, task]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const linkedDocId = getLinkedDocId(task.tags);
  const checklistItems = allTasks.filter((t) => t.parent_task_id === task.id);
  const checklistDone = checklistItems.filter((item) => item.status === "done").length;
  const userMap = new Map(users.map((u) => [u.id, u]));
  const creator = task.reporter_id ? userMap.get(task.reporter_id) : undefined;
  const dueIsoPreview = dueLocal ? new Date(dueLocal).toISOString() : null;
  const deadlineMeta = formatRelativeDeadline(dueIsoPreview, status);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || !title.trim() || saving) return;
    setError("");
    setSaving(true);
    try {
      const visibleTags = tagsRaw
        .split(",")
        .map((s) => s.trim().replace(/^#/, ""))
        .filter(Boolean);
      const nextTags = linkedDocId ? [makeDocTaskTag(linkedDocId), ...visibleTags] : visibleTags;
      const dueIso = dueLocal ? new Date(dueLocal).toISOString() : null;
      await api.updateTask(groupId, task.id, {
        title: title.trim(),
        description: notes,
        status,
        priority,
        due_at: dueIso,
        clear_due_at: !dueIso,
        recurrence_rule: recurrence,
        tags: nextTags,
        has_tags: true,
        assignee_ids: assignees,
        has_assignees: true,
      });
      onTasksChanged();
      if (layout === "modal") {
        onClose();
      }
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to save task");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTask() {
    if (!canManage || deleting) return;
    setDeleting(true);
    setError("");
    try {
      await api.deleteTask(groupId, task.id);
      onTasksChanged();
      if (layout === "modal") {
        onClose();
      }
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to move task to Trash");
      setDeleting(false);
    }
  }

  async function handleAddChecklistItem(e: React.FormEvent) {
    e.preventDefault();
    const clean = checklistDraft.trim();
    if (!clean || !canManage || addingChecklistItem) return;
    setAddingChecklistItem(true);
    setError("");
    try {
      await api.createTask(groupId, {
        title: clean,
        issue_type: "subtask",
        status: "todo",
        priority,
        parent_task_id: task.id,
      });
      setChecklistDraft("");
      onTasksChanged();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to add checklist item");
    } finally {
      setAddingChecklistItem(false);
    }
  }

  async function handleToggleChecklistItem(item: TaskDTO) {
    if (!canManage) return;
    try {
      await api.updateTask(groupId, item.id, {
        status: item.status === "done" ? "todo" : "done",
      });
      onTasksChanged();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to update checklist item");
    }
  }

  async function handleDeleteChecklistItem(itemId: string) {
    if (!canManage) return;
    try {
      await api.deleteTask(groupId, itemId);
      onTasksChanged();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Failed to remove checklist item");
    }
  }

  async function handlePostComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentDraft.trim() || sendingComment) return;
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

  const isSide = layout === "side";

  const panelBody = (
      <div
        onClick={isSide ? undefined : (e) => e.stopPropagation()}
        className={
          isSide
            ? "w-full h-full bg-[#0b0b10] text-zinc-100 flex flex-col overflow-hidden"
            : "w-full max-w-4xl max-h-[92vh] rounded-2xl border border-zinc-800 bg-zinc-950 text-zinc-100 shadow-2xl flex flex-col overflow-hidden"
        }
      >
        {/* Top Bar */}
        <div className="px-4 sm:px-5 py-3 border-b border-zinc-800/80 bg-[#0d0d11] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canManage}
              onClick={() => setStatus((s) => (s === "done" ? "todo" : "done"))}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                status === "done"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                  : "border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              {status === "done" ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-zinc-400" />
              )}
              <span>{status === "done" ? "Completed" : "Mark Complete"}</span>
            </button>
            <span className="text-xs text-zinc-400 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-zinc-400" />
              {deadlineMeta.label}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {linkedDocId && onOpenDoc && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDoc(linkedDocId);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100 transition"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline">Doc</span>
              </button>
            )}
            {onOpenReminder && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenReminder(task.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100 transition"
              >
                <Bell className="w-3.5 h-3.5 text-indigo-400" />
                <span className="hidden sm:inline">Reminder</span>
              </button>
            )}
            {onOpenTaskMedia && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenTaskMedia(task.id);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100 transition"
              >
                <Paperclip className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Files</span>
              </button>
            )}
            {onSwitchLayout && (
              <button
                type="button"
                onClick={onSwitchLayout}
                title={isSide ? "Open in center dialog" : "Dock as adjustable side panel"}
                className="hidden lg:inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-100 transition"
              >
                {isSide ? <Maximize2 className="w-3.5 h-3.5 text-indigo-300" /> : <Columns2 className="w-3.5 h-3.5 text-sky-400" />}
                <span>{isSide ? "Dialog" : "Side View"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close task panel"
              className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white transition"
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

        <form
          onSubmit={handleSave}
          className={
            isSide
              ? "flex-1 min-h-0 flex flex-col overflow-y-auto ow-scroll-gutter"
              : "flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden"
          }
        >
          {/* Main Content: Task Title, Notes, Checklist, Comments */}
          <div className={isSide ? "p-4 sm:p-5 space-y-5" : "flex-1 lg:overflow-y-auto ow-scroll-gutter p-5 sm:p-6 space-y-5"}>
            <input
              type="text"
              required
              disabled={!canManage}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Task title..."
              className="w-full rounded-xl border border-zinc-800/80 bg-zinc-900/50 px-3.5 py-2.5 text-base font-semibold text-white focus:border-zinc-500 focus:outline-none disabled:opacity-80"
            />

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                Notes &amp; Details
              </label>
              <textarea
                rows={4}
                disabled={!canManage}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add context, links, deliverables, or meeting notes..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/50 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none disabled:opacity-80"
              />
            </div>

            {/* Checklist / Subtasks */}
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  <ListChecks className="w-4 h-4 text-emerald-400" />
                  Checklist ({checklistDone}/{checklistItems.length})
                </span>
                {checklistItems.length > 0 && (
                  <div className="w-28 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 transition-all"
                      style={{ width: `${Math.round((checklistDone / checklistItems.length) * 100)}%` }}
                    />
                  </div>
                )}
              </div>

              {checklistItems.length > 0 && (
                <div className="space-y-1.5">
                  {checklistItems.map((item) => {
                    const checked = item.status === "done";
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/75 px-3 py-2 text-xs"
                      >
                        <button
                          type="button"
                          disabled={!canManage}
                          onClick={() => void handleToggleChecklistItem(item)}
                          className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        >
                          {checked ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <Circle className="w-4 h-4 text-zinc-500 hover:text-zinc-200 shrink-0" />
                          )}
                          <span className={`truncate ${checked ? "line-through text-zinc-500" : "text-zinc-100"}`}>
                            {item.title}
                          </span>
                        </button>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteChecklistItem(item.id)}
                            aria-label={`Remove ${item.title}`}
                            className="p-1 text-zinc-500 hover:text-red-400 transition shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {canManage && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={checklistDraft}
                    onChange={(e) => setChecklistDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleAddChecklistItem(e);
                      }
                    }}
                    placeholder="Add checklist item..."
                    className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={addingChecklistItem || !checklistDraft.trim()}
                    onClick={handleAddChecklistItem}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 px-2.5 py-1.5 text-xs text-zinc-100 transition"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              )}
            </div>

            {/* Comments */}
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
                          aria-label="Delete comment"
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
                  <p className="text-xs text-zinc-500">No comments yet.</p>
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
                  placeholder="Write an update or question..."
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={sendingComment || !commentDraft.trim()}
                  onClick={handlePostComment}
                  className="inline-flex items-center gap-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 px-3 py-2 text-xs font-medium text-white transition"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </div>
            </div>
          </div>

          {/* Properties Rail */}
          <aside
            className={
              isSide
                ? "w-full border-t border-zinc-800/80 bg-[#0d0d11]/85 p-4 sm:p-5 space-y-4 text-xs"
                : "w-full lg:w-80 shrink-0 border-t lg:border-t-0 lg:border-l border-zinc-800/80 bg-[#0d0d11]/85 lg:overflow-y-auto ow-scroll-gutter p-5 space-y-4 text-xs"
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Status</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Task status"
                  value={status}
                  onChange={(val) => setStatus(val as TaskStatus)}
                  options={STATUS_OPTIONS.map((s) => ({
                    value: s.key,
                    label: s.label,
                  }))}
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Priority</label>
                <CustomSelect
                  disabled={!canManage}
                  size="sm"
                  ariaLabel="Task priority"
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
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1.5">Assignees</label>
              <InlineAssigneePicker
                assigneeIds={assignees}
                users={users}
                disabled={!canManage}
                onSave={(next) => setAssignees(next)}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-zinc-400">Deadline</label>
                {dueLocal && canManage && (
                  <button
                    type="button"
                    onClick={() => setDueLocal("")}
                    className="text-[11px] text-red-300 hover:text-red-200"
                  >
                    Clear
                  </button>
                )}
              </div>
              {canManage && (
                <div className="grid grid-cols-2 gap-1.5">
                  {DEADLINE_PRESETS.map((opt) => {
                    const presetVal = toLocalDateTimeInput(getDeadlinePresetIso(opt.key));
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setDueLocal(presetVal)}
                        className={`rounded-lg border px-2 py-1 text-[11px] text-left transition ${
                          dueLocal === presetVal
                            ? "border-white bg-white text-zinc-950 font-semibold"
                            : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                type="datetime-local"
                disabled={!canManage}
                value={dueLocal}
                onChange={(e) => setDueLocal(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="flex items-center gap-1 text-[11px] text-zinc-400 mb-1">
                <Clock className="w-3 h-3" /> Repeat
              </label>
              <CustomSelect
                disabled={!canManage}
                size="sm"
                ariaLabel="Task recurrence"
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

            <div>
              <label className="flex items-center gap-1 text-[11px] text-zinc-400 mb-1">
                <Tag className="w-3 h-3" /> Tags (comma separated)
              </label>
              <input
                type="text"
                disabled={!canManage}
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="ops, design, urgent"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100"
              />
            </div>

            <div className="pt-2 border-t border-zinc-800/80 text-[11px] text-zinc-500 space-y-0.5">
              {creator && <p>Created by @{creator.username}</p>}
              <p>Created {new Date(task.created_at).toLocaleDateString()}</p>
            </div>

            {canManage && (
              <div className="pt-2 space-y-2">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 rounded-xl border border-zinc-800 py-2 text-xs text-zinc-300 hover:text-white transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving || !title.trim()}
                    className="flex-1 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2 text-xs font-semibold text-zinc-950 transition"
                  >
                    {saving ? "Saving..." : "Save Changes"}
                  </button>
                </div>

                {confirmDelete ? (
                  <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-2.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-red-200">Move to Trash?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300"
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => void handleDeleteTask()}
                        className="rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        {deleting ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:border-red-500/40 hover:text-red-300 py-2 text-xs text-zinc-400 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Move to Trash
                  </button>
                )}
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
      aria-label={`Task: ${task.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-5"
      onClick={onClose}
    >
      {panelBody}
    </div>
  );
}
