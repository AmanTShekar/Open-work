"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Calendar,
  CalendarPlus,
  Italic,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Plus,
  Check,
  CheckCircle2,
  CheckSquare,
  Circle,
  Clock,
  Code,
  Code2,
  Columns2,
  Copy,
  FileSpreadsheet,
  FileText,
  Film,
  History,
  Image as ImageIcon,
  Info,
  Maximize2,
  Minimize2,
  Minus,
  MoveHorizontal,
  Quote,
  Redo2,
  RefreshCw,
  Search,
  Strikethrough,
  Trash2,
  Undo2,
  RotateCcw,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { buildPageSnapshotKey } from "@/lib/autoSaveSettings";
import { convertTipTapDocToFortuneSheets } from "@/lib/docTemplates";
import { formatDocChecklistLine, getLinkedDocId, makeDocTaskTag } from "@/lib/notionTasks";
import type { PageAccessConfig } from "@/lib/pageAccess";
import type { PageDTO, RoleDTO, TaskDTO, TaskPriority, TaskStatus, TrashTaskDTO, UserSummary } from "@/lib/types";
import {
  InlineAssigneePicker,
  InlineDeadlinePicker,
  QuickNotionTaskBar,
} from "./NotionTaskViews";
import { PageAccessStatusStrip } from "./PageAccessEditor";
import { OpenWorkInlineLoader } from "./OpenWorkStatusScreen";
import { CustomSelect } from "./CustomSelect";
import { normalizePageIconKey, PAGE_ICON_OPTIONS, PageIcon } from "./PageIcon";
import {
  ActiveEditingHighlightBanner,
  PagePresenceBar,
  pickCollaboratorColor,
  type PageEditorPresence,
} from "./PagePresenceBar";
import { PageConflictBanner, PageVersionHistoryDrawer } from "./PageVersionHistoryDrawer";
import { ApiError } from "@/lib/api";
import {
  ManualSaveButton,
  SaveNotificationToast,
  TopSaveStatusPill,
  useAutoSavePreferences,
  type SaveToastPayload,
} from "./SaveStatusControls";

interface NotionEditorProps {
  groupId: string;
  userId?: string;
  page: PageDTO;
  pages?: PageDTO[];
  roles?: RoleDTO[];
  canEdit: boolean;
  canConfigureAccess?: boolean;
  users?: UserSummary[];
  pageTasks?: TaskDTO[];
  canManageTasks?: boolean;
  onUpdated: (page: PageDTO) => void;
  onTrashed: (pageId: string) => void;
  onOpenCreate?: () => void;
  onOpenEditorSettings?: () => void;
  onTasksChanged?: () => void;
  onOpenTask?: (taskId: string) => void;
  presenceEditors?: PageEditorPresence[];
  onPresenceUpdate?: (
    action: "page_join" | "page_update" | "page_leave",
    pageId: string,
    opts?: { editing?: boolean; section?: string }
  ) => void;
  remoteUpdate?: {
    page_id: string;
    updated_at: string;
    editor_id: string;
    editor_name: string;
    reason?: string;
    seq: number;
  } | null;
}

export function NotionEditor({
  groupId,
  userId,
  page,
  pages = [],
  roles = [],
  canEdit,
  canConfigureAccess = false,
  users = [],
  pageTasks = [],
  canManageTasks = false,
  onUpdated,
  onTrashed,
  onOpenCreate,
  onOpenEditorSettings,
  onTasksChanged,
  onOpenTask,
  presenceEditors = [],
  onPresenceUpdate,
  remoteUpdate = null,
}: NotionEditorProps) {
  const [showHistory, setShowHistory] = useState(false);
  const [conflictEditor, setConflictEditor] = useState<string | null>(null);
  const baseUpdatedAtRef = useRef<string>(page.updated_at);
  const lastRemoteSeqRef = useRef<number>(0);

  useEffect(() => {
    baseUpdatedAtRef.current = page.updated_at;
  }, [page.id, page.updated_at]);
  const presenceThrottleRef = useRef<number>(0);
  const presenceIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!onPresenceUpdate) return;
    const pid = page.id;
    onPresenceUpdate("page_join", pid, { editing: false });
    return () => {
      if (presenceIdleTimerRef.current) clearTimeout(presenceIdleTimerRef.current);
      onPresenceUpdate("page_leave", pid);
    };
  }, [page.id, onPresenceUpdate]);

  const signalDocEditing = useCallback(
    (sectionLabel?: string) => {
      if (!onPresenceUpdate || !canEdit) return;
      const now = Date.now();
      if (now - presenceThrottleRef.current > 400) {
        presenceThrottleRef.current = now;
        onPresenceUpdate("page_update", page.id, {
          editing: true,
          section: sectionLabel,
        });
      }
      if (presenceIdleTimerRef.current) clearTimeout(presenceIdleTimerRef.current);
      presenceIdleTimerRef.current = setTimeout(() => {
        onPresenceUpdate("page_update", page.id, { editing: false });
      }, 2600);
    },
    [onPresenceUpdate, canEdit, page.id]
  );
  const { settings: autoSaveSettings, updateSettings: updateAutoSaveSettings } = useAutoSavePreferences(userId);
  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(() => normalizePageIconKey(page.icon, page.doc_type));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [editSeq, setEditSeq] = useState(0);
  const [savedAt, setSavedAt] = useState<string>("");
  const [lastSaveMode, setLastSaveMode] = useState<"manual" | "auto" | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [saveToast, setSaveToast] = useState<SaveToastPayload | null>(null);
  const [error, setError] = useState("");
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [showTaskComposer, setShowTaskComposer] = useState(false);
  const [selectedTaskDraft, setSelectedTaskDraft] = useState("");
  const [insertChecklistLine, setInsertChecklistLine] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [widthMode, setWidthMode] = useState<"wide" | "page">(() => {
    if (typeof window === "undefined") return "wide";
    try {
      const saved = window.localStorage.getItem(`ow_doc_width_${userId || "default"}`);
      return saved === "page" ? "page" : "wide";
    } catch {
      return "wide";
    }
  });
  const [docStats, setDocStats] = useState<{ words: number; chars: number }>({ words: 0, chars: 0 });

  function toggleWidthMode() {
    setWidthMode((prev) => {
      const next = prev === "wide" ? "page" : "wide";
      try {
        window.localStorage.setItem(`ow_doc_width_${userId || "default"}`, next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }

  useEffect(() => {
    if (!isFullscreen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !slashMenuOpen) {
        setIsFullscreen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, slashMenuOpen]);

  const loadedPageIdRef = useRef<string>("");
  const suppressDirtyRef = useRef(false);
  const titleRef = useRef(page.title);
  const iconRef = useRef(normalizePageIconKey(page.icon, page.doc_type));
  const lastSavedSnapshotRef = useRef<string>("");
  const dirtyRef = useRef(false);
  const editRevRef = useRef(0);
  const inFlightSaveRef = useRef(false);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFlushRef = useRef<(() => void) | null>(null);

  const updateDirtyFlag = useCallback((nextDirty: boolean) => {
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
  }, []);

  const editorRef = useRef<ReturnType<typeof useEditor>>(null);

  const syncDocDirty = useCallback(
    (nextTitle?: string, nextIcon?: string, nextContent?: Record<string, unknown>) => {
      if (!canEdit || suppressDirtyRef.current) return;
      const activeTitle = nextTitle ?? titleRef.current;
      const activeIcon = nextIcon ?? iconRef.current;
      const ed = editorRef.current;
      const content = nextContent ?? (ed ? (ed.getJSON() as Record<string, unknown>) : page.content_json || {});
      const currentKey = buildPageSnapshotKey({
        title: activeTitle,
        icon: activeIcon,
        contentJson: content,
        fallbackTitle: "Untitled",
        fallbackIcon: "doc",
      });
      if (lastSavedSnapshotRef.current && currentKey === lastSavedSnapshotRef.current) {
        if (dirtyRef.current) updateDirtyFlag(false);
        return;
      }
      editRevRef.current += 1;
      setEditSeq((n) => n + 1);
      updateDirtyFlag(true);
      setJustSaved(false);
    },
    [canEdit, page.content_json, updateDirtyFlag]
  );

  const updateDocStats = useCallback((ed: ReturnType<typeof useEditor>) => {
    if (!ed) return;
    const raw = ed.getText().trim();
    const words = raw ? raw.split(/\s+/).length : 0;
    const chars = raw.length;
    setDocStats({ words, chars });
  }, []);

  const editor = useEditor({
    immediatelyRender: false,
    editable: canEdit,
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: "Type '/' for blocks, or start writing notes...",
      }),
    ],
    content: (page.content_json as Record<string, unknown>) || { type: "doc", content: [{ type: "paragraph" }] },
    onUpdate: ({ editor: ed }) => {
      updateDocStats(ed);
      syncDocDirty(titleRef.current, iconRef.current, ed.getJSON() as Record<string, unknown>);
      const { $from } = ed.state.selection;
      const nodeText = ($from.parent?.textContent || "").trim().slice(0, 32);
      const sec = $from.parent?.type?.name === "heading" ? `Heading: ${nodeText}` : nodeText;
      signalDocEditing(sec || undefined);
    },
    editorProps: {
      attributes: {
        class: "prose prose-invert prose-zinc max-w-none min-h-[240px] sm:min-h-[calc(100dvh-290px)] focus:outline-none py-3 text-[15.5px] leading-[1.75]",
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "/") {
          setSlashMenuOpen(true);
        } else if (event.key === "Escape") {
          setSlashMenuOpen(false);
        }
        return false;
      },
    },
  });

  useEffect(() => {
    editorRef.current = editor;
    if (editor) updateDocStats(editor);
  }, [editor, updateDocStats]);

  // Flush any genuine dirty edits from the previous page before switching editor content.
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(canEdit);
    if (loadedPageIdRef.current !== page.id) {
      if (loadedPageIdRef.current && pendingFlushRef.current) {
        pendingFlushRef.current();
        pendingFlushRef.current = null;
      }
      loadedPageIdRef.current = page.id;
      editRevRef.current = 0;
      const normIcon = normalizePageIconKey(page.icon, page.doc_type);
      titleRef.current = page.title;
      iconRef.current = normIcon;
      setEditSeq(0);
      setTitle(page.title);
      setIcon(normIcon);
      updateDirtyFlag(false);
      setLastSaveMode(null);
      setSavedAt("");
      setJustSaved(false);
      setError("");

      suppressDirtyRef.current = true;
      editor.commands.setContent(page.content_json || { type: "doc", content: [{ type: "paragraph" }] });
      updateDocStats(editor);
      lastSavedSnapshotRef.current = buildPageSnapshotKey({
        title: page.title,
        icon: normIcon,
        contentJson: editor.getJSON() as Record<string, unknown>,
        fallbackTitle: "Untitled",
        fallbackIcon: "doc",
      });

      const raf = window.requestAnimationFrame(() => {
        if (editRevRef.current === 0 && !dirtyRef.current) {
          lastSavedSnapshotRef.current = buildPageSnapshotKey({
            title: titleRef.current,
            icon: iconRef.current,
            contentJson: editor.getJSON() as Record<string, unknown>,
            fallbackTitle: "Untitled",
            fallbackIcon: "doc",
          });
        }
        suppressDirtyRef.current = false;
      });
      return () => window.cancelAnimationFrame(raf);
    }
  }, [page.id, page.title, page.icon, page.doc_type, page.content_json, canEdit, editor, updateDirtyFlag, updateDocStats]);

  const triggerSaveFeedback = useCallback(
    (mode: "manual" | "auto", savedTitle: string, formattedTime: string) => {
      if (mode !== "manual") {
        // Keep background auto-save silent in the top indicator pill.
        return;
      }
      setJustSaved(true);
      if (justSavedTimerRef.current) clearTimeout(justSavedTimerRef.current);
      justSavedTimerRef.current = setTimeout(() => setJustSaved(false), 2200);
      if (autoSaveSettings.showToastNotification) {
        setSaveToast({ id: Date.now(), mode, title: savedTitle, time: formattedTime });
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setSaveToast(null), 2600);
      }
    },
    [autoSaveSettings.showToastNotification]
  );

  const saveNow = useCallback(
    async (trigger: "manual" | "auto" = "manual", forceOverwrite = false) => {
      if (!canEdit || !editor || inFlightSaveRef.current) return;
      const targetTitle = titleRef.current.trim() || "Untitled";
      const targetIcon = iconRef.current.trim() || "doc";
      const currentJson = editor.getJSON() as Record<string, unknown>;
      const currentKey = buildPageSnapshotKey({
        title: targetTitle,
        icon: targetIcon,
        contentJson: currentJson,
        fallbackTitle: "Untitled",
        fallbackIcon: "doc",
      });

      if (trigger === "auto" && lastSavedSnapshotRef.current && currentKey === lastSavedSnapshotRef.current) {
        pendingFlushRef.current = null;
        updateDirtyFlag(false);
        return;
      }

      pendingFlushRef.current = null;
      inFlightSaveRef.current = true;
      const revAtStart = editRevRef.current;
      setSaving(true);
      setError("");
      try {
        const res = await api.updatePage(groupId, page.id, {
          title: targetTitle,
          icon: targetIcon,
          content_json: currentJson,
          save_reason: trigger,
          ...(forceOverwrite ? {} : { base_updated_at: baseUpdatedAtRef.current }),
        });
        baseUpdatedAtRef.current = res.page.updated_at;
        setConflictEditor(null);
        lastSavedSnapshotRef.current = currentKey;
        onUpdated(res.page);
        const formattedTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        setSavedAt(formattedTime);
        setLastSaveMode(trigger);
        triggerSaveFeedback(trigger, res.page.title || targetTitle, formattedTime);

        if (editRevRef.current === revAtStart) {
          updateDirtyFlag(false);
        } else {
          const latestKey = buildPageSnapshotKey({
            title: titleRef.current,
            icon: iconRef.current,
            contentJson: editor.getJSON() as Record<string, unknown>,
            fallbackTitle: "Untitled",
            fallbackIcon: "doc",
          });
          if (latestKey === currentKey) {
            updateDirtyFlag(false);
          } else {
            updateDirtyFlag(true);
            setEditSeq((n) => n + 1);
          }
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          setConflictEditor("A teammate");
        }
        setError(e instanceof Error ? e.message : "Failed to save page");
      } finally {
        inFlightSaveRef.current = false;
        setSaving(false);
      }
    },
    [canEdit, editor, groupId, page.id, onUpdated, triggerSaveFeedback, updateDirtyFlag]
  );

  const applyExternalPage = useCallback(
    (fresh: PageDTO) => {
      if (!editor) return;
      suppressDirtyRef.current = true;
      const nextIcon = normalizePageIconKey(fresh.icon, fresh.doc_type);
      titleRef.current = fresh.title;
      iconRef.current = nextIcon;
      setTitle(fresh.title);
      setIcon(nextIcon);
      baseUpdatedAtRef.current = fresh.updated_at;
      const nextContent = fresh.content_json || { type: "doc", content: [{ type: "paragraph" }] };
      editor.commands.setContent(nextContent);
      lastSavedSnapshotRef.current = buildPageSnapshotKey({
        title: fresh.title,
        icon: nextIcon,
        contentJson: editor.getJSON() as Record<string, unknown>,
        fallbackTitle: "Untitled",
        fallbackIcon: "doc",
      });
      suppressDirtyRef.current = false;
      updateDirtyFlag(false);
      setConflictEditor(null);
      setError("");
      onUpdated(fresh);
    },
    [editor, onUpdated, updateDirtyFlag]
  );

  const loadLatestFromServer = useCallback(async () => {
    try {
      const res = await api.getPage(groupId, page.id);
      if (res.page.doc_type !== page.doc_type) {
        onUpdated(res.page);
        return;
      }
      applyExternalPage(res.page);
    } catch {
      setError("Failed to load latest version");
    }
  }, [groupId, page.id, page.doc_type, onUpdated, applyExternalPage]);

  useEffect(() => {
    if (!remoteUpdate || remoteUpdate.seq === lastRemoteSeqRef.current) return;
    lastRemoteSeqRef.current = remoteUpdate.seq;
    if (dirtyRef.current) {
      setConflictEditor(remoteUpdate.editor_name);
    } else {
      void loadLatestFromServer();
    }
  }, [remoteUpdate, loadLatestFromServer]);

  // Debounced configurable auto-save (runs only when content actually differs from saved baseline)
  useEffect(() => {
    if (!dirty || !canEdit || !editor) {
      pendingFlushRef.current = null;
      return;
    }
    const targetId = page.id;
    const snapTitle = title.trim() || "Untitled";
    const snapIcon = icon.trim() || "doc";
    const snapJson = editor.getJSON() as Record<string, unknown>;
    const snapKey = buildPageSnapshotKey({
      title: snapTitle,
      icon: snapIcon,
      contentJson: snapJson,
      fallbackTitle: "Untitled",
      fallbackIcon: "doc",
    });

    if (lastSavedSnapshotRef.current && snapKey === lastSavedSnapshotRef.current) {
      pendingFlushRef.current = null;
      updateDirtyFlag(false);
      return;
    }

    pendingFlushRef.current = autoSaveSettings.enabled
      ? () => {
          api.updatePage(groupId, targetId, {
            title: snapTitle,
            icon: snapIcon,
            content_json: snapJson,
          }).catch(() => {});
        }
      : null;

    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    if (!autoSaveSettings.enabled) {
      return;
    }
    const delayMs = Math.max(500, Math.round(autoSaveSettings.delaySeconds * 1000));
    autoSaveTimerRef.current = setTimeout(() => {
      pendingFlushRef.current = null;
      void saveNow("auto");
    }, delayMs);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [dirty, editSeq, canEdit, saveNow, editor, groupId, page.id, title, icon, autoSaveSettings.enabled, autoSaveSettings.delaySeconds, updateDirtyFlag]);

  useEffect(() => {
    if (!dirty || !canEdit || autoSaveSettings.enabled) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, canEdit, autoSaveSettings.enabled]);

  useEffect(() => {
    return () => {
      if (pendingFlushRef.current) {
        pendingFlushRef.current();
        pendingFlushRef.current = null;
      }
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (justSavedTimerRef.current) clearTimeout(justSavedTimerRef.current);
    };
  }, []);

  // Ctrl+S / Cmd+S shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveNow("manual");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [saveNow]);

  async function moveToTrash() {
    if (!canEdit) return;
    setError("");
    try {
      await api.deletePage(groupId, page.id);
      onTrashed(page.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete page");
    }
  }

  function insertSlashBlock(action: () => void) {
    if (!editor) return;
    setSlashMenuOpen(false);
    const { from } = editor.state.selection;
    const textBefore = editor.state.doc.textBetween(Math.max(0, from - 1), from);
    if (textBefore === "/") {
      editor.chain().focus().deleteRange({ from: from - 1, to: from }).run();
    }
    action();
  }

  const linkedTasks = useMemo(
    () => pageTasks.filter((t) => getLinkedDocId(t.tags) === page.id),
    [pageTasks, page.id]
  );

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);

  function openPageTaskComposer() {
    let selectionText = "";
    if (editor) {
      const { from, to } = editor.state.selection;
      if (to > from) {
        selectionText = editor.state.doc.textBetween(from, to, " ").trim().slice(0, 140);
      }
    }
    setSelectedTaskDraft(selectionText);
    setShowTaskComposer((prev) => !prev);
  }

  async function handleCreateDocTask(payload: {
    title: string;
    assignee_ids: string[];
    due_at: string | null;
    priority: TaskPriority;
  }) {
    setError("");
    try {
      await api.createTask(groupId, {
        title: payload.title,
        description: `Assigned from page "${title || page.title}"`,
        issue_type: "task",
        status: "todo",
        priority: payload.priority,
        due_at: payload.due_at,
        assignee_ids: payload.assignee_ids,
        tags: [makeDocTaskTag(page.id)],
      });
      if (insertChecklistLine && canEdit && editor) {
        const handles = payload.assignee_ids
          .map((id) => userMap.get(id)?.username)
          .filter((h): h is string => Boolean(h));
        const formatted = formatDocChecklistLine(payload.title, handles, payload.due_at);
        editor
          .chain()
          .focus()
          .insertContent({
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: false },
                content: [{ type: "paragraph", content: [{ type: "text", text: formatted }] }],
              },
            ],
          })
          .run();
        syncDocDirty();
      }
      setSelectedTaskDraft("");
      setShowTaskComposer(false);
      onTasksChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create page task");
      throw e;
    }
  }

  async function handleUpdateDocTask(
    taskId: string,
    patch: {
      status?: TaskStatus;
      assignee_ids?: string[];
      has_assignees?: boolean;
      due_at?: string | null;
      clear_due_at?: boolean;
    }
  ) {
    setError("");
    try {
      await api.updateTask(groupId, taskId, patch);
      onTasksChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update page task");
    }
  }

  async function handleSavePageAccess(next: PageAccessConfig) {
    const res = await api.updatePage(groupId, page.id, {
      parent_id: next.parentId,
      clear_parent: !next.parentId,
      access_scope: next.accessScope,
      min_role_position: next.minRolePosition,
      allowed_role_ids: next.allowedRoleIDs,
      has_allowed_role_ids: true,
      edit_scope: next.editScope,
      edit_min_role_position: next.editMinRolePosition,
      edit_role_ids: next.editRoleIDs,
      has_edit_role_ids: true,
    });
    onUpdated(res.page);
  }

  async function handleSwitchToSheet(iconOverride?: string) {
    if (!canEdit || !editor || saving) return;
    setSaving(true);
    setError("");
    try {
      const sheetPayload = convertTipTapDocToFortuneSheets(editor.getJSON() as Record<string, unknown>);
      const chosenIcon = iconOverride ?? (icon === "doc" ? "sheet" : icon);
      const res = await api.updatePage(groupId, page.id, {
        title: title.trim() || page.title || "Untitled Sheet",
        icon: chosenIcon,
        doc_type: "sheet",
        content_json: sheetPayload,
      });
      updateDirtyFlag(false);
      onUpdated(res.page);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to switch page to Spreadsheet");
    } finally {
      setSaving(false);
    }
  }

  const readMinutes = Math.max(1, Math.ceil(docStats.words / 200));

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-[#09090b] flex flex-col overflow-hidden ow-safe-top ow-safe-bottom ow-safe-x"
          : "flex-1 min-h-0 h-full w-full bg-[#09090b] flex flex-col overflow-hidden"
      }
    >
      {/* Docked Word-Style Header Bar */}
      <header className="shrink-0 border-b border-zinc-800/80 bg-[#0b0b0f]/95 backdrop-blur px-4 sm:px-6 pt-2.5 pb-1.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
            <div className="inline-flex items-center gap-1 rounded-xl bg-zinc-900 border border-zinc-800 px-2 h-9 shrink-0">
              <PageIcon icon={icon} docType={page.doc_type} className="w-4 h-4 shrink-0" />
              {canEdit && (
                <CustomSelect
                  ariaLabel="Page Icon"
                  variant="ghost"
                  size="xs"
                  value={icon}
                  onChange={(nextIcon) => {
                    iconRef.current = nextIcon;
                    setIcon(nextIcon);
                    if (nextIcon === "sheet" && page.doc_type !== "sheet") {
                      void handleSwitchToSheet("sheet");
                      return;
                    }
                    syncDocDirty(titleRef.current, nextIcon);
                  }}
                  options={PAGE_ICON_OPTIONS.map((opt) => ({
                    value: opt.key,
                    label: opt.label,
                  }))}
                  triggerClassName="px-1.5 py-0.5 text-[11px] text-zinc-300"
                  minMenuWidth={150}
                />
              )}
            </div>
            <input
              type="text"
              value={title}
              disabled={!canEdit}
              onChange={(e) => {
                const nextTitle = e.target.value;
                titleRef.current = nextTitle;
                setTitle(nextTitle);
                syncDocDirty(nextTitle, iconRef.current);
                signalDocEditing("Title");
              }}
              placeholder="Untitled Document..."
              className="flex-1 min-w-0 text-lg sm:text-xl font-bold tracking-tight bg-transparent text-white placeholder:text-zinc-500 focus:outline-none truncate"
            />
            <div className="hidden xl:block shrink-0">
              <TopSaveStatusPill
                userId={userId}
                canEdit={canEdit}
                saving={saving}
                dirty={dirty}
                lastSaveMode={lastSaveMode}
                savedAt={savedAt}
                error={error}
                settings={autoSaveSettings}
                onUpdateSettings={updateAutoSaveSettings}
                onOpenFullSettings={onOpenEditorSettings}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <PagePresenceBar editors={presenceEditors} currentUserId={userId} />
            <div className="xl:hidden">
              <TopSaveStatusPill
                userId={userId}
                canEdit={canEdit}
                saving={saving}
                dirty={dirty}
                lastSaveMode={lastSaveMode}
                savedAt={savedAt}
                error={error}
                settings={autoSaveSettings}
                onUpdateSettings={updateAutoSaveSettings}
                onOpenFullSettings={onOpenEditorSettings}
              />
            </div>

            <button
              type="button"
              onClick={toggleWidthMode}
              aria-pressed={widthMode === "wide"}
              title={widthMode === "wide" ? "Switch to centered Page View (Word layout)" : "Expand to Full Width canvas"}
              className={`h-8 inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                widthMode === "wide"
                  ? "border-zinc-700 bg-zinc-800/90 text-white"
                  : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
              }`}
            >
              {widthMode === "wide" ? (
                <Columns2 className="w-3.5 h-3.5 text-sky-400" />
              ) : (
                <MoveHorizontal className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span className="hidden lg:inline">{widthMode === "wide" ? "Full Width" : "Page View"}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHistory(true)}
              title="Version History & Restore"
              aria-label="Version History"
              className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 text-xs font-medium text-zinc-200 transition"
            >
              <History className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden lg:inline">History</span>
            </button>

            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              aria-pressed={isFullscreen}
              title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Editor"}
              aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen Editor"}
              className={`h-8 inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                isFullscreen
                  ? "border-indigo-400/60 bg-indigo-500/20 text-white"
                  : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isFullscreen ? "Exit Fullscreen" : "Fullscreen"}</span>
            </button>

            {onOpenCreate && (
              <button
                type="button"
                onClick={onOpenCreate}
                title="New Document, Spreadsheet, or Template"
                className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 text-xs font-medium text-zinc-200 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden md:inline">New</span>
              </button>
            )}

            {canEdit && (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSwitchToSheet()}
                  title="Convert this document into an editable Spreadsheet"
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 text-xs font-medium text-emerald-300 transition disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Use as Sheet</span>
                </button>
                <ManualSaveButton
                  compact
                  saving={saving}
                  dirty={dirty}
                  justSaved={justSaved}
                  onSave={() => void saveNow("manual")}
                />
                <button
                  type="button"
                  onClick={moveToTrash}
                  aria-label="Move to 30-day Trash"
                  title="Move to 30-day Trash"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-red-500/15 hover:border-red-500/40 hover:text-red-300 text-zinc-300 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        <PageAccessStatusStrip
          page={page}
          pages={pages}
          roles={roles}
          canEdit={canEdit}
          canConfigureAccess={canConfigureAccess}
          onSaveAccess={handleSavePageAccess}
        />
      </header>

      {/* Word-Style Formatting Ribbon */}
      {canEdit && editor && (
        <div className="shrink-0 relative flex flex-nowrap items-center justify-between gap-2 px-3 sm:px-6 py-1.5 border-b border-zinc-800/80 bg-[#0f0f15] text-zinc-300">
          <div className="flex-1 min-w-0 flex flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap items-center gap-1">
            {/* History */}
            <button
              type="button"
              onClick={() => editor.chain().focus().undo().run()}
              disabled={!editor.can().undo()}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 disabled:opacity-35 transition"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().redo().run()}
              disabled={!editor.can().redo()}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 disabled:opacity-35 transition"
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>

            <span className="w-px h-4 bg-zinc-800 mx-1" aria-hidden="true" />

            {/* Headings */}
            <button
              type="button"
              onClick={() => editor.chain().focus().setParagraph().run()}
              className={`px-2 h-7 rounded-md text-[11px] font-medium hover:bg-zinc-800 transition ${
                !editor.isActive("heading") ? "bg-zinc-800 text-white" : "text-zinc-300"
              }`}
              title="Normal Text"
            >
              Normal
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("heading", { level: 1 }) ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Heading 1"
              title="Heading 1"
            >
              <Heading1 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("heading", { level: 2 }) ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Heading 2"
              title="Heading 2"
            >
              <Heading2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("heading", { level: 3 }) ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Heading 3"
              title="Heading 3"
            >
              <Heading3 className="w-3.5 h-3.5" />
            </button>

            <span className="w-px h-4 bg-zinc-800 mx-1" aria-hidden="true" />

            {/* Inline Text Formatting */}
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBold().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("bold") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Bold"
              title="Bold (Ctrl+B)"
            >
              <Bold className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleItalic().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("italic") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Italic"
              title="Italic (Ctrl+I)"
            >
              <Italic className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleStrike().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("strike") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Strikethrough"
              title="Strikethrough"
            >
              <Strikethrough className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleCode().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("code") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Inline Code"
              title="Inline Code"
            >
              <Code className="w-3.5 h-3.5" />
            </button>

            <span className="w-px h-4 bg-zinc-800 mx-1" aria-hidden="true" />

            {/* Lists & Blocks */}
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("bulletList") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Bullet List"
              title="Bullet List"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("orderedList") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Numbered List"
              title="Numbered List"
            >
              <ListOrdered className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleTaskList().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("taskList") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Checklist"
              title="Task Checklist"
            >
              <CheckSquare className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("blockquote") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Quote"
              title="Block Quote"
            >
              <Quote className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
              className={`w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition ${
                editor.isActive("codeBlock") ? "bg-white text-zinc-950" : ""
              }`}
              aria-label="Code Block"
              title="Code Block"
            >
              <Code2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => editor.chain().focus().setHorizontalRule().run()}
              className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-zinc-800 transition"
              aria-label="Insert Horizontal Divider"
              title="Insert Divider Line"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
          </div>

          {canManageTasks && (
            <button
              type="button"
              onClick={openPageTaskComposer}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 h-7 text-[11px] font-medium transition ${
                showTaskComposer
                  ? "border-white bg-white text-zinc-950 font-semibold"
                  : "border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
              }`}
              title="Assign a trackable task & deadline from this document"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              <span>Assign Task + Deadline</span>
            </button>
          )}

          {slashMenuOpen && (
            <div className="absolute left-4 top-10 z-30 w-64 rounded-xl border border-zinc-700 bg-[#111118] p-2 shadow-2xl text-[13px] space-y-0.5">
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Insert Block</div>
              {canManageTasks && (
                <button
                  type="button"
                  onClick={() => insertSlashBlock(() => openPageTaskComposer())}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-emerald-300 font-medium flex items-center gap-2"
                >
                  <CalendarPlus className="w-3.5 h-3.5" /> Assign Task + Deadline
                </button>
              )}
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().toggleHeading({ level: 1 }).run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Heading 1
              </button>
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().toggleHeading({ level: 2 }).run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Heading 2
              </button>
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().toggleTaskList().run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Task Checklist
              </button>
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().toggleBulletList().run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Bullet List
              </button>
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().toggleOrderedList().run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Numbered List
              </button>
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().toggleCodeBlock().run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Code Snippet
              </button>
              <button
                type="button"
                onClick={() => insertSlashBlock(() => editor.chain().focus().setHorizontalRule().run())}
                className="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-zinc-100"
              >
                Divider Line
              </button>
              <button
                type="button"
                onClick={() => setSlashMenuOpen(false)}
                className="w-full text-left px-3 py-1.5 text-zinc-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Full-Length Scrollable Document Surface */}
      <div className="flex-1 min-h-0 overflow-y-auto ow-scroll-gutter">
        <div
          className={
            widthMode === "wide"
              ? "w-full max-w-none min-h-full px-5 sm:px-8 lg:px-12 py-4 sm:py-6 flex flex-col"
              : "w-full max-w-[940px] mx-auto min-h-full px-3 sm:px-6 py-4 sm:py-7 flex flex-col"
          }
        >
          {error && (
            <div className="mb-4 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
              {error}
            </div>
          )}

          {(showTaskComposer || linkedTasks.length > 0) && (
            <div className="mb-4 rounded-2xl border border-zinc-800/85 bg-[#0d0d12] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-400" />
                  <span className="text-[13px] font-semibold text-white">
                    Page Tasks &amp; Deadlines ({linkedTasks.length})
                  </span>
                </div>
                {canManageTasks && (
                  <button
                    type="button"
                    onClick={openPageTaskComposer}
                    className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200 transition"
                  >
                    {showTaskComposer ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{showTaskComposer ? "Close" : "Assign Task"}</span>
                  </button>
                )}
              </div>

              {showTaskComposer && canManageTasks && (
                <div className="space-y-2">
                  <QuickNotionTaskBar
                    users={users}
                    initialTitle={selectedTaskDraft}
                    placeholder="Describe task for this doc, pick assignees & deadline..."
                    submitLabel="Assign Task"
                    onSubmit={handleCreateDocTask}
                  />
                  {canEdit && (
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer px-1">
                      <input
                        type="checkbox"
                        checked={insertChecklistLine}
                        onChange={(e) => setInsertChecklistLine(e.target.checked)}
                        className="rounded border-zinc-700 bg-zinc-900"
                      />
                      <span>Also insert checklist item with @assignee &amp; deadline into this page</span>
                    </label>
                  )}
                </div>
              )}

              {linkedTasks.length > 0 && (
                <div className="divide-y divide-zinc-800/75 rounded-xl border border-zinc-800/80 bg-zinc-950/60">
                  {linkedTasks.map((t) => {
                    const isDone = t.status === "done";
                    return (
                      <div
                        key={t.id}
                        className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <button
                            type="button"
                            disabled={!canManageTasks}
                            onClick={() =>
                              void handleUpdateDocTask(t.id, { status: isDone ? "todo" : "done" })
                            }
                            aria-label={isDone ? `Reopen ${t.title}` : `Complete ${t.title}`}
                            className="text-zinc-400 hover:text-emerald-400 transition shrink-0"
                          >
                            {isDone ? (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            ) : (
                              <Circle className="w-4 h-4" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenTask?.(t.id)}
                            className={`text-left text-[13px] font-medium hover:underline truncate ${
                              isDone ? "line-through text-zinc-500" : "text-white"
                            }`}
                          >
                            {t.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenTask?.(t.id)}
                            className="font-mono text-[11px] text-sky-400 hover:text-sky-300 shrink-0"
                          >
                            {t.code}
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0 pl-6 sm:pl-0">
                          <InlineAssigneePicker
                            assigneeIds={t.assignee_ids}
                            users={users}
                            disabled={!canManageTasks}
                            compact
                            onSave={(next) =>
                              handleUpdateDocTask(t.id, { assignee_ids: next, has_assignees: true })
                            }
                          />
                          <InlineDeadlinePicker
                            dueAt={t.due_at}
                            status={t.status}
                            disabled={!canManageTasks}
                            onSave={(nextDue) =>
                              handleUpdateDocTask(t.id, {
                                due_at: nextDue,
                                clear_due_at: nextDue === null,
                              })
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div
            onClick={(e) => {
              if (canEdit && e.target === e.currentTarget) {
                editor?.chain().focus().run();
              }
            }}
            className={
              widthMode === "page"
                ? "flex-1 rounded-2xl border border-zinc-800/80 bg-[#0d0d12] px-6 sm:px-10 py-6 shadow-2xl shadow-black/40 cursor-text transition-shadow"
                : "flex-1 rounded-xl border border-zinc-800/45 bg-[#0b0b0f] px-5 sm:px-8 py-5 cursor-text transition-shadow"
            }
            style={(() => {
              const otherEditing = presenceEditors.find(
                (ed) => ed.editing && ed.user_id !== userId
              );
              if (!otherEditing) return undefined;
              const c = otherEditing.color || pickCollaboratorColor(otherEditing.user_id);
              return { borderColor: `${c}80`, boxShadow: `0 0 0 1px ${c}44, 0 0 24px -8px ${c}55` };
            })()}
          >
            <ActiveEditingHighlightBanner editors={presenceEditors} currentUserId={userId} />
            {conflictEditor && (
              <PageConflictBanner
                editorName={conflictEditor}
                onLoadLatest={() => void loadLatestFromServer()}
                onOverwrite={() => void saveNow("manual", true)}
              />
            )}
            <EditorContent editor={editor} />
          </div>
        </div>
      </div>

      {/* Bottom Word-Style Status Bar */}
      <footer className="shrink-0 border-t border-zinc-800/80 bg-[#0b0b0f] px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono text-zinc-300">
            {docStats.words} {docStats.words === 1 ? "word" : "words"}
          </span>
          <span aria-hidden="true" className="text-zinc-700">·</span>
          <span className="font-mono">{docStats.chars} characters</span>
          <span aria-hidden="true" className="text-zinc-700">·</span>
          <span>~{readMinutes} min read</span>
          {canEdit && (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-zinc-700">·</span>
              <span className="hidden sm:inline text-zinc-500">Type <kbd className="rounded border border-zinc-800 bg-zinc-900 px-1 py-0.5 text-[10px] text-zinc-300">/</kbd> to insert blocks</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleWidthMode}
            className="hover:text-zinc-100 transition"
          >
            {widthMode === "wide" ? "Full Width Layout" : "Word Page View"}
          </button>
          <span aria-hidden="true" className="text-zinc-700">·</span>
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            className="hover:text-zinc-100 transition font-medium text-zinc-300"
          >
            {isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Focus"}
          </button>
        </div>
      </footer>

      <SaveNotificationToast toast={saveToast} onDismiss={() => setSaveToast(null)} />
      <PageVersionHistoryDrawer
        open={showHistory}
        groupId={groupId}
        pageId={page.id}
        canEdit={canEdit}
        onClose={() => setShowHistory(false)}
        onRestored={(restored) => {
          if (restored.doc_type !== page.doc_type) {
            onUpdated(restored);
            return;
          }
          applyExternalPage(restored);
        }}
      />
    </div>
  );
}

interface TrashDrawerProps {
  groupId: string;
  onRestored: () => void;
}

type TrashCategory = "all" | "pages" | "tasks" | "assets";

interface TrashedAssetItem {
  id: string;
  file_name: string;
  mime_type: string;
  deleted_at?: string | null;
}

function getRetentionInfo(deletedAt?: string | null): {
  remainingDays: number;
  label: string;
  urgent: boolean;
  expiryText: string;
} {
  if (!deletedAt) {
    return {
      remainingDays: 30,
      label: "30d retention",
      urgent: false,
      expiryText: "Recoverable for 30 days after deletion",
    };
  }
  const deletedDate = new Date(deletedAt);
  if (Number.isNaN(deletedDate.getTime())) {
    return {
      remainingDays: 30,
      label: "30d retention",
      urgent: false,
      expiryText: "Recoverable for 30 days",
    };
  }
  const msPerDay = 24 * 60 * 60 * 1000;
  const elapsed = Math.max(0, Math.floor((Date.now() - deletedDate.getTime()) / msPerDay));
  const remainingDays = Math.max(0, 30 - elapsed);
  const expiryDate = new Date(deletedDate.getTime() + 30 * msPerDay);
  return {
    remainingDays,
    label: remainingDays === 0 ? "Expires today" : `${remainingDays}d left`,
    urgent: remainingDays <= 7,
    expiryText: `Auto-purges ${expiryDate.toLocaleDateString()}`,
  };
}

export function TrashPagesView({ groupId, onRestored }: TrashDrawerProps) {
  const [trashedPages, setTrashedPages] = useState<PageDTO[]>([]);
  const [trashedTasks, setTrashedTasks] = useState<TrashTaskDTO[]>([]);
  const [trashedAssets, setTrashedAssets] = useState<TrashedAssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [activeCategory, setActiveCategory] = useState<TrashCategory>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [restoringKey, setRestoringKey] = useState("");
  const [confirmBulkRestore, setConfirmBulkRestore] = useState(false);
  const [expandedKey, setExpandedKey] = useState("");
  const [copiedKey, setCopiedKey] = useState("");
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const loadTrash = useCallback(
    (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError("");
      Promise.allSettled([
        api.listTrashPages(groupId),
        api.listTrashTasks(groupId),
        api.listTrashAssets(groupId),
      ])
        .then(([pRes, tRes, aRes]) => {
          setTrashedPages(pRes.status === "fulfilled" ? pRes.value.pages : []);
          setTrashedTasks(tRes.status === "fulfilled" ? tRes.value.tasks : []);
          setTrashedAssets(aRes.status === "fulfilled" ? aRes.value.assets : []);
          if (
            pRes.status === "rejected" &&
            tRes.status === "rejected" &&
            aRes.status === "rejected"
          ) {
            setError("You do not have permission to view trashed items in this Work Group.");
          }
        })
        .finally(() => {
          setLoading(false);
          setRefreshing(false);
        });
    },
    [groupId]
  );

  useEffect(() => {
    setConfirmBulkRestore(false);
    setExpandedKey("");
    setSuccessMsg("");
    loadTrash(false);
  }, [loadTrash]);

  async function restorePage(page: PageDTO) {
    const key = `page:${page.id}`;
    setRestoringKey(key);
    setError("");
    setSuccessMsg("");
    try {
      await api.restorePage(groupId, page.id);
      setTrashedPages((prev) => prev.filter((p) => p.id !== page.id));
      setSuccessMsg(`Restored "${page.title}" to Docs & Sheets.`);
      onRestored();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to restore page");
    } finally {
      setRestoringKey("");
    }
  }

  async function restoreTask(task: TrashTaskDTO) {
    const key = `task:${task.id}`;
    setRestoringKey(key);
    setError("");
    setSuccessMsg("");
    try {
      await api.restoreTask(groupId, task.id);
      setTrashedTasks((prev) => prev.filter((t) => t.id !== task.id));
      setSuccessMsg(`Restored [${task.code}] ${task.title} to the Jira Board.`);
      onRestored();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to restore task");
    } finally {
      setRestoringKey("");
    }
  }

  async function restoreAsset(asset: TrashedAssetItem) {
    const key = `asset:${asset.id}`;
    setRestoringKey(key);
    setError("");
    setSuccessMsg("");
    try {
      await api.restoreAsset(groupId, asset.id);
      setTrashedAssets((prev) => prev.filter((a) => a.id !== asset.id));
      setSuccessMsg(`Restored "${asset.file_name}" to Media & Files.`);
      onRestored();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to restore file");
    } finally {
      setRestoringKey("");
    }
  }

  function copyCardRef(key: string, value: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(value)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((cur) => (cur === key ? "" : cur)), 1500);
      })
      .catch(() => {});
  }

  const q = searchQuery.trim().toLowerCase();

  const filteredPages = trashedPages.filter((p) => {
    if (activeCategory !== "all" && activeCategory !== "pages") return false;
    if (!q) return true;
    return (
      p.title.toLowerCase().includes(q) ||
      (p.doc_type || "doc").toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q)
    );
  });

  const filteredTasks = trashedTasks.filter((t) => {
    if (activeCategory !== "all" && activeCategory !== "tasks") return false;
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      t.code.toLowerCase().includes(q) ||
      t.status.toLowerCase().includes(q) ||
      t.priority.toLowerCase().includes(q)
    );
  });

  const filteredAssets = trashedAssets.filter((a) => {
    if (activeCategory !== "all" && activeCategory !== "assets") return false;
    if (!q) return true;
    return (
      a.file_name.toLowerCase().includes(q) ||
      a.mime_type.toLowerCase().includes(q) ||
      a.id.toLowerCase().includes(q)
    );
  });

  const totalCount = trashedPages.length + trashedTasks.length + trashedAssets.length;
  const visibleCount = filteredPages.length + filteredTasks.length + filteredAssets.length;

  async function handleBulkRestoreVisible() {
    if (visibleCount === 0) return;
    setRestoringKey("bulk");
    setConfirmBulkRestore(false);
    setError("");
    setSuccessMsg("");
    try {
      const results = await Promise.allSettled([
        ...filteredPages.map((p) => api.restorePage(groupId, p.id).then(() => ({ kind: "page" as const, id: p.id }))),
        ...filteredTasks.map((t) => api.restoreTask(groupId, t.id).then(() => ({ kind: "task" as const, id: t.id }))),
        ...filteredAssets.map((a) => api.restoreAsset(groupId, a.id).then(() => ({ kind: "asset" as const, id: a.id }))),
      ]);

      const restoredPageIds = new Set<string>();
      const restoredTaskIds = new Set<string>();
      const restoredAssetIds = new Set<string>();
      let failed = 0;
      for (const r of results) {
        if (r.status === "fulfilled") {
          if (r.value.kind === "page") restoredPageIds.add(r.value.id);
          if (r.value.kind === "task") restoredTaskIds.add(r.value.id);
          if (r.value.kind === "asset") restoredAssetIds.add(r.value.id);
        } else {
          failed += 1;
        }
      }
      const restoredTotal = restoredPageIds.size + restoredTaskIds.size + restoredAssetIds.size;
      if (restoredPageIds.size > 0) {
        setTrashedPages((prev) => prev.filter((p) => !restoredPageIds.has(p.id)));
      }
      if (restoredTaskIds.size > 0) {
        setTrashedTasks((prev) => prev.filter((t) => !restoredTaskIds.has(t.id)));
      }
      if (restoredAssetIds.size > 0) {
        setTrashedAssets((prev) => prev.filter((a) => !restoredAssetIds.has(a.id)));
      }
      if (restoredTotal > 0) {
        onRestored();
        setSuccessMsg(`Restored ${restoredTotal} item${restoredTotal === 1 ? "" : "s"} cleanly.`);
      }
      if (failed > 0) {
        setError(`${failed} item${failed === 1 ? "" : "s"} could not be restored with your current permissions.`);
      }
    } finally {
      setRestoringKey("");
    }
  }

  return (
    <div className="w-full max-w-none p-4 sm:p-6 space-y-6">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-zinc-800/85">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full border border-zinc-700/80 bg-zinc-900 px-3 py-1 text-xs font-medium text-zinc-200">
            <Trash2 className="w-3.5 h-3.5 text-zinc-300" />
            <span>30-Day Soft-Delete Recovery</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            30-Day Trash Bin
          </h1>
          <p className="text-sm text-zinc-300 max-w-2xl leading-relaxed">
            Recover soft-deleted docs, spreadsheets, issues, and creative assets cleanly within 30 days.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadTrash(true)}
          disabled={refreshing || loading}
          className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-55 px-3.5 py-2.5 text-[13px] font-medium text-zinc-100 shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
          <span>{refreshing ? "Refreshing..." : "Refresh Bin"}</span>
        </button>
      </header>

      {/* Summary Stats Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4">
          <p className="text-xs text-zinc-400">Total Recoverable</p>
          <p className="text-2xl font-bold text-white mt-1">{totalCount}</p>
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4">
          <p className="text-xs text-zinc-400">Docs &amp; Sheets</p>
          <p className="text-2xl font-bold text-white mt-1">{trashedPages.length}</p>
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4">
          <p className="text-xs text-zinc-400">Tasks &amp; Issues</p>
          <p className="text-2xl font-bold text-white mt-1">{trashedTasks.length}</p>
        </div>
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4">
          <p className="text-xs text-zinc-400">Media &amp; Files</p>
          <p className="text-2xl font-bold text-white mt-1">{trashedAssets.length}</p>
        </div>
      </div>

      {/* Category Filter Tabs + Search + Bulk Action */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-3">
        <div role="tablist" aria-label="Trash item categories" className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", `All (${totalCount})`],
              ["pages", `Docs & Sheets (${trashedPages.length})`],
              ["tasks", `Tasks (${trashedTasks.length})`],
              ["assets", `Media & Files (${trashedAssets.length})`],
            ] as const
          ).map(([cat, label]) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={activeCategory === cat}
              onClick={() => {
                setActiveCategory(cat);
                setConfirmBulkRestore(false);
              }}
              className={`rounded-xl px-3.5 py-2 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                activeCategory === cat
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-auto sm:flex-none sm:min-w-[220px]">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Filter trashed items"
              placeholder="Search title, code, type..."
              className="w-full sm:w-60 rounded-xl border border-zinc-800 bg-zinc-950 pl-9 pr-8 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear trash filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {visibleCount > 1 && !confirmBulkRestore && (
            <button
              type="button"
              disabled={restoringKey !== ""}
              onClick={() => setConfirmBulkRestore(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 px-3.5 py-2 text-[13px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore All Visible ({visibleCount})</span>
            </button>
          )}
        </div>
      </div>

      {confirmBulkRestore && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-amber-100">
          <span>
            Restore all <strong>{visibleCount}</strong> visible item{visibleCount === 1 ? "" : "s"} back to your active workspace?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={restoringKey === "bulk"}
              onClick={handleBulkRestoreVisible}
              className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-55 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition"
            >
              {restoringKey === "bulk" ? "Restoring..." : "Confirm Restore"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmBulkRestore(false)}
              className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-2xl bg-red-500/12 border border-red-500/35 px-4 py-3 text-[13px] text-red-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error" className="text-red-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div role="status" className="rounded-2xl bg-emerald-500/12 border border-emerald-500/35 px-4 py-3 text-[13px] text-emerald-200 flex items-center justify-between gap-3">
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg("")} aria-label="Dismiss notice" className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] py-14">
          <OpenWorkInlineLoader
            label="Loading 30-day trash bin..."
            sublabel="Checking recoverable docs, sheets, tasks, and files"
            size={34}
          />
        </div>
      ) : visibleCount === 0 ? (
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl border border-zinc-800 bg-zinc-900 flex items-center justify-center mx-auto">
            <Trash2 className="w-6 h-6 text-zinc-400" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white">
              {totalCount === 0 ? "30-Day Trash Bin is Empty" : "No Matching Items Found"}
            </h2>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">
              {totalCount === 0
                ? "Anything you soft-delete across docs, tasks, or media will appear here for 30 days so your team can restore it cleanly."
                : "Try adjusting your category filter or search query."}
            </p>
          </div>
          {totalCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setActiveCategory("all");
                setSearchQuery("");
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-200 transition"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {/* Docs & Sheets Card Grid */}
          {filteredPages.length > 0 && (
            <section aria-label="Trashed Docs and Sheets" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Docs &amp; Sheets ({filteredPages.length})
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredPages.map((p) => {
                  const key = `page:${p.id}`;
                  const retention = getRetentionInfo(p.deleted_at);
                  const isExpanded = expandedKey === key;
                  const isBusy = restoringKey === key || restoringKey === "bulk";
                  return (
                    <article
                      key={p.id}
                      className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] hover:border-zinc-700 p-5 flex flex-col justify-between gap-4 transition"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl border border-zinc-700/80 bg-zinc-900 flex items-center justify-center shrink-0">
                              <PageIcon icon={p.icon} docType={p.doc_type} className="w-5 h-5" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300">
                                  {p.doc_type === "sheet" ? "Spreadsheet" : "Document"}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                                    retention.urgent
                                      ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                      : "border-zinc-800 bg-zinc-950 text-zinc-300"
                                  }`}
                                >
                                  <Clock className="w-2.5 h-2.5" />
                                  {retention.label}
                                </span>
                              </div>
                              <h3 className="text-[15.5px] font-semibold text-white truncate" title={p.title}>
                                {p.title}
                              </h3>
                            </div>
                          </div>
                        </div>

                        <p className="text-xs text-zinc-400">
                          Deleted {p.deleted_at ? new Date(p.deleted_at).toLocaleString() : "recently"}
                        </p>

                        {isExpanded && (
                          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs text-zinc-300 space-y-1.5">
                            <p><span className="text-zinc-400">ID:</span> <span className="font-mono text-zinc-200">{p.id}</span></p>
                            <p><span className="text-zinc-400">Retention:</span> {retention.expiryText}</p>
                            <p className="text-zinc-400">Restores document hierarchy back into Docs &amp; Sheets.</p>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-zinc-800/80">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => restorePage(p)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-55 px-3.5 py-2 text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`} />
                          <span>{isBusy ? "Restoring..." : "Restore Document"}</span>
                        </button>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedKey(isExpanded ? "" : key)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          <Info className="w-3.5 h-3.5 text-zinc-400" />
                          <span>Details</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => copyCardRef(key, p.title)}
                          title="Copy document title"
                          aria-label={`Copy title ${p.title}`}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          {copiedKey === key ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-zinc-400" />
                              <span>Copy Title</span>
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Tasks Card Grid */}
          {filteredTasks.length > 0 && (
            <section aria-label="Trashed Tasks and Issues" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Tasks &amp; Issues ({filteredTasks.length})
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredTasks.map((t) => {
                  const key = `task:${t.id}`;
                  const retention = getRetentionInfo(t.deleted_at);
                  const isExpanded = expandedKey === key;
                  const isBusy = restoringKey === key || restoringKey === "bulk";
                  return (
                    <article
                      key={t.id}
                      className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] hover:border-zinc-700 p-5 flex flex-col justify-between gap-4 transition"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-center shrink-0">
                            <CheckSquare className="w-5 h-5 text-emerald-400" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span className="rounded-md border border-sky-500/35 bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                                {t.code}
                              </span>
                              <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium uppercase text-zinc-300">
                                {t.priority}
                              </span>
                              <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium capitalize text-zinc-300">
                                {t.status.replace("_", " ")}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                                  retention.urgent
                                    ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                    : "border-zinc-800 bg-zinc-950 text-zinc-300"
                                }`}
                              >
                                <Clock className="w-2.5 h-2.5" />
                                {retention.label}
                              </span>
                            </div>
                            <h3 className="text-[15.5px] font-semibold text-white truncate" title={t.title}>
                              {t.title}
                            </h3>
                          </div>
                        </div>

                        <p className="text-xs text-zinc-400">
                          Deleted {t.deleted_at ? new Date(t.deleted_at).toLocaleString() : "recently"}
                        </p>

                        {isExpanded && (
                          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs text-zinc-300 space-y-1.5">
                            <p><span className="text-zinc-400">Issue Key:</span> <span className="font-mono text-sky-300">{t.code}</span> · <span className="font-mono text-zinc-400">{t.id}</span></p>
                            <p><span className="text-zinc-400">Retention:</span> {retention.expiryText}</p>
                            <p className="text-zinc-400">Restores task, status, priority, and references back to Issues &amp; Jira Board.</p>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-zinc-800/80">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => restoreTask(t)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-55 px-3.5 py-2 text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`} />
                          <span>{isBusy ? "Restoring..." : "Restore Issue"}</span>
                        </button>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedKey(isExpanded ? "" : key)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          <Info className="w-3.5 h-3.5 text-zinc-400" />
                          <span>Details</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => copyCardRef(key, `${t.code} ${t.title}`)}
                          title="Copy issue key and title"
                          aria-label={`Copy issue ${t.code}`}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          {copiedKey === key ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-zinc-400" />
                              <span>Copy Key</span>
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Media & Files Card Grid */}
          {filteredAssets.length > 0 && (
            <section aria-label="Trashed Media and Files" className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
                  Media &amp; Files ({filteredAssets.length})
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredAssets.map((a) => {
                  const key = `asset:${a.id}`;
                  const retention = getRetentionInfo(a.deleted_at);
                  const isExpanded = expandedKey === key;
                  const isBusy = restoringKey === key || restoringKey === "bulk";
                  const mime = (a.mime_type || "").toLowerCase();
                  const AssetIcon = mime.startsWith("image/")
                    ? ImageIcon
                    : mime.startsWith("video/") || mime.startsWith("audio/")
                      ? Film
                      : FileText;
                  const iconColor = mime.startsWith("image/")
                    ? "text-pink-400"
                    : mime.startsWith("video/") || mime.startsWith("audio/")
                      ? "text-sky-400"
                      : "text-zinc-300";

                  return (
                    <article
                      key={a.id}
                      className="rounded-2xl border border-zinc-800/90 bg-[#0d0d11] hover:border-zinc-700 p-5 flex flex-col justify-between gap-4 transition"
                    >
                      <div className="space-y-3">
                        <div className="flex items-start gap-3">
                          <div className="w-10 h-10 rounded-xl border border-zinc-700/80 bg-zinc-900 flex items-center justify-center shrink-0">
                            <AssetIcon className={`w-5 h-5 ${iconColor}`} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[10px] text-zinc-300 max-w-[180px] truncate">
                                {a.mime_type || "application/octet-stream"}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                                  retention.urgent
                                    ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                                    : "border-zinc-800 bg-zinc-950 text-zinc-300"
                                }`}
                              >
                                <Clock className="w-2.5 h-2.5" />
                                {retention.label}
                              </span>
                            </div>
                            <h3 className="text-[15.5px] font-semibold text-white truncate" title={a.file_name}>
                              {a.file_name}
                            </h3>
                          </div>
                        </div>

                        <p className="text-xs text-zinc-400">
                          Deleted {a.deleted_at ? new Date(a.deleted_at).toLocaleString() : "recently"}
                        </p>

                        {isExpanded && (
                          <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs text-zinc-300 space-y-1.5">
                            <p><span className="text-zinc-400">Asset ID:</span> <span className="font-mono text-zinc-200">{a.id}</span></p>
                            <p><span className="text-zinc-400">Retention:</span> {retention.expiryText}</p>
                            <p className="text-zinc-400">Restores file versions and task/channel links into Media &amp; Files.</p>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-zinc-800/80">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => restoreAsset(a)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-55 px-3.5 py-2 text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${isBusy ? "animate-spin" : ""}`} />
                          <span>{isBusy ? "Restoring..." : "Restore File"}</span>
                        </button>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedKey(isExpanded ? "" : key)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          <Info className="w-3.5 h-3.5 text-zinc-400" />
                          <span>Details</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => copyCardRef(key, a.file_name)}
                          title="Copy filename"
                          aria-label={`Copy filename ${a.file_name}`}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          {copiedKey === key ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-zinc-400" />
                              <span>Copy Name</span>
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
