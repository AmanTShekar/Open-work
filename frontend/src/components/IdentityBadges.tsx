"use client";

import React from "react";
import {
  BadgeCheck,
  Code2,
  Crown,
  Eye,
  Globe,
  Hash,
  Lock,
  Palette,
  Shield,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import type { AssetAccessScope, AssetDTO, RoleDTO } from "@/lib/types";

export function RoleIdentityIcon({
  roleName,
  rolePosition = 0,
  isOrgOwner = false,
  className = "w-3.5 h-3.5",
}: {
  roleName?: string;
  rolePosition?: number;
  isOrgOwner?: boolean;
  className?: string;
}) {
  if (isOrgOwner) {
    return (
      <span title="Company Owner" aria-label="Company Owner" className="inline-flex items-center shrink-0">
        <Crown className={`${className} text-amber-400`} />
      </span>
    );
  }
  const n = (roleName || "").toLowerCase();
  if (rolePosition >= 90 || n.includes("admin") || n.includes("lead")) {
    return (
      <span title={roleName || "Admin"} aria-label={roleName || "Admin"} className="inline-flex items-center shrink-0">
        <ShieldCheck className={`${className} text-rose-400`} />
      </span>
    );
  }
  if (n.includes("dev") || n.includes("eng") || n.includes("git")) {
    return (
      <span title={roleName || "Developer"} aria-label={roleName || "Developer"} className="inline-flex items-center shrink-0">
        <Code2 className={`${className} text-sky-400`} />
      </span>
    );
  }
  if (n.includes("creativ") || n.includes("design") || n.includes("edit") || n.includes("media")) {
    return (
      <span title={roleName || "Creative"} aria-label={roleName || "Creative"} className="inline-flex items-center shrink-0">
        <Palette className={`${className} text-pink-400`} />
      </span>
    );
  }
  if (n.includes("guest") || (rolePosition > 0 && rolePosition <= 15)) {
    return (
      <span title={roleName || "Guest"} aria-label={roleName || "Guest"} className="inline-flex items-center shrink-0">
        <Eye className={`${className} text-zinc-400`} />
      </span>
    );
  }
  if (n.includes("member")) {
    return (
      <span title={roleName || "Member"} aria-label={roleName || "Member"} className="inline-flex items-center shrink-0">
        <UserCheck className={`${className} text-emerald-400`} />
      </span>
    );
  }
  return (
    <span title={roleName || "Role"} aria-label={roleName || "Role"} className="inline-flex items-center shrink-0">
      <BadgeCheck className={`${className} text-indigo-400`} />
    </span>
  );
}

export function RoleBadge({
  roleName,
  roleColor = "#6366f1",
  rolePosition,
  isOrgOwner = false,
  compact = false,
}: {
  roleName?: string;
  roleColor?: string;
  rolePosition?: number;
  isOrgOwner?: boolean;
  compact?: boolean;
}) {
  if (isOrgOwner && !roleName) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
        <Crown className="w-3 h-3 text-amber-400" />
        Owner
      </span>
    );
  }
  if (!roleName) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-900/90 font-medium text-zinc-100 ${
        compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]"
      }`}
      title={roleName}
    >
      <span
        className="w-2 h-2 rounded-full shrink-0"
        style={{ backgroundColor: roleColor || "#6366f1" }}
      />
      <RoleIdentityIcon
        roleName={roleName}
        rolePosition={rolePosition}
        isOrgOwner={isOrgOwner}
        className="w-3 h-3"
      />
      <span className="truncate max-w-[110px]">{roleName}</span>
    </span>
  );
}

function resolveMinRoleLabel(roles: RoleDTO[] | undefined, minPos: number): string {
  if (minPos <= 0) return "";
  const exact = roles?.find((r) => r.position === minPos);
  if (exact) return `${exact.name}+`;
  const matching = roles
    ?.filter((r) => r.position >= minPos)
    .sort((a, b) => a.position - b.position)[0];
  return matching ? `${matching.name}+` : "Senior Roles";
}

export function summarizeRoleScope(
  roles: RoleDTO[] | undefined,
  minRolePosition: number,
  allowedRoleIds?: string[]
): string {
  const picked = (allowedRoleIds || [])
    .map((id) => roles?.find((r) => r.id === id)?.name)
    .filter(Boolean) as string[];
  const minLbl = resolveMinRoleLabel(roles, minRolePosition);

  if (picked.length > 0 && minLbl) {
    return picked.length <= 2 ? `${picked.join(", ")} (${minLbl})` : `${picked.length} Roles (${minLbl})`;
  }
  if (picked.length > 0) {
    return picked.length <= 2 ? picked.join(", ") : `${picked.length} Roles`;
  }
  if (minLbl) return minLbl;
  return "By Role";
}

export function AssetAccessBadge({
  accessScope,
  channelName,
  minRolePosition = 0,
  allowedRoleIds,
  allowedRoleCount = 0,
  roles,
  compact = false,
}: {
  accessScope?: AssetAccessScope;
  channelName?: string;
  minRolePosition?: number;
  allowedRoleIds?: string[];
  allowedRoleCount?: number;
  roles?: RoleDTO[];
  compact?: boolean;
}) {
  const scope: AssetAccessScope = accessScope || "group";
  const baseClass = `inline-flex items-center gap-1 rounded-full border font-medium ${
    compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[10px]"
  }`;

  if (scope === "channel") {
    return (
      <span
        className={`${baseClass} border-amber-500/35 bg-amber-500/15 text-amber-200`}
        title={
          channelName
            ? `Accessible only to members of #${channelName}`
            : "Restricted to channel members only"
        }
      >
        <Lock className="w-2.5 h-2.5 text-amber-400 shrink-0" />
        {channelName ? (
          <span className="inline-flex items-center gap-0.5 truncate max-w-[110px]">
            <Hash className="w-2.5 h-2.5 shrink-0" />
            {channelName}
          </span>
        ) : (
          <span>Channel Only</span>
        )}
      </span>
    );
  }

  if (scope === "role_level") {
    let label = summarizeRoleScope(roles, minRolePosition, allowedRoleIds);
    if (label === "By Role" && allowedRoleCount > 0) {
      label = `${allowedRoleCount} ${allowedRoleCount === 1 ? "Role" : "Roles"}`;
    }
    return (
      <span
        className={`${baseClass} border-indigo-500/35 bg-indigo-500/15 text-indigo-200`}
        title={`Role-based access (${label})`}
      >
        <Shield className="w-2.5 h-2.5 text-indigo-400 shrink-0" />
        <span className="truncate max-w-[130px]">{label}</span>
      </span>
    );
  }

  return (
    <span
      className={`${baseClass} border-zinc-700/80 bg-zinc-900/80 text-zinc-300`}
      title="Accessible to Work Group members with View Uploads permission"
    >
      <Globe className="w-2.5 h-2.5 text-zinc-400 shrink-0" />
      <span>Group</span>
    </span>
  );
}

export function formatAssetScopeSummary(
  a: Pick<AssetDTO, "access_scope" | "channel_name" | "min_role_position" | "allowed_role_ids" | "edit_min_role_position">,
  roles?: RoleDTO[]
): string {
  const scope = a.access_scope || "group";
  let viewPart = "Work Group";
  if (scope === "channel") {
    viewPart = a.channel_name ? `#${a.channel_name} members only` : "Channel members only";
  } else if (scope === "role_level") {
    const label = summarizeRoleScope(roles, a.min_role_position || 0, a.allowed_role_ids);
    viewPart = `Roles: ${label}`;
  }
  if (a.edit_min_role_position && a.edit_min_role_position > 0) {
    const editLbl = resolveMinRoleLabel(roles, a.edit_min_role_position);
    return `${viewPart} · Edit: ${editLbl}`;
  }
  return viewPart;
}
