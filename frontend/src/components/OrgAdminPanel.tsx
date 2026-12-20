"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Download,
  GitCommit,
  Globe,
  HardDrive,
  Hash,
  KeyRound,
  LayoutGrid,
  Link2,
  Lock,
  Mail,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  PERM,
  type AuditLogDTO,
  type ChannelDTO,
  type MemberDTO,
  type OrgInviteDTO,
  type OrganizationDTO,
  type PushEventDTO,
  type RoleDTO,
  type SystemStatusResponse,
  type UserSummary,
  type WorkGroupSummary,
} from "@/lib/types";
import { RoleBadge } from "./IdentityBadges";
import { OpenWorkInlineLoader } from "./OpenWorkStatusScreen";
import { PersonalizedAvatar, StatusIndicatorGlyph, formatSpecialTag, getStatusMeta } from "./UserProfileUI";

const OWNER_ROLE_PRESETS = {
  admin: PERM.ADMINISTRATOR,
  lead:
    PERM.VIEW_GROUP |
    PERM.MANAGE_GROUP |
    PERM.MANAGE_USERS |
    PERM.VIEW_DOCS |
    PERM.EDIT_DOCS |
    PERM.VIEW_TASKS |
    PERM.MANAGE_TASKS |
    PERM.SEND_MESSAGES |
    PERM.ATTACH_FILES |
    PERM.VIEW_ASSETS |
    PERM.EDIT_ASSETS |
    PERM.VOICE_CONNECT |
    PERM.VIDEO_STREAM |
    PERM.GIT_READ |
    PERM.GIT_WRITE,
  builder:
    PERM.VIEW_GROUP |
    PERM.VIEW_DOCS |
    PERM.EDIT_DOCS |
    PERM.VIEW_TASKS |
    PERM.MANAGE_TASKS |
    PERM.SEND_MESSAGES |
    PERM.ATTACH_FILES |
    PERM.VIEW_ASSETS |
    PERM.VOICE_CONNECT |
    PERM.VIDEO_STREAM |
    PERM.GIT_READ |
    PERM.GIT_WRITE,
  contributor:
    PERM.VIEW_GROUP |
    PERM.VIEW_DOCS |
    PERM.EDIT_DOCS |
    PERM.VIEW_TASKS |
    PERM.SEND_MESSAGES |
    PERM.ATTACH_FILES |
    PERM.VIEW_ASSETS |
    PERM.VOICE_CONNECT |
    PERM.VIDEO_STREAM,
  viewer: PERM.VIEW_GROUP | PERM.VIEW_DOCS | PERM.VIEW_TASKS | PERM.VIEW_ASSETS,
} as const;

interface OrgAdminPanelProps {
  users: UserSummary[];
  onUsersChanged: () => void;
  groups?: WorkGroupSummary[];
  activeGroupId?: string;
  organization?: OrganizationDTO | null;
  smtpConfigured?: boolean;
  onOrganizationChanged?: () => void;
  onWorkspaceRefresh?: () => void;
  onOpenInviteModal?: () => void;
  onOpenRolesTab?: (groupId: string) => void;
}

type AdminSection = "all" | "org_invites" | "mail" | "governance" | "infrastructure" | "users" | "git" | "audit";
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

export function OrgAdminPanel({
  users,
  onUsersChanged,
  groups = [],
  activeGroupId = "",
  organization = null,
  smtpConfigured: initialSmtp = false,
  onOrganizationChanged,
  onWorkspaceRefresh,
  onOpenInviteModal,
  onOpenRolesTab,
}: OrgAdminPanelProps) {
  const [logs, setLogs] = useState<AuditLogDTO[]>([]);
  const [pushEvents, setPushEvents] = useState<PushEventDTO[]>([]);
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [activeSection, setActiveSection] = useState<AdminSection>(() =>
    typeof window !== "undefined" && window.innerWidth < 768 ? "org_invites" : "all"
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [auditCategory, setAuditCategory] = useState<AuditCategory>("all");

  const [orgName, setOrgName] = useState(organization?.name || "");
  const [orgSlug, setOrgSlug] = useState(organization?.slug || "");
  const [orgIndustry, setOrgIndustry] = useState(organization?.industry || "Engineering & Product");
  const [orgTeamSize, setOrgTeamSize] = useState(organization?.team_size || "1-10");
  const [orgAccent, setOrgAccent] = useState(organization?.accent_color || "#6366f1");
  const [orgRegMode, setOrgRegMode] = useState<"invite_only" | "open">(organization?.registration_mode || "invite_only");
  const [orgDefaultGroupId, setOrgDefaultGroupId] = useState(organization?.default_group_id || groups[0]?.id || "");
  const [orgDesc, setOrgDesc] = useState(organization?.description || "");
  const [savingOrg, setSavingOrg] = useState(false);

  const [invites, setInvites] = useState<OrgInviteDTO[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(initialSmtp);
  const [inviteGroupId, setInviteGroupId] = useState(activeGroupId || groups[0]?.id || "");
  const [inviteRoleId, setInviteRoleId] = useState("");
  const [inviteGroupRoles, setInviteGroupRoles] = useState<RoleDTO[]>([]);
  const [inviteEmails, setInviteEmails] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  const [creatingInvite, setCreatingInvite] = useState(false);

  const [govGroupId, setGovGroupId] = useState(activeGroupId || groups[0]?.id || "");
  const [govChannels, setGovChannels] = useState<ChannelDTO[]>([]);
  const [govRoles, setGovRoles] = useState<RoleDTO[]>([]);
  const [govMembers, setGovMembers] = useState<MemberDTO[]>([]);
  const [chName, setChName] = useState("");
  const [chKind, setChKind] = useState<"text" | "voice" | "git_feed">("text");
  const [chVis, setChVis] = useState<"open" | "private">("open");
  const [chTopic, setChTopic] = useState("");
  const [chRoleIds, setChRoleIds] = useState<string[]>([]);
  const [chMemberIds, setChMemberIds] = useState<string[]>([]);
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [quickRoleName, setQuickRoleName] = useState("");
  const [quickRoleColor, setQuickRoleColor] = useState("#6366f1");
  const [quickRolePreset, setQuickRolePreset] = useState<keyof typeof OWNER_ROLE_PRESETS>("builder");
  const [creatingRole, setCreatingRole] = useState(false);
  const [assigningUserId, setAssigningUserId] = useState("");

  // Mail service (SMTP) & password reset link issuance state
  const [mailHost, setMailHost] = useState("");
  const [mailPort, setMailPort] = useState("587");
  const [mailUser, setMailUser] = useState("");
  const [mailPass, setMailPass] = useState("");
  const [mailFrom, setMailFrom] = useState("");
  const [mailHasPass, setMailHasPass] = useState(false);
  const [mailSource, setMailSource] = useState<"database" | "env" | "none">("none");
  const [requireVerify, setRequireVerify] = useState(false);
  const [savingMail, setSavingMail] = useState(false);
  const [testMailTo, setTestMailTo] = useState("");
  const [testingMail, setTestingMail] = useState(false);
  const [issuedReset, setIssuedReset] = useState<{ email: string; code: string; reset_url: string; email_sent: boolean } | null>(null);

  useEffect(() => {
    if (organization) {
      setOrgName(organization.name);
      setOrgSlug(organization.slug);
      setOrgIndustry(organization.industry || "Engineering & Product");
      setOrgTeamSize(organization.team_size || "1-10");
      setOrgAccent(organization.accent_color || "#6366f1");
      setOrgRegMode(organization.registration_mode || "invite_only");
      setOrgDefaultGroupId(organization.default_group_id || groups[0]?.id || "");
      setOrgDesc(organization.description || "");
    }
  }, [organization, groups]);

  useEffect(() => {
    if (!govGroupId && (activeGroupId || groups[0]?.id)) {
      setGovGroupId(activeGroupId || groups[0]?.id || "");
    }
    if (!inviteGroupId && (activeGroupId || groups[0]?.id)) {
      setInviteGroupId(activeGroupId || groups[0]?.id || "");
    }
  }, [activeGroupId, groups, govGroupId, inviteGroupId]);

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
      const [logRes, pushRes, statusRes, invRes, mailRes] = await Promise.allSettled([
        api.listAuditLogs(),
        api.listGlobalPushEvents(),
        api.getSystemStatus(),
        api.listInvites(),
        api.getMailSettings(),
      ]);
      if (logRes.status === "fulfilled") setLogs(logRes.value.audit_logs);
      if (pushRes.status === "fulfilled") setPushEvents(pushRes.value.push_events);
      if (statusRes.status === "fulfilled") setSystemStatus(statusRes.value);
      if (invRes.status === "fulfilled") {
        setInvites(invRes.value.invites);
        setSmtpConfigured(invRes.value.smtp_configured);
      }
      if (mailRes.status === "fulfilled") {
        setMailHost(mailRes.value.host || "");
        setMailPort(mailRes.value.port || "587");
        setMailUser(mailRes.value.username || "");
        setMailFrom(mailRes.value.from || "");
        setMailHasPass(mailRes.value.has_password);
        setMailSource(mailRes.value.source);
        setRequireVerify(mailRes.value.require_email_verification);
        setSmtpConfigured(mailRes.value.configured);
      }
      setLastUpdated(new Date());
    } finally {
      setLoadingTelemetry(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadTelemetry(false);
  }, [loadTelemetry]);

  const loadGovernanceGroup = useCallback(async (gid: string) => {
    if (!gid) return;
    const [chRes, rRes, mRes] = await Promise.allSettled([
      api.listChannels(gid),
      api.listRoles(gid),
      api.listMembers(gid),
    ]);
    if (chRes.status === "fulfilled") setGovChannels(chRes.value.channels);
    if (rRes.status === "fulfilled") setGovRoles(rRes.value.roles);
    if (mRes.status === "fulfilled") setGovMembers(mRes.value.members);
  }, []);

  useEffect(() => {
    if (govGroupId) void loadGovernanceGroup(govGroupId);
  }, [govGroupId, loadGovernanceGroup]);

  useEffect(() => {
    if (!inviteGroupId) return;
    api
      .listRoles(inviteGroupId)
      .then((res) => {
        setInviteGroupRoles(res.roles);
        const def = res.roles.find((r) => r.is_default) || res.roles[res.roles.length - 1];
        setInviteRoleId((cur) => (res.roles.some((r) => r.id === cur) ? cur : def?.id || ""));
      })
      .catch(() => setInviteGroupRoles([]));
  }, [inviteGroupId]);

  async function handleSaveMailSettings(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setSuccessMsg("");
    setSavingMail(true);
    try {
      await api.upsertMailSettings({
        host: mailHost.trim(),
        port: mailPort.trim() || "587",
        username: mailUser.trim(),
        password: mailPass || undefined,
        from: mailFrom.trim(),
        require_email_verification: requireVerify,
      });
      setMailPass("");
      setSuccessMsg("Saved encrypted SMTP mail configuration for invites, verification OTPs & password resets.");
      onOrganizationChanged?.();
      await loadTelemetry(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save mail settings");
    } finally {
      setSavingMail(false);
    }
  }

  async function handleSendTestMail(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setSuccessMsg("");
    setTestingMail(true);
    try {
      const res = await api.testMailSettings(testMailTo.trim());
      setSuccessMsg(`Test email delivered cleanly to ${res.to} (MX verified: ${res.mx_valid ? "yes" : "fallback"}).`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Test email failed");
    } finally {
      setTestingMail(false);
    }
  }

  async function handleIssueResetLink(userId: string) {
    setErr("");
    setSuccessMsg("");
    setBusyUserId(userId);
    try {
      const res = await api.adminIssuePasswordReset(userId);
      setIssuedReset(res);
      handleCopyRef(`reset:${userId}`, res.reset_url);
      setSuccessMsg(
        res.email_sent
          ? `Sent 6-digit reset code & link to ${res.email}.`
          : `Generated 15-min password reset link for ${res.email} (copied to clipboard).`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create password reset link");
    } finally {
      setBusyUserId("");
    }
  }

  async function handleSaveOrganization(e: React.FormEvent) {
    e.preventDefault();
    if (!orgName.trim()) return;
    setErr("");
    setSuccessMsg("");
    setSavingOrg(true);
    try {
      await api.upsertOrganization({
        name: orgName.trim(),
        slug: orgSlug.trim() || undefined,
        description: orgDesc.trim(),
        industry: orgIndustry,
        team_size: orgTeamSize,
        accent_color: orgAccent,
        registration_mode: orgRegMode,
        default_group_id: orgDefaultGroupId || null,
      });
      setSuccessMsg(`Saved organization profile "${orgName.trim()}" (${orgRegMode}).`);
      onOrganizationChanged?.();
      await loadTelemetry(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save organization");
    } finally {
      setSavingOrg(false);
    }
  }

  async function handleCreateQuickInvites(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteGroupId) return;
    setErr("");
    setSuccessMsg("");
    setCreatingInvite(true);
    try {
      const emailList = inviteEmails
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const res = await api.createInvites({
        work_group_id: inviteGroupId,
        role_id: inviteRoleId || undefined,
        emails: emailList,
        note: inviteNote.trim(),
        expires_hours: 168,
        send_email: emailList.length > 0,
      });
      setSmtpConfigured(res.smtp_configured);
      setInviteEmails("");
      if (res.invites.length === 1 && !res.invites[0].email) {
        handleCopyRef(`inv:${res.invites[0].id}`, res.invites[0].invite_url);
        setSuccessMsg(`Generated & copied invite link: ${res.invites[0].invite_url}`);
      } else {
        setSuccessMsg(`Created ${res.invites.length} email invite(s) cleanly.`);
      }
      await loadTelemetry(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create invite");
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleCreateGovChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!govGroupId || !chName.trim()) return;
    setErr("");
    setSuccessMsg("");
    setCreatingChannel(true);
    try {
      const res = await api.createChannel(govGroupId, {
        name: chName.trim(),
        kind: chKind,
        visibility: chVis,
        topic: chTopic.trim(),
        allowed_role_ids: chVis === "private" ? chRoleIds : [],
        member_ids: chVis === "private" ? chMemberIds : [],
      });
      setChName("");
      setChTopic("");
      setChRoleIds([]);
      setChMemberIds([]);
      setSuccessMsg(`Created ${res.channel.visibility} ${res.channel.kind} channel #${res.channel.name}.`);
      await loadGovernanceGroup(govGroupId);
      onWorkspaceRefresh?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create channel");
    } finally {
      setCreatingChannel(false);
    }
  }

  async function handleDeleteGovChannel(channelId: string, name: string) {
    if (!govGroupId) return;
    setErr("");
    try {
      await api.deleteChannel(govGroupId, channelId);
      setSuccessMsg(`Deleted channel ${name}.`);
      await loadGovernanceGroup(govGroupId);
      onWorkspaceRefresh?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to delete channel");
    }
  }

  async function handleQuickCreateRole(e: React.FormEvent) {
    e.preventDefault();
    if (!govGroupId || !quickRoleName.trim()) return;
    setErr("");
    setSuccessMsg("");
    setCreatingRole(true);
    try {
      const posMap = { admin: 95, lead: 80, builder: 60, contributor: 45, viewer: 20 } as const;
      await api.createRole(govGroupId, {
        name: quickRoleName.trim(),
        color: quickRoleColor,
        permissions: OWNER_ROLE_PRESETS[quickRolePreset],
        position: posMap[quickRolePreset],
      });
      setSuccessMsg(`Created Discord role "${quickRoleName.trim()}".`);
      setQuickRoleName("");
      await loadGovernanceGroup(govGroupId);
      onWorkspaceRefresh?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create role");
    } finally {
      setCreatingRole(false);
    }
  }

  async function handleAssignUserRole(userId: string, roleId: string) {
    if (!govGroupId || !roleId) return;
    setErr("");
    setAssigningUserId(userId);
    try {
      await api.assignMember(govGroupId, userId, roleId);
      setSuccessMsg("Updated Discord role assignment cleanly.");
      await loadGovernanceGroup(govGroupId);
      onWorkspaceRefresh?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to assign role");
    } finally {
      setAssigningUserId("");
    }
  }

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
    <div className="p-3.5 sm:p-8 lg:p-10 space-y-5 sm:space-y-8 max-w-7xl mx-auto">
      {/* Command Header */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 sm:pb-6 border-b border-zinc-800/85">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>Organization Owner Controls</span>
          </div>
          <h1 className="text-xl sm:text-3xl font-bold tracking-tight text-white">
            Owner Command &amp; Security Audit
          </h1>
          <p className="text-xs sm:text-sm text-zinc-300 max-w-2xl leading-relaxed">
            Monitor workspace subsystems, provision and govern company accounts, inspect Git pushes across repos, and audit security activity in real time.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 w-full lg:w-auto shrink-0">
          {lastUpdated && (
            <span className="text-[11px] sm:text-xs text-zinc-400 sm:mr-1">
              Synced {lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </span>
          )}
          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadTelemetry(true)}
              disabled={refreshing}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 px-3.5 min-h-[42px] text-[13px] font-medium text-zinc-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? "animate-spin" : ""}`} />
              <span>{refreshing ? "Syncing..." : "Refresh"}</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportCsv(filteredLogs)}
              disabled={filteredLogs.length === 0}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-45 px-3.5 sm:px-4 min-h-[42px] text-[13px] font-semibold text-zinc-950 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Download className="w-4 h-4" />
              <span>Export ({filteredLogs.length})</span>
            </button>
          </div>
        </div>
      </header>

      {/* Summary Metrics Strip (1-tap jump buttons on all viewports) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
        <button
          type="button"
          onClick={() => setActiveSection("infrastructure")}
          className={`text-left rounded-2xl border p-3.5 sm:p-4 space-y-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
            activeSection === "infrastructure"
              ? "border-emerald-500/60 bg-emerald-500/10"
              : "border-zinc-800 bg-[#0d0d11] hover:border-zinc-700"
          }`}
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Subsystems</span>
            <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white">
            {systemStatus ? `${readySubsystemsCount}/${subsystems.length}` : "—"}
          </p>
          <p className="text-[11px] sm:text-xs text-zinc-400">Core services health</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection("users")}
          className={`text-left rounded-2xl border p-3.5 sm:p-4 space-y-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
            activeSection === "users"
              ? "border-sky-500/60 bg-sky-500/10"
              : "border-zinc-800 bg-[#0d0d11] hover:border-zinc-700"
          }`}
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Accounts</span>
            <Users className="w-4 h-4 text-sky-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white">
            {activeUsersCount} <span className="text-xs sm:text-sm font-normal text-zinc-400">/ {users.length}</span>
          </p>
          <p className="text-[11px] sm:text-xs text-zinc-400">Provisioned members</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection("git")}
          className={`text-left rounded-2xl border p-3.5 sm:p-4 space-y-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
            activeSection === "git"
              ? "border-indigo-500/60 bg-indigo-500/10"
              : "border-zinc-800 bg-[#0d0d11] hover:border-zinc-700"
          }`}
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Git Events</span>
            <GitCommit className="w-4 h-4 text-indigo-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white">{pushEvents.length}</p>
          <p className="text-[11px] sm:text-xs text-zinc-400">Pushes &amp; pull requests</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection("audit")}
          className={`text-left rounded-2xl border p-3.5 sm:p-4 space-y-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
            activeSection === "audit"
              ? "border-amber-500/60 bg-amber-500/10"
              : "border-zinc-800 bg-[#0d0d11] hover:border-zinc-700"
          }`}
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Audit Log</span>
            <Activity className="w-4 h-4 text-amber-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-white">{logs.length}</p>
          <p className="text-[11px] sm:text-xs text-zinc-400">Security trail</p>
        </button>
      </div>

      {/* Section Tabs (sticky horizontal rail on mobile, wrap on desktop) + Search Filter */}
      <div className="sticky top-0 z-20 md:static flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 sm:gap-3 rounded-2xl border border-zinc-800/90 bg-[#0d0d11]/95 backdrop-blur-md p-2.5 sm:p-3 shadow-lg shadow-black/40 md:shadow-none">
        <div role="tablist" aria-label="Owner Admin Sections" className="flex flex-nowrap md:flex-wrap overflow-x-auto no-scrollbar gap-1.5 pb-0.5 md:pb-0 snap-x">
          {(
            [
              ["org_invites", `Org & Invites (${invites.filter((i) => !i.revoked_at).length})`, Building2],
              ["mail", `Mail${smtpConfigured ? " (On)" : ""}`, Mail],
              ["governance", "Channels & Roles", Shield],
              ["users", `Users (${filteredUsers.length})`, Users],
              ["infrastructure", "System", HardDrive],
              ["git", `Git (${filteredPushEvents.length})`, GitCommit],
              ["audit", `Audit (${filteredLogs.length})`, Activity],
              ["all", "All Sections", LayoutGrid],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeSection === id}
              onClick={() => setActiveSection(id)}
              className={`snap-start inline-flex items-center gap-1.5 rounded-xl px-3.5 min-h-[40px] whitespace-nowrap shrink-0 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                activeSection === id
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "bg-zinc-900/70 md:bg-transparent text-zinc-300 hover:bg-zinc-800 hover:text-white"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full xl:w-auto">
          <div className="relative min-w-0 flex-1 sm:flex-none">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Filter users, git pushes, and audit events"
              placeholder="Filter users, repos, IP, actions..."
              className="w-full sm:w-64 min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 pl-9 pr-8 py-2 text-base sm:text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Clear filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-white"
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
              className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 min-h-[40px] text-xs font-medium text-zinc-200 transition shrink-0"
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

      {/* Organization Profile & Team Invites */}
      {(activeSection === "all" || activeSection === "org_invites") && (
        <section aria-label="Organization and Team Invites" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-5 h-5 text-indigo-400" />
              <h2 className="text-xl font-bold tracking-tight text-white">
                Organization Identity &amp; Team Invites
              </h2>
            </div>
            {onOpenInviteModal && (
              <button
                type="button"
                onClick={onOpenInviteModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-3.5 py-2 text-xs font-semibold text-indigo-100 transition"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Open Invite Wizard</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Organization Settings Card */}
            <form
              onSubmit={handleSaveOrganization}
              className="xl:col-span-5 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 space-y-3.5 text-xs"
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
                <span className="text-sm font-semibold text-white">Organization Setup</span>
                <span className="text-[11px] font-mono text-zinc-400">
                  {orgRegMode === "invite_only" ? "Invite-Only" : "Open Sign-up"}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Organization Name</label>
                  <input
                    type="text"
                    required
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="Aanandham Studio"
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Slug</label>
                  <input
                    type="text"
                    value={orgSlug}
                    onChange={(e) => setOrgSlug(e.target.value)}
                    placeholder="aanandham-studio"
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Industry</label>
                  <input
                    type="text"
                    value={orgIndustry}
                    onChange={(e) => setOrgIndustry(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Default Server on Join</label>
                  <select
                    value={orgDefaultGroupId}
                    onChange={(e) => setOrgDefaultGroupId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="">First active group</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Registration Policy</label>
                  <select
                    value={orgRegMode}
                    onChange={(e) => setOrgRegMode(e.target.value as "invite_only" | "open")}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="invite_only">Invite-Only (Recommended)</option>
                    <option value="open">Open Self-Registration</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Brand Color</label>
                  <div className="flex items-center gap-2">
                    <input type="color" value={orgAccent} onChange={(e) => setOrgAccent(e.target.value)} className="w-9 h-8 rounded bg-transparent cursor-pointer" />
                    <span className="font-mono text-zinc-400">{orgAccent}</span>
                  </div>
                </div>
              </div>
              <input
                type="text"
                value={orgDesc}
                onChange={(e) => setOrgDesc(e.target.value)}
                placeholder="Organization mission or tagline..."
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                disabled={savingOrg}
                className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-xs font-semibold text-zinc-950 transition"
              >
                {savingOrg ? "Saving..." : organization ? "Update Organization Settings" : "Create Organization"}
              </button>
            </form>

            {/* Quick Link & Email Invite Studio */}
            <div className="xl:col-span-7 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
                <span className="text-sm font-semibold text-white">Send Email Invites or Generate Copyable Links</span>
                <span className="text-[11px] text-zinc-400">
                  {smtpConfigured ? "SMTP Email Active" : "Copyable Links + Email App Drafts"}
                </span>
              </div>

              <form onSubmit={handleCreateQuickInvites} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    value={inviteGroupId}
                    onChange={(e) => setInviteGroupId(e.target.value)}
                    className="min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  >
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>Server: {g.name}</option>
                    ))}
                  </select>
                  <select
                    value={inviteRoleId}
                    onChange={(e) => setInviteRoleId(e.target.value)}
                    className="min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  >
                    {inviteGroupRoles
                      .slice()
                      .sort((a, b) => b.position - a.position)
                      .map((r) => (
                        <option key={r.id} value={r.id}>Role: {r.name}</option>
                      ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={inviteEmails}
                    onChange={(e) => setInviteEmails(e.target.value)}
                    placeholder="Emails (leave empty for reusable copyable link)"
                    className="min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                  <input
                    type="text"
                    value={inviteNote}
                    onChange={(e) => setInviteNote(e.target.value)}
                    placeholder="Optional welcome message..."
                    className="min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={creatingInvite || !inviteGroupId}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 min-h-[42px] text-xs font-semibold text-white transition"
                >
                  {inviteEmails.trim() ? <Send className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                  <span>
                    {creatingInvite
                      ? "Creating..."
                      : inviteEmails.trim()
                        ? "Create & Send Email Invites"
                        : "Generate & Copy Invite Link"}
                  </span>
                </button>
              </form>

              <div className="space-y-2 max-h-56 overflow-y-auto ow-scroll-gutter pt-1">
                {invites.slice(0, 12).map((inv) => {
                  const expired = Boolean(inv.expires_at && new Date(inv.expires_at).getTime() < Date.now());
                  const inactive = Boolean(inv.revoked_at) || expired;
                  return (
                    <div
                      key={inv.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                        inactive ? "border-zinc-800/50 bg-zinc-950/40 opacity-60" : "border-zinc-800 bg-zinc-950/90"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-indigo-300">{inv.code}</span>
                          {inv.role_name && <RoleBadge compact roleName={inv.role_name} roleColor={inv.role_color} />}
                          {inv.email && <span className="text-zinc-200">{inv.email}</span>}
                          <span className="text-[11px] font-mono text-zinc-400">
                            ({inv.use_count}/{inv.max_uses === 0 ? "∞" : inv.max_uses})
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-zinc-500 truncate">{inv.invite_url}</p>
                      </div>
                      {!inactive && (
                        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto sm:justify-end shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopyRef(`inv:${inv.id}`, inv.invite_url)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 min-h-[36px] text-xs text-white"
                          >
                            {copiedId === `inv:${inv.id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedId === `inv:${inv.id}` ? "Copied" : "Copy"}</span>
                          </button>
                          {inv.email && (
                            <a
                              href={`mailto:${encodeURIComponent(inv.email)}?subject=${encodeURIComponent(`Join ${orgName || "OpenWork"}`)}&body=${encodeURIComponent(`Accept your invite here:\n${inv.invite_url}\n\nCode: ${inv.code}`)}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 min-h-[36px] text-xs text-indigo-200"
                            >
                              <Mail className="w-3.5 h-3.5" /> Email
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => api.revokeInvite(inv.id).then(() => loadTelemetry(true)).catch(() => {})}
                            className="rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 px-3 min-h-[36px] text-xs text-red-300"
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
                {invites.length === 0 && (
                  <p className="text-xs text-zinc-500 text-center py-4">No invite links generated yet.</p>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Discord-Style Channel & Role Studio */}
      {(activeSection === "all" || activeSection === "governance") && groups.length > 0 && (
        <section aria-label="Discord Channels and Roles Governance" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Shield className="w-5 h-5 text-emerald-400" />
              <h2 className="text-xl font-bold tracking-tight text-white">
                Channels &amp; Discord Role Governance
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={govGroupId}
                onChange={(e) => setGovGroupId(e.target.value)}
                className="rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs text-white"
              >
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    Server: {g.name} ({g.visibility})
                  </option>
                ))}
              </select>
              {onOpenRolesTab && govGroupId && (
                <button
                  type="button"
                  onClick={() => onOpenRolesTab(govGroupId)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition"
                >
                  <Shield className="w-3.5 h-3.5 text-sky-400" />
                  <span>Full Discord Permission Matrix</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Create Channel with Role Permissions */}
            <div className="xl:col-span-6 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 space-y-3.5 text-xs">
              <h3 className="text-sm font-semibold text-white">Create Text / Voice / Git Channel</h3>
              <form onSubmit={handleCreateGovChannel} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    value={chName}
                    onChange={(e) => setChName(e.target.value)}
                    placeholder={chKind === "voice" ? "Standup Lounge" : "release-ops"}
                    className="sm:col-span-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  />
                  <select
                    value={chKind}
                    onChange={(e) => setChKind(e.target.value as "text" | "voice" | "git_feed")}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="text">Text (#)</option>
                    <option value="voice">Voice &amp; Video</option>
                    <option value="git_feed">Git Webhook Feed</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={chTopic}
                    onChange={(e) => setChTopic(e.target.value)}
                    placeholder="Channel topic or description..."
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  />
                  <select
                    value={chVis}
                    onChange={(e) => setChVis(e.target.value as "open" | "private")}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="open">Open to Server</option>
                    <option value="private">Private (Specific Roles / Members)</option>
                  </select>
                </div>

                {chVis === "private" && (
                  <div className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
                    <p className="text-[11px] font-medium text-amber-300">Allowed Discord Roles</p>
                    <div className="flex flex-wrap gap-1.5">
                      {govRoles.map((r) => {
                        const sel = chRoleIds.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setChRoleIds((prev) => (sel ? prev.filter((x) => x !== r.id) : [...prev, r.id]))}
                            style={sel ? { borderColor: r.color, backgroundColor: `${r.color}25` } : undefined}
                            className={`rounded-full border px-2.5 py-0.5 text-[11px] ${sel ? "text-white font-semibold" : "border-zinc-800 text-zinc-400"}`}
                          >
                            {r.name}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] font-medium text-zinc-400 pt-1">Allowed Individual Members</p>
                    <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                      {users.filter((u) => u.is_active).map((u) => {
                        const sel = chMemberIds.includes(u.id);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => setChMemberIds((prev) => (sel ? prev.filter((x) => x !== u.id) : [...prev, u.id]))}
                            className={`rounded-full border px-2 py-0.5 text-[11px] ${sel ? "border-indigo-400 bg-indigo-500/20 text-white" : "border-zinc-800 text-zinc-400"}`}
                          >
                            @{u.username}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={creatingChannel}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{creatingChannel ? "Creating..." : "Create Channel"}</span>
                </button>
              </form>

              <div className="space-y-1.5 max-h-44 overflow-y-auto ow-scroll-gutter pt-2 border-t border-zinc-800/80">
                {govChannels.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 px-3 py-1.5">
                    <span className="inline-flex items-center gap-2 text-zinc-200 truncate">
                      {c.kind === "voice" ? <Volume2 className="w-3.5 h-3.5 text-emerald-400" /> : <Hash className="w-3.5 h-3.5 text-indigo-400" />}
                      <span className="font-medium truncate">{c.name}</span>
                      {c.visibility === "private" ? <Lock className="w-3 h-3 text-amber-400" /> : <Globe className="w-3 h-3 text-zinc-500" />}
                      {(c.allowed_role_ids?.length || 0) > 0 && (
                        <span className="text-[10px] text-amber-200 bg-amber-500/15 rounded px-1.5 py-0.5">
                          {c.allowed_role_ids?.length} role(s)
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteGovChannel(c.id, c.name)}
                      className="text-zinc-500 hover:text-red-300 p-1"
                      title="Delete channel"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Quick Discord Role Builder */}
            <div className="xl:col-span-6 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 space-y-3.5 text-xs">
              <h3 className="text-sm font-semibold text-white">Create Discord-Style Role</h3>
              <form onSubmit={handleQuickCreateRole} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    required
                    value={quickRoleName}
                    onChange={(e) => setQuickRoleName(e.target.value)}
                    placeholder="Role name (e.g. Moderator, QA Lead)"
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  />
                  <select
                    value={quickRolePreset}
                    onChange={(e) => setQuickRolePreset(e.target.value as keyof typeof OWNER_ROLE_PRESETS)}
                    className="rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="admin">Group Admin (Full Access)</option>
                    <option value="lead">Lead (Manage Channels &amp; Users)</option>
                    <option value="builder">Builder (Docs, Tasks, Git, Voice)</option>
                    <option value="contributor">Contributor (Chat, Docs, Media)</option>
                    <option value="viewer">Viewer (Read Only)</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-400">Role Color:</span>
                    <input type="color" value={quickRoleColor} onChange={(e) => setQuickRoleColor(e.target.value)} className="w-8 h-7 rounded bg-transparent cursor-pointer" />
                    <span className="font-mono text-zinc-400">{quickRoleColor}</span>
                  </div>
                  <button
                    type="submit"
                    disabled={creatingRole}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{creatingRole ? "Creating..." : "Create Role"}</span>
                  </button>
                </div>
              </form>

              <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800/80">
                {govRoles.map((r) => (
                  <div
                    key={r.id}
                    style={{ borderColor: `${r.color}55`, backgroundColor: `${r.color}18` }}
                    className="inline-flex items-center gap-2 rounded-xl border px-3 py-1.5"
                  >
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: r.color }} />
                    <span className="font-medium text-white">{r.name}</span>
                    <span className="font-mono text-[10px] text-zinc-400">Lvl {r.position}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Mail Service (SMTP), Email Check & Password Reset Delivery */}
      {(activeSection === "all" || activeSection === "mail") && (
        <section aria-label="Mail Service and Forgot Password SMTP" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Mail className="w-5 h-5 text-sky-400" />
              <h2 className="text-xl font-bold tracking-tight text-white">
                Mail Service (SMTP, Verification &amp; Forgot Password)
              </h2>
            </div>
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                smtpConfigured
                  ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                  : "border-amber-500/35 bg-amber-500/12 text-amber-200"
              }`}
            >
              {smtpConfigured ? `Active (${mailSource})` : "Not Configured Yet"}
            </span>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <form onSubmit={handleSaveMailSettings} className="xl:col-span-8 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 space-y-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2.5">
                <span className="text-sm font-semibold text-white">Quick Provider Presets</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    ["Gmail App Password", "smtp.gmail.com", "587"],
                    ["AWS SES (Mumbai)", "email-smtp.ap-south-1.amazonaws.com", "587"],
                    ["Brevo SMTP", "smtp-relay.brevo.com", "587"],
                    ["Resend SMTP", "smtp.resend.com", "587"],
                  ].map(([lbl, h, p]) => (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => {
                        setMailHost(h);
                        setMailPort(p);
                      }}
                      className="rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-zinc-400 mb-1">SMTP Host</label>
                  <input
                    type="text"
                    required
                    value={mailHost}
                    onChange={(e) => setMailHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">SMTP Port</label>
                  <input
                    type="text"
                    required
                    value={mailPort}
                    onChange={(e) => setMailPort(e.target.value)}
                    placeholder="587"
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">SMTP Username</label>
                  <input
                    type="text"
                    value={mailUser}
                    onChange={(e) => setMailUser(e.target.value)}
                    placeholder="amant.shekar@gmail.com or SES SMTP user"
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">
                    SMTP Password / App Password {mailHasPass ? "(encrypted & saved)" : ""}
                  </label>
                  <input
                    type="password"
                    value={mailPass}
                    onChange={(e) => setMailPass(e.target.value)}
                    placeholder={mailHasPass ? "Leave blank to keep saved password" : "App Password or SMTP secret"}
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">From Email Header</label>
                  <input
                    type="text"
                    required
                    value={mailFrom}
                    onChange={(e) => setMailFrom(e.target.value)}
                    placeholder="aanandham.go <amant.shekar@gmail.com>"
                    className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-base sm:text-xs text-white"
                  />
                </div>
                <label className="flex items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 min-h-[42px] py-2 cursor-pointer mt-1 sm:mt-5">
                  <input
                    type="checkbox"
                    checked={requireVerify}
                    onChange={(e) => setRequireVerify(e.target.checked)}
                    className="accent-indigo-500 w-4 h-4"
                  />
                  <span className="text-zinc-200">Prompt new users to verify inbox OTP</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={savingMail}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-4 min-h-[42px] text-xs font-semibold text-zinc-950 transition"
              >
                <span>{savingMail ? "Saving Encrypted Config..." : "Save Mail Settings"}</span>
              </button>
            </form>

            <form onSubmit={handleSendTestMail} className="xl:col-span-4 rounded-2xl border border-zinc-800 bg-[#0d0d11] p-5 space-y-3.5 text-xs flex flex-col justify-between">
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-white">Test Email Delivery &amp; MX Check</h3>
                <p className="text-zinc-400 leading-relaxed">
                  Verifies recipient domain MX records and sends a live test email to confirm Forgot Password &amp; Invites work end-to-end.
                </p>
                <input
                  type="email"
                  value={testMailTo}
                  onChange={(e) => setTestMailTo(e.target.value)}
                  placeholder="amant.shekar@gmail.com"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                disabled={testingMail || !smtpConfigured}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 py-2.5 text-xs font-semibold text-white transition"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testingMail ? "Sending Test..." : "Send Test Email"}</span>
              </button>
            </form>
          </div>
        </section>
      )}

      {/* Infrastructure & Encrypted Backup Readiness */}
      {(activeSection === "all" || activeSection === "infrastructure") && systemStatus && (
        <section aria-label="System Readiness and Encrypted Backups" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-emerald-400 shrink-0" />
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                System Readiness &amp; Encrypted Backups
              </h2>
            </div>
            <span className="font-mono text-[11px] sm:text-xs text-zinc-300 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1">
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
                className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-base sm:text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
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
                className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-base sm:text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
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
                className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-base sm:text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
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
                className="w-full min-h-[42px] rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-base sm:text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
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

          {/* Mobile Touch Cards for Users */}
          <div className="md:hidden space-y-3">
            {filteredUsers.map((u) => {
              const curMem = govGroupId ? govMembers.find((m) => m.user_id === u.id) : undefined;
              return (
                <div key={u.id} className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <PersonalizedAvatar user={u} sizeClass="w-10 h-10" textSizeClass="text-xs" showStatusDot showBadge={false} />
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{u.display_name}</p>
                        <p className="font-mono text-indigo-300 text-xs truncate">{formatSpecialTag(u)}</p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {u.is_org_owner ? (
                        <span className="inline-flex items-center rounded-full border border-amber-500/35 bg-amber-500/15 text-amber-200 px-2.5 py-0.5 text-[10px] font-semibold">
                          OWNER
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-zinc-700 bg-zinc-900 text-zinc-300 px-2.5 py-0.5 text-[10px] font-medium">
                          Member
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                          u.is_active
                            ? "border-emerald-500/35 bg-emerald-500/12 text-emerald-300"
                            : "border-red-500/35 bg-red-500/12 text-red-300"
                        }`}
                      >
                        {u.is_active ? "Active" : "Deactivated"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300 border-t border-zinc-800/70 pt-2.5">
                    <span className="truncate">{u.email}</span>
                    <span className={`text-[11px] font-medium ${u.email_verified ? "text-emerald-400" : "text-amber-300"}`}>
                      {u.email_verified ? "✓ Verified" : "Unverified"}
                    </span>
                  </div>

                  {govGroupId && govRoles.length > 0 && (
                    <div className="space-y-1">
                      <label className="block text-[11px] text-zinc-400">Role in Selected Server</label>
                      <select
                        disabled={assigningUserId === u.id}
                        value={curMem?.role_id || ""}
                        onChange={(e) => {
                          if (e.target.value) void handleAssignUserRole(u.id, e.target.value);
                        }}
                        className="w-full min-h-[42px] rounded-xl border border-zinc-700 bg-zinc-950 px-3 text-base sm:text-xs text-zinc-100"
                      >
                        <option value="">{curMem ? curMem.role_name : "Assign role..."}</option>
                        {govRoles.map((r) => (
                          <option key={r.id} value={r.id}>{r.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busyUserId === u.id}
                      onClick={() => void handleIssueResetLink(u.id)}
                      className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 text-xs font-medium text-zinc-100 disabled:opacity-50"
                    >
                      <KeyRound className="w-3.5 h-3.5 text-indigo-300" />
                      <span>Reset Password</span>
                    </button>
                    {!u.is_org_owner ? (
                      <button
                        type="button"
                        disabled={busyUserId === u.id}
                        onClick={() => toggleActive(u)}
                        className={`flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium disabled:opacity-50 ${
                          u.is_active
                            ? "border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-red-500/40"
                            : "border-emerald-500/35 bg-emerald-500/15 text-emerald-200"
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{busyUserId === u.id ? "..." : u.is_active ? "Deactivate" : "Reactivate"}</span>
                      </button>
                    ) : (
                      <span className="px-3 text-xs text-zinc-500">Protected</span>
                    )}
                  </div>
                </div>
              );
            })}
            {filteredUsers.length === 0 && (
              <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-6 text-center text-sm text-zinc-400">
                No company accounts match &ldquo;{searchQuery}&rdquo;.
              </div>
            )}
          </div>

          {/* Desktop Table for Users */}
          <div className="hidden md:block rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
            <table className="w-full text-left text-[13px] min-w-[680px]">
              <thead className="bg-zinc-900/90 text-zinc-300 border-b border-zinc-800">
                <tr>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Member</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Email</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Authority</th>
                  <th scope="col" className="px-4 py-3.5 font-semibold">Role in Server</th>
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
                          showStatusDot
                          showBadge={false}
                        />
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{u.display_name}</p>
                          <div className="flex items-center gap-1.5">
                            <p className="font-mono text-indigo-300 text-xs">{formatSpecialTag(u)}</p>
                            <span
                              title={getStatusMeta(u.status, u.presence_settings).label}
                              className="inline-flex items-center gap-1 text-[10px] text-zinc-400"
                            >
                              <StatusIndicatorGlyph status={u.status} settings={u.presence_settings} sizeClass="w-2.5 h-2.5" />
                              <span>{getStatusMeta(u.status, u.presence_settings).label}</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-zinc-300">
                      <div className="flex flex-col gap-0.5">
                        <span>{u.email}</span>
                        <span className={`text-[10px] font-medium ${u.email_verified ? "text-emerald-400" : "text-amber-300"}`}>
                          {u.email_verified ? "✓ Verified" : "Unverified"}
                        </span>
                      </div>
                    </td>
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
                      {govGroupId && govRoles.length > 0 ? (() => {
                        const curMem = govMembers.find((m) => m.user_id === u.id);
                        return (
                          <select
                            disabled={assigningUserId === u.id}
                            value={curMem?.role_id || ""}
                            onChange={(e) => {
                              if (e.target.value) void handleAssignUserRole(u.id, e.target.value);
                            }}
                            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-100"
                          >
                            <option value="">{curMem ? curMem.role_name : "Assign role..."}</option>
                            {govRoles.map((r) => (
                              <option key={r.id} value={r.id}>{r.name}</option>
                            ))}
                          </select>
                        );
                      })() : (
                        <span className="text-xs text-zinc-500">—</span>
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
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyUserId === u.id}
                          onClick={() => void handleIssueResetLink(u.id)}
                          title="Generate or email a 15-minute password reset link & code"
                          className="inline-flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition disabled:opacity-50"
                        >
                          <KeyRound className="w-3.5 h-3.5 text-indigo-300" />
                          <span>Reset</span>
                        </button>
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
                      </div>
                    </td>
                  </tr>
                ))}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-sm text-zinc-400">
                      No company accounts match &ldquo;{searchQuery}&rdquo;.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {issuedReset && (
            <div className="rounded-2xl border border-indigo-500/35 bg-indigo-500/10 p-4 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-indigo-100">
                  15-Min Password Reset Issued for {issuedReset.email} ({issuedReset.email_sent ? "Emailed" : "Manual Link"})
                </span>
                <button type="button" onClick={() => setIssuedReset(null)} className="text-zinc-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-zinc-200">
                6-Digit Code: <span className="font-mono font-bold text-white">{issuedReset.code}</span>
              </p>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-zinc-300 truncate">{issuedReset.reset_url}</span>
                <button
                  type="button"
                  onClick={() => handleCopyRef("issued-reset", issuedReset.reset_url)}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-white shrink-0"
                >
                  <Copy className="w-3 h-3" /> Copy Link
                </button>
              </div>
            </div>
          )}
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

          {/* Mobile Touch Cards for Git Push Events */}
          <div className="md:hidden space-y-2.5">
            {filteredPushEvents.map((ev) => (
              <div key={ev.id} className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-sky-300 truncate">
                    {ev.repo_name}/{ev.branch}
                  </span>
                  <span className="inline-flex rounded-full border border-indigo-500/35 bg-indigo-500/12 px-2.5 py-0.5 font-mono text-[10px] text-indigo-200 shrink-0">
                    {ev.event_type}
                  </span>
                </div>
                <p className="text-xs text-zinc-200">
                  {ev.pr_title
                    ? `PR #${ev.pr_number}: ${ev.pr_title}`
                    : `${ev.commit_count} commit(s) (${ev.after_sha.slice(0, 7)})`}
                </p>
                <div className="flex items-center justify-between text-[11px] text-zinc-400">
                  <span className="font-medium text-zinc-300">@{ev.actor_username}</span>
                  <span>{new Date(ev.created_at).toLocaleString()}</span>
                </div>
              </div>
            ))}
            {filteredPushEvents.length === 0 && (
              <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-6 text-center text-sm text-zinc-400">
                {pushEvents.length === 0
                  ? "No Git pushes or pull requests recorded yet."
                  : `No Git events match "${searchQuery}".`}
              </div>
            )}
          </div>

          {/* Desktop Table for Git Push Events */}
          <div className="hidden md:block rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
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

            <div role="group" aria-label="Filter audit category" className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar gap-1.5 pb-0.5 sm:pb-0">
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
                  className={`rounded-xl border px-3 min-h-[36px] whitespace-nowrap shrink-0 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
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

          {/* Mobile Touch Cards for Audit Log */}
          <div className="md:hidden space-y-2.5">
            {filteredLogs.map((l) => {
              const metaEntries = Object.entries(l.metadata || {}).slice(0, 3);
              const copyKey = `audit-m:${l.id}`;
              return (
                <div key={l.id} className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-medium ${getAuditBadgeClass(
                        l.action
                      )}`}
                    >
                      {l.action}
                    </span>
                    <span className="text-[11px] text-zinc-400 shrink-0">
                      {new Date(l.created_at).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-white">@{l.actor}</span>
                    <span className="font-mono text-[11px] text-zinc-400">{l.ip_address || "internal"}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/70 px-2.5 py-1.5">
                    <span className="text-xs text-zinc-300 truncate">
                      {l.target_type}{" "}
                      <span className="font-mono text-zinc-400">{(l.target_id || "-").slice(0, 12)}</span>
                    </span>
                    {l.target_id && (
                      <button
                        type="button"
                        onClick={() => handleCopyRef(copyKey, l.target_id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-200 shrink-0"
                      >
                        {copiedId === copyKey ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === copyKey ? "Copied" : "Copy"}</span>
                      </button>
                    )}
                  </div>
                  {metaEntries.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {metaEntries.map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-300 max-w-full truncate"
                        >
                          {k}={String(v)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {filteredLogs.length === 0 && (
              <div className="rounded-2xl border border-zinc-800 bg-[#0d0d11] p-6 text-center space-y-2">
                <p className="text-sm text-zinc-300">
                  {logs.length === 0 ? "No audit entries recorded yet." : "No audit events match your current filters."}
                </p>
              </div>
            )}
          </div>

          {/* Desktop Table for Audit Log */}
          <div className="hidden md:block rounded-2xl border border-zinc-800 bg-[#0d0d11] overflow-x-auto ow-scroll-gutter">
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
