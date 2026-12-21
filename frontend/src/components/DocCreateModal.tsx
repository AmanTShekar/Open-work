"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Search,
  Shield,
  Sparkles,
  User,
  X,
} from "lucide-react";
import {
  DOC_STARTER_TEMPLATES,
  filterDocTemplates,
  getDocTemplateById,
  type DocStarterTemplate,
  type DocTemplateType,
} from "@/lib/docTemplates";
import {
  describePagePlacement,
  summarizePageEditRights,
  summarizePageVisibility,
  type PageAccessConfig,
} from "@/lib/pageAccess";
import type { PageDTO, RoleDTO } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { PageAccessEditor } from "./PageAccessEditor";
import { PAGE_ICON_OPTIONS, PageIcon } from "./PageIcon";

export interface DocCreateRequest {
  title: string;
  icon: string;
  docType: "doc" | "sheet";
  parentId: string | null;
  contentJson: Record<string, unknown>;
  accessScope: "group" | "role_level" | "author_only";
  minRolePosition: number;
  allowedRoleIDs: string[];
  editScope: "group" | "roles" | "author_only";
  editMinRolePosition: number;
  editRoleIDs: string[];
}

interface DocCreateModalProps {
  open: boolean;
  pages: PageDTO[];
  roles?: RoleDTO[];
  authorHandle?: string;
  initialParentId?: string | null;
  initialFilter?: "all" | DocTemplateType;
  initialTemplateId?: string;
  onClose: () => void;
  onCreate: (payload: DocCreateRequest) => Promise<void>;
}

const DEFAULT_ACCESS_CONFIG: PageAccessConfig = {
  parentId: null,
  accessScope: "group",
  minRolePosition: 0,
  allowedRoleIDs: [],
  editScope: "group",
  editMinRolePosition: 0,
  editRoleIDs: [],
};

export function DocCreateModal({
  open,
  pages,
  roles = [],
  authorHandle,
  initialParentId = null,
  initialFilter = "all",
  initialTemplateId = "blank-doc",
  onClose,
  onCreate,
}: DocCreateModalProps) {
  const [selectedTplId, setSelectedTplId] = useState<string>(initialTemplateId);
  const [title, setTitle] = useState("");
  const [iconOverride, setIconOverride] = useState<string>("auto");
  const [typeFilter, setTypeFilter] = useState<"all" | DocTemplateType>(initialFilter);
  const [query, setQuery] = useState("");
  const [showTemplates, setShowTemplates] = useState(false);
  const [showAccessSection, setShowAccessSection] = useState(false);
  const [accessConfig, setAccessConfig] = useState<PageAccessConfig>(DEFAULT_ACCESS_CONFIG);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const startTplId =
      initialTemplateId ||
      (initialFilter === "sheet" ? "blank-sheet" : "blank-doc");
    const tpl = getDocTemplateById(startTplId) || DOC_STARTER_TEMPLATES[0];
    setSelectedTplId(tpl.id);
    setTitle(tpl.isBlank ? "" : tpl.defaultTitle);
    setIconOverride("auto");
    setTypeFilter(initialFilter);
    setQuery("");
    setShowTemplates(startTplId === "browse" || (!tpl.isBlank && initialFilter === "all"));
    setShowAccessSection(false);
    setAccessConfig({ ...DEFAULT_ACCESS_CONFIG, parentId: initialParentId || null });
    setSubmitting(false);
    setError("");
    const timer = setTimeout(() => titleInputRef.current?.focus(), 40);
    return () => clearTimeout(timer);
  }, [open, initialParentId, initialFilter, initialTemplateId]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, submitting]);

  const activeTemplate = useMemo(
    () => getDocTemplateById(selectedTplId) || DOC_STARTER_TEMPLATES[0],
    [selectedTplId]
  );

  const selectedParent = useMemo(
    () => pages.find((p) => p.id === accessConfig.parentId) || null,
    [pages, accessConfig.parentId]
  );

  const starterTemplates = useMemo(
    () =>
      filterDocTemplates(
        DOC_STARTER_TEMPLATES.filter((t) => !t.isBlank),
        { typeFilter, query }
      ),
    [typeFilter, query]
  );

  if (!open) return null;

  const isSheet = activeTemplate.docType === "sheet";
  const visSummary = summarizePageVisibility(accessConfig, roles);
  const editSummary = summarizePageEditRights(accessConfig, roles, authorHandle);
  const placementText = describePagePlacement(accessConfig.parentId, pages);

  function pickTemplate(tpl: DocStarterTemplate) {
    setSelectedTplId(tpl.id);
    setError("");
    if (tpl.isBlank) {
      if (!title.trim() || DOC_STARTER_TEMPLATES.some((t) => t.defaultTitle === title.trim())) {
        setTitle("");
      }
    } else if (!title.trim() || DOC_STARTER_TEMPLATES.some((t) => t.defaultTitle === title.trim())) {
      setTitle(tpl.defaultTitle);
    }
    titleInputRef.current?.focus();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError(`Please enter a name for this ${isSheet ? "Spreadsheet" : "Document"} first.`);
      titleInputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError("");
    const resolvedIcon = iconOverride === "auto" ? activeTemplate.icon : iconOverride;

    try {
      await onCreate({
        title: cleanTitle,
        icon: resolvedIcon,
        docType: activeTemplate.docType,
        parentId: accessConfig.parentId || null,
        contentJson: activeTemplate.createContent(),
        accessScope: accessConfig.accessScope,
        minRolePosition: accessConfig.minRolePosition,
        allowedRoleIDs: accessConfig.allowedRoleIDs,
        editScope: accessConfig.editScope,
        editMinRolePosition: accessConfig.editMinRolePosition,
        editRoleIDs: accessConfig.editRoleIDs,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create item");
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !submitting && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="doc-create-modal-title"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl max-h-[92vh] sm:max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-[#0d0d12] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <PageIcon
                icon={iconOverride === "auto" ? activeTemplate.icon : iconOverride}
                docType={activeTemplate.docType}
                className="w-4 h-4"
              />
              <h2 id="doc-create-modal-title" className="text-[15px] font-semibold text-white truncate">
                {selectedParent
                  ? `Create in "${selectedParent.title}"`
                  : isSheet
                    ? "Create New Spreadsheet"
                    : "Create New Document"}
              </h2>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide border ${
                  isSheet
                    ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                    : "border-zinc-700 bg-zinc-800 text-zinc-200"
                }`}
              >
                {activeTemplate.isBlank ? (isSheet ? "Spreadsheet" : "Document") : activeTemplate.name}
              </span>
            </div>
            <p className="text-[12px] text-zinc-400 mt-0.5">
              Choose type, name it clearly, and assign where it appears and who has edit rights.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close create dialog"
            className="p-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-[13px] text-red-200">
              {error}
            </div>
          )}

          {/* Step 1: Type Switcher + Explicit Naming */}
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/45 p-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  {
                    id: "blank-doc",
                    title: "Document",
                    sub: "Notes, specs, tasks & checklists",
                    Icon: FileText,
                    active: !isSheet && activeTemplate.isBlank,
                    emerald: false,
                  },
                  {
                    id: "blank-sheet",
                    title: "Spreadsheet",
                    sub: "Formulas, tables & .xlsx export",
                    Icon: FileSpreadsheet,
                    active: isSheet && activeTemplate.isBlank,
                    emerald: true,
                  },
                ] as const
              ).map((choice) => {
                const tpl = getDocTemplateById(choice.id)!;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    onClick={() => pickTemplate(tpl)}
                    className={`text-left rounded-xl border p-3 transition flex items-start gap-2.5 ${
                      choice.active
                        ? choice.emerald
                          ? "border-emerald-400/60 bg-emerald-500/12 text-white"
                          : "border-white/75 bg-white/[0.08] text-white"
                        : "border-zinc-800 bg-zinc-950/60 text-zinc-300 hover:border-zinc-700"
                    }`}
                  >
                    <choice.Icon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        choice.emerald ? "text-emerald-400" : "text-zinc-200"
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold flex items-center gap-1.5">
                        <span>{choice.title}</span>
                        {choice.active && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">{choice.sub}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <div className="sm:col-span-8">
                <label htmlFor="doc-create-title" className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                  {isSheet ? "Spreadsheet Name *" : "Document Name *"}
                </label>
                <input
                  ref={titleInputRef}
                  id="doc-create-title"
                  type="text"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder={
                    isSheet
                      ? "e.g., Q1 Budget Tracker or Sprint Schedule"
                      : accessConfig.parentId
                        ? "e.g., Meeting Notes or Technical Spec"
                        : "e.g., Product Roadmap or Team Handbook"
                  }
                  className="w-full h-10 rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-[13px] text-white placeholder:text-zinc-500 focus:border-white focus:outline-none"
                />
              </div>

              <div className="sm:col-span-4">
                <label htmlFor="doc-create-icon" className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                  Icon
                </label>
                <div className="flex items-center gap-2 h-10 rounded-xl border border-zinc-800 bg-zinc-950 pl-2.5 pr-1">
                  <PageIcon
                    icon={iconOverride === "auto" ? activeTemplate.icon : iconOverride}
                    docType={activeTemplate.docType}
                    className="w-4 h-4 shrink-0"
                  />
                  <CustomSelect
                    id="doc-create-icon"
                    ariaLabel="Document or Sheet Icon"
                    variant="ghost"
                    size="xs"
                    value={iconOverride}
                    onChange={setIconOverride}
                    options={[
                      { value: "auto", label: "Auto (Template)" },
                      ...PAGE_ICON_OPTIONS.map((opt) => ({
                        value: opt.key,
                        label: opt.label,
                      })),
                    ]}
                    className="flex-1 min-w-0"
                    triggerClassName="w-full"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Step 2: Quick Presets for Access & Edit Rights + Expandable Full Editor */}
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/35 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-zinc-400 mr-1">
                  Access &amp; Placement:
                </span>
                <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-200">
                  {placementText}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-300">
                  <Shield className="w-3 h-3 text-indigo-400" />
                  {visSummary.shortLabel}
                </span>
                <span className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-300">
                  {accessConfig.editScope === "author_only" ? (
                    <Lock className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <User className="w-3 h-3 text-sky-400" />
                  )}
                  Edit: {editSummary.shortLabel}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowAccessSection((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition"
              >
                <span>{showAccessSection ? "Hide Settings" : "Configure Rights & Location"}</span>
                <ChevronDown className={`w-3.5 h-3.5 transition ${showAccessSection ? "rotate-180" : ""}`} />
              </button>
            </div>

            {showAccessSection && (
              <div className="pt-2 border-t border-zinc-800/80">
                <PageAccessEditor
                  value={accessConfig}
                  onChange={setAccessConfig}
                  pages={pages}
                  roles={roles}
                  authorHandle={authorHandle}
                />
              </div>
            )}
          </div>

          {/* Step 3: Optional Starter Templates */}
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/25 p-3.5 space-y-3">
            <button
              type="button"
              onClick={() => setShowTemplates((v) => !v)}
              className="w-full flex items-center justify-between text-left"
            >
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>
                  Starter Templates {!activeTemplate.isBlank ? `(Selected: ${activeTemplate.name})` : "(Optional)"}
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 text-zinc-400 transition ${showTemplates ? "rotate-180" : ""}`} />
            </button>

            {showTemplates && (
              <div className="space-y-3 pt-1">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-950 p-1 w-fit">
                    {(
                      [
                        { key: "all", label: "All" },
                        { key: "doc", label: "Docs" },
                        { key: "sheet", label: "Spreadsheets" },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setTypeFilter(item.key)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                          typeFilter === item.key
                            ? "bg-white text-zinc-950 font-semibold"
                            : "text-zinc-300 hover:text-white"
                        }`}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative flex-1 sm:max-w-[210px]">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter templates..."
                      className="w-full h-8 rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {starterTemplates.map((tpl) => {
                    const tplIsSheet = tpl.docType === "sheet";
                    const selected = selectedTplId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => pickTemplate(tpl)}
                        className={`text-left rounded-xl border p-3 transition flex items-start gap-2.5 ${
                          selected
                            ? "border-white bg-white/[0.08]"
                            : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-600"
                        }`}
                      >
                        <div className="w-8 h-8 rounded-lg border border-zinc-800 bg-zinc-950 flex items-center justify-center shrink-0">
                          <PageIcon icon={tpl.icon} docType={tpl.docType} className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-semibold text-white truncate">{tpl.name}</span>
                            <span
                              className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase border ${
                                tplIsSheet
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-zinc-700 bg-zinc-800 text-zinc-300"
                              }`}
                            >
                              {tplIsSheet ? "Sheet" : "Doc"}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-2">{tpl.description}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Confirm */}
        <div className="px-5 py-3.5 border-t border-zinc-800/80 bg-zinc-950/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <span className="text-[11.5px] text-zinc-400">
            Creating <strong className="text-zinc-200">{isSheet ? "Spreadsheet" : "Document"}</strong>
            {title.trim() ? `: "${title.trim()}"` : ""}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                isSheet
                  ? "bg-emerald-400 hover:bg-emerald-300 text-zinc-950"
                  : "bg-white hover:bg-zinc-200 text-zinc-950"
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? "Creating..."
                  : isSheet
                    ? "Create Spreadsheet"
                    : "Create Document"}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
