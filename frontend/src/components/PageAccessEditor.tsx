"use client";

import React, { useMemo, useState } from "react";
import {
  Check,
  Edit3,
  FolderTree,
  Globe,
  Lock,
  Shield,
  SlidersHorizontal,
  User,
  X,
} from "lucide-react";
import {
  accessConfigFromPage,
  describePagePlacement,
  findGroupDocEditorRoles,
  summarizePageEditRights,
  summarizePageVisibility,
  type PageAccessConfig,
} from "@/lib/pageAccess";
import type { PageDTO, RoleDTO } from "@/lib/types";

function buildOrderedPages(pages: PageDTO[], excludeId?: string) {
  const byParent = new Map<string | null, PageDTO[]>();
  for (const p of pages) {
    if (excludeId && p.id === excludeId) continue;
    const key = p.parent_id ?? null;
    const list = byParent.get(key) || [];
    list.push(p);
    byParent.set(key, list);
  }
  const ordered: { page: PageDTO; depth: number }[] = [];
  function walk(parentId: string | null, depth: number) {
    if (depth >= 3) return;
    for (const child of byParent.get(parentId) || []) {
      ordered.push({ page: child, depth });
      walk(child.id, depth + 1);
    }
  }
  walk(null, 0);
  return ordered;
}

function toggleRoleId(ids: string[], targetId: string): string[] {
  return ids.includes(targetId) ? ids.filter((id) => id !== targetId) : [...ids, targetId];
}

export function PageAccessEditor({
  value,
  onChange,
  pages,
  roles,
  currentPageId,
  authorHandle,
}: {
  value: PageAccessConfig;
  onChange: (next: PageAccessConfig) => void;
  pages: PageDTO[];
  roles: RoleDTO[];
  currentPageId?: string;
  authorHandle?: string;
}) {
  const orderedParents = useMemo(
    () => buildOrderedPages(pages, currentPageId),
    [pages, currentPageId]
  );
  const sortedRoles = useMemo(() => [...roles].sort((a, b) => b.position - a.position), [roles]);
  const groupEditorRoles = useMemo(() => findGroupDocEditorRoles(roles), [roles]);

  const visSummary = summarizePageVisibility(value, roles);
  const editSummary = summarizePageEditRights(value, roles, authorHandle);

  return (
    <div className="space-y-3.5 text-xs">
      {/* Placement (Parent Folder) */}
      <div>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
          Where It Shows (Folder Location)
        </label>
        <div className="relative flex items-center">
          <FolderTree className="w-3.5 h-3.5 text-zinc-400 absolute left-3 pointer-events-none" />
          <select
            aria-label="Folder Location"
            value={value.parentId || ""}
            onChange={(e) => onChange({ ...value, parentId: e.target.value || null })}
            className="w-full h-9 rounded-xl border border-zinc-800 bg-zinc-950 pl-8 pr-3 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value="">Top-level (Docs &amp; Sheets root)</option>
            {orderedParents.map(({ page, depth }) => (
              <option key={page.id} value={page.id}>
                {`${"— ".repeat(depth)}${page.title}`}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Who Can View */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Who Can View
          </span>
          <span className="text-[11px] text-zinc-400 truncate max-w-[230px]">
            {visSummary.shortLabel}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { key: "group", label: "All Group", Icon: Globe },
              { key: "role_level", label: "Specific Roles", Icon: Shield },
              { key: "author_only", label: "Author Only", Icon: Lock },
            ] as const
          ).map(({ key, label, Icon }) => {
            const active = value.accessScope === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  const nextEdit = key === "author_only" ? "author_only" : value.editScope;
                  onChange({
                    ...value,
                    accessScope: key,
                    allowedRoleIDs: key === "role_level" ? value.allowedRoleIDs : [],
                    minRolePosition: key === "role_level" ? value.minRolePosition : 0,
                    editScope: nextEdit,
                  });
                }}
                className={`min-h-[34px] rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition ${
                  active
                    ? "border-white bg-white text-zinc-950 font-semibold"
                    : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900 hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {value.accessScope === "role_level" && (
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5 space-y-2">
            <span className="block text-[11px] text-zinc-400">
              Select which roles can view this item:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {sortedRoles.map((r) => {
                const picked = value.allowedRoleIDs.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...value,
                        allowedRoleIDs: toggleRoleId(value.allowedRoleIDs, r.id),
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                      picked
                        ? "border-indigo-400/60 bg-indigo-500/20 text-white font-semibold"
                        : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: r.color || "#94a3b8" }}
                    />
                    <span>{r.name}</span>
                    {picked && <Check className="w-3 h-3 text-indigo-300" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Who Can Edit */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Edit Rights
          </span>
          <span className="text-[11px] text-zinc-400 truncate max-w-[230px]">
            {editSummary.shortLabel}
          </span>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { key: "group", label: "Group Editors", Icon: Edit3 },
              { key: "roles", label: "Role Edit", Icon: Shield },
              { key: "author_only", label: "Author Only", Icon: User },
            ] as const
          ).map(({ key, label, Icon }) => {
            const disabled = value.accessScope === "author_only" && key !== "author_only";
            const active = value.editScope === key;
            return (
              <button
                key={key}
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange({
                    ...value,
                    editScope: key,
                    editRoleIDs: key === "roles" ? value.editRoleIDs : [],
                    editMinRolePosition: key === "roles" ? value.editMinRolePosition : 0,
                  })
                }
                className={`min-h-[34px] rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition disabled:opacity-40 ${
                  active
                    ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-100 font-semibold"
                    : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:bg-zinc-900 hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {value.editScope === "roles" && (
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5 space-y-2">
            <span className="block text-[11px] text-zinc-400">
              Select roles allowed to edit (all other viewers stay Read-Only):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {sortedRoles.map((r) => {
                const picked = value.editRoleIDs.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...value,
                        editRoleIDs: toggleRoleId(value.editRoleIDs, r.id),
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition ${
                      picked
                        ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100 font-semibold"
                        : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: r.color || "#94a3b8" }}
                    />
                    <span>{r.name}</span>
                    {picked && <Check className="w-3 h-3 text-emerald-300" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="rounded-xl border border-zinc-800/70 bg-zinc-900/50 px-3 py-2 text-[11.5px] text-zinc-300 leading-relaxed">
          {value.editScope === "author_only"
            ? authorHandle
              ? `Author Only (@${authorHandle}): only the author and Org Owner can edit. Other viewers will open it Read-Only.`
              : "Author Only: only you (the author) and Org Owner can edit. Other viewers will see Read-Only."
            : value.editScope === "roles"
              ? `${editSummary.label}. Members with other roles can view only.`
              : groupEditorRoles.length > 0
                ? `Editable by roles with Doc Edit access: ${groupEditorRoles.map((r) => r.name).join(", ")}.`
                : "Editable by group members with Edit Docs permission."}
        </p>
      </div>
    </div>
  );
}

export function PageAccessStatusStrip({
  page,
  pages,
  roles,
  canEdit,
  canConfigureAccess,
  onSaveAccess,
}: {
  page: PageDTO;
  pages: PageDTO[];
  roles: RoleDTO[];
  canEdit: boolean;
  canConfigureAccess: boolean;
  onSaveAccess?: (next: PageAccessConfig) => Promise<void>;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<PageAccessConfig>(() => accessConfigFromPage(page));
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");

  const cfg = accessConfigFromPage(page);
  const visSummary = summarizePageVisibility(cfg, roles);
  const editSummary = summarizePageEditRights(cfg, roles, page.author_username);
  const placementText = describePagePlacement(page.parent_id, pages);

  function openModal() {
    setDraft(accessConfigFromPage(page));
    setSaveErr("");
    setModalOpen(true);
  }

  async function handleSave() {
    if (!onSaveAccess || saving) return;
    setSaving(true);
    setSaveErr("");
    try {
      await onSaveAccess(draft);
      setModalOpen(false);
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : "Could not save access settings");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs border-b border-zinc-800/60">
        <div className="flex flex-wrap items-center gap-2 text-zinc-300">
          {page.author_username && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/75 px-2.5 py-1 text-[11px] text-zinc-200">
              <User className="w-3 h-3 text-zinc-400" />
              <span>
                {page.is_author ? `You (@${page.author_username})` : `Author: @${page.author_username}`}
              </span>
            </span>
          )}
          <span
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/75 px-2.5 py-1 text-[11px] text-zinc-300"
            title={visSummary.label}
          >
            <FolderTree className="w-3 h-3 text-zinc-400" />
            <span className="truncate max-w-[180px]">{placementText}</span>
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
              visSummary.tone === "private"
                ? "border-amber-500/35 bg-amber-500/12 text-amber-200"
                : visSummary.tone === "roles"
                  ? "border-indigo-500/35 bg-indigo-500/12 text-indigo-200"
                  : "border-zinc-800 bg-zinc-900/75 text-zinc-300"
            }`}
            title={visSummary.label}
          >
            {visSummary.tone === "private" ? (
              <Lock className="w-3 h-3 shrink-0" />
            ) : visSummary.tone === "roles" ? (
              <Shield className="w-3 h-3 shrink-0" />
            ) : (
              <Globe className="w-3 h-3 shrink-0" />
            )}
            <span>Shows: {visSummary.shortLabel}</span>
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
              !canEdit
                ? "border-amber-500/40 bg-amber-500/15 text-amber-200"
                : editSummary.tone === "author"
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-200"
                  : "border-zinc-800 bg-zinc-900/75 text-zinc-300"
            }`}
            title={editSummary.label}
          >
            <Edit3 className="w-3 h-3 shrink-0" />
            <span>
              {!canEdit ? `Read-Only (${editSummary.shortLabel})` : `Edit: ${editSummary.shortLabel}`}
            </span>
          </span>
        </div>

        {canConfigureAccess && onSaveAccess && (
          <button
            type="button"
            onClick={openModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-100 transition"
          >
            <SlidersHorizontal className="w-3 h-3 text-sky-400" />
            <span>Edit Rights &amp; Location</span>
          </button>
        )}
      </div>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => !saving && setModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Edit Rights & Location"
        >
          <div
            className="w-full max-w-lg rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-[#0d0d12] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-800/80">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Placement, Visibility &amp; Edit Rights
                </h3>
                <p className="text-xs text-zinc-400 truncate mt-0.5">{page.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                aria-label="Close"
                className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {saveErr && (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {saveErr}
              </div>
            )}

            <PageAccessEditor
              value={draft}
              onChange={setDraft}
              pages={pages}
              roles={roles}
              currentPageId={page.id}
              authorHandle={page.author_username}
            />

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={saving}
                className="rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={saving}
                className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
              >
                {saving ? "Saving..." : "Save Access & Placement"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
