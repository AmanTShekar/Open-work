"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Clock, FileSpreadsheet, FileText, History, RefreshCw, RotateCcw, X } from "lucide-react";
import { api } from "@/lib/api";
import type { PageDTO, PageVersionDTO } from "@/lib/types";

const REASON_META: Record<string, { label: string; badgeClass: string }> = {
  manual: {
    label: "Saved",
    badgeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-300",
  },
  auto: {
    label: "Auto",
    badgeClass: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
  },
  restore: {
    label: "Restored",
    badgeClass: "border-sky-500/35 bg-sky-500/12 text-sky-300",
  },
  convert: {
    label: "Converted",
    badgeClass: "border-purple-500/35 bg-purple-500/12 text-purple-300",
  },
};

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function summarizeVersionContent(v: PageVersionDTO): string {
  const raw = v.content_json;
  if (!raw) return "";
  if (v.doc_type === "sheet") {
    const sheets = raw.sheets;
    if (!Array.isArray(sheets)) return "Empty workbook";
    return `${sheets.length} sheet${sheets.length === 1 ? "" : "s"}`;
  }
  const collect = (node: unknown): string => {
    if (!node || typeof node !== "object") return "";
    const rec = node as { text?: unknown; content?: unknown[] };
    const own = typeof rec.text === "string" ? rec.text : "";
    const kids = Array.isArray(rec.content) ? rec.content.map(collect).join(" ") : "";
    return `${own} ${kids}`.trim();
  };
  const txt = collect(raw).replace(/\s+/g, " ").trim();
  if (!txt) return "Empty document";
  return txt.length > 220 ? `${txt.slice(0, 220)}…` : txt;
}

export function PageVersionHistoryDrawer({
  open,
  groupId,
  pageId,
  canEdit,
  onClose,
  onRestored,
}: {
  open: boolean;
  groupId: string;
  pageId: string;
  canEdit: boolean;
  onClose: () => void;
  onRestored: (page: PageDTO) => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [versions, setVersions] = useState<PageVersionDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [preview, setPreview] = useState<PageVersionDTO | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    setError("");
    setLoading(true);
    setSelectedId("");
    setPreview(null);
    api
      .listPageVersions(groupId, pageId)
      .then((res) => {
        setVersions(res.versions || []);
        if (res.versions?.length) {
          setSelectedId(res.versions[0].id);
        }
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load history"))
      .finally(() => setLoading(false));
  }, [open, groupId, pageId]);

  useEffect(() => {
    if (!open || !selectedId) return;
    setLoadingPreview(true);
    api
      .getPageVersion(groupId, pageId, selectedId)
      .then((res) => setPreview(res.version))
      .catch(() => setPreview(null))
      .finally(() => setLoadingPreview(false));
  }, [open, groupId, pageId, selectedId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function handleRestore() {
    if (!selectedId || !canEdit || restoring) return;
    setRestoring(true);
    setError("");
    try {
      const res = await api.restorePageVersion(groupId, pageId, selectedId);
      onRestored(res.page);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to restore snapshot");
    } finally {
      setRestoring(false);
    }
  }

  if (!open || !mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[220] flex justify-end bg-black/65 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Version history"
        className="w-full max-w-md h-full bg-[#0b0b0f] border-l border-zinc-800 flex flex-col shadow-2xl ow-safe-top ow-safe-bottom"
      >
        <div className="px-4 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <History className="w-4 h-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold text-white truncate">Version History</h2>
            <span className="rounded-full bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-[10px] font-mono text-zinc-400">
              {versions.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close version history"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1.5">
          {loading ? (
            <p className="text-xs text-zinc-400 px-2 py-6 text-center">Loading saved versions…</p>
          ) : versions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/50 p-6 text-center space-y-1.5">
              <Clock className="w-5 h-5 text-zinc-500 mx-auto" />
              <p className="text-xs font-medium text-zinc-300">No snapshots yet</p>
              <p className="text-[11px] text-zinc-500">
                Save this page manually (Ctrl+S) or wait for the next auto-save snapshot.
              </p>
            </div>
          ) : (
            versions.map((v, idx) => {
              const meta = REASON_META[v.reason] || REASON_META.manual;
              const active = v.id === selectedId;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedId(v.id)}
                  className={`w-full text-left rounded-xl border p-3 transition cursor-pointer space-y-1 ${
                    active
                      ? "border-sky-500/55 bg-sky-500/10"
                      : "border-zinc-800/80 bg-zinc-900/45 hover:bg-zinc-900/85"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white truncate">
                      {v.doc_type === "sheet" ? (
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <span className="truncate">{v.title || "Untitled"}</span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.badgeClass}`}
                    >
                      {idx === 0 ? "Latest" : meta.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                    <span className="truncate">{v.saved_by_name || "Teammate"}</span>
                    <span className="font-mono shrink-0">{formatTimestamp(v.created_at)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Selected Snapshot Preview & Restore Bar */}
        {selectedId && (
          <div className="border-t border-zinc-800 bg-zinc-950/90 p-4 space-y-3 shrink-0">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Snapshot Preview
              </p>
              {loadingPreview ? (
                <p className="text-xs text-zinc-400">Loading preview…</p>
              ) : preview ? (
                <p className="text-xs text-zinc-300 leading-relaxed break-words">
                  {summarizeVersionContent(preview)}
                </p>
              ) : (
                <p className="text-xs text-zinc-500">Unable to load preview.</p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition cursor-pointer"
              >
                Close
              </button>
              {canEdit && (
                <button
                  type="button"
                  disabled={restoring || !preview}
                  onClick={() => void handleRestore()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {restoring ? "Restoring…" : "Restore This Version"}
                </button>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>,
    document.body
  );
}

/** Banner displayed when another editor saved a newer version while the current user has unsaved edits. */
export function PageConflictBanner({
  editorName,
  onLoadLatest,
  onOverwrite,
}: {
  editorName: string;
  onLoadLatest: () => void;
  onOverwrite: () => void;
}) {
  return (
    <div
      role="alert"
      className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-2 border-b border-amber-500/40 bg-amber-500/12 text-xs text-amber-100"
    >
      <div className="flex items-center gap-2 min-w-0">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
        <span className="truncate">
          <strong>{editorName || "A teammate"}</strong> saved a newer version of this page.
        </span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onLoadLatest}
          className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" /> Load Latest
        </button>
        <button
          type="button"
          onClick={onOverwrite}
          className="rounded-lg border border-amber-400/40 bg-zinc-950/60 hover:bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-amber-200 transition cursor-pointer"
        >
          Keep Mine
        </button>
      </div>
    </div>
  );
}
