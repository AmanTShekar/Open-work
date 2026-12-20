"use client";

import React, { useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Headphones,
  MessageSquare,
  Palette,
  Rocket,
  Settings,
  Shield,
  Sparkles,
  Star,
  Terminal,
  X,
  Zap,
} from "lucide-react";
import type { MemberDTO, PresenceSettings, UserSummary } from "@/lib/types";
import {
  formatStatusSourceLabel,
  mergePresenceSettings,
  resolveActiveInactiveHex,
  resolveStatusHexColor,
} from "@/lib/presenceEngine";
import { RoleBadge } from "./IdentityBadges";

export const PROFILE_BANNER_PRESETS = [
  { label: "Midnight Indigo", hex: "#1e1b4b" },
  { label: "Deep Teal", hex: "#042f2e" },
  { label: "Ocean Cyan", hex: "#083344" },
  { label: "Royal Violet", hex: "#2e1065" },
  { label: "Crimson Slate", hex: "#450a0a" },
  { label: "Obsidian Zinc", hex: "#18181b" },
];

export const PROFILE_ACCENT_PRESETS = [
  { label: "Indigo", hex: "#6366f1" },
  { label: "Cyan", hex: "#06b6d4" },
  { label: "Emerald", hex: "#10b981" },
  { label: "Rose", hex: "#f43f5e" },
  { label: "Amber", hex: "#f59e0b" },
  { label: "Violet", hex: "#8b5cf6" },
];

export const AVATAR_BADGE_OPTIONS: {
  key: string;
  label: string;
  Icon?: React.ComponentType<{ className?: string }>;
}[] = [
  { key: "", label: "None" },
  { key: "sparkles", label: "Sparkles", Icon: Sparkles },
  { key: "code", label: "Dev", Icon: Code2 },
  { key: "terminal", label: "Terminal", Icon: Terminal },
  { key: "palette", label: "Creator", Icon: Palette },
  { key: "shield", label: "Guard", Icon: Shield },
  { key: "rocket", label: "Builder", Icon: Rocket },
  { key: "headphones", label: "Audio", Icon: Headphones },
  { key: "star", label: "Star", Icon: Star },
  { key: "zap", label: "Fast", Icon: Zap },
];

export function renderProfileBadgeIcon(badgeKey?: string, className = "w-3 h-3") {
  const opt = AVATAR_BADGE_OPTIONS.find((b) => b.key === (badgeKey || ""));
  if (!opt?.Icon) return null;
  const Icon = opt.Icon;
  return <Icon className={className} />;
}

export function formatSpecialTag(u?: Pick<UserSummary, "username" | "user_tag">): string {
  if (!u) return "";
  const tag = u.user_tag || "0000";
  return `@${u.username}#${tag}`;
}

export function matchesUserSearch(u: UserSummary, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const clean = q.replace(/^@/, "");
  const fullHandle = `${u.username}#${u.user_tag || ""}`.toLowerCase();
  const hashTag = `#${u.user_tag || ""}`.toLowerCase();
  return (
    u.display_name.toLowerCase().includes(clean) ||
    u.username.toLowerCase().includes(clean) ||
    (u.user_tag || "").toLowerCase().includes(clean.replace(/^#/, "")) ||
    hashTag.includes(q) ||
    fullHandle.includes(clean)
  );
}

export const STATUS_OPTIONS: {
  value: UserSummary["status"];
  label: string;
  description: string;
  dotClass: string;
  textClass: string;
  pillClass: string;
}[] = [
  {
    value: "online",
    label: "Online",
    description: "Active and available",
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-400",
    pillClass: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  },
  {
    value: "idle",
    label: "Idle",
    description: "Stepped away briefly",
    dotClass: "bg-amber-400",
    textClass: "text-amber-300",
    pillClass: "border-amber-400/35 bg-amber-400/10 text-amber-200",
  },
  {
    value: "dnd",
    label: "Do Not Disturb",
    description: "Focused · busy mode",
    dotClass: "bg-red-500",
    textClass: "text-red-400",
    pillClass: "border-red-500/35 bg-red-500/10 text-red-300",
  },
  {
    value: "offline",
    label: "Offline",
    description: "Appear offline",
    dotClass: "bg-zinc-500",
    textClass: "text-zinc-400",
    pillClass: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
  },
];

export function StatusIndicatorGlyph({
  status,
  settings,
  sizeClass = "w-3 h-3",
}: {
  status?: UserSummary["status"] | string;
  settings?: Partial<PresenceSettings>;
  sizeClass?: string;
}) {
  const effective = resolveEffectiveStatus(status);
  const hex = resolveStatusHexColor(effective, settings);
  return (
    <svg viewBox="0 0 16 16" className={`${sizeClass} shrink-0`} aria-hidden="true">
      {effective === "online" && (
        <>
          <circle cx="8" cy="8" r="6.5" fill={hex} />
          <circle cx="6.2" cy="6.2" r="1.8" fill="#ffffff" fillOpacity="0.35" />
        </>
      )}
      {effective === "idle" && (
        <>
          <circle cx="8" cy="8" r="7" fill="#09090b" />
          <path
            d="M11.8 10.7A5.6 5.6 0 0 1 5.3 4.2a5.7 5.7 0 1 0 6.5 6.5Z"
            fill={hex}
          />
        </>
      )}
      {effective === "dnd" && (
        <>
          <circle cx="8" cy="8" r="6.5" fill={hex} />
          <rect x="3.5" y="6.6" width="9" height="2.8" rx="1.4" fill="#09090b" />
        </>
      )}
      {effective === "offline" && (
        <circle cx="8" cy="8" r="4.9" fill="#09090b" stroke={hex} strokeWidth="2.8" />
      )}
    </svg>
  );
}

function resolveIndicatorContainerClass(sizeClass: string): string {
  if (/\bw-(16|20|24)\b/.test(sizeClass)) {
    return "-bottom-0.5 -right-0.5 w-5 h-5 p-[2px]";
  }
  if (/\bw-(11|12|14)\b/.test(sizeClass)) {
    return "-bottom-0.5 -right-0.5 w-4 h-4 p-[1.5px]";
  }
  if (/\bw-(8|9|10)\b/.test(sizeClass)) {
    return "-bottom-0.5 -right-0.5 w-3.5 h-3.5 p-[1.5px]";
  }
  return "-bottom-0.5 -right-0.5 w-3 h-3 p-[1px]";
}

export function getStatusMeta(status?: string, settings?: Partial<PresenceSettings>) {
  const base = STATUS_OPTIONS.find((opt) => opt.value === status) || STATUS_OPTIONS[3];
  return {
    ...base,
    hexColor: resolveStatusHexColor(base.value, settings),
  };
}

export function resolveEffectiveStatus(
  status?: string,
  onlineOverride?: boolean
): UserSummary["status"] {
  const chosen = STATUS_OPTIONS.some((opt) => opt.value === status)
    ? (status as UserSummary["status"])
    : "offline";
  if (onlineOverride === undefined) return chosen;
  if (!onlineOverride) return "offline";
  return chosen === "offline" ? "offline" : chosen;
}

export function SpecialTagCopyButton({
  user,
  className = "",
}: {
  user: Pick<UserSummary, "username" | "user_tag">;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const specialHandle = formatSpecialTag(user);

  function copyTag() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(specialHandle).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <button
      type="button"
      onClick={copyTag}
      title="Copy Discord-style Special ID"
      className={`inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2 py-0.5 text-xs font-mono text-indigo-300 transition ${className}`}
    >
      <span>{specialHandle}</span>
      {copied ? (
        <Check className="w-3 h-3 text-emerald-400" />
      ) : (
        <Copy className="w-3 h-3 text-zinc-400" />
      )}
    </button>
  );
}

interface PersonalizedAvatarProps {
  user?: Pick<
    UserSummary,
    "display_name" | "avatar_url" | "accent_color" | "avatar_badge" | "status" | "presence_settings"
  >;
  nameFallback?: string;
  sizeClass?: string;
  textSizeClass?: string;
  onlineOverride?: boolean;
  showStatusDot?: boolean;
  showBadge?: boolean;
}

export function PersonalizedAvatar({
  user,
  nameFallback = "U",
  sizeClass = "w-8 h-8",
  textSizeClass = "text-xs",
  onlineOverride,
  showStatusDot = false,
  showBadge = true,
}: PersonalizedAvatarProps) {
  const [imgErr, setImgErr] = useState(false);
  const label = user?.display_name || nameFallback;
  const accent = user?.accent_color || "#6366f1";
  const settings = mergePresenceSettings(user?.presence_settings, accent);
  const statusKey = resolveEffectiveStatus(user?.status, onlineOverride);
  const statusMeta = getStatusMeta(statusKey, settings);

  const isConsideredActive = statusKey === "online";
  const isBusy = statusKey === "dnd";
  const isIdle = statusKey === "idle";
  const isOffline = statusKey === "offline";
  const ringHex = isConsideredActive
    ? resolveActiveInactiveHex(true, settings, accent)
    : isBusy
      ? statusMeta.hexColor
      : isOffline
        ? settings.offline_color || "#71717a"
        : resolveActiveInactiveHex(false, settings, accent);

  const avatarFrameStyle: React.CSSProperties = {};
  if (isConsideredActive || isBusy) {
    if (settings.active_ring_style === "glow") {
      avatarFrameStyle.borderColor = ringHex;
      avatarFrameStyle.boxShadow = `0 0 0 2px ${ringHex}45, 0 0 12px ${ringHex}66`;
    } else if (settings.active_ring_style === "solid") {
      avatarFrameStyle.borderColor = ringHex;
      avatarFrameStyle.boxShadow = `0 0 0 1.5px ${ringHex}`;
    } else if (settings.active_ring_style === "pulse") {
      avatarFrameStyle.borderColor = ringHex;
    } else {
      avatarFrameStyle.borderColor = ringHex;
    }
  } else if (isIdle) {
    avatarFrameStyle.borderColor = `${ringHex}aa`;
  } else {
    avatarFrameStyle.borderColor = `${ringHex}66`;
  }

  const stateDimClass = isOffline
    ? "opacity-55 grayscale-[50%]"
    : isIdle
      ? "opacity-85 grayscale-[15%]"
      : "";
  const indicatorBoxClass = resolveIndicatorContainerClass(sizeClass);

  return (
    <span className={`relative inline-flex shrink-0 ${stateDimClass}`}>
      {(isConsideredActive || isBusy) && settings.active_ring_style === "pulse" && (
        <span
          aria-hidden="true"
          style={{ borderColor: ringHex }}
          className="absolute inset-0 rounded-full border-2 pointer-events-none nexus-voice-ring"
        />
      )}
      {user?.avatar_url && !imgErr ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={user.avatar_url}
          alt={label}
          onError={() => setImgErr(true)}
          style={avatarFrameStyle}
          className={`${sizeClass} rounded-full object-cover border-2 bg-zinc-900 transition-all`}
        />
      ) : (
        <span
          style={{
            backgroundColor: isConsideredActive || isBusy ? `${accent}33` : `${ringHex}18`,
            ...avatarFrameStyle,
          }}
          className={`${sizeClass} rounded-full border-2 flex items-center justify-center ${textSizeClass} font-semibold text-zinc-100 transition-all`}
        >
          {label.slice(0, 2).toUpperCase()}
        </span>
      )}

      {showBadge && user?.avatar_badge && (
        <span
          style={{ borderColor: accent }}
          className="absolute -top-1 -right-1 rounded-full bg-zinc-950 border p-0.5 text-zinc-100 shadow"
          title={AVATAR_BADGE_OPTIONS.find((b) => b.key === user.avatar_badge)?.label || "Badge"}
        >
          {renderProfileBadgeIcon(user.avatar_badge, "w-2.5 h-2.5")}
        </span>
      )}

      {showStatusDot && (
        <span
          title={`${statusMeta.label} (${isConsideredActive ? "Active" : isIdle ? "Inactive" : isBusy ? "Busy" : "Offline"})`}
          aria-label={statusMeta.label}
          className={`absolute rounded-full bg-zinc-950 shadow-sm flex items-center justify-center ${indicatorBoxClass}`}
        >
          <StatusIndicatorGlyph status={statusKey} settings={settings} sizeClass="w-full h-full" />
        </span>
      )}
    </span>
  );
}

interface UserProfileCardModalProps {
  targetUser: UserSummary;
  member?: MemberDTO;
  isSelf: boolean;
  isOnline?: boolean;
  onStartDM?: (userId: string) => void;
  onEditOwnProfile?: () => void;
  onClose: () => void;
}

export function UserProfileCardModal({
  targetUser,
  member,
  isSelf,
  isOnline,
  onStartDM,
  onEditOwnProfile,
  onClose,
}: UserProfileCardModalProps) {
  const banner = targetUser.banner_color || "#1e1b4b";
  const accent = targetUser.accent_color || "#6366f1";
  const effectiveStatus = resolveEffectiveStatus(targetUser.status, isOnline);
  const effectiveStatusMeta = getStatusMeta(
    effectiveStatus,
    targetUser.presence_settings
  );
  const autoBadge = formatStatusSourceLabel(targetUser.status_source);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ borderColor: `${accent}55` }}
        className="w-full max-w-sm rounded-2xl border bg-zinc-900 overflow-hidden shadow-2xl text-zinc-100"
      >
        {/* Personalized Banner */}
        <div
          style={{
            background: `linear-gradient(135deg, ${banner} 0%, ${accent}66 100%)`,
          }}
          className="h-24 relative p-3 flex justify-end items-start"
        >
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full bg-black/45 hover:bg-black/70 text-zinc-200 transition"
            aria-label="Close profile card"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Avatar & Actions */}
        <div className="px-5 pb-5">
          <div className="flex items-end justify-between -mt-10 mb-3">
            <PersonalizedAvatar
              user={targetUser}
              sizeClass="w-20 h-20 ring-4 ring-zinc-900"
              textSizeClass="text-xl"
              onlineOverride={isOnline}
              showStatusDot
            />
            {isSelf ? (
              onEditOwnProfile && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditOwnProfile();
                  }}
                  style={{ borderColor: `${accent}88` }}
                  className="inline-flex items-center gap-1.5 rounded-lg border bg-zinc-950 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition"
                >
                  <Settings className="w-3.5 h-3.5" /> Personalize Profile
                </button>
              )
            ) : (
              onStartDM && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onStartDM(targetUser.id);
                  }}
                  style={{ backgroundColor: accent }}
                  className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 transition shadow"
                >
                  <MessageSquare className="w-3.5 h-3.5" /> Direct Message
                </button>
              )
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/75 p-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-white">{targetUser.display_name}</h3>
                {(member || targetUser.is_org_owner) && (
                  <RoleBadge
                    compact
                    roleName={member?.role_name}
                    roleColor={member?.role_color}
                    rolePosition={member?.role_position}
                    isOrgOwner={targetUser.is_org_owner}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-1">
                <SpecialTagCopyButton user={targetUser} />
                <span
                  style={{ borderColor: `${effectiveStatusMeta.hexColor}55` }}
                  className="inline-flex items-center gap-1.5 rounded-md border bg-zinc-900/90 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200"
                >
                  <StatusIndicatorGlyph
                    status={effectiveStatus}
                    settings={targetUser.presence_settings}
                    sizeClass="w-2.5 h-2.5"
                  />
                  {effectiveStatusMeta.label}
                </span>
                {autoBadge && (
                  <span className="inline-flex items-center rounded-md border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400">
                    {autoBadge}
                  </span>
                )}
                {targetUser.pronouns && (
                  <span className="text-[11px] text-zinc-400">{targetUser.pronouns}</span>
                )}
              </div>
            </div>

            {targetUser.custom_status && (
              <div className="rounded-lg bg-zinc-900/90 border border-zinc-800/80 px-2.5 py-1.5 text-xs text-zinc-300">
                <span className="text-zinc-500 mr-1.5">Status:</span>
                {targetUser.custom_status}
              </div>
            )}

            <div className="pt-2 border-t border-zinc-800/80 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                About Me
              </p>
              <p className="text-xs text-zinc-300 whitespace-pre-wrap leading-relaxed">
                {targetUser.bio || "No bio set yet."}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
