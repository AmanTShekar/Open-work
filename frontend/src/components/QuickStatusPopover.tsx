"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Pencil, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { api } from "@/lib/api";
import {
  type ExpiryPreset,
  computeExpiryISO,
  formatStatusSourceLabel,
  mergePresenceSettings,
  resolveStatusHexColor,
} from "@/lib/presenceEngine";
import type { UserSummary } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { RoleBadge, RoleIdentityIcon } from "./IdentityBadges";
import {
  PersonalizedAvatar,
  STATUS_OPTIONS,
  SpecialTagCopyButton,
  StatusIndicatorGlyph,
} from "./UserProfileUI";

const QUICK_STATUS_PRESETS = ["Working on Q4 launch", "In deep work", "In a meeting", "Be right back"];

const EXPIRY_OPTIONS: { value: ExpiryPreset; label: string }[] = [
  { value: "none", label: "Don't clear" },
  { value: "30m", label: "30 minutes" },
  { value: "1h", label: "1 hour" },
  { value: "4h", label: "4 hours" },
  { value: "today", label: "Today" },
];

interface QuickStatusPopoverProps {
  user: UserSummary;
  myRoleName?: string;
  myRoleColor?: string;
  myRolePosition?: number;
  anchorRef?: React.RefObject<HTMLElement | null>;
  onUserUpdated: (updated: UserSummary) => void;
  onOpenProfileEditor: () => void;
  onOpenCustomization: () => void;
  onResetAutoStatus?: () => Promise<void>;
  onClose: () => void;
}

export function QuickStatusPopover({
  user,
  myRoleName,
  myRoleColor,
  myRolePosition,
  anchorRef,
  onUserUpdated,
  onOpenProfileEditor,
  onOpenCustomization,
  onResetAutoStatus,
  onClose,
}: QuickStatusPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ bottom: number; left: number; width: number; maxHeight: number } | null>(null);
  const [customDraft, setCustomDraft] = useState(user.custom_status || "");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>("none");
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);
  const [err, setErr] = useState("");

  const updateCoords = useCallback(() => {
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const el = anchorRef?.current;
    const margin = 10;
    const width = vw < 640 ? Math.min(340, vw - margin * 2) : 328;

    if (!el) {
      setCoords({
        bottom: margin + 64,
        left: margin,
        width,
        maxHeight: Math.max(240, vh - 88),
      });
      return;
    }

    const rect = el.getBoundingClientRect();
    let left = vw < 640 ? Math.max(margin, (vw - width) / 2) : rect.left;
    if (left + width > vw - margin) {
      left = Math.max(margin, vw - width - margin);
    }
    const bottom = Math.max(margin, vh - rect.top + 8);
    const maxHeight = Math.max(220, vh - bottom - margin);
    setCoords({ bottom, left, width, maxHeight });
  }, [anchorRef]);

  useEffect(() => {
    setCustomDraft(user.custom_status || "");
  }, [user.custom_status]);

  useEffect(() => {
    updateCoords();
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      if ((target as Element).closest?.('[role="listbox"]')) return;
      onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("resize", updateCoords);
    window.addEventListener("scroll", updateCoords, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("resize", updateCoords);
      window.removeEventListener("scroll", updateCoords, true);
    };
  }, [anchorRef, onClose, updateCoords]);

  async function persistPresence(
    nextStatus: UserSummary["status"],
    nextCustomRaw: string,
    overrideExpiry?: ExpiryPreset
  ) {
    const prevSnapshot = user;
    const trimmedCustom = nextCustomRaw.trim();
    const chosenExpiry = overrideExpiry ?? expiryPreset;
    const expiresAt = trimmedCustom ? computeExpiryISO(chosenExpiry) : null;

    setSaving(true);
    setErr("");
    setSavedFlag(false);
    onUserUpdated({
      ...user,
      status: nextStatus,
      custom_status: trimmedCustom,
      status_source: "manual",
      custom_status_expires_at: expiresAt,
    });
    try {
      const res = await api.updatePresence(nextStatus, trimmedCustom, {
        status_source: "manual",
        custom_status_expires_at: expiresAt,
      });
      if (res.user) {
        onUserUpdated(res.user);
      } else {
        onUserUpdated({
          ...prevSnapshot,
          status: res.status,
          custom_status: res.custom_status,
          status_source: "manual",
          custom_status_expires_at: expiresAt,
        });
      }
      setCustomDraft(trimmedCustom);
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 1800);
    } catch (e) {
      onUserUpdated(prevSnapshot);
      setErr(e instanceof Error ? e.message : "Failed to update status");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveCustomStatus(e: React.FormEvent) {
    e.preventDefault();
    await persistPresence(user.status, customDraft);
  }

  const settings = mergePresenceSettings(user.presence_settings, user.accent_color);
  const autoBadge = formatStatusSourceLabel(user.status_source);
  const banner = user.banner_color || "#1e1b4b";
  const accent = user.accent_color || "#6366f1";

  if (typeof document === "undefined" || !coords) return null;

  return createPortal(
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Status and availability"
      style={{
        borderColor: `${settings.active_color}55`,
        bottom: coords.bottom,
        left: coords.left,
        width: coords.width,
        maxHeight: coords.maxHeight,
      }}
      className="fixed z-[210] rounded-2xl border bg-zinc-950/98 backdrop-blur-md shadow-2xl text-zinc-100 overflow-y-auto overflow-x-hidden"
    >
      {/* Mini Banner Header */}
      <div
        style={{ background: `linear-gradient(135deg, ${banner} 0%, ${accent}66 100%)` }}
        className="h-14 px-3.5 flex items-center justify-end gap-2"
      >
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenCustomization();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/50 hover:bg-black/75 px-2.5 py-1 text-[11px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          title="Open Colors & Teams Auto-Rules"
        >
          <SlidersHorizontal className="w-3 h-3" /> Colors &amp; Rules
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenProfileEditor();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-black/50 hover:bg-black/75 px-2.5 py-1 text-[11px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          <Pencil className="w-3 h-3" /> Profile
        </button>
      </div>

      {/* Identity Block */}
      <div className="px-4 pb-4">
        <div className="-mt-7 mb-2.5 flex items-end justify-between gap-2">
          <PersonalizedAvatar
            user={user}
            sizeClass="w-14 h-14 ring-4 ring-zinc-950"
            textSizeClass="text-base"
            showStatusDot
          />
          <div className="flex items-center gap-1.5">
            {autoBadge && (
              <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-0.5 text-[10px] font-medium text-zinc-300">
                {autoBadge}
              </span>
            )}
            {savedFlag && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                <Check className="w-3 h-3" /> Saved
              </span>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className="text-sm font-semibold text-white truncate">{user.display_name}</p>
            <RoleIdentityIcon
              roleName={myRoleName}
              rolePosition={myRolePosition}
              isOrgOwner={user.is_org_owner}
              className="w-3 h-3 shrink-0"
            />
            {(myRoleName || user.is_org_owner) && (
              <RoleBadge
                compact
                roleName={myRoleName}
                roleColor={myRoleColor}
                rolePosition={myRolePosition}
                isOrgOwner={user.is_org_owner}
              />
            )}
          </div>
          <SpecialTagCopyButton user={user} />
        </div>

        {err && (
          <p className="mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">
            {err}
          </p>
        )}

        {/* 1-Click Availability List using user's custom colors */}
        <div className="mt-3 pt-2.5 border-t border-zinc-800/80 space-y-1">
          <div className="flex items-center justify-between px-1 mb-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Availability
            </p>
            {onResetAutoStatus && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void onResetAutoStatus()}
                title="Reset to Teams auto-status / schedule"
                className="inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-200 transition"
              >
                <RotateCcw className="w-2.5 h-2.5" /> Reset status
              </button>
            )}
          </div>
          {STATUS_OPTIONS.map((opt) => {
            const active = user.status === opt.value;
            const dotHex = resolveStatusHexColor(opt.value, settings);
            return (
              <button
                key={opt.value}
                type="button"
                disabled={saving}
                onClick={() => void persistPresence(opt.value, customDraft)}
                style={active ? { borderColor: `${dotHex}77` } : undefined}
                className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  active
                    ? "bg-zinc-900 border text-white"
                    : "border border-transparent hover:bg-zinc-900/70 text-zinc-300"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <StatusIndicatorGlyph status={opt.value} settings={settings} sizeClass="w-3.5 h-3.5" />
                  <span className="min-w-0">
                    <span className="block text-xs font-medium leading-tight">{opt.label}</span>
                    <span className="block text-[11px] text-zinc-400 truncate mt-0.5">{opt.description}</span>
                  </span>
                </span>
                {active && <Check className="w-4 h-4 text-zinc-100 shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Custom Status + Expiry */}
        <form onSubmit={handleSaveCustomStatus} className="mt-3 pt-2.5 border-t border-zinc-800/80 space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="quick-custom-status" className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Custom Status
            </label>
            <span className="text-[10px] text-zinc-500 font-mono">{customDraft.length}/80</span>
          </div>

          <div className="relative flex items-center">
            <input
              id="quick-custom-status"
              type="text"
              maxLength={80}
              value={customDraft}
              onChange={(e) => setCustomDraft(e.target.value)}
              placeholder="Working on Q4 launch..."
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900 pl-3 pr-8 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            />
            {customDraft && (
              <button
                type="button"
                title="Clear custom status"
                aria-label="Clear custom status"
                onClick={() => {
                  setCustomDraft("");
                  if (user.custom_status) {
                    void persistPresence(user.status, "", "none");
                  }
                }}
                className="absolute right-1.5 p-0.5 rounded text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-500">Clear after</span>
            <CustomSelect
              ariaLabel="Clear custom status after"
              size="xs"
              align="right"
              value={expiryPreset}
              onChange={(val) => setExpiryPreset(val as ExpiryPreset)}
              options={EXPIRY_OPTIONS.map((opt) => ({
                value: opt.value,
                label: opt.label,
              }))}
              className="w-36"
              minMenuWidth={150}
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {QUICK_STATUS_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={saving}
                onClick={() => {
                  setCustomDraft(preset);
                  void persistPresence(user.status, preset);
                }}
                className="rounded-md border border-zinc-800 bg-zinc-900/80 hover:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300 transition"
              >
                {preset}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-3 py-2 text-xs font-semibold text-zinc-950 transition"
          >
            {saving ? "Saving..." : "Save Status"}
          </button>
        </form>

        {/* Teams Rules Footer Summary */}
        <button
          type="button"
          onClick={() => {
            onClose();
            onOpenCustomization();
          }}
          className="mt-2.5 w-full flex items-center justify-between rounded-lg border border-zinc-800/80 bg-zinc-900/50 hover:bg-zinc-900 px-2.5 py-1.5 text-[10px] text-zinc-400 transition"
        >
          <span>
            Away: {settings.away_timeout_minutes > 0 ? `${settings.away_timeout_minutes}m` : "Off"} · Call:{" "}
            {settings.auto_dnd_in_call ? "Auto-DND" : "Manual"}
          </span>
          <span style={{ color: settings.active_color }} className="font-medium">
            Customize →
          </span>
        </button>
      </div>
    </div>,
    document.body
  );
}
