"use client";

import React, { useState } from "react";
import { Clock, Headphones, Palette, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import {
  THEME_PRESETS,
  isWithinWorkHours,
  mergePresenceSettings,
} from "@/lib/presenceEngine";
import type { ActiveRingStyle, PresenceSettings, UserSummary } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { PersonalizedAvatar } from "./UserProfileUI";

const AWAY_TIMEOUT_OPTIONS = [
  { value: 0, label: "Off (Manual only)" },
  { value: 1, label: "After 1 minute" },
  { value: 2, label: "After 2 minutes" },
  { value: 5, label: "After 5 minutes" },
  { value: 10, label: "After 10 minutes" },
  { value: 15, label: "After 15 minutes" },
  { value: 30, label: "After 30 minutes" },
];

const RING_STYLES: { value: ActiveRingStyle; label: string }[] = [
  { value: "glow", label: "Glow" },
  { value: "pulse", label: "Pulse" },
  { value: "solid", label: "Solid" },
  { value: "minimal", label: "Minimal" },
];

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

function SettingsSwitch({
  checked,
  activeColor,
  label,
  description,
  icon,
  onChange,
}: {
  checked: boolean;
  activeColor: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {icon}
          <span className="text-sm font-medium text-zinc-100">{label}</span>
        </div>
        {description && <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        style={{ backgroundColor: checked ? activeColor : "#3f3f46" }}
        className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        />
      </button>
    </div>
  );
}

interface PresenceCustomizationPanelProps {
  user: UserSummary;
  onUserUpdated: (updated: UserSummary) => void;
  onMessage: (msg: string) => void;
  onError: (err: string) => void;
  onClose: () => void;
}

export function PresenceCustomizationPanel({
  user,
  onUserUpdated,
  onMessage,
  onError,
  onClose,
}: PresenceCustomizationPanelProps) {
  const [settings, setSettings] = useState<PresenceSettings>(() =>
    mergePresenceSettings(user.presence_settings, user.accent_color)
  );
  const [accentColor, setAccentColor] = useState(user.accent_color || "#6366f1");
  const [bannerColor, setBannerColor] = useState(user.banner_color || "#1e1b4b");
  const [applyScheduleNow, setApplyScheduleNow] = useState(false);
  const [saving, setSaving] = useState(false);

  function updateField<K extends keyof PresenceSettings>(key: K, val: PresenceSettings[K]) {
    setSettings((prev) => ({
      ...prev,
      theme_preset: key === "theme_preset" ? (val as string) : "custom",
      [key]: val,
    }));
  }

  function toggleWorkDay(day: number) {
    setSettings((prev) => {
      const exists = prev.work_days.includes(day);
      const nextDays = exists
        ? prev.work_days.filter((d) => d !== day)
        : [...prev.work_days, day].sort((a, b) => a - b);
      return { ...prev, work_days: nextDays };
    });
  }

  function applyPreset(presetId: string) {
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setAccentColor(preset.accent_color);
    setBannerColor(preset.banner_color);
    setSettings((prev) => ({
      ...prev,
      theme_preset: preset.id,
      active_color: preset.active_color,
      inactive_color: preset.inactive_color,
      online_color: preset.online_color,
      idle_color: preset.idle_color,
      dnd_color: preset.dnd_color,
      offline_color: preset.offline_color,
      active_ring_style: preset.active_ring_style,
    }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    onError("");
    onMessage("");
    setSaving(true);
    try {
      const payload: Parameters<typeof api.updateMyProfile>[0] = {
        accent_color: accentColor,
        banner_color: bannerColor,
        presence_settings: settings,
      };

      if (settings.work_hours_enabled && applyScheduleNow) {
        const inside = isWithinWorkHours(new Date(), settings);
        payload.status = inside ? settings.work_hours_status : settings.out_of_hours_status;
        payload.custom_status = inside ? "" : settings.out_of_hours_custom_text;
        payload.status_source = "auto_schedule";
      }

      const res = await api.updateMyProfile(payload);
      onUserUpdated(res.user);
      onMessage("Colors, active/inactive styling & Teams automation rules saved.");
    } catch (ex) {
      onError(ex instanceof Error ? ex.message : "Failed to save customization settings");
    } finally {
      setSaving(false);
    }
  }

  const previewBaseUser = {
    ...user,
    accent_color: accentColor,
    banner_color: bannerColor,
    presence_settings: settings,
  };

  const colorPickers: {
    key: keyof Pick<
      PresenceSettings,
      "active_color" | "inactive_color" | "online_color" | "idle_color" | "dnd_color" | "offline_color"
    >;
    label: string;
    hint: string;
  }[] = [
    { key: "active_color", label: "When Active", hint: "Active ring, tabs & glow" },
    { key: "inactive_color", label: "When Inactive", hint: "Muted ring & idle tabs" },
    { key: "online_color", label: "Online Dot", hint: "Available status badge" },
    { key: "idle_color", label: "Idle / Away Dot", hint: "Auto-away & Idle" },
    { key: "dnd_color", label: "Busy / DND Dot", hint: "In a call / busy mode" },
    { key: "offline_color", label: "Offline Dot", hint: "Disconnected / invisible" },
  ];

  const inputClass =
    "w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 transition";

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Side-by-Side Live Preview: Active vs Inactive */}
      <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-white">Live Appearance Preview</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Compare how your avatar ring and UI highlights look when active vs inactive.
            </p>
          </div>
          <span className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs font-mono text-zinc-300 capitalize">
            Ring: {settings.active_ring_style}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div
            style={{
              borderColor: `${settings.active_color}66`,
              backgroundColor: `${settings.active_color}14`,
            }}
            className="rounded-2xl border p-4 flex items-center gap-4 transition"
          >
            <PersonalizedAvatar
              user={{ ...previewBaseUser, status: "online" }}
              sizeClass="w-14 h-14"
              textSizeClass="text-base"
              showStatusDot
            />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-white truncate">{user.display_name}</p>
              <p style={{ color: settings.online_color }} className="text-xs font-medium">
                Active · Online
              </p>
              <span
                style={{
                  backgroundColor: `${settings.active_color}26`,
                  color: "#ffffff",
                  borderColor: `${settings.active_color}66`,
                }}
                className="inline-block rounded-lg border px-2.5 py-0.5 text-[11px] font-medium"
              >
                Active Tab / Ring
              </span>
            </div>
          </div>

          <div
            style={{
              borderColor: `${settings.inactive_color}55`,
              backgroundColor: `${settings.inactive_color}10`,
            }}
            className="rounded-2xl border p-4 flex items-center gap-4 transition"
          >
            <PersonalizedAvatar
              user={{ ...previewBaseUser, status: "idle" }}
              sizeClass="w-14 h-14"
              textSizeClass="text-base"
              showStatusDot
            />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium text-zinc-300 truncate">{user.display_name}</p>
              <p style={{ color: settings.idle_color }} className="text-xs">
                Away · Inactive
              </p>
              <span
                style={{ color: settings.inactive_color, borderColor: `${settings.inactive_color}44` }}
                className="inline-block rounded-lg border px-2.5 py-0.5 text-[11px]"
              >
                Inactive State
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 1-Click Color Theme Presets */}
      <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-5 h-5 text-zinc-300" />
          <div>
            <h3 className="text-base font-semibold text-white">Theme Presets</h3>
            <p className="text-xs text-zinc-400 mt-0.5">Apply coordinated active/inactive colors in one click.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {THEME_PRESETS.map((preset) => {
            const active = settings.theme_preset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset.id)}
                className={`rounded-xl border p-3.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  active
                    ? "border-white/60 bg-zinc-950 text-white"
                    : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700 hover:bg-zinc-900 text-zinc-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{preset.label}</span>
                  <span className="flex items-center gap-1.5 shrink-0">
                    <span
                      title="Active color"
                      style={{ backgroundColor: preset.active_color }}
                      className="w-3.5 h-3.5 rounded-full border border-white/25"
                    />
                    <span
                      title="Inactive color"
                      style={{ backgroundColor: preset.inactive_color }}
                      className="w-3.5 h-3.5 rounded-full border border-white/10"
                    />
                  </span>
                </div>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{preset.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Active / Inactive & Status Colors + Ring Style */}
      <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <Palette className="w-5 h-5 text-zinc-300" />
          <div>
            <h3 className="text-base font-semibold text-white">Custom Colors &amp; Ring Style</h3>
            <p className="text-xs text-zinc-400 mt-0.5">Fine-tune individual state colors and active avatar glow.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {colorPickers.map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-3 cursor-pointer hover:border-zinc-700 transition"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-100">{item.label}</p>
                <p className="text-[11px] text-zinc-400 truncate mt-0.5">{item.hint}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-mono text-zinc-400">{settings[item.key]}</span>
                <input
                  type="color"
                  aria-label={item.label}
                  value={settings[item.key]}
                  onChange={(e) => updateField(item.key, e.target.value)}
                  className="w-7 h-7 rounded-lg border border-zinc-700 bg-transparent cursor-pointer"
                />
              </div>
            </label>
          ))}
        </div>

        <div>
          <p className="text-xs font-medium text-zinc-300 mb-2">Active Avatar Ring Style</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {RING_STYLES.map((opt) => {
              const selected = settings.active_ring_style === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateField("active_ring_style", opt.value)}
                  style={selected ? { borderColor: settings.active_color } : undefined}
                  className={`rounded-xl border px-3 py-2.5 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                    selected
                      ? "bg-zinc-950 text-white font-semibold"
                      : "border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Microsoft Teams-Style Away Detection & Auto-Assign Rules */}
      <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <Clock className="w-5 h-5 text-zinc-300" />
          <div>
            <h3 className="text-base font-semibold text-white">Away Detection &amp; Auto-Assign (Teams-Style)</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Automate Idle transitions, In-a-Call Do Not Disturb, and working-hour presence.
            </p>
          </div>
        </div>

        {/* Away detection */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-4">
          <div>
            <label htmlFor="away-timeout-select" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Mark me Away (Idle) when inactive
            </label>
            <CustomSelect
              id="away-timeout-select"
              ariaLabel="Mark me Away when inactive"
              size="md"
              value={String(settings.away_timeout_minutes)}
              onChange={(val) => updateField("away_timeout_minutes", Number(val))}
              options={AWAY_TIMEOUT_OPTIONS.map((opt) => ({
                value: String(opt.value),
                label: opt.label,
              }))}
            />
            <p className="text-xs text-zinc-400 mt-1.5">
              Restores Online immediately when keyboard, pointer, or window focus returns.
            </p>
          </div>

          <div className="pt-3 border-t border-zinc-800/80">
            <SettingsSwitch
              checked={settings.away_on_tab_hidden}
              activeColor={settings.active_color}
              label="Away when browser tab is hidden"
              description="Switches to Idle ~20 seconds after switching away or minimizing OpenWork (paused during calls)."
              onChange={(val) => updateField("away_on_tab_hidden", val)}
            />
          </div>
        </div>

        {/* Auto DND in Call */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-3.5">
          <SettingsSwitch
            checked={settings.auto_dnd_in_call}
            activeColor={settings.active_color}
            icon={<Headphones className="w-4 h-4 text-zinc-300" />}
            label="Auto-assign Busy / Do Not Disturb in Voice & Video calls"
            description="Automatically marks you in a call on join and restores your previous status on hangup."
            onChange={(val) => updateField("auto_dnd_in_call", val)}
          />

          {settings.auto_dnd_in_call && (
            <div className="pt-2 border-t border-zinc-800/80">
              <label htmlFor="auto-call-status-text" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Auto Call Status Text
              </label>
              <input
                id="auto-call-status-text"
                type="text"
                maxLength={80}
                value={settings.auto_dnd_custom_text}
                onChange={(e) => updateField("auto_dnd_custom_text", e.target.value)}
                placeholder="In a call"
                className={inputClass}
              />
            </div>
          )}
        </div>

        {/* Working Hours Schedule Auto-Assign */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/80 p-4 space-y-4">
          <SettingsSwitch
            checked={settings.work_hours_enabled}
            activeColor={settings.active_color}
            label="Work Hours Schedule Auto-Assign"
            description="Automatically assigns status when entering or leaving your configured work hours."
            onChange={(val) => updateField("work_hours_enabled", val)}
          />

          {settings.work_hours_enabled && (
            <div className="space-y-4 pt-3 border-t border-zinc-800/80">
              <div>
                <p className="text-xs font-medium text-zinc-300 mb-2">Active Work Days</p>
                <div className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((w) => {
                    const active = settings.work_days.includes(w.day);
                    return (
                      <button
                        key={w.day}
                        type="button"
                        onClick={() => toggleWorkDay(w.day)}
                        style={
                          active
                            ? { backgroundColor: `${settings.active_color}26`, borderColor: settings.active_color }
                            : undefined
                        }
                        className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                          active ? "text-white" : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="work-hours-start" className="block text-xs text-zinc-300 mb-1.5">Start</label>
                  <input
                    id="work-hours-start"
                    type="time"
                    value={settings.work_hours_start}
                    onChange={(e) => updateField("work_hours_start", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="work-hours-end" className="block text-xs text-zinc-300 mb-1.5">End</label>
                  <input
                    id="work-hours-end"
                    type="time"
                    value={settings.work_hours_end}
                    onChange={(e) => updateField("work_hours_end", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label htmlFor="work-hours-status" className="block text-xs text-zinc-300 mb-1.5">During Hours</label>
                  <CustomSelect
                    id="work-hours-status"
                    ariaLabel="Status during working hours"
                    size="md"
                    value={settings.work_hours_status}
                    onChange={(val) =>
                      updateField("work_hours_status", val as "online" | "dnd")
                    }
                    options={[
                      { value: "online", label: "Online", dotClass: "bg-emerald-400" },
                      { value: "dnd", label: "Do Not Disturb", dotClass: "bg-red-400" },
                    ]}
                  />
                </div>
                <div>
                  <label htmlFor="out-hours-status" className="block text-xs text-zinc-300 mb-1.5">Outside Hours</label>
                  <CustomSelect
                    id="out-hours-status"
                    ariaLabel="Status outside working hours"
                    size="md"
                    value={settings.out_of_hours_status}
                    onChange={(val) =>
                      updateField(
                        "out_of_hours_status",
                        val as "idle" | "dnd" | "offline"
                      )
                    }
                    options={[
                      { value: "idle", label: "Idle / Away", dotClass: "bg-amber-400" },
                      { value: "dnd", label: "Do Not Disturb", dotClass: "bg-red-400" },
                      { value: "offline", label: "Offline", dotClass: "bg-zinc-500" },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label htmlFor="after-hours-text" className="block text-xs text-zinc-300 mb-1.5">
                    After-Hours Custom Status
                  </label>
                  <input
                    id="after-hours-text"
                    type="text"
                    maxLength={80}
                    value={settings.out_of_hours_custom_text}
                    onChange={(e) => updateField("out_of_hours_custom_text", e.target.value)}
                    placeholder="Outside work hours"
                    className={inputClass}
                  />
                </div>
                <div className="pb-1">
                  <SettingsSwitch
                    checked={applyScheduleNow}
                    activeColor={settings.active_color}
                    label="Apply schedule right now on save"
                    onChange={setApplyScheduleNow}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center justify-end gap-3 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-4 py-2.5 text-sm text-zinc-400 hover:text-white transition"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition"
        >
          {saving ? "Saving..." : "Save Colors & Auto-Rules"}
        </button>
      </div>
    </form>
  );
}
