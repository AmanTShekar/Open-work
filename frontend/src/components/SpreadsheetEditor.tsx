"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { WorkbookInstance } from "@fortune-sheet/react";
import "@fortune-sheet/react/dist/index.css";
import type ExcelJS from "exceljs";
import { Download, FileSpreadsheet, FileText, History, Maximize2, Minimize2, Plus, Trash2, Upload } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { buildPageSnapshotKey, compactSpreadsheetSheets } from "@/lib/autoSaveSettings";
import { convertFortuneSheetsToTipTapDoc } from "@/lib/docTemplates";
import type { PageAccessConfig } from "@/lib/pageAccess";
import type { PageDTO, RoleDTO } from "@/lib/types";
import { PageAccessStatusStrip } from "./PageAccessEditor";
import { normalizePageIconKey, PageIcon } from "./PageIcon";
import {
  ActiveEditingHighlightBanner,
  PagePresenceBar,
  pickCollaboratorColor,
  type PageEditorPresence,
} from "./PagePresenceBar";
import { PageConflictBanner, PageVersionHistoryDrawer } from "./PageVersionHistoryDrawer";
import {
  ManualSaveButton,
  SaveNotificationToast,
  TopSaveStatusPill,
  useAutoSavePreferences,
  type SaveToastPayload,
} from "./SaveStatusControls";

const Workbook = dynamic(
  () => import("@fortune-sheet/react").then((m) => m.Workbook),
  { ssr: false }
);

interface SpreadsheetEditorProps {
  groupId: string;
  userId?: string;
  page: PageDTO;
  pages?: PageDTO[];
  roles?: RoleDTO[];
  canEdit: boolean;
  canConfigureAccess?: boolean;
  onUpdated: (page: PageDTO) => void;
  onTrashed: (pageId: string) => void;
  onOpenCreate?: () => void;
  onOpenEditorSettings?: () => void;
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

interface FortuneCell {
  v?: string | number | boolean | null;
  m?: string;
  f?: string;
  bl?: number;
  it?: number;
  bg?: string;
  fc?: string;
  ct?: { fa?: string; t?: string };
}

interface FortuneCellData {
  r: number;
  c: number;
  v: FortuneCell;
}

interface FortuneSheet {
  name: string;
  celldata?: FortuneCellData[];
  data?: (FortuneCell | null)[][];
  config?: Record<string, unknown>;
  [key: string]: unknown;
}

function defaultSheets(): FortuneSheet[] {
  return [{ name: "Sheet1", celldata: [] }];
}

function extractInitialSheets(contentJson?: Record<string, unknown>): FortuneSheet[] {
  const raw = contentJson?.sheets;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw as FortuneSheet[];
  }
  return defaultSheets();
}

/** Parses RFC-4180 CSV text cleanly, supporting quoted commas and escaped "" quotes. */
function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === `"` && next === `"`) {
        cell += `"`;
        i++;
      } else if (ch === `"`) {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === `"`) {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function SpreadsheetEditor({
  groupId,
  userId,
  page,
  pages = [],
  roles = [],
  canEdit,
  canConfigureAccess = false,
  onUpdated,
  onTrashed,
  onOpenCreate,
  onOpenEditorSettings,
  presenceEditors = [],
  onPresenceUpdate,
  remoteUpdate = null,
}: SpreadsheetEditorProps) {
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

  const signalSheetEditing = useCallback(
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
  const workbookRef = useRef<WorkbookInstance | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedPageIdRef = useRef<string>("");
  const titleRef = useRef<string>(page.title);
  const iconRef = useRef<string>(normalizePageIconKey(page.icon, "sheet"));
  const latestSheetsRef = useRef<FortuneSheet[]>(extractInitialSheets(page.content_json));
  const lastSavedSnapshotRef = useRef<string>("");
  const dirtyRef = useRef<boolean>(false);
  const userInteractedRef = useRef<boolean>(false);
  const editRevRef = useRef<number>(0);
  const inFlightSaveRef = useRef<boolean>(false);
  const autoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const justSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingFlushRef = useRef<(() => void) | null>(null);

  const [title, setTitle] = useState(page.title);
  const [icon, setIcon] = useState(() => normalizePageIconKey(page.icon, "sheet"));
  const [sheets, setSheets] = useState<FortuneSheet[]>(() => extractInitialSheets(page.content_json));
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [editSeq, setEditSeq] = useState(0);
  const [savedAt, setSavedAt] = useState("");
  const [lastSaveMode, setLastSaveMode] = useState<"manual" | "auto" | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [saveToast, setSaveToast] = useState<SaveToastPayload | null>(null);
  const [error, setError] = useState("");
  const [sheetKey, setSheetKey] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsFullscreen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen]);

  const updateDirtyFlag = useCallback((nextDirty: boolean) => {
    dirtyRef.current = nextDirty;
    setDirty(nextDirty);
  }, []);

  const syncSheetDirty = useCallback(
    (nextTitle?: string, nextIcon?: string, candidateSheets?: FortuneSheet[]) => {
      if (!canEdit) return;
      const activeTitle = nextTitle ?? titleRef.current;
      const activeIcon = nextIcon ?? iconRef.current;
      const liveSheets =
        candidateSheets ||
        ((workbookRef.current?.getAllSheets?.() || latestSheetsRef.current || sheets) as unknown as FortuneSheet[]);
      const compact = compactSpreadsheetSheets(liveSheets);
      const currentKey = buildPageSnapshotKey({
        title: activeTitle,
        icon: activeIcon,
        contentJson: { sheets: compact },
        fallbackTitle: "Untitled Sheet",
        fallbackIcon: "sheet",
      });

      if (!userInteractedRef.current && editRevRef.current === 0) {
        lastSavedSnapshotRef.current = currentKey;
        if (dirtyRef.current) updateDirtyFlag(false);
        return;
      }

      if (lastSavedSnapshotRef.current && currentKey === lastSavedSnapshotRef.current) {
        if (dirtyRef.current) updateDirtyFlag(false);
        return;
      }

      editRevRef.current += 1;
      setEditSeq((n) => n + 1);
      updateDirtyFlag(true);
      setJustSaved(false);
    },
    [canEdit, sheets, updateDirtyFlag]
  );

  useEffect(() => {
    if (loadedPageIdRef.current !== page.id) {
      if (loadedPageIdRef.current && pendingFlushRef.current) {
        pendingFlushRef.current();
        pendingFlushRef.current = null;
      }
      loadedPageIdRef.current = page.id;
      editRevRef.current = 0;
      userInteractedRef.current = false;
      const normIcon = normalizePageIconKey(page.icon, "sheet");
      titleRef.current = page.title;
      iconRef.current = normIcon;
      setEditSeq(0);
      setTitle(page.title);
      setIcon(normIcon);
      const nextInitial = extractInitialSheets(page.content_json);
      latestSheetsRef.current = nextInitial;
      lastSavedSnapshotRef.current = buildPageSnapshotKey({
        title: page.title,
        icon: normIcon,
        contentJson: { sheets: compactSpreadsheetSheets(nextInitial) },
        fallbackTitle: "Untitled Sheet",
        fallbackIcon: "sheet",
      });
      setSheets(nextInitial);
      updateDirtyFlag(false);
      setLastSaveMode(null);
      setSavedAt("");
      setJustSaved(false);
      setError("");
      setSheetKey((k) => k + 1);
    }
  }, [page.id, page.title, page.icon, page.content_json, updateDirtyFlag]);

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

  const saveWorkbook = useCallback(
    async (trigger: "manual" | "auto" = "manual", forceOverwrite = false) => {
      if (!canEdit || inFlightSaveRef.current) return;
      if (trigger === "manual" && typeof document !== "undefined") {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && activeEl.closest(".fortune-container")) {
          activeEl.blur();
          await new Promise((r) => setTimeout(r, 40));
        }
      }

      const targetTitle = titleRef.current.trim() || "Untitled Sheet";
      const targetIcon = iconRef.current.trim() || "sheet";
      const currentSheets = (workbookRef.current?.getAllSheets?.() || latestSheetsRef.current || sheets) as unknown as FortuneSheet[];
      const compact = compactSpreadsheetSheets(currentSheets);
      const currentKey = buildPageSnapshotKey({
        title: targetTitle,
        icon: targetIcon,
        contentJson: { sheets: compact },
        fallbackTitle: "Untitled Sheet",
        fallbackIcon: "sheet",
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
          content_json: { sheets: compact },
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
          const latestCompact = compactSpreadsheetSheets(
            (workbookRef.current?.getAllSheets?.() || latestSheetsRef.current || sheets) as unknown as FortuneSheet[]
          );
          const latestKey = buildPageSnapshotKey({
            title: titleRef.current,
            icon: iconRef.current,
            contentJson: { sheets: latestCompact },
            fallbackTitle: "Untitled Sheet",
            fallbackIcon: "sheet",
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
        setError(e instanceof Error ? e.message : "Failed to save spreadsheet");
      } finally {
        inFlightSaveRef.current = false;
        setSaving(false);
      }
    },
    [canEdit, sheets, groupId, page.id, onUpdated, triggerSaveFeedback, updateDirtyFlag]
  );

  const applyExternalSheet = useCallback(
    (fresh: PageDTO) => {
      const nextIcon = normalizePageIconKey(fresh.icon, "sheet");
      const nextSheets = extractInitialSheets(fresh.content_json);
      userInteractedRef.current = false;
      titleRef.current = fresh.title;
      iconRef.current = nextIcon;
      latestSheetsRef.current = nextSheets;
      baseUpdatedAtRef.current = fresh.updated_at;
      setTitle(fresh.title);
      setIcon(nextIcon);
      setSheets(nextSheets);
      setSheetKey((k) => k + 1);
      lastSavedSnapshotRef.current = buildPageSnapshotKey({
        title: fresh.title,
        icon: nextIcon,
        contentJson: { sheets: compactSpreadsheetSheets(nextSheets) },
        fallbackTitle: "Untitled Sheet",
        fallbackIcon: "sheet",
      });
      updateDirtyFlag(false);
      setConflictEditor(null);
      setError("");
      onUpdated(fresh);
    },
    [onUpdated, updateDirtyFlag]
  );

  const loadLatestSheet = useCallback(async () => {
    try {
      const res = await api.getPage(groupId, page.id);
      if (res.page.doc_type !== "sheet") {
        onUpdated(res.page);
        return;
      }
      applyExternalSheet(res.page);
    } catch {
      setError("Failed to load latest spreadsheet");
    }
  }, [groupId, page.id, onUpdated, applyExternalSheet]);

  useEffect(() => {
    if (!remoteUpdate || remoteUpdate.seq === lastRemoteSeqRef.current) return;
    lastRemoteSeqRef.current = remoteUpdate.seq;
    if (dirtyRef.current) {
      setConflictEditor(remoteUpdate.editor_name);
    } else {
      void loadLatestSheet();
    }
  }, [remoteUpdate, loadLatestSheet]);

  useEffect(() => {
    if (!dirty || !canEdit) {
      pendingFlushRef.current = null;
      return;
    }
    const currentSheets = (workbookRef.current?.getAllSheets?.() || latestSheetsRef.current || sheets) as unknown as FortuneSheet[];
    const compact = compactSpreadsheetSheets(currentSheets);
    const targetId = page.id;
    const snapTitle = title.trim() || "Untitled Sheet";
    const snapIcon = icon.trim() || "sheet";
    const snapKey = buildPageSnapshotKey({
      title: snapTitle,
      icon: snapIcon,
      contentJson: { sheets: compact },
      fallbackTitle: "Untitled Sheet",
      fallbackIcon: "sheet",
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
            content_json: { sheets: compact },
          }).catch(() => {});
        }
      : null;

    if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    if (!autoSaveSettings.enabled) {
      return;
    }
    const delayMs = Math.max(500, Math.round(autoSaveSettings.delaySeconds * 1000));
    autoSaveRef.current = setTimeout(() => {
      pendingFlushRef.current = null;
      void saveWorkbook("auto");
    }, delayMs);
    return () => {
      if (autoSaveRef.current) clearTimeout(autoSaveRef.current);
    };
  }, [dirty, editSeq, canEdit, saveWorkbook, groupId, page.id, title, icon, sheets, autoSaveSettings.enabled, autoSaveSettings.delaySeconds, updateDirtyFlag]);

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

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveWorkbook("manual");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saveWorkbook]);

  async function handleExportXlsx() {
    setError("");
    try {
      const ExcelModule = (await import("exceljs")).default;
      const currentSheets = (workbookRef.current?.getAllSheets?.() || sheets) as unknown as FortuneSheet[];
      const wb = new ExcelModule.Workbook();
      for (const sh of currentSheets) {
        const ws = wb.addWorksheet(sh.name || "Sheet1");
        const writeCell = (r1: number, c1: number, cell: FortuneCell) => {
          const excelCell = ws.getCell(r1, c1);
          if (cell.f) {
            const formula = String(cell.f).startsWith("=") ? String(cell.f).slice(1) : String(cell.f);
            excelCell.value = { formula, result: (cell.v as string | number) ?? undefined };
          } else if (cell.v !== undefined && cell.v !== null) {
            excelCell.value = cell.v as ExcelJS.CellValue;
          }
          if (cell.bl || cell.it || cell.fc) {
            excelCell.font = {
              bold: Boolean(cell.bl),
              italic: Boolean(cell.it),
              color: cell.fc?.startsWith("#") ? { argb: "FF" + cell.fc.slice(1) } : undefined,
            };
          }
          if (cell.bg?.startsWith("#")) {
            excelCell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: "FF" + cell.bg.slice(1) },
            };
          }
        };

        if (Array.isArray(sh.data)) {
          sh.data.forEach((row, rIdx) => {
            if (!Array.isArray(row)) return;
            row.forEach((cell, cIdx) => {
              if (cell) writeCell(rIdx + 1, cIdx + 1, cell);
            });
          });
        } else if (Array.isArray(sh.celldata)) {
          for (const cd of sh.celldata) {
            if (cd.v) writeCell(cd.r + 1, cd.c + 1, cd.v);
          }
        }
      }

      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(title.trim() || "spreadsheet").replace(/[^a-zA-Z0-9_-]/g, "_")}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to export .xlsx");
    }
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    try {
      const importedSheets: FortuneSheet[] = [];
      if (file.name.toLowerCase().endsWith(".csv")) {
        const text = await file.text();
        const rows = parseCSV(text);
        const celldata: FortuneCellData[] = [];
        rows.forEach((cols, r) => {
          cols.forEach((rawVal, c) => {
            const val = rawVal.trim();
            if (val !== "") {
              const num = Number(val);
              const v = !Number.isNaN(num) ? num : val;
              celldata.push({ r, c, v: { v, m: String(v) } });
            }
          });
        });
        importedSheets.push({ name: file.name.replace(/\.csv$/i, "") || "Sheet1", celldata });
      } else {
        const ExcelModule = (await import("exceljs")).default;
        const buf = await file.arrayBuffer();
        const wb = new ExcelModule.Workbook();
        await wb.xlsx.load(buf);
        wb.eachSheet((ws) => {
          const celldata: FortuneCellData[] = [];
          ws.eachRow((row, rowNum) => {
            row.eachCell((cell, colNum) => {
              let rawVal: string | number | boolean | null = null;
              let formula: string | undefined;
              if (cell.value && typeof cell.value === "object" && "formula" in cell.value) {
                formula = `=${cell.value.formula}`;
                rawVal = (cell.value.result as string | number) ?? null;
              } else if (cell.value && typeof cell.value === "object" && "richText" in cell.value) {
                rawVal = cell.value.richText.map((rt) => rt.text).join("");
              } else if (cell.value instanceof Date) {
                rawVal = cell.value.toISOString().slice(0, 10);
              } else if (typeof cell.value === "string" || typeof cell.value === "number" || typeof cell.value === "boolean") {
                rawVal = cell.value;
              }
              celldata.push({
                r: rowNum - 1,
                c: colNum - 1,
                v: {
                  v: rawVal,
                  m: rawVal !== null ? String(rawVal) : "",
                  f: formula,
                  bl: cell.font?.bold ? 1 : 0,
                  it: cell.font?.italic ? 1 : 0,
                },
              });
            });
          });
          importedSheets.push({ name: ws.name, celldata });
        });
      }

      if (importedSheets.length > 0) {
        userInteractedRef.current = true;
        latestSheetsRef.current = importedSheets;
        setSheets(importedSheets);
        setSheetKey((k) => k + 1);
        syncSheetDirty(titleRef.current, iconRef.current, importedSheets);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not parse .xlsx / .csv file");
    } finally {
      e.target.value = "";
    }
  }

  async function moveToTrash() {
    if (!canEdit) return;
    await api.deletePage(groupId, page.id);
    onTrashed(page.id);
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

  async function handleSwitchToDoc() {
    if (!canEdit || saving) return;
    setSaving(true);
    setError("");
    try {
      const currentSheets = (workbookRef.current?.getAllSheets?.() || latestSheetsRef.current || sheets) as unknown as FortuneSheet[];
      const docContent = convertFortuneSheetsToTipTapDoc(currentSheets);
      const res = await api.updatePage(groupId, page.id, {
        title: title.trim() || page.title || "Untitled Page",
        icon: icon === "sheet" ? "doc" : icon,
        doc_type: "doc",
        content_json: docContent,
      });
      updateDirtyFlag(false);
      onUpdated(res.page);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to switch sheet to Document");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-[#09090b] flex flex-col overflow-hidden ow-safe-top ow-safe-bottom ow-safe-x"
          : "flex-1 min-h-0 h-full w-full flex flex-col overflow-hidden"
      }
    >
      <div className="px-4 sm:px-6 pt-2.5 pb-1.5 border-b border-zinc-800/80 bg-[#0b0b0f]/95 backdrop-blur shrink-0 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 w-full sm:w-auto sm:flex-1 sm:min-w-[200px]">
            <div className="w-9 h-9 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
              <PageIcon icon={icon} docType="sheet" className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={title}
              disabled={!canEdit}
              onChange={(e) => {
                const nextTitle = e.target.value;
                userInteractedRef.current = true;
                titleRef.current = nextTitle;
                setTitle(nextTitle);
                syncSheetDirty(nextTitle, iconRef.current);
              }}
              placeholder="Untitled Spreadsheet..."
              className="flex-1 min-w-0 text-lg sm:text-xl font-bold tracking-tight bg-transparent text-white placeholder:text-zinc-500 focus:outline-none truncate"
            />
            <span className="hidden xl:inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-300 shrink-0">
              <FileSpreadsheet className="w-3 h-3" /> .xlsx
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <PagePresenceBar editors={presenceEditors} currentUserId={userId} />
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
              title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Spreadsheet"}
              aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen Spreadsheet"}
              className={`h-8 inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                isFullscreen
                  ? "border-indigo-400/60 bg-indigo-500/20 text-white"
                  : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
              }`}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isFullscreen ? "Exit Fullscreen" : "Fullscreen"}</span>
            </button>
            {canEdit && (
              <>
                <input ref={fileInputRef} type="file" accept=".xlsx,.csv" onChange={handleImportFile} className="hidden" />
                <button
                  onClick={() => fileInputRef.current?.click()}
                  title="Import .xlsx or .csv"
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 text-xs font-medium text-zinc-200 transition"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Import</span>
                </button>
              </>
            )}
            <button
              onClick={handleExportXlsx}
              title="Export .xlsx"
              className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 text-xs font-medium text-zinc-200 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Export</span>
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
                  onClick={() => void handleSwitchToDoc()}
                  title="Convert this spreadsheet into a Document"
                  className="h-8 inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 text-xs font-medium text-zinc-200 transition disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Use as Doc</span>
                </button>
                <ManualSaveButton
                  compact
                  saving={saving}
                  dirty={dirty}
                  justSaved={justSaved}
                  onSave={() => void saveWorkbook("manual")}
                />
                <button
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
      </div>

      {error && (
        <div className="mx-6 mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 shrink-0">
          {error}
        </div>
      )}

      <ActiveEditingHighlightBanner editors={presenceEditors} currentUserId={userId} />
      {conflictEditor && (
        <PageConflictBanner
          editorName={conflictEditor}
          onLoadLatest={() => void loadLatestSheet()}
          onOverwrite={() => void saveWorkbook("manual", true)}
        />
      )}

      <div
        onPointerDown={() => {
          userInteractedRef.current = true;
        }}
        onKeyDown={() => {
          userInteractedRef.current = true;
        }}
        style={(() => {
          const otherEditing = presenceEditors.find(
            (ed) => ed.editing && ed.user_id !== userId
          );
          if (!otherEditing) return undefined;
          const c = otherEditing.color || pickCollaboratorColor(otherEditing.user_id);
          return { boxShadow: `inset 0 0 0 2px ${c}88` };
        })()}
        className="w-full flex-1 min-h-[340px] sm:min-h-[480px] bg-white text-zinc-900 relative overflow-hidden"
      >
        <div className="absolute inset-0">
          <Workbook
            key={`${page.id}-${sheetKey}`}
            ref={workbookRef}
            data={sheets as unknown as React.ComponentProps<typeof Workbook>["data"]}
            onChange={(nextSheets) => {
              const cast = nextSheets as unknown as FortuneSheet[];
              latestSheetsRef.current = cast;
              syncSheetDirty(titleRef.current, iconRef.current, cast);
              if (userInteractedRef.current) {
                const activeSheet = cast.find((s) => (s as { status?: number }).status === 1) || cast[0];
                signalSheetEditing(activeSheet?.name || "Sheet");
              }
            }}
            onOp={() => {
              if (!canEdit || !userInteractedRef.current) return;
              queueMicrotask(() => {
                syncSheetDirty(titleRef.current, iconRef.current);
              });
            }}
            allowEdit={canEdit}
            showToolbar={canEdit}
            showFormulaBar={true}
            showSheetTabs={true}
          />
        </div>
      </div>

      <SaveNotificationToast toast={saveToast} onDismiss={() => setSaveToast(null)} />
      <PageVersionHistoryDrawer
        open={showHistory}
        groupId={groupId}
        pageId={page.id}
        canEdit={canEdit}
        onClose={() => setShowHistory(false)}
        onRestored={(restored) => {
          if (restored.doc_type !== "sheet") {
            onUpdated(restored);
            return;
          }
          applyExternalSheet(restored);
        }}
      />
    </div>
  );
}
