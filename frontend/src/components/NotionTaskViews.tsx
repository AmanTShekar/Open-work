"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  ListChecks,
  ListTodo,
  Plus,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import {
  buildCalendarMonthGrid,
  classifyDeadlineBucket,
  formatRelativeDeadline,
  getDeadlinePresetIso,
  getLinkedDocId,
  getVisibleTaskTags,
  localDateKey,
  toLocalDateTimeInput,
  type DeadlinePresetKey,
} from "@/lib/notionTasks";
import type { TaskDTO, TaskPriority, TaskStatus, UserSummary } from "@/lib/types";

const STATUS_LABELS: { key: TaskStatus; label: string; dotClass: string }[] = [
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

const DEADLINE_TONE_CLASS = {
  danger: "border-red-500/45 bg-red-500/12 text-red-200 hover:bg-red-500/20",
  amber: "border-amber-500/40 bg-amber-500/12 text-amber-200 hover:bg-amber-500/20",
  sky: "border-sky-500/35 bg-sky-500/12 text-sky-200 hover:bg-sky-500/20",
  emerald: "border-emerald-500/35 bg-emerald-500/12 text-emerald-200 hover:bg-emerald-500/20",
  muted: "border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:bg-zinc-800 hover:text-white",
} as const;

const PRESET_OPTIONS: { key: DeadlinePresetKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "in_3_days", label: "+3 Days" },
  { key: "next_week", label: "Next Mon" },
];

/**
 * Anchors a portaled dropdown to its trigger button using viewport-safe fixed coordinates
 * so parent containers with overflow-x-auto or backdrop-blur never clip the menu inside.
 */
function useFloatingPopover(
  triggerRef: React.RefObject<HTMLElement | null>,
  popoverRef: React.RefObject<HTMLElement | null>,
  open: boolean,
  widthPx: number,
  estimatedHeightPx: number,
  onClose: () => void
): { top: number; left: number } | null {
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    function updatePosition() {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const pad = 8;
      const gap = 6;
      const maxLeft = Math.max(pad, window.innerWidth - widthPx - pad);
      const left = Math.min(Math.max(pad, rect.left), maxLeft);
      const actualHeight = popoverRef.current?.offsetHeight || estimatedHeightPx;
      const spaceBelow = window.innerHeight - rect.bottom;
      const openAbove = spaceBelow < actualHeight + gap + pad && rect.top > actualHeight + gap + pad;
      const rawTop = openAbove ? rect.top - actualHeight - gap : rect.bottom + gap;
      const top = Math.min(
        Math.max(pad, rawTop),
        Math.max(pad, window.innerHeight - actualHeight - pad)
      );
      setCoords({ top, left });
    }

    const raf = window.requestAnimationFrame(updatePosition);
    const rafRefine = window.requestAnimationFrame(() => window.requestAnimationFrame(updatePosition));

    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      onCloseRef.current();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onCloseRef.current();
    }

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.cancelAnimationFrame(rafRefine);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [triggerRef, popoverRef, open, widthPx, estimatedHeightPx]);

  return open ? coords : null;
}

export function InlineAssigneePicker({
  assigneeIds,
  users,
  disabled,
  compact = false,
  onSave,
}: {
  assigneeIds: string[];
  users: UserSummary[];
  disabled?: boolean;
  compact?: boolean;
  onSave: (nextIds: string[]) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(assigneeIds);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const coords = useFloatingPopover(
    triggerRef,
    popoverRef,
    open && !disabled,
    240,
    users.length > 5 ? 270 : 210,
    () => setOpen(false)
  );

  useEffect(() => {
    if (open) {
      setDraft(assigneeIds);
      setQuery("");
    }
  }, [open, assigneeIds]);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const assignedUsers = assigneeIds
    .map((id) => userMap.get(id))
    .filter((u): u is UserSummary => Boolean(u));

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.display_name.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q)
    );
  }, [users, query]);

  async function toggleUser(uid: string) {
    if (disabled || saving) return;
    const next = draft.includes(uid) ? draft.filter((id) => id !== uid) : [...draft, uid];
    setDraft(next);
    setSaving(true);
    try {
      await onSave(next);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition ${
          assignedUsers.length > 0
            ? "border-zinc-700 bg-zinc-900/90 text-zinc-100 hover:border-zinc-500"
            : "border-dashed border-zinc-700 bg-transparent text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
        } disabled:opacity-60`}
        title="Assign team members"
      >
        {assignedUsers.length === 0 ? (
          <>
            <UserPlus className="w-3.5 h-3.5 shrink-0" />
            <span>{compact ? "Assign" : "Unassigned"}</span>
          </>
        ) : (
          <span className="inline-flex items-center gap-1 max-w-[165px] truncate">
            {assignedUsers
              .slice(0, compact ? 1 : 2)
              .map((u) => `@${u.username}`)
              .join(", ")}
            {assignedUsers.length > (compact ? 1 : 2)
              ? ` +${assignedUsers.length - (compact ? 1 : 2)}`
              : ""}
          </span>
        )}
      </button>

      {open && !disabled && coords && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[90] w-60 max-w-[calc(100vw-16px)] rounded-xl border border-zinc-700 bg-[#111116] p-2 shadow-2xl space-y-1.5"
          >
            <div className="flex items-center justify-between px-1.5 pt-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Assign People
              </span>
              {draft.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setDraft([]);
                    setSaving(true);
                    try {
                      await onSave([]);
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="text-[11px] text-zinc-400 hover:text-white"
                >
                  Clear
                </button>
              )}
            </div>
            {users.length > 5 && (
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find person..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
              />
            )}
            <div className="max-h-48 overflow-y-auto space-y-0.5">
              {filteredUsers.map((u) => {
                const checked = draft.includes(u.id);
                return (
                  <button
                    key={u.id}
                    type="button"
                    disabled={saving}
                    onClick={() => void toggleUser(u.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition ${
                      checked
                        ? "bg-white/10 text-white font-medium"
                        : "text-zinc-300 hover:bg-zinc-800/80 hover:text-white"
                    }`}
                  >
                    <span className="truncate">
                      {u.display_name}{" "}
                      <span className="text-zinc-400 font-mono text-[11px]">@{u.username}</span>
                    </span>
                    {checked && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </button>
                );
              })}
              {filteredUsers.length === 0 && (
                <p className="px-2 py-2 text-xs text-zinc-500 text-center">No matching people</p>
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export function InlineDeadlinePicker({
  dueAt,
  status,
  disabled,
  onSave,
}: {
  dueAt: string | null | undefined;
  status: TaskStatus;
  disabled?: boolean;
  onSave: (nextDueIso: string | null) => Promise<void> | void;
}) {
  const [open, setOpen] = useState(false);
  const [customVal, setCustomVal] = useState(() => toLocalDateTimeInput(dueAt));
  const [saving, setSaving] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const coords = useFloatingPopover(
    triggerRef,
    popoverRef,
    open && !disabled,
    256,
    210,
    () => setOpen(false)
  );

  useEffect(() => {
    if (open) {
      setCustomVal(toLocalDateTimeInput(dueAt));
    }
  }, [open, dueAt]);

  const meta = formatRelativeDeadline(dueAt, status);

  async function applyIso(nextIso: string | null) {
    if (disabled || saving) return;
    setSaving(true);
    try {
      await onSave(nextIso);
      setOpen(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium whitespace-nowrap transition disabled:opacity-60 ${
          DEADLINE_TONE_CLASS[meta.tone]
        }`}
        title={dueAt ? `Deadline: ${new Date(dueAt).toLocaleString()}` : "Set deadline"}
      >
        <Calendar className="w-3.5 h-3.5 shrink-0" />
        <span>{meta.shortLabel}</span>
      </button>

      {open && !disabled && coords && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[90] w-64 max-w-[calc(100vw-16px)] rounded-xl border border-zinc-700 bg-[#111116] p-2.5 shadow-2xl space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Deadline
              </span>
              {dueAt && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void applyIso(null)}
                  className="text-[11px] text-red-300 hover:text-red-200"
                >
                  Clear date
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  disabled={saving}
                  onClick={() => void applyIso(getDeadlinePresetIso(opt.key))}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200 hover:text-white text-left transition"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1 border-t border-zinc-800/80">
              <label className="block text-[11px] text-zinc-400">Custom date &amp; time</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="datetime-local"
                  value={customVal}
                  onChange={(e) => setCustomVal(e.target.value)}
                  className="flex-1 min-w-0 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white focus:border-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={saving || !customVal}
                  onClick={() => {
                    if (!customVal) return;
                    void applyIso(new Date(customVal).toISOString());
                  }}
                  className="rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 px-2.5 py-1 text-xs font-semibold text-zinc-950 transition"
                >
                  Set
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export function QuickNotionTaskBar({
  users,
  defaultDateKey,
  initialTitle = "",
  placeholder = "Quick add Notion task, assign people & deadline...",
  submitLabel = "Add Task",
  onSubmit,
  onClearDefaultDate,
}: {
  users: UserSummary[];
  defaultDateKey?: string | null;
  initialTitle?: string;
  placeholder?: string;
  submitLabel?: string;
  onSubmit: (payload: {
    title: string;
    assignee_ids: string[];
    due_at: string | null;
    priority: TaskPriority;
  }) => Promise<void>;
  onClearDefaultDate?: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [dueLocal, setDueLocal] = useState("");
  const [priority, setPriority] = useState<TaskPriority>("medium");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialTitle) {
      setTitle(initialTitle);
    }
  }, [initialTitle]);

  useEffect(() => {
    if (defaultDateKey) {
      setDueLocal(`${defaultDateKey}T18:00`);
    }
  }, [defaultDateKey]);

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = title.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit({
        title: clean,
        assignee_ids: assigneeIds,
        due_at: dueLocal ? new Date(dueLocal).toISOString() : null,
        priority,
      });
      setTitle("");
      setAssigneeIds([]);
      if (!defaultDateKey) setDueLocal("");
      setPriority("medium");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] p-3.5 space-y-2.5"
    >
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="flex-1 flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 focus-within:border-zinc-500">
          <ListTodo className="w-4 h-4 text-zinc-400 shrink-0" />
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={placeholder}
            aria-label="Quick Notion task title"
            className="w-full bg-transparent text-[13px] text-white placeholder:text-zinc-500 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={!title.trim() || submitting}
          className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-45 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{submitting ? "Adding..." : submitLabel}</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <InlineAssigneePicker
          assigneeIds={assigneeIds}
          users={users}
          compact
          onSave={(next) => {
            setAssigneeIds(next);
          }}
        />

        <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800/80 bg-zinc-950 p-1">
          {PRESET_OPTIONS.map((opt) => {
            const presetInput = toLocalDateTimeInput(getDeadlinePresetIso(opt.key));
            const active = dueLocal === presetInput;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setDueLocal(active ? "" : presetInput)}
                className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  active ? "bg-white text-zinc-950 font-semibold" : "text-zinc-300 hover:bg-zinc-800"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          <input
            type="datetime-local"
            aria-label="Task deadline date and time"
            value={dueLocal}
            onChange={(e) => setDueLocal(e.target.value)}
            className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 focus:border-zinc-500 focus:outline-none"
          />
          {dueLocal && (
            <button
              type="button"
              onClick={() => {
                setDueLocal("");
                onClearDefaultDate?.();
              }}
              aria-label="Clear deadline"
              className="p-1 text-zinc-400 hover:text-white"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <select
          aria-label="Task priority"
          value={priority}
          onChange={(e) => setPriority(e.target.value as TaskPriority)}
          className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-zinc-500 focus:outline-none"
        >
          <option value="low">Low Priority</option>
          <option value="medium">Medium Priority</option>
          <option value="high">High Priority</option>
          <option value="urgent">Urgent</option>
        </select>
      </div>
    </form>
  );
}

export function NotionTaskDatabaseView({
  tasks,
  users,
  canManage,
  onQuickCreate,
  onUpdateTask,
  onOpenIssue,
  onOpenReminder,
  onOpenDoc,
  onDeleteTask,
}: {
  tasks: TaskDTO[];
  users: UserSummary[];
  canManage: boolean;
  onQuickCreate: (payload: {
    title: string;
    assignee_ids: string[];
    due_at: string | null;
    priority: TaskPriority;
  }) => Promise<void>;
  onUpdateTask: (
    taskId: string,
    patch: {
      status?: TaskStatus;
      priority?: TaskPriority;
      assignee_ids?: string[];
      has_assignees?: boolean;
      due_at?: string | null;
      clear_due_at?: boolean;
    }
  ) => Promise<void>;
  onOpenIssue: (taskId: string) => void;
  onOpenReminder: (taskId: string) => void;
  onOpenDoc?: (pageId: string) => void;
  onDeleteTask?: (taskId: string) => Promise<void> | void;
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function confirmRemove(taskId: string) {
    if (!onDeleteTask || deletingId) return;
    setDeletingId(taskId);
    try {
      await onDeleteTask(taskId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  }

  const orderedTasks = useMemo(() => {
    return [...tasks].sort((a, b) => {
      if (a.status === "done" && b.status !== "done") return 1;
      if (a.status !== "done" && b.status === "done") return -1;
      if (a.due_at && !b.due_at) return -1;
      if (!a.due_at && b.due_at) return 1;
      if (a.due_at && b.due_at) {
        return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [tasks]);

  return (
    <div className="space-y-4">
      {canManage && <QuickNotionTaskBar users={users} onSubmit={onQuickCreate} />}

      {/* Mobile stacked Notion cards */}
      <div className="space-y-2.5 md:hidden">
        {orderedTasks.map((t) => {
          const isDone = t.status === "done";
          const linkedDocId = getLinkedDocId(t.tags);
          const visibleTags = getVisibleTaskTags(t.tags);
          return (
            <div
              key={t.id}
              className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <button
                  type="button"
                  disabled={!canManage}
                  onClick={() => void onUpdateTask(t.id, { status: isDone ? "todo" : "done" })}
                  aria-label={isDone ? `Mark ${t.title} active` : `Mark ${t.title} done`}
                  className="mt-0.5 text-zinc-400 hover:text-emerald-400 transition shrink-0"
                >
                  {isDone ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Circle className="w-4 h-4" />
                  )}
                </button>
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => onOpenIssue(t.id)}
                    className={`text-left text-[14px] font-medium leading-snug ${
                      isDone ? "line-through text-zinc-500" : "text-white hover:underline"
                    }`}
                  >
                    {t.title}
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-zinc-400">
                    {t.subtask_count > 0 && (
                      <span
                        title="Checklist progress"
                        className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300"
                      >
                        <ListChecks className="w-3 h-3 text-emerald-400" />
                        {t.subtask_done_count}/{t.subtask_count}
                      </span>
                    )}
                    {linkedDocId && (
                      onOpenDoc ? (
                        <button
                          type="button"
                          onClick={() => onOpenDoc(linkedDocId)}
                          className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-200 transition"
                        >
                          <FileText className="w-3 h-3 text-emerald-400" /> Doc
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300">
                          <FileText className="w-3 h-3 text-emerald-400" /> Doc
                        </span>
                      )
                    )}
                    {visibleTags.slice(0, 2).map((tag) => (
                      <span key={tag} className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 text-[10px]">
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800/80">
                <InlineAssigneePicker
                  assigneeIds={t.assignee_ids}
                  users={users}
                  disabled={!canManage}
                  compact
                  onSave={(next) =>
                    onUpdateTask(t.id, { assignee_ids: next, has_assignees: true })
                  }
                />
                <InlineDeadlinePicker
                  dueAt={t.due_at}
                  status={t.status}
                  disabled={!canManage}
                  onSave={(nextDue) =>
                    onUpdateTask(t.id, { due_at: nextDue, clear_due_at: nextDue === null })
                  }
                />
                <select
                  aria-label={`Status for ${t.title}`}
                  disabled={!canManage}
                  value={t.status}
                  onChange={(e) =>
                    void onUpdateTask(t.id, { status: e.target.value as TaskStatus })
                  }
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                >
                  {STATUS_LABELS.map((s) => (
                    <option key={s.key} value={s.key}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <div className="ml-auto inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenReminder(t.id)}
                    aria-label={`Add reminder for ${t.title}`}
                    title="Set Reminder"
                    className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-indigo-300 transition"
                  >
                    <Bell className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenIssue(t.id)}
                    className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition"
                  >
                    Open
                  </button>
                  {canManage && onDeleteTask && (
                    confirmDeleteId === t.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={deletingId === t.id}
                          onClick={() => void confirmRemove(t.id)}
                          className="rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 px-2 py-1 text-[11px] font-semibold text-white transition"
                        >
                          {deletingId === t.id ? "..." : "Trash"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="p-1 rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                          aria-label="Cancel delete"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(t.id)}
                        aria-label={`Delete ${t.title}`}
                        title="Move task to Trash"
                        className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-red-500/40 hover:text-red-300 text-zinc-400 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {orderedTasks.length === 0 && (
          <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-8 text-center text-sm text-zinc-400">
            No tasks match your filters yet. Use the bar above to assign a task &amp; deadline.
          </div>
        )}
      </div>

      {/* Desktop Notion Database Table */}
      <div className="hidden md:block rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-visible">
        <div className="overflow-x-auto overflow-y-visible">
          <table className="w-full text-left text-[13px] min-w-[780px]">
            <thead className="bg-zinc-900/80 text-zinc-400 border-b border-zinc-800 text-[12px]">
              <tr>
                <th scope="col" className="w-10 px-4 py-3 font-medium">
                  Done
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Task Name
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Assignees
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Deadline
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Priority
                </th>
                <th scope="col" className="px-4 py-3 font-medium text-right">
                  Details
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/75">
              {orderedTasks.map((t) => {
                const isDone = t.status === "done";
                const linkedDocId = getLinkedDocId(t.tags);
                const visibleTags = getVisibleTaskTags(t.tags);
                return (
                  <tr key={t.id} className="hover:bg-zinc-900/45 transition-colors">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={!canManage}
                        onClick={() => void onUpdateTask(t.id, { status: isDone ? "todo" : "done" })}
                        aria-label={isDone ? `Reopen ${t.title}` : `Complete ${t.title}`}
                        className="text-zinc-400 hover:text-emerald-400 transition disabled:opacity-50"
                      >
                        {isDone ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Circle className="w-4 h-4" />
                        )}
                      </button>
                    </td>
                    <td className="px-3 py-3 max-w-md">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => onOpenIssue(t.id)}
                          className={`text-left font-medium hover:underline truncate ${
                            isDone ? "line-through text-zinc-500" : "text-white"
                          }`}
                        >
                          {t.title}
                        </button>
                        {t.subtask_count > 0 && (
                          <span
                            title="Checklist progress"
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 shrink-0"
                          >
                            <ListChecks className="w-3 h-3 text-emerald-400" />
                            {t.subtask_done_count}/{t.subtask_count}
                          </span>
                        )}
                        {linkedDocId && (
                          onOpenDoc ? (
                            <button
                              type="button"
                              onClick={() => onOpenDoc(linkedDocId)}
                              title="Open linked Notion Page"
                              className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900 hover:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-200 shrink-0 transition"
                            >
                              <FileText className="w-3 h-3 text-emerald-400" /> Doc
                            </button>
                          ) : (
                            <span
                              title="Created from a Notion Page"
                              className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 shrink-0"
                            >
                              <FileText className="w-3 h-3 text-emerald-400" /> Doc
                            </span>
                          )
                        )}
                        {visibleTags.slice(0, 2).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400 shrink-0"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <InlineAssigneePicker
                        assigneeIds={t.assignee_ids}
                        users={users}
                        disabled={!canManage}
                        onSave={(next) =>
                          onUpdateTask(t.id, { assignee_ids: next, has_assignees: true })
                        }
                      />
                    </td>
                    <td className="px-3 py-3">
                      <InlineDeadlinePicker
                        dueAt={t.due_at}
                        status={t.status}
                        disabled={!canManage}
                        onSave={(nextDue) =>
                          onUpdateTask(t.id, { due_at: nextDue, clear_due_at: nextDue === null })
                        }
                      />
                    </td>
                    <td className="px-3 py-3">
                      <select
                        aria-label={`Change status for ${t.title}`}
                        disabled={!canManage}
                        value={t.status}
                        onChange={(e) =>
                          void onUpdateTask(t.id, { status: e.target.value as TaskStatus })
                        }
                        className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100"
                      >
                        {STATUS_LABELS.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-3">
                      <select
                        aria-label={`Change priority for ${t.title}`}
                        disabled={!canManage}
                        value={t.priority}
                        onChange={(e) =>
                          void onUpdateTask(t.id, { priority: e.target.value as TaskPriority })
                        }
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase focus:outline-none ${
                          PRIORITY_BADGE[t.priority]
                        }`}
                      >
                        <option value="low" className="bg-zinc-950 text-zinc-200">
                          Low
                        </option>
                        <option value="medium" className="bg-zinc-950 text-sky-200">
                          Medium
                        </option>
                        <option value="high" className="bg-zinc-950 text-amber-200">
                          High
                        </option>
                        <option value="urgent" className="bg-zinc-950 text-red-200">
                          Urgent
                        </option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenReminder(t.id)}
                          aria-label={`Add reminder for ${t.title}`}
                          title="Set Reminder"
                          className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-indigo-300 transition"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenIssue(t.id)}
                          className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition"
                        >
                          Open
                        </button>
                        {canManage && onDeleteTask && (
                          confirmDeleteId === t.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingId === t.id}
                                onClick={() => void confirmRemove(t.id)}
                                className="rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 px-2 py-1 text-[11px] font-semibold text-white transition"
                              >
                                {deletingId === t.id ? "..." : "Trash"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="p-1 rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white"
                                aria-label="Cancel delete"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(t.id)}
                              aria-label={`Delete ${t.title}`}
                              title="Move task to Trash"
                              className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-red-500/40 hover:text-red-300 text-zinc-400 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {orderedTasks.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-zinc-400">
                    No tasks match your filters. Use the Notion bar above to assign a task &amp; deadline.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function DeadlinesCalendarHub({
  tasks,
  users,
  canManage,
  onQuickCreate,
  onUpdateTask,
  onOpenIssue,
  onOpenReminder,
}: {
  tasks: TaskDTO[];
  users: UserSummary[];
  canManage: boolean;
  onQuickCreate: (payload: {
    title: string;
    assignee_ids: string[];
    due_at: string | null;
    priority: TaskPriority;
  }) => Promise<void>;
  onUpdateTask: (
    taskId: string,
    patch: {
      status?: TaskStatus;
      assignee_ids?: string[];
      has_assignees?: boolean;
      due_at?: string | null;
      clear_due_at?: boolean;
    }
  ) => Promise<void>;
  onOpenIssue: (taskId: string) => void;
  onOpenReminder: (taskId: string) => void;
}) {
  const [subMode, setSubMode] = useState<"agenda" | "calendar">("agenda");
  const [bucketFilter, setBucketFilter] = useState<
    "active" | "overdue" | "today" | "upcoming" | "unscheduled"
  >("active");
  const [showCompleted, setShowCompleted] = useState(false);
  const [monthAnchor, setMonthAnchor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  const grouped = useMemo(() => {
    const now = new Date();
    const buckets: Record<"overdue" | "today" | "upcoming" | "later" | "unscheduled" | "done", TaskDTO[]> = {
      overdue: [],
      today: [],
      upcoming: [],
      later: [],
      unscheduled: [],
      done: [],
    };
    for (const t of tasks) {
      buckets[classifyDeadlineBucket(t.due_at, t.status, now)].push(t);
    }
    const sortByDue = (a: TaskDTO, b: TaskDTO) => {
      if (a.due_at && b.due_at) return new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    };
    Object.values(buckets).forEach((arr) => arr.sort(sortByDue));
    return buckets;
  }, [tasks]);

  const calendarCells = useMemo(
    () => buildCalendarMonthGrid(monthAnchor.getFullYear(), monthAnchor.getMonth(), tasks),
    [monthAnchor, tasks]
  );

  const monthTitle = monthAnchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  function renderBucketSection(
    key: "overdue" | "today" | "upcoming" | "later" | "unscheduled" | "done",
    heading: string,
    accentClass: string,
    items: TaskDTO[]
  ) {
    if (items.length === 0) return null;
    return (
      <section key={key} className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] overflow-visible">
        <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${accentClass}`} />
            <h3 className="text-[13px] font-semibold text-white">{heading}</h3>
            <span className="rounded-full bg-zinc-900 border border-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
              {items.length}
            </span>
          </div>
          {key === "unscheduled" && (
            <span className="text-[11px] text-zinc-500">Pick a date to schedule these</span>
          )}
        </div>
        <div className="divide-y divide-zinc-800/70">
          {items.map((t) => {
            const isDone = t.status === "done";
            return (
              <div
                key={t.id}
                className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 hover:bg-zinc-900/40 transition"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={!canManage}
                    onClick={() => void onUpdateTask(t.id, { status: isDone ? "todo" : "done" })}
                    aria-label={isDone ? `Reopen ${t.title}` : `Complete ${t.title}`}
                    className="mt-0.5 text-zinc-400 hover:text-emerald-400 transition shrink-0"
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Circle className="w-4 h-4" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenIssue(t.id)}
                        className={`text-left text-[14px] font-medium hover:underline ${
                          isDone ? "line-through text-zinc-500" : "text-white"
                        }`}
                      >
                        {t.title}
                      </button>
                      {t.subtask_count > 0 && (
                        <span
                          title="Checklist progress"
                          className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300"
                        >
                          <ListChecks className="w-3 h-3 text-emerald-400" />
                          {t.subtask_done_count}/{t.subtask_count}
                        </span>
                      )}
                      <span
                        className={`border px-2 py-0.5 rounded-full uppercase text-[10px] font-semibold ${
                          PRIORITY_BADGE[t.priority]
                        }`}
                      >
                        {t.priority}
                      </span>
                    </div>
                    {t.recurrence_rule && (
                      <p className="text-[11px] text-zinc-400 mt-0.5 flex items-center gap-1">
                        <Clock className="w-3 h-3" /> Repeats {t.recurrence_rule}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pl-6 lg:pl-0 shrink-0">
                  <InlineAssigneePicker
                    assigneeIds={t.assignee_ids}
                    users={users}
                    disabled={!canManage}
                    compact
                    onSave={(next) =>
                      onUpdateTask(t.id, { assignee_ids: next, has_assignees: true })
                    }
                  />
                  <InlineDeadlinePicker
                    dueAt={t.due_at}
                    status={t.status}
                    disabled={!canManage}
                    onSave={(nextDue) =>
                      onUpdateTask(t.id, { due_at: nextDue, clear_due_at: nextDue === null })
                    }
                  />
                  <button
                    type="button"
                    onClick={() => onOpenReminder(t.id)}
                    title="Set Reminder"
                    aria-label={`Set reminder for ${t.title}`}
                    className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-indigo-300 transition"
                  >
                    <Bell className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenIssue(t.id)}
                    className="rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 transition"
                  >
                    Open
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      {/* Sub-mode Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs gap-1">
          <button
            type="button"
            onClick={() => setSubMode("agenda")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              subMode === "agenda" ? "bg-white text-zinc-950 font-semibold" : "text-zinc-300 hover:text-white"
            }`}
          >
            <Clock className="w-3.5 h-3.5" /> Agenda &amp; Buckets
          </button>
          <button
            type="button"
            onClick={() => setSubMode("calendar")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              subMode === "calendar" ? "bg-white text-zinc-950 font-semibold" : "text-zinc-300 hover:text-white"
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" /> Month Calendar
          </button>
        </div>

        {subMode === "agenda" ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                { key: "active", label: "All Active" },
                { key: "overdue", label: `Overdue (${grouped.overdue.length})` },
                { key: "today", label: `Today (${grouped.today.length})` },
                { key: "upcoming", label: `Next 7 Days (${grouped.upcoming.length})` },
                { key: "unscheduled", label: `Needs Deadline (${grouped.unscheduled.length})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.key}
                type="button"
                onClick={() => setBucketFilter(pill.key)}
                className={`rounded-xl border px-2.5 py-1.5 font-medium transition ${
                  bucketFilter === pill.key
                    ? "border-white bg-white text-zinc-950 font-semibold"
                    : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setMonthAnchor((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
              }
              aria-label="Previous month"
              className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 transition"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="min-w-[140px] text-center text-sm font-semibold text-white">
              {monthTitle}
            </span>
            <button
              type="button"
              onClick={() =>
                setMonthAnchor((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
              }
              aria-label="Next month"
              className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 transition"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setMonthAnchor(new Date(now.getFullYear(), now.getMonth(), 1));
                setSelectedCalendarDate(localDateKey(now));
              }}
              className="rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition"
            >
              Today
            </button>
          </div>
        )}
      </div>

      {canManage && (
        <QuickNotionTaskBar
          users={users}
          defaultDateKey={selectedCalendarDate}
          placeholder={
            selectedCalendarDate
              ? `Schedule task for ${selectedCalendarDate}...`
              : "Schedule a new task with assignee & deadline..."
          }
          submitLabel="Schedule Task"
          onSubmit={onQuickCreate}
          onClearDefaultDate={() => setSelectedCalendarDate(null)}
        />
      )}

      {subMode === "agenda" ? (
        <div className="space-y-4">
          {(bucketFilter === "active" || bucketFilter === "overdue") &&
            renderBucketSection("overdue", "Overdue", "bg-red-400", grouped.overdue)}
          {(bucketFilter === "active" || bucketFilter === "today") &&
            renderBucketSection("today", "Due Today", "bg-amber-400", grouped.today)}
          {(bucketFilter === "active" || bucketFilter === "upcoming") &&
            renderBucketSection("upcoming", "Upcoming (Next 7 Days)", "bg-sky-400", grouped.upcoming)}
          {bucketFilter === "active" &&
            renderBucketSection("later", "Later", "bg-zinc-400", grouped.later)}
          {(bucketFilter === "active" || bucketFilter === "unscheduled") &&
            renderBucketSection(
              "unscheduled",
              "Unscheduled — No Deadline Set",
              "bg-zinc-500",
              grouped.unscheduled
            )}

          {grouped.done.length > 0 && bucketFilter === "active" && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowCompleted((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-white"
              >
                <ChevronDown className={`w-3.5 h-3.5 transition ${showCompleted ? "rotate-180" : ""}`} />
                <span>
                  {showCompleted ? "Hide" : "Show"} {grouped.done.length} completed item
                  {grouped.done.length === 1 ? "" : "s"}
                </span>
              </button>
              {showCompleted &&
                renderBucketSection("done", "Completed", "bg-emerald-400", grouped.done)}
            </div>
          )}

          {tasks.length === 0 && (
            <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-10 text-center text-sm text-zinc-400">
              No tasks yet. Add one above with an assignee and deadline!
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Desktop 7-column Notion Month Calendar */}
          <div className="hidden md:block rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-hidden">
            <div className="grid grid-cols-7 border-b border-zinc-800 bg-zinc-900/75 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                <div key={d} className="px-3 py-2.5 text-center">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 divide-x divide-y divide-zinc-800/80">
              {calendarCells.map((cell) => {
                const isSelected = selectedCalendarDate === cell.dateKey;
                return (
                  <div
                    key={cell.dateKey}
                    className={`min-h-[118px] p-2 flex flex-col gap-1.5 transition ${
                      cell.inCurrentMonth ? "bg-transparent" : "bg-zinc-950/60 opacity-60"
                    } ${isSelected ? "ring-1 ring-inset ring-white/50 bg-white/[0.03]" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-medium ${
                          cell.isToday
                            ? "bg-white text-zinc-950 font-bold"
                            : "text-zinc-300"
                        }`}
                      >
                        {cell.date.getDate()}
                      </span>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => setSelectedCalendarDate(cell.dateKey)}
                          aria-label={`Schedule task on ${cell.dateKey}`}
                          title={`Schedule task on ${cell.dateKey}`}
                          className="p-1 rounded-md text-zinc-500 hover:text-white hover:bg-zinc-800 transition"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="space-y-1 flex-1">
                      {cell.tasks.slice(0, 3).map((t) => {
                        const bucket = classifyDeadlineBucket(t.due_at, t.status);
                        const firstAssignee = t.assignee_ids[0]
                          ? userMap.get(t.assignee_ids[0])
                          : null;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => onOpenIssue(t.id)}
                            className={`w-full text-left rounded-lg border px-2 py-1 text-[11px] leading-tight transition truncate block ${
                              bucket === "done"
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200 line-through opacity-75"
                                : bucket === "overdue"
                                  ? "border-red-500/40 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                                  : "border-zinc-700/80 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
                            }`}
                            title={`${t.title}${firstAssignee ? ` (@${firstAssignee.username})` : ""}`}
                          >
                            <span className="font-medium truncate block">{t.title}</span>
                            {firstAssignee && (
                              <span className="text-[10px] text-zinc-400">
                                @{firstAssignee.username}
                                {t.assignee_ids.length > 1 ? ` +${t.assignee_ids.length - 1}` : ""}
                              </span>
                            )}
                          </button>
                        );
                      })}
                      {cell.tasks.length > 3 && (
                        <button
                          type="button"
                          onClick={() => setSubMode("agenda")}
                          className="text-[10px] text-sky-300 hover:underline px-1"
                        >
                          +{cell.tasks.length - 3} more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Mobile clean month timeline */}
          <div className="space-y-2 md:hidden">
            {calendarCells
              .filter((c) => c.inCurrentMonth && (c.tasks.length > 0 || c.isToday))
              .map((cell) => (
                <div
                  key={cell.dateKey}
                  className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      {cell.date.toLocaleDateString(undefined, {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                      })}
                      {cell.isToday ? " · Today" : ""}
                    </span>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => setSelectedCalendarDate(cell.dateKey)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    )}
                  </div>
                  {cell.tasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onOpenIssue(t.id)}
                      className="w-full text-left rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-white flex items-center justify-between gap-2"
                    >
                      <span className={t.status === "done" ? "line-through text-zinc-500 truncate" : "truncate"}>
                        {t.title}
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    </button>
                  ))}
                  {cell.tasks.length === 0 && (
                    <p className="text-xs text-zinc-500">Nothing scheduled for today yet.</p>
                  )}
                </div>
              ))}
          </div>
        </>
      )}
    </div>
  );
}
