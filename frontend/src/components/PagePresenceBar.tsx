"use client";

import React, { useEffect, useRef, useState } from "react";
import { Pencil, Eye } from "lucide-react";

export interface PageEditorPresence {
  user_id: string;
  username: string;
  display_name: string;
  color: string;
  editing: boolean;
  section?: string;
  updated_at: number;
}

const COLLAB_COLORS = [
  "#10b981", // emerald
  "#38bdf8", // sky
  "#f59e0b", // amber
  "#a855f7", // purple
  "#f43f5e", // rose
  "#6366f1", // indigo
  "#14b8a6", // teal
  "#ec4899", // pink
];

export function pickCollaboratorColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

function initialsOf(name: string): string {
  const parts = (name || "?").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function PagePresenceBar({
  editors,
  currentUserId,
}: {
  editors: PageEditorPresence[];
  currentUserId?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const others = editors.filter((ed) => !currentUserId || ed.user_id !== currentUserId);
  if (others.length === 0) return null;

  const activeEditors = others.filter((ed) => ed.editing);
  const primary = activeEditors[0] || others[0];
  const primaryColor = primary.color || pickCollaboratorColor(primary.user_id);

  const label =
    activeEditors.length === 1
      ? `${activeEditors[0].display_name.split(" ")[0]} editing`
      : activeEditors.length > 1
        ? `${activeEditors.length} editing`
        : others.length === 1
          ? `${others[0].display_name.split(" ")[0]} viewing`
          : `${others.length} viewing`;

  return (
    <div ref={rootRef} className="relative inline-flex items-center shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={others
          .map((e) => `${e.display_name} (${e.editing ? "editing" : "viewing"}${e.section ? ` · ${e.section}` : ""})`)
          .join("\n")}
        className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700/90 bg-zinc-900/90 hover:bg-zinc-800 px-1.5 py-0.5 pr-2.5 text-[11px] font-medium text-zinc-100 transition cursor-pointer"
        style={activeEditors.length > 0 ? { borderColor: `${primaryColor}70` } : undefined}
      >
        <span className="flex -space-x-1.5">
          {others.slice(0, 3).map((ed) => {
            const c = ed.color || pickCollaboratorColor(ed.user_id);
            return (
              <span
                key={ed.user_id}
                style={{ borderColor: c, backgroundColor: `${c}28`, color: "#fff" }}
                className="relative inline-flex items-center justify-center w-5 h-5 rounded-full border-[1.5px] text-[9px] font-bold"
              >
                {initialsOf(ed.display_name || ed.username)}
                {ed.editing && (
                  <span
                    style={{ backgroundColor: c }}
                    className="absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-2 ring-zinc-950 animate-pulse"
                  />
                )}
              </span>
            );
          })}
          {others.length > 3 && (
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full border border-zinc-700 bg-zinc-800 text-[9px] font-semibold text-zinc-200">
              +{others.length - 3}
            </span>
          )}
        </span>
        <span className="whitespace-nowrap hidden sm:inline">
          {activeEditors.length > 0 ? (
            <span style={{ color: primaryColor }}>{label}</span>
          ) : (
            <span className="text-zinc-300">{label}</span>
          )}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-[180] w-64 rounded-2xl border border-zinc-700 bg-[#101016] p-2.5 shadow-2xl space-y-1.5 text-xs">
          <div className="flex items-center justify-between px-1.5 pb-1.5 border-b border-zinc-800/80">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400">
              Active Here ({others.length})
            </span>
            {activeEditors.length > 0 && (
              <span className="text-[10px] font-medium text-emerald-300">
                {activeEditors.length} editing
              </span>
            )}
          </div>
          <div className="space-y-1 max-h-56 overflow-y-auto">
            {others.map((ed) => {
              const c = ed.color || pickCollaboratorColor(ed.user_id);
              return (
                <div
                  key={ed.user_id}
                  className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 bg-zinc-900/60 border border-zinc-800/60"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      style={{ borderColor: c, backgroundColor: `${c}26` }}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-full border text-[10px] font-bold text-white shrink-0"
                    >
                      {initialsOf(ed.display_name || ed.username)}
                    </span>
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-100 truncate">{ed.display_name}</p>
                      <p className="text-[10.5px] text-zinc-400 truncate">
                        {ed.editing ? (
                          <span style={{ color: c }}>
                            Editing{ed.section ? ` · ${ed.section}` : "..."}
                          </span>
                        ) : (
                          <span>Viewing{ed.section ? ` · ${ed.section}` : ""}</span>
                        )}
                      </p>
                    </div>
                  </div>
                  {ed.editing ? (
                    <Pencil className="w-3.5 h-3.5 shrink-0" style={{ color: c }} />
                  ) : (
                    <Eye className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Subtle glowing highlight strip rendered along the top of the editor canvas when another teammate is actively editing. */
export function ActiveEditingHighlightBanner({
  editors,
  currentUserId,
}: {
  editors: PageEditorPresence[];
  currentUserId?: string;
}) {
  const active = editors.filter(
    (ed) => ed.editing && (!currentUserId || ed.user_id !== currentUserId)
  );
  if (active.length === 0) return null;
  const lead = active[0];
  const color = lead.color || pickCollaboratorColor(lead.user_id);

  return (
    <div
      style={{
        borderBottomColor: `${color}66`,
        background: `linear-gradient(90deg, ${color}1f 0%, rgba(15,15,20,0.4) 100%)`,
      }}
      className="shrink-0 flex items-center justify-between gap-2 px-4 sm:px-6 py-1.5 border-b text-xs transition-all"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          style={{ backgroundColor: color }}
          className="w-2 h-2 rounded-full shrink-0 animate-pulse"
        />
        <span className="truncate text-zinc-200">
          <strong style={{ color }}>{lead.display_name}</strong>
          {active.length > 1 ? ` and ${active.length - 1} other${active.length - 1 === 1 ? "" : "s"}` : ""}{" "}
          {active.length > 1 ? "are" : "is"} editing now
          {lead.section ? (
            <span className="ml-1.5 rounded bg-zinc-900/90 border border-zinc-700/80 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
              {lead.section}
            </span>
          ) : null}
        </span>
      </div>
      <span
        style={{ color, borderColor: `${color}55` }}
        className="shrink-0 hidden sm:inline-flex items-center gap-1 rounded-full border bg-zinc-950/60 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide"
      >
        <Pencil className="w-2.5 h-2.5" /> Live
      </span>
    </div>
  );
}
