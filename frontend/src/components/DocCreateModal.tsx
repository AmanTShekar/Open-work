"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  DOC_STARTER_TEMPLATES,
  filterDocTemplates,
  type DocStarterTemplate,
  type DocTemplateType,
} from "@/lib/docTemplates";
import type { PageDTO } from "@/lib/types";
import { PAGE_ICON_OPTIONS, PageIcon } from "./PageIcon";

export interface DocCreateRequest {
  title: string;
  icon: string;
  docType: "doc" | "sheet";
  parentId: string | null;
  contentJson: Record<string, unknown>;
}

interface DocCreateModalProps {
  open: boolean;
  pages: PageDTO[];
  initialParentId?: string | null;
  initialFilter?: "all" | DocTemplateType;
  onClose: () => void;
  onCreate: (payload: DocCreateRequest) => Promise<void>;
}

function buildParentOptions(pages: PageDTO[]) {
  const byParent = new Map<string | null, PageDTO[]>();
  for (const page of pages) {
    const key = page.parent_id ?? null;
    const list = byParent.get(key) || [];
    list.push(page);
    byParent.set(key, list);
  }
  const ordered: { page: PageDTO; depth: number }[] = [];
  function walk(parentId: string | null, depth: number) {
    if (depth >= 3) return;
    const children = byParent.get(parentId) || [];
    for (const child of children) {
      ordered.push({ page: child, depth });
      walk(child.id, depth + 1);
    }
  }
  walk(null, 0);
  return ordered;
}

export function DocCreateModal({
  open,
  pages,
  initialParentId = null,
  initialFilter = "all",
  onClose,
  onCreate,
}: DocCreateModalProps) {
  const [title, setTitle] = useState("");
  const [parentId, setParentId] = useState<string>(initialParentId || "");
  const [iconOverride, setIconOverride] = useState<string>("auto");
  const [typeFilter, setTypeFilter] = useState<"all" | DocTemplateType>(initialFilter);
  const [query, setQuery] = useState("");
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setParentId(initialParentId || "");
    setIconOverride("auto");
    setTypeFilter(initialFilter);
    setQuery("");
    setSubmittingId(null);
    setError("");
  }, [open, initialParentId, initialFilter]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submittingId) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, submittingId]);

  const parentOptions = useMemo(() => buildParentOptions(pages), [pages]);

  const selectedParent = useMemo(
    () => pages.find((p) => p.id === parentId) || null,
    [pages, parentId]
  );

  const blankTemplates = useMemo(
    () => DOC_STARTER_TEMPLATES.filter((t) => t.isBlank && (typeFilter === "all" || t.docType === typeFilter)),
    [typeFilter]
  );

  const starterTemplates = useMemo(
    () => filterDocTemplates(DOC_STARTER_TEMPLATES.filter((t) => !t.isBlank), { typeFilter, query }),
    [typeFilter, query]
  );

  if (!open) return null;

  async function handleSelectTemplate(tpl: DocStarterTemplate) {
    if (submittingId) return;
    setSubmittingId(tpl.id);
    setError("");

    const trimmedTitle = title.trim();
    const resolvedTitle = trimmedTitle
      ? trimmedTitle
      : tpl.isBlank && parentId && tpl.docType === "doc"
        ? "Sub-page"
        : tpl.defaultTitle;

    const resolvedIcon = iconOverride === "auto" ? tpl.icon : iconOverride;

    try {
      await onCreate({
        title: resolvedTitle,
        icon: resolvedIcon,
        docType: tpl.docType,
        parentId: parentId || null,
        contentJson: tpl.createContent(),
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create item");
      setSubmittingId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !submittingId && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-create-modal-title"
    >
      <div
        className="w-full max-w-2xl max-h-[92vh] sm:max-h-[86vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-[#0d0d12] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-zinc-200 shrink-0" />
              <h2 id="doc-create-modal-title" className="text-[15px] font-semibold text-white truncate">
                {selectedParent ? `New Item in "${selectedParent.title}"` : "New Document or Sheet"}
              </h2>
            </div>
            <p className="text-[12px] text-zinc-400 mt-0.5">
              Start blank or launch from a ready-to-edit Doc or Excel Sheet template.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(submittingId)}
            aria-label="Close create dialog"
            className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-200">
              {error}
            </div>
          )}

          {/* Optional Title, Placement & Icon */}
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/40 p-3.5 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-7">
                <label htmlFor="doc-create-title" className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Title (optional)
                </label>
                <input
                  id="doc-create-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Leave empty to use template title..."
                  className="w-full h-10 rounded-xl border border-zinc-800 bg-zinc-950 px-3 text-[13px] text-white placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-5">
                <label htmlFor="doc-create-parent" className="block text-[11px] font-medium text-zinc-400 mb-1">
                  Location
                </label>
                <div className="relative flex items-center">
                  <FolderTree className="w-3.5 h-3.5 text-zinc-400 absolute left-3 pointer-events-none" />
                  <select
                    id="doc-create-parent"
                    value={parentId}
                    onChange={(e) => setParentId(e.target.value)}
                    className="w-full h-10 rounded-xl border border-zinc-800 bg-zinc-950 pl-8 pr-3 text-[13px] text-zinc-200 focus:border-zinc-500 focus:outline-none"
                  >
                    <option value="">Top-level (Root)</option>
                    {parentOptions.map(({ page, depth }) => (
                      <option key={page.id} value={page.id}>
                        {`${"— ".repeat(depth)}${page.title}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-zinc-500">
                Click any Blank card or Template below to create immediately.
              </span>
              <div className="flex items-center gap-2">
                <label htmlFor="doc-create-icon" className="text-[11px] text-zinc-400">
                  Icon:
                </label>
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1">
                  <PageIcon
                    icon={iconOverride === "auto" ? (typeFilter === "sheet" ? "sheet" : "doc") : iconOverride}
                    docType={typeFilter === "sheet" ? "sheet" : "doc"}
                    className="w-3.5 h-3.5"
                  />
                  <select
                    id="doc-create-icon"
                    value={iconOverride}
                    onChange={(e) => setIconOverride(e.target.value)}
                    className="bg-transparent text-[12px] text-zinc-200 focus:outline-none cursor-pointer"
                  >
                    <option value="auto">Auto (Default)</option>
                    {PAGE_ICON_OPTIONS.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Quick Start Blank Section */}
          {!query.trim() && blankTemplates.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-0.5">
                Start Blank
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {blankTemplates.map((tpl) => {
                  const isSheet = tpl.docType === "sheet";
                  const busy = submittingId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={Boolean(submittingId)}
                      onClick={() => handleSelectTemplate(tpl)}
                      className={`group text-left rounded-xl border p-3.5 transition flex items-start gap-3 disabled:opacity-60 ${
                        isSheet
                          ? "border-emerald-500/25 bg-emerald-500/[0.06] hover:bg-emerald-500/[0.12] hover:border-emerald-500/45"
                          : "border-zinc-800 bg-zinc-900/70 hover:bg-zinc-900 hover:border-zinc-600"
                      }`}
                    >
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                          isSheet
                            ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                            : "border-zinc-700 bg-zinc-800 text-white"
                        }`}
                      >
                        {isSheet ? <FileSpreadsheet className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-white">
                            {busy ? "Creating..." : tpl.name}
                          </span>
                          <Plus className="w-3.5 h-3.5 text-zinc-400 group-hover:text-white shrink-0" />
                        </div>
                        <p className="text-[12px] text-zinc-400 mt-0.5 line-clamp-2">{tpl.description}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Filter + Search + Starter Templates */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900/60 p-1 w-fit">
                {(
                  [
                    { key: "all", label: "All Templates" },
                    { key: "doc", label: "Docs" },
                    { key: "sheet", label: "Excel Sheets" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTypeFilter(item.key)}
                    className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition ${
                      typeFilter === item.key
                        ? "bg-white text-zinc-950 shadow-sm"
                        : "text-zinc-300 hover:text-white hover:bg-zinc-800/80"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 sm:max-w-[230px]">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter templates..."
                  aria-label="Filter starter templates"
                  className="w-full h-9 rounded-xl border border-zinc-800 bg-zinc-950 pl-8 pr-3 text-[12px] text-white placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

            {starterTemplates.length === 0 ? (
              <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-6 text-center text-[13px] text-zinc-400">
                No templates match &ldquo;{query}&rdquo;.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {starterTemplates.map((tpl) => {
                  const isSheet = tpl.docType === "sheet";
                  const busy = submittingId === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      disabled={Boolean(submittingId)}
                      onClick={() => handleSelectTemplate(tpl)}
                      className="group text-left rounded-xl border border-zinc-800/90 bg-zinc-900/50 hover:bg-zinc-900 hover:border-zinc-600 p-3.5 transition flex flex-col justify-between gap-2.5 disabled:opacity-60"
                    >
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg border border-zinc-800 bg-zinc-950 flex items-center justify-center shrink-0">
                          <PageIcon icon={tpl.icon} docType={tpl.docType} className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13px] font-semibold text-white truncate">
                              {busy ? "Creating..." : tpl.name}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border ${
                                isSheet
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-zinc-700 bg-zinc-800/80 text-zinc-300"
                              }`}
                            >
                              {isSheet ? "Sheet" : "Doc"}
                            </span>
                          </div>
                          <p className="text-[12px] text-zinc-400 mt-1 line-clamp-2">{tpl.description}</p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-zinc-500 pt-1 border-t border-zinc-800/60">
                        <span>{tpl.category}</span>
                        <span className="inline-flex items-center gap-1 text-zinc-300 group-hover:text-white font-medium">
                          Use template <ArrowRight className="w-3 h-3" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
