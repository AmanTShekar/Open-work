"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, MessageSquare, Search, Users, X } from "lucide-react";
import { buildGroupedMemberRoster, type RosterEntry } from "@/lib/presenceMembers";
import type { MemberDTO, UserSummary } from "@/lib/types";
import { RoleBadge, RoleIdentityIcon } from "./IdentityBadges";
import { PersonalizedAvatar, StatusIndicatorGlyph, formatSpecialTag, getStatusMeta } from "./UserProfileUI";

interface ActiveMembersListProps {
  allUsers: UserSummary[];
  members?: MemberDTO[];
  onlineUserIds: Set<string>;
  currentUser: UserSummary;
  title?: string;
  onInspectProfile?: (userId: string) => void;
  onStartDM?: (userId: string) => void;
  onClose?: () => void;
}

/** Discord-style grouped member list showing Active/Online, Away & Busy, and Offline teammates. */
export function ActiveMembersList({
  allUsers,
  members,
  onlineUserIds,
  currentUser,
  title = "Members",
  onInspectProfile,
  onStartDM,
  onClose,
}: ActiveMembersListProps) {
  const [query, setQuery] = useState("");
  const [showOffline, setShowOffline] = useState(true);

  const roster = useMemo(
    () =>
      buildGroupedMemberRoster({
        allUsers,
        members,
        onlineUserIds,
        currentUserId: currentUser.id,
        currentUserStatus: currentUser.status,
        query,
      }),
    [allUsers, members, onlineUserIds, currentUser.id, currentUser.status, query]
  );

  function renderEntryRow(entry: RosterEntry) {
    const { user: u, member, isSelf, isConnected, effectiveStatus } = entry;
    const statusMeta = getStatusMeta(effectiveStatus, u.presence_settings);
    const specialTag = formatSpecialTag(u);
    const statusLine = u.custom_status
      ? u.custom_status
      : `${statusMeta.label}${specialTag ? ` · ${specialTag}` : ""}`;

    return (
      <div
        key={u.id}
        className={`group flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 transition hover:bg-zinc-800/75 ${
          effectiveStatus === "offline" ? "opacity-65 hover:opacity-100" : ""
        }`}
      >
        <button
          type="button"
          onClick={() => onInspectProfile?.(u.id)}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-lg"
          title={`View ${u.display_name}${specialTag ? ` (${specialTag})` : ""}`}
        >
          <PersonalizedAvatar
            user={u}
            sizeClass="w-8 h-8"
            textSizeClass="text-[11px]"
            onlineOverride={isConnected}
            showStatusDot
            showBadge={false}
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <RoleIdentityIcon
                roleName={member?.role_name}
                rolePosition={member?.role_position}
                isOrgOwner={u.is_org_owner}
                className="w-3.5 h-3.5 shrink-0"
              />
              <span
                style={
                  effectiveStatus !== "offline" && member?.role_color
                    ? { color: member.role_color }
                    : undefined
                }
                className="text-[13px] font-medium text-zinc-100 truncate"
              >
                {u.display_name}
              </span>
              {isSelf && (
                <span className="text-[10px] font-mono text-zinc-400 shrink-0">(you)</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-zinc-400">
              <StatusIndicatorGlyph
                status={effectiveStatus}
                settings={u.presence_settings}
                sizeClass="w-2.5 h-2.5"
              />
              <span className="truncate">{statusLine}</span>
            </div>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {(member || u.is_org_owner) && (
            <span className="inline-flex max-w-[104px] truncate">
              <RoleBadge
                compact
                roleName={member?.role_name}
                roleColor={member?.role_color}
                rolePosition={member?.role_position}
                isOrgOwner={u.is_org_owner}
              />
            </span>
          )}
          {onStartDM && !isSelf && (
            <button
              type="button"
              onClick={() => onStartDM(u.id)}
              aria-label={`Direct message ${u.display_name}`}
              title={`Message ${u.display_name}`}
              className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-transparent hover:border-zinc-700 hover:bg-zinc-900 text-zinc-400 hover:text-indigo-300 opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition"
            >
              <MessageSquare className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 py-3 border-b border-zinc-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold text-white truncate">{title}</span>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            {roster.totalActiveCount} online
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close members list"
            className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="p-2.5 border-b border-zinc-800/70 shrink-0">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find member, role, or #tag..."
            className="w-full min-h-[34px] rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-8 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-2 p-1 text-zinc-400 hover:text-white"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto ow-scroll-gutter p-2.5 space-y-4">
        {roster.online.length > 0 && (
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-emerald-400/90">
              Online — {roster.online.length}
            </p>
            <div className="space-y-0.5">{roster.online.map(renderEntryRow)}</div>
          </div>
        )}

        {roster.awayBusy.length > 0 && (
          <div className="space-y-1">
            <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-amber-300/90">
              Away &amp; Busy — {roster.awayBusy.length}
            </p>
            <div className="space-y-0.5">{roster.awayBusy.map(renderEntryRow)}</div>
          </div>
        )}

        {roster.offline.length > 0 && (
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setShowOffline((v) => !v)}
              aria-expanded={showOffline}
              className="w-full px-2 py-0.5 inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500 hover:text-zinc-300 transition text-left"
            >
              {showOffline ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
              <span>Offline — {roster.offline.length}</span>
            </button>
            {showOffline && <div className="space-y-0.5">{roster.offline.map(renderEntryRow)}</div>}
          </div>
        )}

        {roster.online.length === 0 && roster.awayBusy.length === 0 && roster.offline.length === 0 && (
          <p className="py-8 text-center text-xs text-zinc-500">No members match &ldquo;{query}&rdquo;.</p>
        )}
      </div>
    </div>
  );
}
