"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Eye,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { hasPerm, PERM, type MemberDTO, type PermissionDef, type RoleDTO, type UserSummary } from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { RoleBadge, RoleIdentityIcon } from "./IdentityBadges";
import { PersonalizedAvatar, formatSpecialTag } from "./UserProfileUI";

const DISCORD_ROLE_COLORS = [
  "#6366f1",
  "#10b981",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#f43f5e",
  "#f59e0b",
  "#eab308",
  "#84cc16",
  "#14b8a6",
  "#64748b",
];

function PermissionSwitch({
  checked,
  disabled,
  color,
  label,
  description,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  color: string;
  label: string;
  description: string;
  onToggle: () => void;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-4 rounded-xl border p-3.5 transition ${
        checked
          ? "border-zinc-700 bg-zinc-900/90"
          : "border-zinc-800/80 bg-zinc-950/60 hover:border-zinc-700/80"
      }`}
    >
      <div className="min-w-0">
        <p className="text-sm font-medium text-zinc-100">{label}</p>
        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onToggle}
        style={{ backgroundColor: checked ? color || "#10b981" : "#3f3f46" }}
        className="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 mt-0.5"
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

interface RoleManagerProps {
  groupId: string;
  permissionCatalog: PermissionDef[];
  allUsers: UserSummary[];
  currentUserId?: string;
  canManageRoles: boolean;
  canManageUsers: boolean;
  previewRoleId?: string | null;
  onPreviewRole?: (roleId: string | null) => void;
  onStartDM?: (userId: string) => void;
  onChanged?: () => void;
}

export function RoleManager({
  groupId,
  permissionCatalog,
  allUsers,
  currentUserId,
  canManageRoles,
  canManageUsers,
  previewRoleId = null,
  onPreviewRole,
  onStartDM,
  onChanged,
}: RoleManagerProps) {
  const [sectionTab, setSectionTab] = useState<"roles" | "members">("roles");
  const [roleSubTab, setRoleSubTab] = useState<"display" | "permissions" | "members">("display");

  const [roles, setRoles] = useState<RoleDTO[]>([]);
  const [members, setMembers] = useState<MemberDTO[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>("");

  const [roleQuery, setRoleQuery] = useState("");
  const [permQuery, setPermQuery] = useState("");
  const [memberQuery, setMemberQuery] = useState("");
  const [memberRoleFilter, setMemberRoleFilter] = useState("");

  const [showCreateRole, setShowCreateRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleColor, setNewRoleColor] = useState("#6366f1");
  const [newRolePosition, setNewRolePosition] = useState(50);

  const [editRoleName, setEditRoleName] = useState("");
  const [editRoleColor, setEditRoleColor] = useState("#6366f1");
  const [editRolePosition, setEditRolePosition] = useState(40);
  const [savingRoleMeta, setSavingRoleMeta] = useState(false);

  const [inviteUserId, setInviteUserId] = useState("");
  const [inviteRoleId, setInviteRoleId] = useState("");
  const [roleMemberToAdd, setRoleMemberToAdd] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refresh() {
    const [rRes, mRes] = await Promise.all([api.listRoles(groupId), api.listMembers(groupId)]);
    const sorted = [...rRes.roles].sort((a, b) => b.position - a.position);
    setRoles(sorted);
    setMembers(mRes.members);
    if (!selectedRoleId && sorted.length > 0) {
      setSelectedRoleId(sorted[0].id);
    }
    if (!inviteRoleId && sorted.length > 0) {
      const def = sorted.find((r) => r.is_default) || sorted[0];
      setInviteRoleId(def.id);
    }
  }

  useEffect(() => {
    setSelectedRoleId("");
    setError("");
    setNotice("");
    refresh().catch((e) => setError(e instanceof Error ? e.message : "Failed to load roles"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  const activeRole = roles.find((r) => r.id === selectedRoleId);

  useEffect(() => {
    if (activeRole) {
      setEditRoleName(activeRole.name);
      setEditRoleColor(activeRole.color || "#6366f1");
      setEditRolePosition(activeRole.position);
    }
  }, [activeRole]);

  const userMap = useMemo(() => new Map(allUsers.map((u) => [u.id, u])), [allUsers]);
  const sortedRoles = useMemo(() => [...roles].sort((a, b) => b.position - a.position), [roles]);

  const visibleRoles = useMemo(() => {
    const q = roleQuery.trim().toLowerCase();
    if (!q) return sortedRoles;
    return sortedRoles.filter((r) => r.name.toLowerCase().includes(q));
  }, [sortedRoles, roleQuery]);

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (memberRoleFilter && m.role_id !== memberRoleFilter) return false;
      if (!q) return true;
      const u = userMap.get(m.user_id);
      const tag = u?.user_tag ? `#${u.user_tag}` : "";
      const hay = `${m.display_name} ${m.username} ${m.email} ${tag} ${m.role_name}`.toLowerCase();
      return hay.includes(q);
    });
  }, [members, memberQuery, memberRoleFilter, userMap]);

  const roleMemberCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of members) {
      counts.set(m.role_id, (counts.get(m.role_id) || 0) + 1);
    }
    return counts;
  }, [members]);

  function hasBit(perms: number, bit: number) {
    return (BigInt(perms) & BigInt(bit)) === BigInt(bit);
  }

  async function togglePermission(role: RoleDTO, bit: number) {
    if (!canManageRoles) return;
    setError("");
    const nextBig = BigInt(role.permissions) ^ BigInt(bit);
    const nextNum = Number(nextBig);
    try {
      await api.updateRole(groupId, role.id, { permissions: nextNum });
      setRoles((prev) => prev.map((r) => (r.id === role.id ? { ...r, permissions: nextNum } : r)));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update role");
    }
  }

  async function clearAllPermissions(role: RoleDTO) {
    if (!canManageRoles) return;
    setError("");
    try {
      await api.updateRole(groupId, role.id, { permissions: 0 });
      setRoles((prev) => prev.map((r) => (r.id === role.id ? { ...r, permissions: 0 } : r)));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to clear permissions");
    }
  }

  async function handleSaveRoleMeta(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRole || !canManageRoles || !editRoleName.trim()) return;
    setError("");
    setNotice("");
    setSavingRoleMeta(true);
    const clampedPos = Math.max(1, Math.min(100, Number(editRolePosition) || 1));
    try {
      await api.updateRole(groupId, activeRole.id, {
        name: editRoleName.trim(),
        color: editRoleColor,
        position: clampedPos,
      });
      setRoles((prev) =>
        prev
          .map((r) =>
            r.id === activeRole.id
              ? { ...r, name: editRoleName.trim(), color: editRoleColor, position: clampedPos }
              : r
          )
          .sort((a, b) => b.position - a.position)
      );
      setNotice("Role display updated.");
      setTimeout(() => setNotice(""), 2000);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role");
    } finally {
      setSavingRoleMeta(false);
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    if (!newRoleName.trim()) return;
    setError("");
    const clampedPos = Math.max(1, Math.min(99, Number(newRolePosition) || 50));
    try {
      const res = await api.createRole(groupId, {
        name: newRoleName.trim(),
        color: newRoleColor,
        permissions:
          PERM.VIEW_GROUP | PERM.VIEW_DOCS | PERM.VIEW_TASKS | PERM.SEND_MESSAGES | PERM.VIEW_ASSETS,
        position: clampedPos,
      });
      setNewRoleName("");
      setShowCreateRole(false);
      setRoles((prev) => [...prev, res.role].sort((a, b) => b.position - a.position));
      setSelectedRoleId(res.role.id);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create role");
    }
  }

  async function handleDeleteRole(roleId: string) {
    setError("");
    try {
      await api.deleteRole(groupId, roleId);
      const next = roles.filter((r) => r.id !== roleId);
      setRoles(next);
      setSelectedRoleId(next[0]?.id || "");
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete role");
    }
  }

  async function handleAssignMember(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteUserId || !inviteRoleId) return;
    setError("");
    try {
      await api.assignMember(groupId, inviteUserId, inviteRoleId);
      setInviteUserId("");
      await refresh();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to assign member");
    }
  }

  async function handleQuickMemberRoleChange(uid: string, roleId: string) {
    if (!canManageUsers || !roleId) return;
    setError("");
    try {
      await api.assignMember(groupId, uid, roleId);
      await refresh();
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update member role");
    }
  }

  async function handleRemoveMember(uid: string) {
    setError("");
    try {
      await api.removeMember(groupId, uid);
      setMembers((prev) => prev.filter((m) => m.user_id !== uid));
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to remove member");
    }
  }

  const filteredCatalog = useMemo(() => {
    const q = permQuery.trim().toLowerCase();
    if (!q) return permissionCatalog;
    return permissionCatalog.filter(
      (p) =>
        p.label.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [permissionCatalog, permQuery]);

  const categories = Array.from(new Set(filteredCatalog.map((p) => p.category)));
  const activeRoleMembers = activeRole ? members.filter((m) => m.role_id === activeRole.id) : [];

  return (
    <div className="p-3.5 sm:p-6 w-full max-w-none space-y-5 sm:space-y-6">
      {/* Top Discord-Style Server Settings Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-zinc-800/80">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">Roles &amp; Members</h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Manage group roles, granular channel &amp; asset permissions, and member access.
          </p>
        </div>

        <div className="inline-flex w-full sm:w-auto rounded-xl border border-zinc-800 bg-zinc-900/90 p-1 text-[13px]">
          <button
            type="button"
            onClick={() => setSectionTab("roles")}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-lg px-3.5 min-h-[38px] font-medium transition ${
              sectionTab === "roles" ? "bg-white text-zinc-950 font-semibold shadow-sm" : "text-zinc-300 hover:text-white"
            }`}
          >
            <Shield className={`w-4 h-4 ${sectionTab === "roles" ? "text-zinc-950" : "text-sky-400"}`} />
            <span>Roles</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-mono ${sectionTab === "roles" ? "bg-zinc-900/15 text-zinc-950" : "bg-zinc-950/90 text-zinc-300"}`}>
              {roles.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSectionTab("members")}
            className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-lg px-3.5 min-h-[38px] font-medium transition ${
              sectionTab === "members" ? "bg-white text-zinc-950 font-semibold shadow-sm" : "text-zinc-300 hover:text-white"
            }`}
          >
            <Users className={`w-4 h-4 ${sectionTab === "members" ? "text-zinc-950" : "text-sky-400"}`} />
            <span>Members</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-mono ${sectionTab === "members" ? "bg-zinc-900/15 text-zinc-950" : "bg-zinc-950/90 text-zinc-300"}`}>
              {members.length}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {/* TAB 1: DISCORD 2-PANE ROLES STUDIO */}
      {sectionTab === "roles" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Role List Rail */}
          <div className="lg:col-span-4 rounded-2xl border border-zinc-800/90 bg-zinc-900/45 overflow-hidden">
            <div className="p-3 border-b border-zinc-800/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 px-1">
                  Group Roles ({roles.length})
                </span>
                {canManageRoles && (
                  <button
                    type="button"
                    onClick={() => setShowCreateRole((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition"
                  >
                    <Plus className="w-3.5 h-3.5" /> Create Role
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={roleQuery}
                  onChange={(e) => setRoleQuery(e.target.value)}
                  placeholder="Search roles..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                />
              </div>
            </div>

            {showCreateRole && canManageRoles && (
              <form onSubmit={handleCreateRole} className="p-3 border-b border-zinc-800/80 bg-zinc-950/70 space-y-2.5">
                <input
                  type="text"
                  required
                  aria-label="New role name"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="Role name (e.g. QA Lead)..."
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-600 focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5">
                  {DISCORD_ROLE_COLORS.slice(0, 8).map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setNewRoleColor(hex)}
                      style={{ backgroundColor: hex }}
                      className={`w-5 h-5 rounded-full border-2 transition ${
                        newRoleColor.toLowerCase() === hex ? "border-white scale-110" : "border-transparent"
                      }`}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Custom new role color"
                    value={newRoleColor}
                    onChange={(e) => setNewRoleColor(e.target.value)}
                    className="w-6 h-5 rounded bg-transparent cursor-pointer"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowCreateRole(false)}
                    className="text-xs text-zinc-400 hover:text-zinc-200 px-2 py-1"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Create Role
                  </button>
                </div>
              </form>
            )}

            <div className="p-2 space-y-1 max-h-[540px] overflow-y-auto ow-scroll-gutter">
              {visibleRoles.map((r) => {
                const selected = r.id === selectedRoleId;
                const count = roleMemberCounts.get(r.id) || 0;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRoleId(r.id)}
                    style={
                      selected
                        ? { backgroundColor: `${r.color || "#6366f1"}1e`, borderColor: `${r.color || "#6366f1"}55` }
                        : undefined
                    }
                    className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
                      selected
                        ? "text-white font-medium"
                        : "border-transparent text-zinc-300 hover:bg-zinc-800/60"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: r.color || "#6366f1" }}
                      />
                      <RoleIdentityIcon roleName={r.name} rolePosition={r.position} className="w-3.5 h-3.5 shrink-0" />
                      <span className="text-xs truncate">{r.name}</span>
                    </span>
                    <span className="text-[11px] font-mono text-zinc-400 shrink-0">
                      {count} {count === 1 ? "member" : "members"}
                    </span>
                  </button>
                );
              })}
              {visibleRoles.length === 0 && (
                <p className="text-xs text-zinc-500 text-center py-4">No roles match filter.</p>
              )}
            </div>
          </div>

          {/* Right Discord-Style Role Editor Canvas */}
          <div className="lg:col-span-8 rounded-2xl border border-zinc-800/90 bg-zinc-900/45 overflow-hidden">
            {activeRole ? (
              <>
                <div className="px-5 pt-5 pb-3 border-b border-zinc-800/80 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs uppercase tracking-wider text-zinc-500 font-semibold">Edit Role —</span>
                      <RoleBadge roleName={activeRole.name} roleColor={activeRole.color} rolePosition={activeRole.position} />
                      {activeRole.is_default && (
                        <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-300">Default</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {onPreviewRole && canManageRoles && (
                        <button
                          type="button"
                          onClick={() => onPreviewRole(previewRoleId === activeRole.id ? null : activeRole.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                            previewRoleId === activeRole.id
                              ? "border-indigo-400 bg-indigo-500/20 text-indigo-100"
                              : "border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
                          }`}
                          title="Preview workspace sections visible to this role"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{previewRoleId === activeRole.id ? "Exit Preview" : "View as Role"}</span>
                        </button>
                      )}
                      {canManageRoles && !activeRole.is_default && (
                        <button
                          type="button"
                          onClick={() => handleDeleteRole(activeRole.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 px-2.5 py-1 text-xs text-red-300 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete Role
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Role View Access Summary Strip */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-500 mr-1">
                      Visible Sections:
                    </span>
                    {(
                      [
                        ["Channels", PERM.VIEW_GROUP],
                        ["Docs & Sheets", PERM.VIEW_DOCS],
                        ["Tasks & Deadlines", PERM.VIEW_TASKS],
                        ["Jira Board", PERM.VIEW_JIRA],
                        ["Media & Files", PERM.VIEW_ASSETS],
                        ["Git", PERM.GIT_READ],
                      ] as const
                    ).map(([lbl, bit]) => {
                      const allowed = hasPerm(activeRole.permissions, bit, false);
                      return (
                        <span
                          key={lbl}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
                            allowed
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                              : "border-zinc-800 bg-zinc-950/70 text-zinc-500"
                          }`}
                        >
                          {allowed ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Lock className="w-2.5 h-2.5 text-zinc-600" />}
                          <span>{lbl}</span>
                        </span>
                      );
                    })}
                  </div>

                  {/* Discord Sub-tabs: Display | Permissions | Manage Members */}
                  <div className="flex items-center gap-5 text-xs border-b border-zinc-800/80 -mb-3">
                    {(
                      [
                        ["display", "Display"],
                        ["permissions", "Permissions"],
                        ["members", `Manage Members (${activeRoleMembers.length})`],
                      ] as const
                    ).map(([k, lbl]) => {
                      const active = roleSubTab === k;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setRoleSubTab(k)}
                          className={`pb-3 border-b-2 font-medium transition ${
                            active
                              ? "border-indigo-400 text-white"
                              : "border-transparent text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="p-5 sm:p-6">
                  {/* SUB-TAB 1: DISPLAY */}
                  {roleSubTab === "display" && (
                    <form onSubmit={handleSaveRoleMeta} className="space-y-5 max-w-xl">
                      <div>
                        <label htmlFor="edit-role-name" className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                          Role Name
                        </label>
                        <input
                          id="edit-role-name"
                          type="text"
                          required
                          disabled={!canManageRoles}
                          value={editRoleName}
                          onChange={(e) => setEditRoleName(e.target.value)}
                          className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 focus:border-zinc-500 focus:outline-none disabled:opacity-70"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                          Role Color
                        </label>
                        <div className="flex flex-wrap items-center gap-2.5">
                          {DISCORD_ROLE_COLORS.map((hex) => {
                            const picked = editRoleColor.toLowerCase() === hex;
                            return (
                              <button
                                key={hex}
                                type="button"
                                disabled={!canManageRoles}
                                onClick={() => setEditRoleColor(hex)}
                                style={{ backgroundColor: hex }}
                                className={`w-8 h-8 rounded-lg flex items-center justify-center border-2 transition ${
                                  picked ? "border-white scale-105" : "border-transparent hover:scale-105"
                                }`}
                              >
                                {picked && <Check className="w-4 h-4 text-white drop-shadow" />}
                              </button>
                            );
                          })}
                          <label className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 cursor-pointer">
                            <span>Custom</span>
                            <input
                              type="color"
                              disabled={!canManageRoles}
                              aria-label="Custom role color"
                              value={editRoleColor}
                              onChange={(e) => setEditRoleColor(e.target.value)}
                              className="w-6 h-6 rounded bg-transparent cursor-pointer"
                            />
                          </label>
                        </div>
                      </div>

                      <div>
                        <label htmlFor="edit-role-order" className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                          Role Hierarchy Precedence
                        </label>
                        <p className="text-[11px] text-zinc-500 mb-2">
                          Higher precedence roles sit above lower roles in senior-role access rules.
                        </p>
                        <input
                          id="edit-role-order"
                          type="number"
                          min={1}
                          max={100}
                          disabled={!canManageRoles}
                          value={editRolePosition}
                          onChange={(e) => setEditRolePosition(Number(e.target.value))}
                          className="w-28 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-mono text-zinc-100"
                        />
                      </div>

                      <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-2">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          Quick Capabilities Summary
                        </p>
                        <div className="flex flex-wrap gap-2 text-xs">
                          <span className={`rounded-lg px-2.5 py-1 border ${hasBit(activeRole.permissions, PERM.VIEW_ASSETS) ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-200" : "border-zinc-800 bg-zinc-900 text-zinc-500"}`}>
                            View Uploads: {hasBit(activeRole.permissions, PERM.VIEW_ASSETS) ? "Allowed" : "Restricted"}
                          </span>
                          <span className={`rounded-lg px-2.5 py-1 border ${hasBit(activeRole.permissions, PERM.ATTACH_FILES) ? "border-sky-500/35 bg-sky-500/15 text-sky-200" : "border-zinc-800 bg-zinc-900 text-zinc-500"}`}>
                            Upload Files: {hasBit(activeRole.permissions, PERM.ATTACH_FILES) ? "Allowed" : "Off"}
                          </span>
                          <span className={`rounded-lg px-2.5 py-1 border ${hasBit(activeRole.permissions, PERM.EDIT_ASSETS) ? "border-amber-500/35 bg-amber-500/15 text-amber-200" : "border-zinc-800 bg-zinc-900 text-zinc-500"}`}>
                            Edit Assets: {hasBit(activeRole.permissions, PERM.EDIT_ASSETS) ? "Full Access" : "Own Only"}
                          </span>
                        </div>
                      </div>

                      {canManageRoles && (
                        <button
                          type="submit"
                          disabled={savingRoleMeta}
                          className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-5 py-2 text-xs font-semibold text-zinc-950 transition"
                        >
                          {savingRoleMeta ? "Saving..." : "Save Role Display"}
                        </button>
                      )}
                    </form>
                  )}

                  {/* SUB-TAB 2: PERMISSIONS (Discord Toggle Switches) */}
                  {roleSubTab === "permissions" && (
                    <div className="space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={permQuery}
                            onChange={(e) => setPermQuery(e.target.value)}
                            placeholder="Search permissions..."
                            className="w-full rounded-xl border border-zinc-800 bg-zinc-950 pl-8 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                          />
                        </div>
                        {canManageRoles && (
                          <button
                            type="button"
                            onClick={() => void clearAllPermissions(activeRole)}
                            className="rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 px-3 py-2 text-xs text-zinc-300 hover:text-white transition"
                          >
                            Clear permissions
                          </button>
                        )}
                      </div>

                      <div className="space-y-6">
                        {categories.map((cat) => (
                          <div key={cat} className="space-y-2.5">
                            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                              {cat}
                            </h3>
                            <div className="space-y-2">
                              {filteredCatalog
                                .filter((p) => p.category === cat)
                                .map((p) => (
                                  <PermissionSwitch
                                    key={p.key}
                                    checked={hasBit(activeRole.permissions, p.bit)}
                                    disabled={!canManageRoles}
                                    color={activeRole.color || "#10b981"}
                                    label={p.label}
                                    description={p.description}
                                    onToggle={() => void togglePermission(activeRole, p.bit)}
                                  />
                                ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* SUB-TAB 3: MANAGE MEMBERS IN ROLE */}
                  {roleSubTab === "members" && (
                    <div className="space-y-4">
                      {canManageUsers && (
                        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950/75 p-3">
                          <CustomSelect
                            ariaLabel={`Add member to ${activeRole.name}`}
                            value={roleMemberToAdd}
                            onChange={setRoleMemberToAdd}
                            placeholder={`Add member to ${activeRole.name}...`}
                            size="sm"
                            searchable="auto"
                            className="flex-1 min-w-[200px]"
                            options={[
                              { value: "", label: `Add member to ${activeRole.name}...` },
                              ...allUsers
                                .filter((u) => !activeRoleMembers.some((am) => am.user_id === u.id))
                                .map((u) => ({
                                  value: u.id,
                                  label: u.display_name,
                                  description: formatSpecialTag(u),
                                })),
                            ]}
                          />
                          <button
                            type="button"
                            disabled={!roleMemberToAdd}
                            onClick={() => {
                              if (roleMemberToAdd) {
                                void handleQuickMemberRoleChange(roleMemberToAdd, activeRole.id);
                                setRoleMemberToAdd("");
                              }
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition"
                          >
                            <UserPlus className="w-3.5 h-3.5" /> Add Member
                          </button>
                        </div>
                      )}

                      <div className="divide-y divide-zinc-800/70 rounded-xl border border-zinc-800/80 bg-zinc-950/50">
                        {activeRoleMembers.map((m) => {
                          const u = userMap.get(m.user_id);
                          return (
                            <div key={m.user_id} className="px-4 py-3 flex items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <PersonalizedAvatar user={u} nameFallback={m.display_name} sizeClass="w-8 h-8" showStatusDot />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-zinc-100 truncate">{m.display_name}</p>
                                  <p className="text-xs font-mono text-zinc-400 truncate">
                                    {u ? formatSpecialTag(u) : `@${m.username}`}
                                  </p>
                                </div>
                              </div>
                              {canManageUsers && (
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveMember(m.user_id)}
                                  title="Remove from group"
                                  className="p-1.5 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-zinc-900 transition"
                                >
                                  <UserMinus className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                        {activeRoleMembers.length === 0 && (
                          <p className="px-4 py-6 text-center text-xs text-zinc-500">
                            No members assigned to {activeRole.name} yet.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <p className="p-8 text-sm text-zinc-400">Select a role on the left to inspect or customize it.</p>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DISCORD MEMBERS DIRECTORY */}
      {sectionTab === "members" && (
        <div className="space-y-4">
          {/* Toolbar & Add Member */}
          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/45 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-full sm:flex-1 sm:min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={memberQuery}
                  onChange={(e) => setMemberQuery(e.target.value)}
                  placeholder="Search members by name, @username, #tag, or email..."
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 pl-8 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-600 focus:outline-none"
                />
              </div>

              <CustomSelect
                ariaLabel="Filter members by role"
                value={memberRoleFilter}
                onChange={setMemberRoleFilter}
                size="sm"
                className="w-full sm:w-auto sm:min-w-[170px]"
                options={[
                  { value: "", label: `All Roles (${members.length})` },
                  ...sortedRoles.map((r) => ({
                    value: r.id,
                    label: `${r.name} (${roleMemberCounts.get(r.id) || 0})`,
                    dotColor: r.color || "#6366f1",
                  })),
                ]}
              />
            </div>

            {canManageUsers && (
              <form onSubmit={handleAssignMember} className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-center gap-2">
                <UserPlus className="w-4 h-4 text-zinc-400 ml-1 shrink-0" />
                <CustomSelect
                  ariaLabel="Select workspace user to add or reassign"
                  value={inviteUserId}
                  onChange={setInviteUserId}
                  placeholder="Select workspace user to add or reassign..."
                  size="sm"
                  searchable="auto"
                  className="w-full sm:flex-1 sm:min-w-[200px]"
                  options={[
                    { value: "", label: "Select workspace user to add or reassign..." },
                    ...allUsers.map((u) => ({
                      value: u.id,
                      label: u.display_name,
                      description: formatSpecialTag(u),
                    })),
                  ]}
                />
                <CustomSelect
                  ariaLabel="Select access role"
                  value={inviteRoleId}
                  onChange={setInviteRoleId}
                  size="sm"
                  className="w-full sm:w-auto sm:min-w-[155px]"
                  options={sortedRoles.map((r) => ({
                    value: r.id,
                    label: r.name,
                    dotColor: r.color || "#6366f1",
                  }))}
                />
                <button
                  type="submit"
                  disabled={!inviteUserId || !inviteRoleId}
                  className="min-h-[36px] rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-45 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
                >
                  Assign Role
                </button>
              </form>
            )}
          </div>

          {/* Mobile Members Cards */}
          <div className="md:hidden space-y-2.5">
            {filteredMembers.map((m) => {
              const u = userMap.get(m.user_id);
              return (
                <div key={m.user_id} className="rounded-2xl border border-zinc-800/90 bg-zinc-900/50 p-3.5 space-y-3">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <PersonalizedAvatar user={u} nameFallback={m.display_name} sizeClass="w-10 h-10" showStatusDot />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <RoleIdentityIcon
                            roleName={m.role_name}
                            rolePosition={m.role_position}
                            isOrgOwner={u?.is_org_owner}
                            className="w-3.5 h-3.5"
                          />
                          <p className="text-sm font-semibold text-white truncate">{m.display_name}</p>
                        </div>
                        <p className="text-[11px] font-mono text-indigo-300 truncate">
                          {u ? formatSpecialTag(u) : `@${m.username}`}
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate mt-0.5">{m.email}</p>
                      </div>
                    </div>
                  </div>

                  {canManageUsers ? (
                    <CustomSelect
                      ariaLabel={`Change role for ${m.display_name}`}
                      value={m.role_id}
                      onChange={(val) => void handleQuickMemberRoleChange(m.user_id, val)}
                      size="md"
                      className="w-full"
                      options={sortedRoles.map((r) => ({
                        value: r.id,
                        label: r.name,
                        dotColor: r.color || "#6366f1",
                      }))}
                    />
                  ) : (
                    <RoleBadge
                      roleName={m.role_name}
                      roleColor={m.role_color}
                      rolePosition={m.role_position}
                      isOrgOwner={u?.is_org_owner}
                    />
                  )}

                  {((onStartDM && m.user_id !== currentUserId) || (canManageUsers && m.user_id !== currentUserId)) && (
                    <div className="flex items-center gap-2">
                      {onStartDM && m.user_id !== currentUserId && (
                        <button
                          type="button"
                          onClick={() => onStartDM(m.user_id)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-indigo-300" /> Message
                        </button>
                      )}
                      {canManageUsers && m.user_id !== currentUserId && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(m.user_id)}
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/30 bg-red-500/10 text-xs font-medium text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {filteredMembers.length === 0 && (
              <p className="rounded-2xl border border-zinc-800 bg-zinc-900/40 px-4 py-8 text-center text-xs text-zinc-500">
                No members match your filter.
              </p>
            )}
          </div>

          {/* Discord Members Table (Desktop) */}
          <div className="hidden md:block rounded-2xl border border-zinc-800/90 bg-zinc-900/40 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800/80 bg-zinc-950/60 text-[11px] uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-4 py-3">Member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3 hidden md:table-cell">Email</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {filteredMembers.map((m) => {
                  const u = userMap.get(m.user_id);
                  return (
                    <tr key={m.user_id} className="hover:bg-zinc-900/50 transition">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <PersonalizedAvatar user={u} nameFallback={m.display_name} sizeClass="w-9 h-9" showStatusDot />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <RoleIdentityIcon
                                roleName={m.role_name}
                                rolePosition={m.role_position}
                                isOrgOwner={u?.is_org_owner}
                                className="w-3.5 h-3.5"
                              />
                              <p className="text-sm font-medium text-white truncate">{m.display_name}</p>
                            </div>
                            <p className="text-[11px] font-mono text-indigo-300 truncate">
                              {u ? formatSpecialTag(u) : `@${m.username}`}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        {canManageUsers ? (
                          <CustomSelect
                            ariaLabel={`Change role for ${m.display_name}`}
                            value={m.role_id}
                            onChange={(val) => void handleQuickMemberRoleChange(m.user_id, val)}
                            size="xs"
                            className="min-w-[140px]"
                            options={sortedRoles.map((r) => ({
                              value: r.id,
                              label: r.name,
                              dotColor: r.color || "#6366f1",
                            }))}
                          />
                        ) : (
                          <RoleBadge
                            roleName={m.role_name}
                            roleColor={m.role_color}
                            rolePosition={m.role_position}
                            isOrgOwner={u?.is_org_owner}
                          />
                        )}
                      </td>

                      <td className="px-4 py-3 text-zinc-400 hidden md:table-cell">{m.email}</td>

                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {onStartDM && m.user_id !== currentUserId && (
                            <button
                              type="button"
                              onClick={() => onStartDM(m.user_id)}
                              aria-label={`Direct message ${m.display_name}`}
                              title={`Message ${m.display_name}`}
                              className="p-2 rounded-lg text-zinc-300 hover:text-indigo-300 hover:bg-zinc-800 transition"
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                          )}
                          {canManageUsers && m.user_id !== currentUserId && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveMember(m.user_id)}
                              aria-label={`Remove ${m.display_name} from group`}
                              title="Remove from group"
                              className="p-2 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-zinc-800 transition"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredMembers.length === 0 && (
              <p className="px-4 py-8 text-center text-xs text-zinc-500">No members match your filter.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
