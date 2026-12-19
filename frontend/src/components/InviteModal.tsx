"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  Copy,
  Link2,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type { ChannelDTO, OrgInviteDTO, RoleDTO, WorkGroupSummary } from "@/lib/types";
import { RoleBadge } from "./IdentityBadges";

interface InviteModalProps {
  open: boolean;
  onClose: () => void;
  orgName?: string;
  groups: WorkGroupSummary[];
  defaultGroupId?: string;
  channelsByGroup?: Record<string, ChannelDTO[]>;
  rolesByGroup?: Record<string, RoleDTO[]>;
}

function buildMailtoHref(inv: OrgInviteDTO, orgName: string): string {
  const subject = `Join ${orgName || "OpenWork"} (${inv.work_group_name || "Workspace"})`;
  const lines = [
    `Hi,`,
    ``,
    `You've been invited to join ${orgName || "OpenWork"}${inv.work_group_name ? ` (${inv.work_group_name})` : ""}${inv.role_name ? ` as ${inv.role_name}` : ""}.`,
    inv.note ? `\nNote: ${inv.note}` : "",
    ``,
    `Accept your invite and create your account here:`,
    inv.invite_url,
    ``,
    `Invite Code: ${inv.code}`,
  ].filter((x) => x !== undefined);
  return `mailto:${encodeURIComponent(inv.email || "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
}

export function InviteModal({
  open,
  onClose,
  orgName = "OpenWork",
  groups,
  defaultGroupId,
  channelsByGroup = {},
  rolesByGroup = {},
}: InviteModalProps) {
  const [tab, setTab] = useState<"link" | "email" | "manage">("link");
  const [selectedGroupId, setSelectedGroupId] = useState(defaultGroupId || groups[0]?.id || "");
  const [groupRoles, setGroupRoles] = useState<RoleDTO[]>([]);
  const [groupChannels, setGroupChannels] = useState<ChannelDTO[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [selectedChannelIds, setSelectedChannelIds] = useState<string[]>([]);

  const [expiresHours, setExpiresHours] = useState<number>(168);
  const [maxUses, setMaxUses] = useState<number>(0);
  const [emailsInput, setEmailsInput] = useState("");
  const [note, setNote] = useState("");
  const [sendEmail, setSendEmail] = useState(true);

  const [invites, setInvites] = useState<OrgInviteDTO[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [recentInvites, setRecentInvites] = useState<OrgInviteDTO[]>([]);
  const [copiedKey, setCopiedKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setSelectedGroupId((prev) => prev || defaultGroupId || groups[0]?.id || "");
  }, [open, defaultGroupId, groups]);

  useEffect(() => {
    if (!open || !selectedGroupId) return;
    const cachedRoles = rolesByGroup[selectedGroupId];
    const cachedChannels = channelsByGroup[selectedGroupId];

    if (cachedRoles && cachedRoles.length > 0) {
      setGroupRoles(cachedRoles);
      const def = cachedRoles.find((r) => r.is_default) || cachedRoles[cachedRoles.length - 1];
      setSelectedRoleId((cur) => (cachedRoles.some((r) => r.id === cur) ? cur : def?.id || ""));
    } else {
      api
        .listRoles(selectedGroupId)
        .then((res) => {
          setGroupRoles(res.roles);
          const def = res.roles.find((r) => r.is_default) || res.roles[res.roles.length - 1];
          setSelectedRoleId(def?.id || "");
        })
        .catch(() => setGroupRoles([]));
    }

    if (cachedChannels && cachedChannels.length > 0) {
      setGroupChannels(cachedChannels);
    } else {
      api
        .listChannels(selectedGroupId)
        .then((res) => setGroupChannels(res.channels))
        .catch(() => setGroupChannels([]));
    }
  }, [open, selectedGroupId, rolesByGroup, channelsByGroup]);

  const loadInvites = useCallback(async () => {
    if (!open) return;
    setLoadingList(true);
    try {
      const res = await api.listInvites();
      setInvites(res.invites);
      setSmtpConfigured(res.smtp_configured);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load invites");
    } finally {
      setLoadingList(false);
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      void loadInvites();
      setRecentInvites([]);
      setError("");
    }
  }, [open, loadInvites]);

  const privateChannels = useMemo(
    () => groupChannels.filter((c) => c.visibility === "private" && c.kind !== "dm"),
    [groupChannels]
  );

  function copyValue(key: string, val: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(val)
      .then(() => {
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((cur) => (cur === key ? "" : cur)), 1800);
      })
      .catch(() => {});
  }

  async function handleGenerateLink(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await api.createInvites({
        work_group_id: selectedGroupId || undefined,
        role_id: selectedRoleId || undefined,
        channel_ids: selectedChannelIds,
        max_uses: maxUses,
        expires_hours: expiresHours,
        note: note.trim(),
      });
      setSmtpConfigured(res.smtp_configured);
      setRecentInvites(res.invites);
      if (res.invites[0]) {
        copyValue(`new:${res.invites[0].id}`, res.invites[0].invite_url);
      }
      await loadInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate invite link");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendEmailInvites(e: React.FormEvent) {
    e.preventDefault();
    const list = emailsInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (list.length === 0) {
      setError("Enter at least one teammate email address.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const res = await api.createInvites({
        work_group_id: selectedGroupId || undefined,
        role_id: selectedRoleId || undefined,
        channel_ids: selectedChannelIds,
        emails: list,
        expires_hours: expiresHours || 168,
        note: note.trim(),
        send_email: sendEmail,
      });
      setSmtpConfigured(res.smtp_configured);
      setRecentInvites(res.invites);
      setEmailsInput("");
      await loadInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create email invites");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(id: string) {
    try {
      await api.revokeInvite(id);
      await loadInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invite");
    }
  }

  async function handleResend(inv: OrgInviteDTO) {
    try {
      const res = await api.resendInvite(inv.id);
      if (!res.smtp_configured && typeof window !== "undefined") {
        window.open(buildMailtoHref(inv, orgName), "_blank", "noopener,noreferrer");
      }
      await loadInvites();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend email invite");
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Invite people to ${orgName}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-zinc-800 bg-[#0d0d11] text-zinc-100 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-500/35 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4 text-indigo-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white truncate">Invite Teammates to {orgName}</h2>
              <p className="text-xs text-zinc-400">
                Assign a Work Group, Discord role &amp; private channels automatically upon join
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Invite Dialog"
            className="p-2 rounded-xl text-zinc-400 hover:bg-zinc-800 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-3 pb-2 border-b border-zinc-800/80 flex items-center gap-2 text-xs">
          {(
            [
              ["link", "Share Invite Link", Link2],
              ["email", "Invite via Email", Mail],
              ["manage", `Active Invites (${invites.filter((i) => !i.revoked_at).length})`, Shield],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError("");
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-medium transition ${
                tab === id
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "text-zinc-300 hover:bg-zinc-800 hover:text-white"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto ow-scroll-gutter p-6 space-y-5">
          {error && (
            <div className="rounded-xl border border-red-500/35 bg-red-500/12 px-3.5 py-2.5 text-xs text-red-200">
              {error}
            </div>
          )}

          {tab !== "manage" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 rounded-xl border border-zinc-800/90 bg-zinc-950/70 p-4 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                  Target Work Group / Server
                </label>
                <select
                  value={selectedGroupId}
                  onChange={(e) => {
                    setSelectedGroupId(e.target.value);
                    setSelectedChannelIds([]);
                  }}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.visibility})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                  Assigned Discord Role
                </label>
                <select
                  value={selectedRoleId}
                  onChange={(e) => setSelectedRoleId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
                >
                  {groupRoles
                    .slice()
                    .sort((a, b) => b.position - a.position)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} (Lvl {r.position})
                      </option>
                    ))}
                </select>
              </div>

              {privateChannels.length > 0 && (
                <div className="sm:col-span-2">
                  <p className="text-[11px] font-medium text-zinc-400 mb-1.5 flex items-center gap-1.5">
                    <Lock className="w-3 h-3 text-amber-400" />
                    Pre-grant access to private channels (optional)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {privateChannels.map((ch) => {
                      const active = selectedChannelIds.includes(ch.id);
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() =>
                            setSelectedChannelIds((prev) =>
                              active ? prev.filter((id) => id !== ch.id) : [...prev, ch.id]
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition ${
                            active
                              ? "border-amber-400 bg-amber-500/20 text-amber-200"
                              : "border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700"
                          }`}
                        >
                          {active && <Check className="w-3 h-3" />}
                          <span>#{ch.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "link" && (
            <form onSubmit={handleGenerateLink} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                    Expires After
                  </label>
                  <select
                    value={expiresHours}
                    onChange={(e) => setExpiresHours(Number(e.target.value))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value={24}>24 hours</option>
                    <option value={168}>7 days</option>
                    <option value={720}>30 days</option>
                    <option value={0}>Never expires</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                    Max Uses
                  </label>
                  <select
                    value={maxUses}
                    onChange={(e) => setMaxUses(Number(e.target.value))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value={0}>Unlimited uses</option>
                    <option value={1}>1 use (single person)</option>
                    <option value={5}>5 uses</option>
                    <option value={10}>10 uses</option>
                    <option value={25}>25 uses</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                  Optional Welcome Note
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Welcome to the engineering workspace!"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              <button
                type="submit"
                disabled={busy || !selectedGroupId}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-[13px] font-semibold text-zinc-950 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{busy ? "Generating..." : "Generate & Copy Invite Link"}</span>
              </button>
            </form>
          )}

          {tab === "email" && (
            <form onSubmit={handleSendEmailInvites} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                  Teammate Emails (comma or line separated — each gets a unique email-locked invite link)
                </label>
                <textarea
                  rows={3}
                  required
                  value={emailsInput}
                  onChange={(e) => setEmailsInput(e.target.value)}
                  placeholder={"alex@company.com\npriya@company.com, sam@company.com"}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                    Expires After
                  </label>
                  <select
                    value={expiresHours}
                    onChange={(e) => setExpiresHours(Number(e.target.value))}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value={24}>24 hours</option>
                    <option value={168}>7 days</option>
                    <option value={720}>30 days</option>
                    <option value={0}>Never expires</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                    Personal Note
                  </label>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Join our OpenWork team space"
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 px-3.5 py-2.5 cursor-pointer">
                <div>
                  <p className="font-medium text-zinc-100">Send Invite Emails Automatically</p>
                  <p className="text-[11px] text-zinc-400">
                    {smtpConfigured
                      ? "Server SMTP is configured — emails dispatch directly."
                      : "Server SMTP is not set yet — generates copyable links + 1-click email drafts you can send immediately."}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={sendEmail}
                  onChange={(e) => setSendEmail(e.target.checked)}
                  className="accent-indigo-500 w-4 h-4"
                />
              </label>

              <button
                type="submit"
                disabled={busy || !selectedGroupId}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-[13px] font-semibold text-zinc-950 transition cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{busy ? "Creating Invites..." : "Create & Prepare Email Invites"}</span>
              </button>
            </form>
          )}

          {recentInvites.length > 0 && tab !== "manage" && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2.5">
              <p className="text-xs font-semibold text-emerald-200">
                Ready to share ({recentInvites.length} invite{recentInvites.length === 1 ? "" : "s"} created)
              </p>
              {recentInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-950/90 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-indigo-300">{inv.code}</span>
                      {inv.email && <span className="text-zinc-200">{inv.email}</span>}
                      {inv.role_name && <RoleBadge compact roleName={inv.role_name} roleColor={inv.role_color} />}
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-300">
                        {inv.email_status === "sent" ? "Email Sent" : inv.email ? "Draft / Link Ready" : "Share Link"}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-zinc-400 truncate mt-1">{inv.invite_url}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyValue(`new:${inv.id}`, inv.invite_url)}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-[11px] font-medium text-white transition"
                    >
                      {copiedKey === `new:${inv.id}` ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedKey === `new:${inv.id}` ? "Copied" : "Copy Link"}</span>
                    </button>
                    {inv.email && (
                      <a
                        href={buildMailtoHref(inv, orgName)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-[11px] font-medium text-white transition"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>Email App</span>
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === "manage" && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>All generated organization invite links</span>
                <button
                  type="button"
                  onClick={() => void loadInvites()}
                  disabled={loadingList}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200"
                >
                  <RefreshCw className={`w-3 h-3 ${loadingList ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>
              {invites.length === 0 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">No invite links created yet.</p>
              ) : (
                invites.map((inv) => {
                  const expired = Boolean(inv.expires_at && new Date(inv.expires_at).getTime() < Date.now());
                  const exhausted = inv.max_uses > 0 && inv.use_count >= inv.max_uses;
                  const inactive = Boolean(inv.revoked_at) || expired || exhausted;
                  return (
                    <div
                      key={inv.id}
                      className={`rounded-xl border p-3.5 text-xs space-y-2 ${
                        inactive ? "border-zinc-800/60 bg-zinc-950/50 opacity-65" : "border-zinc-800 bg-zinc-950/90"
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-indigo-300">{inv.code}</span>
                          {inv.work_group_name && (
                            <span className="rounded bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-200">
                              {inv.work_group_name}
                            </span>
                          )}
                          {inv.role_name && <RoleBadge compact roleName={inv.role_name} roleColor={inv.role_color} />}
                          {inv.email && (
                            <span className="rounded bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[11px] text-sky-200">
                              {inv.email}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-zinc-400">
                          Uses: {inv.use_count}/{inv.max_uses === 0 ? "∞" : inv.max_uses}
                          {inv.revoked_at ? " · Revoked" : expired ? " · Expired" : ""}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-zinc-400 truncate max-w-[360px]">
                          {inv.invite_url}
                        </span>
                        {!inactive && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => copyValue(`m:${inv.id}`, inv.invite_url)}
                              className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1 text-[11px] text-white"
                            >
                              {copiedKey === `m:${inv.id}` ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedKey === `m:${inv.id}` ? "Copied" : "Copy"}</span>
                            </button>
                            {inv.email && (
                              <button
                                type="button"
                                onClick={() => void handleResend(inv)}
                                className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/35 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-[11px] text-indigo-200"
                              >
                                <Mail className="w-3 h-3" />
                                <span>{smtpConfigured ? "Resend" : "Email App"}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleRevoke(inv.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 px-2 py-1 text-[11px] text-red-300"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Revoke</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
