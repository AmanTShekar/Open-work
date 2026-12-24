"use client";

import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  KeyRound,
  Loader2,
  Palette,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "@/lib/api";
import { mergePresenceSettings } from "@/lib/presenceEngine";
import type { SessionDTO, UserSummary } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { PresenceCustomizationPanel } from "./PresenceCustomizationPanel";
import { AutoSavePreferencesPanel } from "./SaveStatusControls";
import { PasswordInput } from "./PasswordInput";
import {
  AVATAR_BADGE_OPTIONS,
  PROFILE_ACCENT_PRESETS,
  PROFILE_BANNER_PRESETS,
  PersonalizedAvatar,
  STATUS_OPTIONS,
} from "./UserProfileUI";

type SettingsTab = "profile" | "appearance" | "editor" | "security";

interface SecurityModalProps {
  user: UserSummary;
  twoFAEnabled: boolean;
  initialTab?: SettingsTab;
  onTwoFAChanged: (enabled: boolean) => void;
  onUserUpdated: (updated: UserSummary) => void;
  onClose: () => void;
}

export function SecurityModal({
  user,
  twoFAEnabled,
  initialTab = "profile",
  onTwoFAChanged,
  onUserUpdated,
  onClose,
}: SecurityModalProps) {
  const [modalTab, setModalTab] = useState<SettingsTab>(initialTab);
  const [sessions, setSessions] = useState<SessionDTO[]>([]);
  const [setupSecret, setSetupSecret] = useState("");
  const [otpauthURL, setOtpauthURL] = useState("");
  const [verifyCode, setVerifyCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [disablePw, setDisablePw] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");

  // Personalized profile & Discord-style special tag state
  const [displayName, setDisplayName] = useState(user.display_name);
  const [userTag, setUserTag] = useState(user.user_tag || "0000");
  const [pronouns, setPronouns] = useState(user.pronouns || "");
  const [bio, setBio] = useState(user.bio || "");
  const [accentColor, setAccentColor] = useState(user.accent_color || "#6366f1");
  const [bannerColor, setBannerColor] = useState(user.banner_color || "#1e1b4b");
  const [avatarBadge, setAvatarBadge] = useState(user.avatar_badge || "");
  const [avatarUrl, setAvatarUrl] = useState(user.avatar_url || "");
  const [statusVal, setStatusVal] = useState<UserSummary["status"]>(user.status);
  const [customStatus, setCustomStatus] = useState(user.custom_status);
  const [savingProfile, setSavingProfile] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [tagStatus, setTagStatus] = useState<{
    tag: string;
    valid: boolean;
    available: boolean;
    is_current: boolean;
    reason: string;
    suggestions: string[];
  } | null>(null);
  const [checkingTag, setCheckingTag] = useState(false);
  const [tagRefreshTick, setTagRefreshTick] = useState(0);

  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    api.listSessions().then((res) => setSessions(res.sessions)).catch(() => {});
  }, []);

  useEffect(() => {
    if (modalTab !== "profile") return;
    const normalized = userTag.replace(/^#/, "").trim().toUpperCase();
    let cancelled = false;
    setCheckingTag(true);
    const t = window.setTimeout(() => {
      api
        .checkUserTagAvailability(normalized)
        .then((res) => {
          if (!cancelled) setTagStatus(res);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setCheckingTag(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [modalTab, userTag, tagRefreshTick]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  async function start2FA() {
    setErr("");
    try {
      const res = await api.setup2FA();
      setSetupSecret(res.secret);
      setOtpauthURL(res.otpauth_url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to start 2FA");
    }
  }

  async function confirm2FA(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      const res = await api.enable2FA(verifyCode);
      setRecoveryCodes(res.recovery_codes);
      setSetupSecret("");
      setOtpauthURL("");
      setVerifyCode("");
      onTwoFAChanged(true);
      setMsg("2FA enabled. Save your one-time recovery codes safely.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Invalid code");
    }
  }

  async function handleDisable2FA(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      await api.disable2FA(disablePw);
      setDisablePw("");
      onTwoFAChanged(false);
      setMsg("2FA disabled.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not disable 2FA");
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    try {
      await api.changePassword(curPw, newPw);
      setCurPw("");
      setNewPw("");
      const sRes = await api.listSessions();
      setSessions(sRes.sessions);
      setMsg("Password updated and all other device sessions revoked.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not change password");
    }
  }

  async function revokeSession(id: string) {
    await api.revokeSession(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  }

  const normalizedTagInput = userTag.replace(/^#/, "").trim().toUpperCase();
  const isValidTagFormat = /^[A-Z0-9]{4,10}$/.test(normalizedTagInput);
  const tagLeft = user.tag_changes_left ?? 2;
  const tagEditedFromCurrent = normalizedTagInput !== (user.user_tag || "").toUpperCase();
  const liveCheckMatchesInput = tagStatus !== null && tagStatus.tag === normalizedTagInput;
  const tagIsTaken = Boolean(
    tagEditedFromCurrent && isValidTagFormat && liveCheckMatchesInput && !tagStatus.available
  );
  const tagBlocksSave = Boolean(tagEditedFromCurrent && (!isValidTagFormat || tagIsTaken));

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setMsg("");
    if (tagEditedFromCurrent && !isValidTagFormat) {
      setErr("Special ID must be 4-10 letters or numbers (A-Z, 0-9). Choose one of the available suggestions below.");
      return;
    }
    if (tagIsTaken) {
      setErr(`Special ID #${normalizedTagInput} is already taken. Pick another or click an available suggestion.`);
      return;
    }
    setSavingProfile(true);
    try {
      const normalizedTag = normalizedTagInput;
      const res = await api.updateMyProfile({
        display_name: displayName.trim(),
        user_tag: normalizedTag,
        pronouns: pronouns.trim(),
        bio: bio.trim(),
        accent_color: accentColor,
        banner_color: bannerColor,
        avatar_badge: avatarBadge,
        avatar_url: avatarUrl.trim(),
        status: statusVal,
        custom_status: customStatus.trim(),
      });
      setUserTag(res.user.user_tag);
      onUserUpdated(res.user);
      setMsg("Profile & Special ID saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save profile");
    } finally {
      setSavingProfile(false);
    }
  }

  const previewUser: UserSummary = {
    ...user,
    display_name: displayName.trim() || user.display_name,
    user_tag: isValidTagFormat ? normalizedTagInput : user.user_tag,
    pronouns,
    bio,
    accent_color: accentColor,
    banner_color: bannerColor,
    avatar_badge: avatarBadge,
    avatar_url: avatarUrl,
    status: statusVal,
    custom_status: customStatus,
  };

  const prefs = mergePresenceSettings(user.presence_settings, user.accent_color);

  function copyFullTag() {
    const text = `@${user.username}#${previewUser.user_tag || "0000"}`;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    }
  }

  function switchTab(nextTab: SettingsTab) {
    setModalTab(nextTab);
    setErr("");
    setMsg("");
  }

  const navSections: {
    groupLabel: string;
    items: {
      key: SettingsTab;
      label: string;
      subtitle: string;
      Icon: React.ComponentType<{ className?: string }>;
    }[];
  }[] = [
    {
      groupLabel: "User Settings",
      items: [
        {
          key: "profile",
          label: "Profiles & Special ID",
          subtitle: "Display name, card, bio & #tag",
          Icon: User,
        },
      ],
    },
    {
      groupLabel: "App & Presence",
      items: [
        {
          key: "appearance",
          label: "Colors & Auto-Rules",
          subtitle: "Active/inactive theme, away & calls",
          Icon: SlidersHorizontal,
        },
        {
          key: "editor",
          label: "Docs & Auto-Save",
          subtitle: "Auto-save ON/OFF, delay & alerts",
          Icon: FileText,
        },
      ],
    },
    {
      groupLabel: "Security & Access",
      items: [
        {
          key: "security",
          label: "Security, 2FA & Sessions",
          subtitle: "Authenticator, password & devices",
          Icon: Shield,
        },
      ],
    },
  ];

  const headerMeta: Record<SettingsTab, { title: string; subtitle: string }> = {
    profile: {
      title: "Profiles & Special ID",
      subtitle: "Customize how teammates see your profile card, badge, and searchable #ID.",
    },
    appearance: {
      title: "Colors & Teams Auto-Rules",
      subtitle: "Configure active vs inactive colors, dot palette, away detection, and call/schedule rules.",
    },
    editor: {
      title: "Docs, Sheets & Auto-Save",
      subtitle: "Turn Auto-Save on or off, set save delay, manage save confirmation alerts, and view shortcuts.",
    },
    security: {
      title: "Security, 2FA & Sessions",
      subtitle: "Protect your account with TOTP authentication, password rotation, and session review.",
    },
  };

  const inputClass =
    "w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 transition";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="User Settings"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4 lg:p-6"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl h-full sm:h-[min(90dvh,860px)] sm:rounded-2xl border border-zinc-800/90 bg-zinc-950 text-zinc-100 shadow-2xl overflow-hidden flex flex-col md:flex-row ow-safe-top ow-safe-bottom sm:pt-0 sm:pb-0"
      >
        {/* Discord-Style Left Navigation Rail */}
        <aside className="w-full md:w-64 lg:w-72 shrink-0 bg-zinc-900/75 border-b md:border-b-0 md:border-r border-zinc-800/80 p-3 sm:p-4 md:p-5 flex flex-col justify-between gap-3 md:gap-4">
          <div className="space-y-3 md:space-y-5">
            {/* Compact Identity Card at top of Settings Rail */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/75 p-3">
              <div className="flex items-center gap-3 min-w-0">
                <PersonalizedAvatar user={user} sizeClass="w-10 h-10" showStatusDot />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{user.display_name}</p>
                  <p className="text-xs font-mono text-zinc-400 truncate">
                    @{user.username}#{user.user_tag || "0000"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close User Settings"
                className="md:hidden p-2 rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav aria-label="User settings sections" role="tablist" className="flex md:flex-col gap-2 md:gap-5 overflow-x-auto no-scrollbar pb-1 md:pb-0">
              {navSections.map((sec) => (
                <div key={sec.groupLabel} className="flex md:flex-col gap-1.5 shrink-0 md:shrink">
                  <p className="hidden md:block px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    {sec.groupLabel}
                  </p>
                  {sec.items.map(({ key, label, subtitle, Icon }) => {
                    const active = modalTab === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => switchTab(key)}
                        style={
                          active
                            ? {
                                backgroundColor: `${prefs.active_color}20`,
                                borderColor: `${prefs.active_color}55`,
                              }
                            : undefined
                        }
                        className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                          active
                            ? "text-white font-medium"
                            : "border-transparent text-zinc-300 hover:bg-zinc-800/70 hover:text-white"
                        }`}
                      >
                        <Icon className="w-4 h-4 mt-0.5 shrink-0 text-zinc-300" />
                        <span className="min-w-0">
                          <span className="block text-sm leading-snug whitespace-nowrap md:whitespace-normal">
                            {label}
                          </span>
                          <span className="hidden md:block text-[11px] text-zinc-400 mt-0.5">
                            {subtitle}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>
          </div>

          <div className="hidden md:flex items-center justify-between border-t border-zinc-800/80 pt-3 px-1 text-xs text-zinc-500">
            <span>OpenWork User Settings</span>
            <kbd className="rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
              ESC
            </kbd>
          </div>
        </aside>

        {/* Main Content Canvas */}
        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-8 sm:py-8 lg:px-10">
          <div className="max-w-3xl mx-auto space-y-6">
            {/* Discord-style Content Header + Iconic ESC Button */}
            <div className="flex items-start justify-between gap-4 pb-5 border-b border-zinc-800/80">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  {headerMeta[modalTab].title}
                </h2>
                <p className="text-sm text-zinc-400 mt-1">{headerMeta[modalTab].subtitle}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close User Settings (Escape)"
                className="hidden md:flex flex-col items-center gap-1 group shrink-0 focus-visible:outline-none"
              >
                <span className="w-10 h-10 rounded-full border-2 border-zinc-700 group-hover:border-zinc-300 group-focus-visible:ring-2 group-focus-visible:ring-indigo-400 flex items-center justify-center text-zinc-400 group-hover:text-white transition">
                  <X className="w-4 h-4" />
                </span>
                <span className="text-[10px] font-semibold tracking-wider text-zinc-500 group-hover:text-zinc-300">
                  ESC
                </span>
              </button>
            </div>

            {err && (
              <div
                role="alert"
                className="rounded-xl bg-red-500/10 border border-red-500/35 px-4 py-3 text-sm text-red-200"
              >
                {err}
              </div>
            )}
            {msg && (
              <div
                role="status"
                className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 px-4 py-3 text-sm text-emerald-200"
              >
                {msg}
              </div>
            )}

            {modalTab === "profile" ? (
              <form onSubmit={saveProfile} className="space-y-6">
                {/* Large Discord-Style Profile Card Preview */}
                <div
                  style={{ borderColor: `${accentColor}55` }}
                  className="rounded-2xl border bg-zinc-900/75 overflow-hidden shadow-lg"
                >
                  <div
                    style={{
                      background: `linear-gradient(135deg, ${bannerColor} 0%, ${accentColor}77 100%)`,
                    }}
                    className="h-28 px-5 py-3 flex items-start justify-end"
                  >
                    <span className="rounded-full bg-black/50 backdrop-blur-sm px-3 py-1 text-[11px] font-medium text-zinc-100">
                      Live Card Preview
                    </span>
                  </div>
                  <div className="px-6 pb-6">
                    <div className="flex flex-wrap items-end justify-between gap-3 -mt-10 mb-3">
                      <PersonalizedAvatar
                        user={previewUser}
                        sizeClass="w-20 h-20 ring-4 ring-zinc-900"
                        textSizeClass="text-xl"
                        showStatusDot
                      />
                      <button
                        type="button"
                        onClick={copyFullTag}
                        className="inline-flex items-center gap-2 rounded-xl border border-zinc-700/80 bg-zinc-950 hover:bg-zinc-800 px-3 py-1.5 text-xs font-mono text-indigo-300 transition"
                      >
                        <span>@{user.username}#{previewUser.user_tag || "0000"}</span>
                        {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-zinc-400" />}
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <p className="text-lg font-bold text-white">{previewUser.display_name}</p>
                        {pronouns && <span className="text-xs text-zinc-400">{pronouns}</span>}
                      </div>
                      {customStatus && (
                        <p className="text-sm text-zinc-300">{customStatus}</p>
                      )}
                      {bio && (
                        <p className="text-xs text-zinc-400 leading-relaxed pt-1">{bio}</p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Special Discord Tag */}
                <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-indigo-400" />
                      <h3 className="text-base font-semibold text-white">Special ID</h3>
                    </div>
                    <span
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        tagLeft > 0
                          ? "bg-indigo-500/15 text-indigo-200 border border-indigo-500/30"
                          : "bg-amber-500/15 text-amber-200 border border-amber-500/30"
                      }`}
                    >
                      {tagLeft > 0
                        ? `${tagLeft} of 2 custom changes left (30-day limit)`
                        : user.tag_next_reset_at
                          ? `Limit reached · resets ${new Date(user.tag_next_reset_at).toLocaleDateString()}`
                          : "Limit reached (0 / 2 remaining)"}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                    <div
                      className={`inline-flex items-center justify-between gap-2 rounded-xl border bg-zinc-950 px-3.5 py-2.5 text-sm transition ${
                        !tagEditedFromCurrent
                          ? "border-zinc-800"
                          : !isValidTagFormat
                            ? "border-amber-500/55"
                            : checkingTag
                              ? "border-zinc-700"
                              : liveCheckMatchesInput && tagStatus.available
                                ? "border-emerald-500/55"
                                : liveCheckMatchesInput && !tagStatus.available
                                  ? "border-red-500/60"
                                  : "border-zinc-800"
                      }`}
                    >
                      <div className="inline-flex items-center">
                        <span className="font-mono text-zinc-200">@{user.username}</span>
                        <span className="mx-1 text-zinc-500">#</span>
                        <input
                          aria-label="Custom Special ID Tag"
                          type="text"
                          value={userTag}
                          disabled={tagLeft <= 0 && !tagEditedFromCurrent}
                          onChange={(e) => setUserTag(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10))}
                          placeholder="4821"
                          maxLength={10}
                          className="w-28 bg-transparent font-mono text-indigo-300 font-semibold focus:outline-none disabled:opacity-50"
                        />
                      </div>

                      <span className="inline-flex items-center gap-1 text-[11px] font-medium shrink-0">
                        {checkingTag ? (
                          <span className="inline-flex items-center gap-1 text-zinc-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking
                          </span>
                        ) : !isValidTagFormat ? (
                          <span className="inline-flex items-center gap-1 text-amber-300">
                            <AlertCircle className="w-3.5 h-3.5" /> 4-10 chars
                          </span>
                        ) : !tagEditedFromCurrent ? (
                          <span className="inline-flex items-center gap-1 text-zinc-400">
                            <Check className="w-3.5 h-3.5" /> Current
                          </span>
                        ) : liveCheckMatchesInput && tagStatus.available ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Available
                          </span>
                        ) : liveCheckMatchesInput && !tagStatus.available ? (
                          <span className="inline-flex items-center gap-1 text-red-300">
                            <X className="w-3.5 h-3.5" /> Taken
                          </span>
                        ) : null}
                      </span>
                    </div>

                    <p className="text-xs text-zinc-300 leading-relaxed flex-1">
                      {!isValidTagFormat ? (
                        <span className="text-amber-200">
                          {tagStatus?.reason || "Special ID must be 4-10 uppercase letters or numbers (A-Z, 0-9)."}
                        </span>
                      ) : liveCheckMatchesInput && !tagStatus.available ? (
                        <span className="text-red-300">{tagStatus.reason}</span>
                      ) : liveCheckMatchesInput && tagEditedFromCurrent && tagStatus.available ? (
                        <span className="text-emerald-300">
                          {tagStatus.reason} Teammates can search{" "}
                          <span className="font-mono text-white">#{normalizedTagInput}</span> anywhere.
                        </span>
                      ) : (
                        <>
                          Teammates can search{" "}
                          <span className="font-mono text-zinc-100">#{previewUser.user_tag}</span> anywhere to find
                          and message you directly.
                        </>
                      )}
                    </p>
                  </div>

                  {/* Real-time Available Unique Suggestions */}
                  {tagLeft > 0 && tagStatus?.suggestions && tagStatus.suggestions.length > 0 && (
                    <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-medium text-zinc-400">
                        Available suggestions:
                      </span>
                      {tagStatus.suggestions.map((sug) => (
                        <button
                          key={sug}
                          type="button"
                          onClick={() => setUserTag(sug)}
                          className={`rounded-lg border px-2.5 py-1 font-mono text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                            normalizedTagInput === sug
                              ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200 font-semibold"
                              : "border-zinc-700 bg-zinc-950 hover:border-zinc-500 hover:bg-zinc-800 text-zinc-200"
                          }`}
                        >
                          #{sug}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setTagRefreshTick((v) => v + 1)}
                        disabled={checkingTag}
                        aria-label="Refresh available Special ID suggestions"
                        title="Generate fresh available suggestions"
                        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:text-white transition"
                      >
                        <RefreshCw className={`w-3 h-3 ${checkingTag ? "animate-spin" : ""}`} />
                        <span>New Ideas</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Profile Identity & Appearance Details */}
                <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-5">
                  <div className="flex items-center gap-2">
                    <Palette className="w-4 h-4 text-zinc-300" />
                    <h3 className="text-base font-semibold text-white">Identity &amp; Card Customization</h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label htmlFor="profile-display-name" className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Display Name
                      </label>
                      <input
                        id="profile-display-name"
                        type="text"
                        required
                        maxLength={48}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label htmlFor="profile-pronouns" className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Role Tagline / Pronouns
                      </label>
                      <input
                        id="profile-pronouns"
                        type="text"
                        maxLength={48}
                        value={pronouns}
                        onChange={(e) => setPronouns(e.target.value)}
                        placeholder="Product Designer · She/Her"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="profile-availability" className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Availability
                      </label>
                      <CustomSelect
                        id="profile-availability"
                        ariaLabel="Availability"
                        size="md"
                        value={statusVal}
                        onChange={(val) => setStatusVal(val as UserSummary["status"])}
                        options={STATUS_OPTIONS.map((opt) => ({
                          value: opt.value,
                          label: opt.label,
                        }))}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="profile-custom-status" className="block text-xs font-medium text-zinc-300 mb-1.5">
                        Custom Status
                      </label>
                      <input
                        id="profile-custom-status"
                        type="text"
                        maxLength={80}
                        value={customStatus}
                        onChange={(e) => setCustomStatus(e.target.value)}
                        placeholder="Working on Q4 launch..."
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="profile-bio" className="block text-xs font-medium text-zinc-300 mb-1.5">
                      About Me / Bio (up to 240 chars)
                    </label>
                    <textarea
                      id="profile-bio"
                      rows={3}
                      maxLength={240}
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="What are you working on across teams? Share specialties, timezone, or links..."
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="profile-avatar-url" className="block text-xs font-medium text-zinc-300 mb-1.5">
                      Avatar Image URL (optional)
                    </label>
                    <input
                      id="profile-avatar-url"
                      type="text"
                      value={avatarUrl}
                      onChange={(e) => setAvatarUrl(e.target.value)}
                      placeholder="https://... (leave empty for monogram)"
                      className={inputClass}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-2">
                        Banner Theme Color
                      </label>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {PROFILE_BANNER_PRESETS.map((p) => (
                          <button
                            key={p.hex}
                            type="button"
                            title={p.label}
                            onClick={() => setBannerColor(p.hex)}
                            style={{ backgroundColor: p.hex }}
                            className={`w-7 h-7 rounded-full border-2 transition ${
                              bannerColor.toLowerCase() === p.hex ? "border-white scale-110" : "border-zinc-700"
                            }`}
                          />
                        ))}
                        <input
                          type="color"
                          aria-label="Custom banner color"
                          value={bannerColor}
                          onChange={(e) => setBannerColor(e.target.value)}
                          className="w-7 h-7 rounded-lg border border-zinc-700 bg-transparent cursor-pointer"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-2">
                        Profile Card Accent
                      </label>
                      <div className="flex flex-wrap items-center gap-2.5">
                        {PROFILE_ACCENT_PRESETS.map((p) => (
                          <button
                            key={p.hex}
                            type="button"
                            title={p.label}
                            onClick={() => setAccentColor(p.hex)}
                            style={{ backgroundColor: p.hex }}
                            className={`w-7 h-7 rounded-full border-2 transition ${
                              accentColor.toLowerCase() === p.hex ? "border-white scale-110" : "border-zinc-700"
                            }`}
                          />
                        ))}
                        <input
                          type="color"
                          aria-label="Custom accent color"
                          value={accentColor}
                          onChange={(e) => setAccentColor(e.target.value)}
                          className="w-7 h-7 rounded-lg border border-zinc-700 bg-transparent cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-2">
                      Avatar Corner Badge
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {AVATAR_BADGE_OPTIONS.map((opt) => {
                        const Icon = opt.Icon;
                        const active = avatarBadge === opt.key;
                        return (
                          <button
                            key={opt.key || "none"}
                            type="button"
                            onClick={() => setAvatarBadge(opt.key)}
                            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition ${
                              active
                                ? "border-indigo-500 bg-indigo-500/20 text-indigo-100 font-medium"
                                : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                            }`}
                          >
                            {Icon && <Icon className="w-3.5 h-3.5" />}
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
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
                    disabled={savingProfile || !displayName.trim() || checkingTag || tagBlocksSave}
                    className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-5 py-2.5 text-sm font-semibold text-zinc-950 transition"
                  >
                    {savingProfile ? "Saving..." : "Save Profile & ID"}
                  </button>
                </div>
              </form>
            ) : modalTab === "appearance" ? (
              <PresenceCustomizationPanel
                user={user}
                onUserUpdated={onUserUpdated}
                onMessage={setMsg}
                onError={setErr}
                onClose={onClose}
              />
            ) : modalTab === "editor" ? (
              <AutoSavePreferencesPanel userId={user.id} />
            ) : (
              <div className="space-y-6">
                {/* TOTP 2FA with Scannable QR */}
                <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Smartphone className="w-5 h-5 text-indigo-400" />
                      <div>
                        <h3 className="text-base font-semibold text-white">Two-Factor Authentication (TOTP)</h3>
                        <p className="text-xs text-zinc-400 mt-0.5">Require a 6-digit authenticator code on sign-in.</p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-medium px-3 py-1 rounded-full ${
                        twoFAEnabled ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30" : "bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {twoFAEnabled ? "Enabled" : "Disabled"}
                    </span>
                  </div>

                  {!twoFAEnabled && !setupSecret && (
                    <button
                      onClick={start2FA}
                      className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-sm font-medium text-white transition"
                    >
                      Set Up Authenticator App
                    </button>
                  )}

                  {setupSecret && (
                    <form onSubmit={confirm2FA} className="space-y-4 pt-2">
                      <div className="flex flex-col sm:flex-row items-center gap-5 rounded-xl bg-zinc-950 border border-zinc-800 p-5">
                        <div className="p-2.5 bg-white rounded-xl shrink-0">
                          <QRCodeSVG value={otpauthURL} size={136} />
                        </div>
                        <div className="text-sm space-y-2 min-w-0">
                          <p className="text-zinc-200 font-medium">Scan with Google Authenticator, Authy, or 1Password</p>
                          <p className="text-xs text-zinc-400">Or enter this manual secret key:</p>
                          <p className="font-mono text-xs text-indigo-300 select-all break-all">{setupSecret}</p>
                        </div>
                      </div>
                      <div className="flex flex-col sm:flex-row gap-3">
                        <input
                          type="text"
                          required
                          value={verifyCode}
                          onChange={(e) => setVerifyCode(e.target.value)}
                          placeholder="Enter 6-digit code"
                          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-2.5 text-sm font-mono text-white"
                        />
                        <button
                          type="submit"
                          className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 py-2.5 text-sm font-medium text-white transition"
                        >
                          Verify &amp; Enable
                        </button>
                      </div>
                    </form>
                  )}

                  {recoveryCodes.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-medium text-amber-300">
                        <CheckCircle2 className="w-4 h-4" /> Save these single-use recovery codes (shown only once):
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs text-amber-100">
                        {recoveryCodes.map((c) => (
                          <span key={c} className="bg-black/40 rounded-lg px-2.5 py-1.5 text-center">{c}</span>
                        ))}
                      </div>
                    </div>
                  )}

                  {twoFAEnabled && (
                    <form onSubmit={handleDisable2FA} className="flex flex-col sm:flex-row gap-3 pt-1">
                      <PasswordInput
                        required
                        value={disablePw}
                        onChange={(e) => setDisablePw(e.target.value)}
                        placeholder="Confirm password to disable 2FA"
                        wrapperClassName="sm:flex-1"
                        className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm"
                      />
                      <button
                        type="submit"
                        className="rounded-xl bg-red-600/85 hover:bg-red-600 px-4 py-2.5 text-sm font-medium text-white transition"
                      >
                        Disable 2FA
                      </button>
                    </form>
                  )}
                </div>

                {/* Change Password */}
                <form onSubmit={handleChangePassword} className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-4">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-5 h-5 text-indigo-400" />
                    <div>
                      <h3 className="text-base font-semibold text-white">Change Password</h3>
                      <p className="text-xs text-zinc-400 mt-0.5">Updating your password signs out all other device sessions.</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <PasswordInput
                      required
                      value={curPw}
                      onChange={(e) => setCurPw(e.target.value)}
                      placeholder="Current password"
                      className={inputClass}
                    />
                    <PasswordInput
                      required
                      minLength={8}
                      value={newPw}
                      onChange={(e) => setNewPw(e.target.value)}
                      placeholder="New password (8+ chars)"
                      className={inputClass}
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-sm font-semibold text-zinc-950 transition"
                  >
                    Update Password
                  </button>
                </form>

                {/* Active Sessions */}
                <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-5 sm:p-6 space-y-4">
                  <div>
                    <h3 className="text-base font-semibold text-white">
                      Active Device Sessions ({sessions.length})
                    </h3>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Review browsers and devices currently signed into your account.
                    </p>
                  </div>
                  <div className="space-y-2.5">
                    {sessions.map((s) => (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-zinc-200">{s.user_agent || "Browser session"}</p>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            IP: {s.ip_address} · Started {new Date(s.created_at).toLocaleString()}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => revokeSession(s.id)}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-red-600/80 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:text-white transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Revoke
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
