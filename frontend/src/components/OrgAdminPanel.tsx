"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  GitCommit,
  HardDrive,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  AuditLogDTO,
  PushEventDTO,
  SystemStatusResponse,
  UserSummary,
} from "@/lib/types";
import { OpenWorkInlineLoader } from "./OpenWorkStatusScreen";
import { PersonalizedAvatar, formatSpecialTag } from "./UserProfileUI";

interface OrgAdminPanelProps {
  users: UserSummary[];
  onUsersChanged: () => void;
}

type AdminSection = "all" | "infrastructure" | "users" | "git" | "audit";
type AuditCategory =
  | "all"
  | "auth"
  | "users"
  | "groups"
  | "content"
  | "git"
  | "security";

function classifyAuditCategory(action: string): Exclude<AuditCategory, "all"> {
  const a = action.toLowerCase();
  if (a.includes("trash") || a.includes("delete") || a.includes("revoke") || a.includes("deactivat") || a.includes("fail")) {
    return "security";
  }
  if (a.startsWith("auth.") || a.includes("2fa") || a.includes("session")) {
    return "auth";
  }
  if (a.startsWith("user.") || a.includes("presence") || a.includes("status")) {
    return "users";
  }
  if (a.startsWith("work_group.") || a.startsWith("channel.") || a.startsWith("role.") || a.startsWith("member.")) {
    return "groups";
  }
  if (a.startsWith("git.") || a.startsWith("share.") || a.startsWith("guest.")) {
    return "git";
  }
  return "content";
}

function getAuditBadgeClass(action: string): string {
  const a = action.toLowerCase();
  if (a.includes("trash") || a.includes("delete") || a.includes("revoke") || a.includes("deactivat") || a.includes("fail")) {
    return "border-red-500/35 bg-red-500/12 text-red-300";
  }
  if (a.includes("create") || a.includes("restore") || a.includes("login") || a.includes("enable") || a.includes("reactivat")) {
    return "border-emerald-500/35 bg-emerald-500/12 text-emerald-300";
  }
  if (a.includes("update") || a.includes("role") || a.includes("sync") || a.includes("upload")) {
    return "border-sky-500/35 bg-sky-500/12 text-sky-300";
  }
  return "border-zinc-700 bg-zinc-900 text-zinc-200";
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function OrgAdminPanel({ users, onUsersChanged }: OrgAdminPanelProps) {
  const [logs, setLogs] = useState<AuditLogDTO[]>([]);
  const [pushEvents, setPushEvents] = useState<PushEventDTO[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [activeSection, setActiveSection] = useState<AdminSection>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [auditCategory, setAuditCategory] = useState<AuditCategory>("all");

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [creatingUser, setCreatingUser] = useState(false);
  const [busyUserId, setBusyUserId] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [err, setErr] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  const loadTelemetry = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoadingTelemetry(true);
    }
    try {
      const [logRes, pushRes, statusRes] = await Promise.allSettled([
        api.listAuditLogs(),
        api.listGlobalPushEvents(),
        api.getSystemStatus(),
      ]);
      if (logRes.status === "fulfilled") setLogs(logRes.value.audit_logs);
      if (pushRes.status === "fulfilled") setPushEvents(pushRes.value.push_events);
      if (statusRes.status === "fulfilled") setSystemStatus(statusRes.value);
      setLastUpdated(new Date());
    } finally {
      setLoadingTelemetry(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadTelemetry(false);
  }, [loadTelemetry]);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setSuccessMsg("");
    setCreatingUser(true);
    try {
      await api.createUser({
        email: email.trim(),
        username: username.trim(),
        display_name: displayName.trim() || username.trim(),
        password,
      });
      const createdName = displayName.trim() || username.trim();
      setEmail("");
      setUsername("");
      setDisplayName("");
      setPassword("");
      setSuccessMsg(`Provisioned user @${createdName} cleanly.`);
      onUsersChanged();
      await loadTelemetry(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create user");
    } finally {
      setCreatingUser(false);
    }
  }

  async function toggleActive(u: UserSummary) {
    setErr("");
    setSuccessMsg("");
    setBusyUserId(u.id);
    try {
      await api.setUserActive(u.id, !u.is_active);
      setSuccessMsg(
        `${u.display_name} has been ${u.is_active ? "deactivated" : "reactivated"}.`
      );
      onUsersChanged();
      await loadTelemetry(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to update user state");
    } finally {
      setBusyUserId("");
    }
  }

  function handleCopyRef(id: string, value: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard.writeText(value).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? "" : cur)), 1500);
    }).catch(() => {});
  }

  function handleExportCsv(rows: AuditLogDTO[]) {
    const header = ["Timestamp", "Actor", "Action", "Target Type", "Target ID", "Work Group ID", "IP Address", "Metadata"];
    const lines = rows.map((l) => [
      l.created_at,
      l.actor,
      l.action,
      l.target_type,
      l.target_id,
      l.work_group_id || "",
      l.ip_address || "",
      JSON.stringify(l.metadata || {}),
    ]);
    const csv = [header, ...lines]
      .map((line) => line.map(escapeCsvCell).join(","))
      .join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `openwork-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    if (!normalizedQuery) return users;
    return users.filter(
      (u) =>
        u.display_name.toLowerCase().includes(normalizedQuery) ||
        u.username.toLowerCase().includes(normalizedQuery) ||
        u.email.toLowerCase().includes(normalizedQuery) ||
        formatSpecialTag(u).toLowerCase().includes(normalizedQuery)
    );
  }, [users, normalizedQuery]);

  const filteredPushEvents = useMemo(() => {
    if (!normalizedQuery) return pushEvents;
    return pushEvents.filter(
      (ev) =>
        ev.actor_username.toLowerCase().includes(normalizedQuery) ||
        ev.repo_name.toLowerCase().includes(normalizedQuery) ||
        ev.branch.toLowerCase().includes(normalizedQuery) ||
        ev.event_type.toLowerCase().includes(normalizedQuery) ||
        (ev.pr_title || "").toLowerCase().includes(normalizedQuery)
    );
  }, [pushEvents, normalizedQuery]);

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (auditCategory !== "all" && classifyAuditCategory(l.action) !== auditCategory) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        l.actor.toLowerCase().includes(normalizedQuery) ||
        l.action.toLowerCase().includes(normalizedQuery) ||
        l.target_type.toLowerCase().includes(normalizedQuery) ||
        l.target_id.toLowerCase().includes(normalizedQuery) ||
        (l.ip_address || "").toLowerCase().includes(normalizedQuery)
      );
    });
  }, [logs, auditCategory, normalizedQuery]);

  const subsystems = systemStatus
    ? ([
        ["PostgreSQL DB", systemStatus.subsystems.database],
        ["R2 / MinIO Storage", systemStatus.subsystems.object_storage],
        ["Gitea Git Server", systemStatus.subsystems.gitea_git],
        ["LiveKit WebRTC", systemStatus.subsystems.livekit_webrtc],
        ["Google Drive OAuth", systemStatus.subsystems.google_drive_oauth],
        ["Restic Backups", systemStatus.subsystems.restic_backups],
      ] as const)
    : [];

  const readySubsystemsCount = subsystems.filter(([, ok]) => ok).length;
  const activeUsersCount = users.filter((u) => u.is_active).length;

  return (
    <div className="p-6 sm:p-8 lg:p-10 space-y-8 max-w-7xl mx-auto">
      {/* Command Header */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-zinc-800/85">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>Organization Owner Controls</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Owner Command &amp; Security Audit
          </h1>
          <p className="text-sm text-zinc-300 max-w-2xl leading-relaxed">
            Monitor workspace subsystems, provision and govern company accounts, inspect Git pushes across repos, and audit security activity in real time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {lastUpdated && (
            <span className="text-xs text-zinc-400 mr-1">
              Synced {lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <button
            type="button"
            onClick={() => loadTelemetry(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 px-3.5 py-2.5 text-[13px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
            <span>{refreshing ? "Refreshing..." : "Refresh Telemetry"}</span>
          </button>
          <button
            type="button"
            onClick={() => handleExportCsv(filteredLogs)}
            disabled={filteredLogs.length === 0}
            className="inline-flex items-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-45 px-4 py-2.5 text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Download className="w-4 h-4" />
            <span>Export Audit CSV ({filteredLogs.length})</span>
          </button>
        </div>
      </header>

      {/* Summary Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Subsystems Ready</span>
            <HardDrive className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-bold text-white">
            {systemStatus ? `${readySubsystemsCount}/${subsystems.length}` : "—"}
          </p>
          <p className="text-xs text-zinc-400">Core services health</p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Company Accounts</span>
            <Users className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-2xl font-bold text-white">
            {activeUsersCount} <span className="text-sm font-normal text-zinc-400">/ {users.length} active</span>
          </p>
          <p className="text-xs text-zinc-400">Provisioned members</p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Git Events Logged</span>
            <GitCommit className="w-4 h-4 text-indigo-400" />
          </div>
          <p className="text-2xl font-bold text-white">{pushEvents.length}</p>
          <p className="text-xs text-zinc-400">Pushes &amp; pull requests</p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Audit Entries</span>
            <Activity className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold text-white">{logs.length}</p>
          <p className="text-xs text-zinc-400">Immutable security trail</p>
        </div>
      </div>

      {/* Section Tabs + Search Filter */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 rounded-2xl border border-zinc-800/90 bg-[#0d0d11] p-3">
        <div role="tablist" aria-label="Owner Admin Sections" className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", "All Sections"],
              ["infrastructure", "System & Backups"],
              ["users", `Users (${filteredUsers.length})`],
              ["git", `Git Push Audit (${filteredPushEvents.length})`],
              ["audit", `Security Audit Log (${filteredLogs.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeSection === id}
              onClick={() => setActiveSection(id)}
              className={`rounded-xl px-3.5 py-2 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                activeSection === id
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1 sm:flex-none">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Filter users, git pushes, and audit events"
              placeholder="Filter actor, action, repo, IP..."
              className="w-full sm:w-64 rounded-xl border border-zinc-800 bg-zinc-950 pl-9 pr-8 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {(searchQuery || auditCategory !== "all") && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setAuditCategory("all");
              }}
              className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {err && (
        <div role="alert" className="rounded-2xl bg-red-500/12 border border-red-500/35 px-4 py-3 text-[13px] text-red-200 flex items-center justify-between gap-3">
          <span>{err}</span>
          <button type="button" onClick={() => setErr("")} aria-label="Dismiss error" className="text-red-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div role="status" className="rounded-2xl bg-emerald-500/12 border border-emerald-500/35 px-4 py-3 text-[13px] text-emerald-200 flex items-center justify-between gap-3">
          <span>{successMsg}</span>
          <button type="button" onClick={() => setSuccessMsg("")} aria-label="Dismiss notice" className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loadingTelemetry && !systemStatus && logs.length === 0 && (
        <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] py-12">
          <OpenWorkInlineLoader
            label="Loading owner telemetry..."
            sublabel="Collecting system health, Git push feeds, and security audit trail"
            size={34}
          />
        </div>
      )}

      {/* Infrastructure & Encrypted Backup Readiness */}
      {(activeSection === "all" || activeSection === "infrastructure") && systemStatus && (
        <section aria-label="System Readiness and Encrypted Backups" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-emerald-400" />
              <h2 className="text-xl font-bold tracking-tight text-white">
                System Readiness &amp; Encrypted Backups
              </h2>
            </div>
            <span className="font-mono text-xs text-zinc-300 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1">
              CLI: ops/backup/backup_restic.sh
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {subsystems.map(([label, ok]) => (
              <div
                key={label}
                className={`rounded-2xl border p-4 flex items-center justify-between gap-3 transition ${
                  ok
                    ? "border-zinc-800 bg-[#0d0d11]"
                    : "border-amber-500/35 bg-amber-500/[0.06]"
                }`}
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">{label}</p>
                  <p className={`text-xs font-medium ${ok ? "text-emerald-300" : "text-amber-300"}`}>
                    {ok ? "Ready / Configured" : "Offline / Env Unset"}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold shrink-0 ${
                    ok
                      ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                      : "border-amber-500/40 bg-amber-500/15 text-amber-200"
                  }`}
                >
                  {ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {ok ? "Healthy" : "Attention"}
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 text-[13px] text-zinc-300">
            <div>
              <p className="text-xs text-zinc-400">Active Users</p>
              <p className="text-lg font-bold text-white mt-0.5">{systemStatus.metrics.active_users}</p>
            </div>
            <div>
              <p className="text-xs text-zinc-400">Work Groups</p>
              <p className="text-lg font-bold text-white mt-0.5">{systemStatus.metrics.work_groups}</p>
            </div>
            <div>
              <p className="text-xs text-zinc-400">Active Assets</p>
              <p className="text-lg font-bold text-white mt-0.5">{systemStatus.metrics.active_assets}</p>
            </div>
            <div>
              <p className="text-xs text-zinc-400">Guest Links</p>
              <p className="text-lg font-bold text-white mt-0.5">{systemStatus.metrics.guest_shares}</p>
            </div>
            <div>
              <p className="text-xs text-zinc-400">Enabled Automations</p>
              <p className="text-lg font-bold text-white mt-0.5">{systemStatus.metrics.automation_rules}</p>
            </div>
          </div>
        </section>
      )}

      {/* User Provisioning */}
      {(activeSection === "all" || activeSection === "users") && (
        <section aria-label="Company Users and Provisioning" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <UserPlus className="w-5 h-5 text-sky-400" />
              <h2 className="text-xl font-bold tracking-tight text-white">
                Company Users &amp; Provisioning ({filteredUsers.length})
              </h2>
            </div>
          </div>

          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3.5 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 items-end"
          >
            <div className="space-y-1.5">
              <label htmlFor="admin-user-email" className="block text-xs font-medium text-zinc-300">
                Work Email
              </label>
              <input
                id="admin-user-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@company.com"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="admin-user-username" className="block text-xs font-medium text-zinc-300">
                Username Handle
              </label>
              <input
                id="admin-user-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="alex.chen"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="admin-user-display" className="block text-xs font-medium text-zinc-300">
                Display Name
              </label>
              <input
                id="admin-user-display"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Chen"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="admin-user-pass" className="block text-xs font-medium text-zinc-300">
                Temporary Password
              </label>
              <input
                id="admin-user-pass"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="8+ characters"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={creatingUser}
              className="rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-55 px-4 py-2.5 min-h-[42px] text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {creatingUser ? "Provisioning..." : "Create Account"}
            </button>
          </form>

          <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
            <table className="w-full text-left text-[13px] min-w-[680px]">
              <thead className="bg-zinc-900/90 text-zinc-300 border-b border-zinc-800">
                <tr>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Member</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Email</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Authority</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Account State</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-zinc-900/45 transition-colors">
                    <td className="px-4 py-3 font-medium text-zinc-100">
                      <div className="flex items-center gap-2.5">
                        <PersonalizedAvatar
                          user={u}
                          sizeClass="w-8 h-8"
                          textSizeClass="text-xs"
                          showBadge={false}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{u.display_name}</p>
                          <p className="font-mono text-indigo-300 text-xs">{formatSpecialTag(u)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-zinc-300">{u.email}</td>
                    <td className="px-4 py-3">
                      {u.is_org_owner ? (
                        <span className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/15 text-amber-200 px-2.5 py-0.5 text-[11px] font-semibold">
                          OWNER
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-300 px-2.5 py-0.5 text-[11px] font-medium">
                          Member
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                          u.is_active
                            ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                            : "border-red-500/35 bg-red-500/12 text-red-300"
                        }`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${u.is_active ? "bg-emerald-400" : "bg-red-400"}`} />
                        {u.is_active ? "Active" : "Deactivated"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {!u.is_org_owner ? (
                        <button
                          type="button"
                          disabled={busyUserId === u.id}
                          onClick={() => toggleActive(u)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 disabled:opacity-50 ${
                            u.is_active
                              ? "border-zinc-700 bg-zinc-900 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-200 text-zinc-200"
                              : "border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200"
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                          <span>
                            {busyUserId === u.id
                              ? "Updating..."
                              : u.is_active
                                ? "Deactivate"
                                : "Reactivate"}
                          </span>
                        </button>
                      ) : (
                        <span className="text-xs text-zinc-500">Protected</span>
                      )}
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-zinc-400">
                      No company accounts match &ldquo;{searchQuery}&rdquo;.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Global Owner Git Push Audit */}
      {(activeSection === "all" || activeSection === "git") && (
        <section aria-label="Organization Git Push and PR Visibility" className="space-y-3.5">
          <div className="flex items-center gap-2.5">
            <GitCommit className="w-5 h-5 text-indigo-400" />
            <h2 className="text-xl font-bold tracking-tight text-white">
              Organization Git Push &amp; PR Visibility ({filteredPushEvents.length})
            </h2>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
            <table className="w-full text-left text-[13px] min-w-[700px]">
              <thead className="bg-zinc-900/90 text-zinc-300 border-b border-zinc-800">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Timestamp</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Actor</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Repository / Branch</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Event</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {filteredPushEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-zinc-900/45 transition-colors">
                    <td className="px-4 py-3 text-xs text-zinc-400 whitespace-nowrap" title={ev.created_at}>
                      {new Date(ev.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-medium text-white">@{ev.actor_username}</td>
                    <td className="px-4 py-3 font-mono text-xs text-sky-300">
                      {ev.repo_name}/{ev.branch}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full border border-indigo-500/35 bg-indigo-500/12 px-2.5 py-0.5 font-mono text-[11px] text-indigo-200">
                        {ev.event_type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-zinc-300">
                      {ev.pr_title
                        ? `PR #${ev.pr_number}: ${ev.pr_title}`
                        : `${ev.commit_count} commit(s) (${ev.after_sha.slice(0, 7)})`}
                    </td>
                  </tr>
                ))}
                {filteredPushEvents.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-sm text-zinc-400">
                      {pushEvents.length === 0
                        ? "No Git pushes or pull requests recorded yet."
                        : `No Git events match "${searchQuery}".`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Immutable Security Audit Logs */}
      {(activeSection === "all" || activeSection === "audit") && (
        <section aria-label="Owner Security and Activity Audit Log" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-amber-400" />
              <h2 className="text-xl font-bold tracking-tight text-white">
                Owner Security &amp; Activity Audit Log ({filteredLogs.length})
              </h2>
            </div>

            <div role="group" aria-label="Filter audit category" className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", "All"],
                  ["auth", "Auth"],
                  ["users", "Users"],
                  ["groups", "Groups & Roles"],
                  ["content", "Docs, Tasks & Files"],
                  ["git", "Git & Shares"],
                  ["security", "Security / Deletions"],
                ] as const
              ).map(([cat, label]) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={auditCategory === cat}
                  onClick={() => setAuditCategory(cat)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                    auditCategory === cat
                      ? "border-white bg-white text-zinc-950 font-semibold"
                      : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
            <table className="w-full text-left text-[13px] min-w-[780px]">
              <thead className="bg-zinc-900/90 text-zinc-300 border-b border-zinc-800">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">Timestamp</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Actor</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Action</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Target</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Context &amp; IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80">
                {filteredLogs.map((l) => {
                  const metaEntries = Object.entries(l.metadata || {}).slice(0, 3);
                  const copyKey = `audit:${l.id}`;
                  return (
                    <tr key={l.id} className="hover:bg-zinc-900/45 transition-colors align-top">
                      <td className="px-4 py-3 text-xs text-zinc-400 whitespace-nowrap" title={l.created_at}>
                        {new Date(l.created_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 font-medium text-white whitespace-nowrap">
                        @{l.actor}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium ${getAuditBadgeClass(
                            l.action
                          )}`}
                        >
                          {l.action}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="inline-flex items-center gap-2 text-zinc-300">
                          <span className="text-xs font-medium text-zinc-200">{l.target_type}</span>
                          <span
                            title={l.target_id}
                            className="font-mono text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 rounded px-1.5 py-0.5"
                          >
                            {(l.target_id || "-").slice(0, 12)}
                          </span>
                          {l.target_id && (
                            <button
                              type="button"
                              onClick={() => handleCopyRef(copyKey, l.target_id)}
                              aria-label={`Copy target ID ${l.target_id}`}
                              title="Copy full target ID"
                              className="p-1 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-white transition"
                            >
                              {copiedId === copyKey ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 space-y-1">
                        <div className="font-mono text-xs text-zinc-400">
                          {l.ip_address || "internal"}
                        </div>
                        {metaEntries.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {metaEntries.map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 max-w-[180px] truncate"
                                title={`${k}: ${String(v)}`}
                              >
                                {k}={String(v)}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center space-y-2">
                      <p className="text-sm text-zinc-300">
                        {logs.length === 0
                          ? "No audit entries recorded yet."
                          : "No audit events match your current filters."}
                      </p>
                      {logs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery("");
                            setAuditCategory("all");
                          }}
                          className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition"
                        >
                          Clear Filters
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
