"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Check, Clock, Keyboard, RotateCcw, Save, Settings, X } from "lucide-react";
import {
  AUTO_SAVE_DELAY_OPTIONS,
  AUTO_SAVE_SETTINGS_EVENT,
  DEFAULT_AUTO_SAVE_SETTINGS,
  getSaveShortcutLabel,
  readAutoSaveSettings,
  resolveSaveIndicator,
  writeAutoSaveSettings,
  type AutoSaveSettings,
} from "@/lib/autoSaveSettings";

export interface SaveToastPayload {
  id: number;
  mode: "auto" | "manual";
  title: string;
  time: string;
}

export function useAutoSavePreferences(userId?: string) {
  const [settings, setSettings] = useState<AutoSaveSettings>(() => readAutoSaveSettings(userId));

  useEffect(() => {
    setSettings(readAutoSaveSettings(userId));
    function onCustom(e: Event) {
      const custom = e as CustomEvent<AutoSaveSettings>;
      if (custom.detail) {
        setSettings(custom.detail);
      } else {
        setSettings(readAutoSaveSettings(userId));
      }
    }
    function onStorage() {
      setSettings(readAutoSaveSettings(userId));
    }
    window.addEventListener(AUTO_SAVE_SETTINGS_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(AUTO_SAVE_SETTINGS_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId]);

  function updateSettings(patch: Partial<AutoSaveSettings>) {
    const updated = writeAutoSaveSettings(patch, userId);
    setSettings(updated);
    return updated;
  }

  return { settings, updateSettings };
}

export function TopSaveStatusPill({
  userId,
  canEdit,
  saving,
  dirty,
  lastSaveMode,
  savedAt,
  error,
  settings,
  onUpdateSettings,
  onOpenFullSettings,
}: {
  userId?: string;
  canEdit: boolean;
  saving: boolean;
  dirty: boolean;
  lastSaveMode: "manual" | "auto" | null;
  savedAt: string;
  error?: string;
  settings: AutoSaveSettings;
  onUpdateSettings: (patch: Partial<AutoSaveSettings>) => void;
  onOpenFullSettings?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const updateCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const menuWidth = Math.min(288, window.innerWidth - 16);
    let left = rect.right - menuWidth;
    if (left < 8) left = rect.left;
    if (left + menuWidth > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuWidth - 8);
    }
    const approxHeight = 290;
    let top = rect.bottom + 8;
    if (top + approxHeight > window.innerHeight - 8 && rect.top - approxHeight - 8 >= 8) {
      top = rect.top - approxHeight - 8;
    }
    setCoords({ top, left });
  }, []);

  useEffect(() => {
    if (!open) return;
    updateCoords();
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", updateCoords);
    window.addEventListener("scroll", updateCoords, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", updateCoords);
      window.removeEventListener("scroll", updateCoords, true);
    };
  }, [open, updateCoords]);

  const indicator = resolveSaveIndicator({
    canEdit,
    saving,
    dirty,
    autoSaveEnabled: settings.enabled,
    delaySeconds: settings.delaySeconds,
    lastSaveMode,
    savedAt,
    error,
  });

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => canEdit && setOpen((v) => !v)}
        disabled={!canEdit}
        title={canEdit ? `${indicator.detail} — Click to configure Auto-Save` : indicator.detail}
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition ${indicator.badgeClass} ${
          canEdit ? "cursor-pointer hover:brightness-110" : "cursor-default"
        }`}
      >
        <span className={`w-2 h-2 rounded-full shrink-0 ${indicator.dotClass}`} />
        <span className="whitespace-nowrap">{indicator.label}</span>
        {canEdit && <Settings className="w-3 h-3 opacity-70 shrink-0" />}
      </button>

      {open && canEdit && coords && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[200] w-72 max-w-[calc(100vw-16px)] rounded-2xl border border-zinc-700 bg-[#101016] p-3.5 shadow-2xl space-y-3 text-xs"
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
              <span className="font-semibold text-white">Auto-Save &amp; Notifications</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close auto-save menu"
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-medium text-zinc-100">Auto-Save</p>
                <p className="text-[11px] text-zinc-400">
                  {settings.enabled
                    ? `Saves automatically ${settings.delaySeconds}s after edits`
                    : "Manual save only (Save button / shortcut)"}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.enabled}
                onClick={() => onUpdateSettings({ enabled: !settings.enabled })}
                className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                  settings.enabled
                    ? "bg-emerald-500 text-zinc-950"
                    : "bg-zinc-800 text-zinc-300 border border-zinc-700"
                }`}
              >
                {settings.enabled ? "ON" : "OFF"}
              </button>
            </div>

            {settings.enabled && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-400">
                  Auto-Save Delay After Typing
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {AUTO_SAVE_DELAY_OPTIONS.map((opt) => (
                    <button
                      key={opt.seconds}
                      type="button"
                      onClick={() => onUpdateSettings({ delaySeconds: opt.seconds })}
                      className={`rounded-lg border px-2 py-1 text-[11px] transition ${
                        settings.delaySeconds === opt.seconds
                          ? "border-white bg-white text-zinc-950 font-semibold"
                          : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600"
                      }`}
                    >
                      {opt.seconds}s
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-800/80">
              <span className="text-[11.5px] text-zinc-200">Manual save toast</span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.showToastNotification}
                onClick={() =>
                  onUpdateSettings({ showToastNotification: !settings.showToastNotification })
                }
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  settings.showToastNotification
                    ? "bg-sky-500/25 border border-sky-400/50 text-sky-200"
                    : "bg-zinc-800 border border-zinc-700 text-zinc-400"
                }`}
              >
                {settings.showToastNotification ? "ON" : "OFF"}
              </button>
            </div>

            {onOpenFullSettings && userId && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenFullSettings();
                }}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 py-1.5 text-[11px] font-medium text-zinc-200 transition"
              >
                Open Full Editor Settings
              </button>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

export function ManualSaveButton({
  saving,
  dirty,
  justSaved,
  compact = false,
  onSave,
}: {
  saving: boolean;
  dirty: boolean;
  justSaved: boolean;
  compact?: boolean;
  onSave: () => void;
}) {
  const shortcut = getSaveShortcutLabel();
  const showSavedState = !saving && !dirty;

  return (
    <button
      type="button"
      onClick={onSave}
      disabled={saving}
      title={`Save now (${shortcut})`}
      className={`inline-flex items-center font-semibold transition disabled:opacity-50 ${
        compact ? "h-8 gap-1.5 rounded-lg px-2.5 text-xs" : "gap-2 rounded-xl px-3.5 py-2 text-[13px]"
      } ${
        dirty
          ? "bg-amber-400 hover:bg-amber-300 text-zinc-950 shadow-sm"
          : showSavedState
            ? justSaved
              ? "border border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
              : "border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300"
            : "bg-white hover:bg-zinc-200 text-zinc-950"
      }`}
    >
      {saving ? (
        <>
          <Save className={compact ? "w-3.5 h-3.5" : "w-4 h-4"} />
          <span>Saving...</span>
        </>
      ) : dirty ? (
        <>
          <Save className={compact ? "w-3.5 h-3.5" : "w-4 h-4"} />
          <span>Save</span>
          <kbd className="hidden sm:inline-block rounded bg-black/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold">
            {shortcut}
          </kbd>
        </>
      ) : (
        <>
          <Check className={compact ? "w-3.5 h-3.5 text-emerald-400" : "w-4 h-4 text-emerald-400"} />
          <span>Saved</span>
          <kbd className="hidden sm:inline-block rounded border border-emerald-500/30 bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300/90">
            {shortcut}
          </kbd>
        </>
      )}
    </button>
  );
}

export function SaveNotificationToast({
  toast,
  onDismiss,
}: {
  toast: SaveToastPayload | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const shortcut = getSaveShortcutLabel();
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 rounded-2xl border border-emerald-500/40 bg-[#0d1411]/95 backdrop-blur-md px-4 py-2.5 text-xs text-zinc-100 shadow-2xl"
    >
      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0" />
      <div className="min-w-0">
        <p className="font-semibold text-emerald-200 truncate max-w-[260px]">
          {toast.mode === "auto" ? "Auto-saved" : `Saved (${shortcut})`} · {toast.title}
        </p>
        <p className="text-[11px] text-zinc-400">All changes synced at {toast.time}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss save notification"
        className="p-1 text-zinc-400 hover:text-white shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function AutoSavePreferencesPanel({ userId }: { userId?: string }) {
  const { settings, updateSettings } = useAutoSavePreferences(userId);
  const shortcut = getSaveShortcutLabel();

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">Docs &amp; Sheets Auto-Save</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Choose whether edits save automatically after a pause or only when you manually press Save.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            onClick={() => updateSettings({ enabled: !settings.enabled })}
            className={`min-w-[84px] rounded-xl px-4 py-2 text-xs font-semibold transition ${
              settings.enabled
                ? "bg-emerald-500 text-zinc-950"
                : "border border-zinc-700 bg-zinc-800 text-zinc-200"
            }`}
          >
            {settings.enabled ? "Auto-Save ON" : "Auto-Save OFF"}
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
            <Clock className="w-4 h-4 text-sky-400" />
            <span>Auto-Save Delay (after you pause typing)</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {AUTO_SAVE_DELAY_OPTIONS.map((opt) => {
              const active = settings.delaySeconds === opt.seconds;
              return (
                <button
                  key={opt.seconds}
                  type="button"
                  disabled={!settings.enabled}
                  onClick={() => updateSettings({ delaySeconds: opt.seconds })}
                  className={`rounded-xl border px-3 py-2 text-xs font-medium transition disabled:opacity-40 ${
                    active
                      ? "border-white bg-white text-zinc-950 font-semibold"
                      : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-600"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-zinc-800/80">
          <div className="flex items-start gap-2.5">
            <Bell className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-zinc-100">Manual Save Confirmation Toast</p>
              <p className="text-xs text-zinc-400">
                Show a brief confirmation toast when you press Save or shortcut (auto-save stays silent).
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.showToastNotification}
            onClick={() =>
              updateSettings({ showToastNotification: !settings.showToastNotification })
            }
            className={`rounded-xl px-4 py-1.5 text-xs font-semibold transition ${
              settings.showToastNotification
                ? "bg-sky-500/20 border border-sky-400/50 text-sky-200"
                : "border border-zinc-700 bg-zinc-800 text-zinc-300"
            }`}
          >
            {settings.showToastNotification ? "Notifications ON" : "Notifications OFF"}
          </button>
        </div>

        <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-4 space-y-2 text-xs text-zinc-300">
          <div className="flex items-center gap-2 font-semibold text-white">
            <Keyboard className="w-4 h-4 text-zinc-300" />
            <span>Status Indicators &amp; Shortcut</span>
          </div>
          <ul className="space-y-1.5 text-zinc-400">
            <li className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shrink-0" />
              <span>
                <strong className="text-amber-200">Yellow marker</strong> at the top means you have unsaved edits.
              </span>
            </li>
            <li className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
              <span>
                <strong className="text-emerald-200">Green marker + Saved button</strong> confirms your work is safely synced.
              </span>
            </li>
            <li className="flex items-center gap-2">
              <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                {shortcut}
              </kbd>
              <span>saves immediately anytime in Docs or Sheets.</span>
            </li>
          </ul>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => updateSettings(DEFAULT_AUTO_SAVE_SETTINGS)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-300 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Starter Defaults (Auto-Save ON · 3s)
          </button>
        </div>
      </div>
    </div>
  );
}
