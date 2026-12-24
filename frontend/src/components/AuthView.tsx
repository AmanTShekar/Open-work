"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Copy,
  Hash,
  KeyRound,
  Link2,
  Lock,
  Mail,
  Plus,
  Shield,
  Sparkles,
  Trash2,
  Users,
  Volume2,
} from "lucide-react";
import { api, setAccessToken } from "@/lib/api";
import {
  PERM,
  type AuthBootstrapResponse,
  type InvitePreviewResponse,
  type OrgInviteDTO,
  type UserSummary,
} from "@/lib/types";
import { CustomSelect } from "./CustomSelect";
import { AppInstallModal, AppInstallTrigger } from "./AppInstallPrompt";
import { OpenWorkLogo } from "./OpenWorkLogo";
import { PasswordInput } from "./PasswordInput";
import { RoleBadge } from "./IdentityBadges";

interface AuthViewProps {
  onAuthenticated: (user: UserSummary) => void;
  notice?: string;
  initialInviteCode?: string;
}

const ROLE_PRESET_COLORS = ["#6366f1", "#10b981", "#ec4899", "#f59e0b", "#06b6d4", "#8b5cf6", "#ef4444"];

const ROLE_PERM_PRESETS = {
  lead: PERM.VIEW_GROUP | PERM.MANAGE_GROUP | PERM.VIEW_DOCS | PERM.EDIT_DOCS | PERM.VIEW_TASKS | PERM.MANAGE_TASKS | PERM.VIEW_JIRA | PERM.MANAGE_JIRA | PERM.SEND_MESSAGES | PERM.ATTACH_FILES | PERM.EDIT_ASSETS | PERM.VIEW_ASSETS | PERM.VOICE_CONNECT | PERM.VIDEO_STREAM | PERM.GIT_READ | PERM.GIT_WRITE,
  builder: PERM.VIEW_GROUP | PERM.VIEW_DOCS | PERM.EDIT_DOCS | PERM.VIEW_TASKS | PERM.MANAGE_TASKS | PERM.VIEW_JIRA | PERM.MANAGE_JIRA | PERM.SEND_MESSAGES | PERM.ATTACH_FILES | PERM.VIEW_ASSETS | PERM.VOICE_CONNECT | PERM.VIDEO_STREAM | PERM.GIT_READ | PERM.GIT_WRITE,
  contributor: PERM.VIEW_GROUP | PERM.VIEW_DOCS | PERM.EDIT_DOCS | PERM.VIEW_TASKS | PERM.SEND_MESSAGES | PERM.ATTACH_FILES | PERM.VIEW_ASSETS | PERM.VOICE_CONNECT | PERM.VIDEO_STREAM,
  viewer: PERM.VIEW_GROUP | PERM.VIEW_DOCS | PERM.VIEW_TASKS | PERM.VIEW_ASSETS,
} as const;

export function AuthView({ onAuthenticated, notice, initialInviteCode }: AuthViewProps) {
  const [bootstrap, setBootstrap] = useState<AuthBootstrapResponse | null>(null);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [mode, setMode] = useState<"login" | "setup" | "join" | "2fa" | "setup_done" | "forgot">("login");

  // Forgot password & email check state
  const [forgotIdent, setForgotIdent] = useState("");
  const [forgotStep, setForgotStep] = useState<1 | 2>(1);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotCode, setForgotCode] = useState("");
  const [forgotNewPassword, setForgotNewPassword] = useState("");
  const [forgotConfirm, setForgotConfirm] = useState("");
  const [emailCheck, setEmailCheck] = useState<{
    checkedFor: string;
    valid_syntax: boolean;
    mx_valid: boolean;
    reason: string;
  } | null>(null);
  const [checkingEmail, setCheckingEmail] = useState(false);

  // Login / 2FA state
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [pending2FAToken, setPending2FAToken] = useState("");
  const [totpCode, setTotpCode] = useState("");

  // Shared registration / join account state
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Invite preview / join state
  const [inviteCodeInput, setInviteCodeInput] = useState(initialInviteCode || "");
  const [invitePreview, setInvitePreview] = useState<InvitePreviewResponse | null>(null);
  const [checkingInvite, setCheckingInvite] = useState(false);

  // 4-step Founder Organization Setup Wizard state
  const [setupStep, setSetupStep] = useState<1 | 2 | 3 | 4>(1);
  const [orgName, setOrgName] = useState("");
  const [orgSlug, setOrgSlug] = useState("");
  const [orgSlugTouched, setOrgSlugTouched] = useState(false);
  const [orgIndustry, setOrgIndustry] = useState("Engineering & Product");
  const [orgTeamSize, setOrgTeamSize] = useState("2-10");
  const [orgAccent, setOrgAccent] = useState("#6366f1");
  const [orgDescription, setOrgDescription] = useState("");
  const [regMode, setRegMode] = useState<"invite_only" | "open">("invite_only");

  const [groupName, setGroupName] = useState("HQ");
  const [groupVis, setGroupVis] = useState<"open" | "private">("open");
  const [groupPack, setGroupPack] = useState<"" | "engineering" | "creative">("engineering");

  const [customRoles, setCustomRoles] = useState<
    { name: string; color: string; permissions: number; position: number }[]
  >([]);
  const [newRoleName, setNewRoleName] = useState("");
  const [newRoleColor, setNewRoleColor] = useState("#8b5cf6");
  const [newRolePreset, setNewRolePreset] = useState<keyof typeof ROLE_PERM_PRESETS>("builder");

  const [initialChannels, setInitialChannels] = useState<
    { name: string; kind: "text" | "voice"; visibility: "open" | "private"; topic: string; allowed_role_names: string[] }[]
  >([
    { name: "announcements", kind: "text", visibility: "open", topic: "Org-wide broadcasts", allowed_role_names: [] },
    { name: "standup-voice", kind: "voice", visibility: "open", topic: "Daily sync call", allowed_role_names: [] },
  ]);
  const [newChName, setNewChName] = useState("");
  const [newChKind, setNewChKind] = useState<"text" | "voice">("text");
  const [newChVis, setNewChVis] = useState<"open" | "private">("open");
  const [newChRoles, setNewChRoles] = useState<string[]>([]);

  const [createShareLink, setCreateShareLink] = useState(true);
  const [shareLinkRole, setShareLinkRole] = useState("Member");
  const [queuedInvites, setQueuedInvites] = useState<{ email: string; role_name: string; note: string }[]>([]);
  const [inviteEmailDraft, setInviteEmailDraft] = useState("");
  const [inviteRoleDraft, setInviteRoleDraft] = useState("Developer");
  const [inviteNoteDraft, setInviteNoteDraft] = useState("");

  const [createdSession, setCreatedSession] = useState<{
    token: string;
    user: UserSummary;
    invites: OrgInviteDTO[];
  } | null>(null);
  const [copiedId, setCopiedId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const loadInvitePreview = useCallback(async (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) {
      setInvitePreview(null);
      return;
    }
    setCheckingInvite(true);
    setError("");
    try {
      const res = await api.previewInvite(clean);
      setInvitePreview(res);
      if (res.locked_email) {
        setEmail(res.locked_email);
      }
      if (!res.valid && res.reason) {
        setError(res.reason);
      }
    } catch (err) {
      setInvitePreview(null);
      setError(err instanceof Error ? err.message : "Invite link not found");
    } finally {
      setCheckingInvite(false);
    }
  }, []);

  useEffect(() => {
    api
      .bootstrapAuth()
      .then((res) => {
        setBootstrap(res);
        if (initialInviteCode) {
          setMode("join");
          void loadInvitePreview(initialInviteCode);
        } else if (!res.initialized || res.registration_mode === "setup") {
          setMode("setup");
        }
      })
      .catch(() => {
        if (initialInviteCode) {
          setMode("join");
          void loadInvitePreview(initialInviteCode);
        }
      });
  }, [initialInviteCode, loadInvitePreview]);

  useEffect(() => {
    if (!orgSlugTouched) {
      setOrgSlug(
        orgName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || ""
      );
    }
  }, [orgName, orgSlugTouched]);

  const availableRoleNames = useMemo(
    () => [
      "Group Admin",
      "Developer",
      "Creative",
      "Member",
      "Guest",
      ...customRoles.map((r) => r.name),
    ],
    [customRoles]
  );

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.login({ identifier, password });
      if (res.requires_2fa && res.pending_2fa_token) {
        setPending2FAToken(res.pending_2fa_token);
        setMode("2fa");
      } else if (res.access_token && res.user) {
        setAccessToken(res.access_token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify2FA(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.verify2FA({ pending_2fa_token: pending2FAToken, code: totpCode });
      setAccessToken(res.access_token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleJoinRegister(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (confirmPassword && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      const res = await api.register({
        email: invitePreview?.locked_email || email,
        username,
        display_name: displayName,
        password,
        invite_code: inviteCodeInput.trim().toUpperCase() || undefined,
      });
      setAccessToken(res.access_token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setLoading(false);
    }
  }

  async function runEmailCheck(targetEmail: string) {
    const clean = targetEmail.trim().toLowerCase();
    if (!clean) {
      setEmailCheck(null);
      return;
    }
    setCheckingEmail(true);
    try {
      const res = await api.checkEmail(clean);
      setEmailCheck({ checkedFor: clean, ...res });
    } catch {
      setEmailCheck(null);
    } finally {
      setCheckingEmail(false);
    }
  }

  async function handleForgotRequest(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.forgotPassword(forgotIdent.trim());
      if (!res.mail_configured) {
        setError(res.message);
      } else {
        if (forgotIdent.includes("@")) setForgotEmail(forgotIdent.trim().toLowerCase());
        setForgotStep(2);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send reset code");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotConfirm(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (forgotNewPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (forgotNewPassword !== forgotConfirm) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    try {
      await api.resetPassword({
        email: forgotEmail.trim().toLowerCase(),
        code: forgotCode.trim(),
        new_password: forgotNewPassword,
      });
      setPassword("");
      setIdentifier(forgotEmail.trim().toLowerCase());
      setForgotStep(1);
      setForgotCode("");
      setForgotNewPassword("");
      setForgotConfirm("");
      setMode("login");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setLoading(false);
    }
  }

  function advanceSetupStep() {
    setError("");
    if (setupStep === 1) {
      if (!email.includes("@") || username.trim().length < 3) {
        setError("Enter a valid email and username (3+ chars).");
        return;
      }
      if (password.length < 8) {
        setError("Password must be at least 8 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      setSetupStep(2);
      return;
    }
    if (setupStep === 2) {
      if (!orgName.trim()) {
        setError("Enter an organization name.");
        return;
      }
      setSetupStep(3);
      return;
    }
    if (setupStep === 3) {
      if (!groupName.trim()) {
        setError("Enter an initial workspace group name.");
        return;
      }
      setSetupStep(4);
    }
  }

  function handleAddWizardRole() {
    const clean = newRoleName.trim();
    if (!clean) return;
    if (availableRoleNames.some((n) => n.toLowerCase() === clean.toLowerCase())) {
      setError(`Role "${clean}" already exists.`);
      return;
    }
    setError("");
    setCustomRoles((prev) => [
      ...prev,
      {
        name: clean,
        color: newRoleColor,
        permissions: ROLE_PERM_PRESETS[newRolePreset],
        position: 55 + prev.length * 5,
      },
    ]);
    setNewRoleName("");
  }

  function handleAddWizardChannel() {
    const clean = newChName.trim();
    if (!clean) return;
    setError("");
    setInitialChannels((prev) => [
      ...prev,
      {
        name: newChKind === "text" ? clean.toLowerCase().replace(/\s+/g, "-") : clean,
        kind: newChKind,
        visibility: newChVis,
        topic: "",
        allowed_role_names: newChVis === "private" ? newChRoles : [],
      },
    ]);
    setNewChName("");
    setNewChRoles([]);
  }

  function handleAddQueuedEmail() {
    const list = inviteEmailDraft
      .split(/[\s,;]+/)
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x.includes("@"));
    if (list.length === 0) {
      setError("Enter one or more valid email addresses.");
      return;
    }
    setError("");
    setQueuedInvites((prev) => {
      const existing = new Set(prev.map((i) => i.email));
      const next = [...prev];
      for (const em of list) {
        if (!existing.has(em)) {
          next.push({ email: em, role_name: inviteRoleDraft, note: inviteNoteDraft.trim() });
        }
      }
      return next;
    });
    setInviteEmailDraft("");
  }

  async function handleCompleteSetup(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const invitesPayload: { email?: string; role_name: string; note?: string; send_email?: boolean; expires_hours: number }[] = [];
      if (createShareLink) {
        invitesPayload.push({
          role_name: shareLinkRole,
          note: `Reusable invite link for ${orgName.trim()}`,
          expires_hours: 168,
        });
      }
      for (const qi of queuedInvites) {
        invitesPayload.push({
          email: qi.email,
          role_name: qi.role_name,
          note: qi.note,
          send_email: true,
          expires_hours: 168,
        });
      }

      const res = await api.register({
        email,
        username,
        display_name: displayName || username,
        password,
        organization: {
          name: orgName.trim(),
          slug: orgSlug.trim() || undefined,
          description: orgDescription.trim(),
          industry: orgIndustry,
          team_size: orgTeamSize,
          accent_color: orgAccent,
          registration_mode: regMode,
        },
        initial_group: {
          name: groupName.trim(),
          visibility: groupVis,
          starter_pack: groupPack,
        },
        custom_roles: customRoles,
        initial_channels: initialChannels,
        invites: invitesPayload,
      });

      const createdList = res.created_invites || [];
      if (createdList.length > 0) {
        setAccessToken(res.access_token);
        setCreatedSession({ token: res.access_token, user: res.user, invites: createdList });
        setMode("setup_done");
      } else {
        setAccessToken(res.access_token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete organization setup");
    } finally {
      setLoading(false);
    }
  }

  function copyLink(id: string, val: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(val)
      .then(() => {
        setCopiedId(id);
        window.setTimeout(() => setCopiedId((cur) => (cur === id ? "" : cur)), 1800);
      })
      .catch(() => {});
  }

  const inputClass =
    "w-full rounded-xl border border-zinc-800/90 bg-zinc-900/60 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:bg-zinc-900 focus:outline-none transition";

  const cardWidth = mode === "setup" || mode === "setup_done" ? "max-w-[680px]" : "max-w-[460px]";
  const passwordStrength =
    password.length >= 12 ? "Strong" : password.length >= 8 ? "Good" : password.length > 0 ? "Too short (min 8)" : "";

  return (
    <div
      style={{
        backgroundImage: `radial-gradient(ellipse at top, ${
          bootstrap?.organization?.accent_color || orgAccent || "#6366f1"
        }1f, transparent 58%)`,
      }}
      className="min-h-[100dvh] flex items-center justify-center bg-[#09090b] text-zinc-100 px-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] ow-safe-x"
    >
      <div className={`w-full ${cardWidth} rounded-2xl border border-zinc-800/85 bg-zinc-950/95 p-6 sm:p-8 shadow-2xl shadow-black/75 transition-all`}>
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center mb-6">
          <OpenWorkLogo size={46} variant={loading ? "fluid" : "static"} className="shadow-lg shadow-white/5 mb-3" />
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {bootstrap?.organization?.name || (mode === "setup" && orgName.trim()) || "OpenWork"}
          </h1>
          <p className="text-[13px] text-zinc-400 mt-1">
            {mode === "setup"
              ? "Guided Organization & Workspace Setup"
              : mode === "join"
                ? bootstrap?.registration_mode === "invite_only"
                  ? "Invite-Only Registration · Verify Your Invite Code"
                  : "Accept Your Workspace Invitation"
                : mode === "forgot"
                  ? "Recover Account via Email Verification Code"
                  : "Docs · Tasks · Channels · Voice · Git"}
          </p>
        </div>

        {/* Mode Switcher */}
        {mode !== "2fa" && mode !== "setup_done" && mode !== "forgot" && (
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-1 mb-6 text-[13px]">
            <button
              type="button"
              onClick={() => {
                setError("");
                setMode("login");
              }}
              className={`rounded-lg py-2 font-medium transition ${
                mode === "login"
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setError("");
                setMode(!bootstrap?.initialized ? "setup" : "join");
              }}
              className={`rounded-lg py-2 font-medium transition ${
                mode === "setup" || mode === "join"
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {!bootstrap?.initialized ? "Create Organization" : "Join via Invite"}
            </button>
          </div>
        )}

        {notice && !error && (
          <div role="status" className="mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
            {notice}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        {/* LOGIN FORM */}
        {mode === "login" && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Email or Username</label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="alex@company.com"
                className={inputClass}
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-medium text-zinc-400">Password</label>
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    setForgotStep(1);
                    if (identifier.includes("@")) setForgotIdent(identifier);
                    setMode("forgot");
                  }}
                  className="text-[11px] text-indigo-300 hover:text-indigo-200 hover:underline transition"
                >
                  Forgot password?
                </button>
              </div>
              <PasswordInput
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className={inputClass}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-semibold text-zinc-950 transition mt-1 cursor-pointer"
            >
              {loading ? "Signing in..." : "Continue"}
            </button>
          </form>
        )}

        {/* 4-STEP FOUNDER ORGANIZATION ONBOARDING WIZARD */}
        {mode === "setup" && (
          <form onSubmit={handleCompleteSetup} className="space-y-5">
            {/* Step Progress Rail */}
            <div className="grid grid-cols-4 gap-2 text-[11px]">
              {[
                [1, "Account"],
                [2, "Organization"],
                [3, "Channels & Roles"],
                [4, "Invite Team"],
              ].map(([num, label]) => {
                const n = Number(num);
                const active = setupStep === n;
                const done = setupStep > n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      if (n < setupStep) setSetupStep(n as 1 | 2 | 3 | 4);
                    }}
                    className={`rounded-xl border px-2.5 py-2 text-left transition ${
                      active
                        ? "border-white/40 bg-zinc-900 text-white font-semibold"
                        : done
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                          : "border-zinc-800/80 bg-zinc-950 text-zinc-500"
                    }`}
                  >
                    <span className="block font-mono text-[10px]">STEP {n}</span>
                    <span className="truncate block">{label}</span>
                  </button>
                );
              })}
            </div>

            {setupStep === 1 && (
              <div className="space-y-3.5">
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>You are setting up the primary <strong>Organization Owner</strong> account.</span>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Founder Work Email</label>
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="founder@aanandham.in" className={inputClass} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Username</label>
                    <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="aman" className={inputClass} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Display Name</label>
                    <input type="text" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Aman" className={inputClass} />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-[11px] font-medium text-zinc-400">Password</label>
                      {passwordStrength && (
                        <span className={`text-[10px] ${password.length >= 8 ? "text-emerald-400" : "text-amber-300"}`}>
                          {passwordStrength}
                        </span>
                      )}
                    </div>
                    <PasswordInput required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8+ characters" className={inputClass} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Confirm Password</label>
                    <PasswordInput required minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Repeat password" className={inputClass} />
                  </div>
                </div>
              </div>
            )}

            {setupStep === 2 && (
              <div className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Organization / Company Name</label>
                    <input type="text" required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Aanandham Studio" className={inputClass} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Workspace Handle Slug</label>
                    <input
                      type="text"
                      value={orgSlug}
                      onChange={(e) => {
                        setOrgSlugTouched(true);
                        setOrgSlug(e.target.value);
                      }}
                      placeholder="aanandham-studio"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Industry / Focus</label>
                    <CustomSelect
                      ariaLabel="Industry or focus"
                      size="md"
                      value={orgIndustry}
                      onChange={setOrgIndustry}
                      options={[
                        { value: "Engineering & Product", label: "Engineering & Product" },
                        { value: "Creative & Media Studio", label: "Creative & Media Studio" },
                        { value: "Startup / SaaS", label: "Startup / SaaS" },
                        { value: "Agency & Consulting", label: "Agency & Consulting" },
                        { value: "Operations & Remote Team", label: "Operations & Remote Team" },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Team Size</label>
                    <CustomSelect
                      ariaLabel="Team size"
                      size="md"
                      value={orgTeamSize}
                      onChange={setOrgTeamSize}
                      options={[
                        { value: "1-10", label: "1 - 10 members" },
                        { value: "11-50", label: "11 - 50 members" },
                        { value: "51-200", label: "51 - 200 members" },
                        { value: "200+", label: "200+ members" },
                      ]}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">Description (optional)</label>
                  <input type="text" value={orgDescription} onChange={(e) => setOrgDescription(e.target.value)} placeholder="Central hub for team chat, voice, docs, sprints & Git" className={inputClass} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5">
                  <div>
                    <p className="text-xs font-medium text-zinc-200">Brand Color &amp; Signup Policy</p>
                    <div className="flex items-center gap-1.5 mt-2">
                      {ROLE_PRESET_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setOrgAccent(c)}
                          style={{ backgroundColor: c }}
                          className={`w-6 h-6 rounded-full border-2 transition ${orgAccent === c ? "border-white scale-110" : "border-transparent opacity-75 hover:opacity-100"}`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setRegMode("invite_only")}
                      className={`rounded-lg border px-3 py-2 font-medium transition ${
                        regMode === "invite_only" ? "border-indigo-400 bg-indigo-500/20 text-indigo-100" : "border-zinc-800 bg-zinc-950 text-zinc-400"
                      }`}
                    >
                      Invite-Only
                    </button>
                    <button
                      type="button"
                      onClick={() => setRegMode("open")}
                      className={`rounded-lg border px-3 py-2 font-medium transition ${
                        regMode === "open" ? "border-emerald-400 bg-emerald-500/20 text-emerald-100" : "border-zinc-800 bg-zinc-950 text-zinc-400"
                      }`}
                    >
                      Open Sign-up
                    </button>
                  </div>
                </div>
              </div>
            )}

            {setupStep === 3 && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">First Work Group (Server)</label>
                    <input type="text" value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="HQ" className={inputClass} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">Visibility</label>
                    <CustomSelect
                      ariaLabel="Group visibility"
                      size="md"
                      value={groupVis}
                      onChange={(val) => setGroupVis(val as "open" | "private")}
                      options={[
                        { value: "open", label: "Open to Org" },
                        { value: "private", label: "Private (Invite Only)" },
                      ]}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">Starter Pack</label>
                    <CustomSelect
                      ariaLabel="Starter pack"
                      size="md"
                      value={groupPack}
                      onChange={(val) => setGroupPack(val as "" | "engineering" | "creative")}
                      options={[
                        { value: "engineering", label: "Engineering Sprints" },
                        { value: "creative", label: "Creative & Media" },
                        { value: "", label: "Clean Blank" },
                      ]}
                    />
                  </div>
                </div>

                {/* Roles Builder */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-indigo-400" />
                      Workspace Roles
                    </span>
                    <span className="text-[11px] text-zinc-400">Built-in + Custom Roles</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["Group Admin", "Developer", "Creative", "Member", "Guest"].map((r) => (
                      <span key={r} className="rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-[11px] text-zinc-300">
                        {r}
                      </span>
                    ))}
                    {customRoles.map((r) => (
                      <span
                        key={r.name}
                        style={{ borderColor: `${r.color}66`, backgroundColor: `${r.color}22`, color: "#fff" }}
                        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px]"
                      >
                        <span>{r.name}</span>
                        <button type="button" onClick={() => setCustomRoles((prev) => prev.filter((x) => x.name !== r.name))} className="hover:text-red-300">
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                    <input
                      type="text"
                      value={newRoleName}
                      onChange={(e) => setNewRoleName(e.target.value)}
                      placeholder="Custom role (e.g. Moderator, QA Lead)"
                      className="sm:col-span-5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
                    />
                    <CustomSelect
                      ariaLabel="Custom role permission preset"
                      size="sm"
                      value={newRolePreset}
                      onChange={(val) => setNewRolePreset(val as keyof typeof ROLE_PERM_PRESETS)}
                      options={[
                        { value: "lead", label: "Lead (Manage Channels & Tasks)" },
                        { value: "builder", label: "Builder (Docs, Tasks, Git, Voice)" },
                        { value: "contributor", label: "Contributor (Chat, Docs, Media)" },
                        { value: "viewer", label: "Viewer (Read Only)" },
                      ]}
                      className="sm:col-span-4"
                    />
                    <div className="sm:col-span-3 flex items-center gap-1.5">
                      <input type="color" value={newRoleColor} onChange={(e) => setNewRoleColor(e.target.value)} className="w-8 h-8 rounded bg-transparent cursor-pointer" />
                      <button type="button" onClick={handleAddWizardRole} className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 py-1.5 text-xs font-medium text-white">
                        <Plus className="w-3.5 h-3.5" /> Add
                      </button>
                    </div>
                  </div>
                </div>

                {/* Channels Builder */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5 text-emerald-400" />
                      Starter Channels &amp; Voice Rooms
                    </span>
                    <span className="text-[11px] text-zinc-400">#general &amp; General Voice included</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {initialChannels.map((ch, idx) => (
                      <span
                        key={`${ch.kind}-${ch.name}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] text-zinc-200"
                      >
                        {ch.kind === "voice" ? <Volume2 className="w-3 h-3 text-emerald-400" /> : <Hash className="w-3 h-3 text-indigo-400" />}
                        <span>{ch.name}</span>
                        {ch.visibility === "private" && <Lock className="w-3 h-3 text-amber-400" />}
                        <button type="button" onClick={() => setInitialChannels((prev) => prev.filter((_, i) => i !== idx))} className="text-zinc-500 hover:text-red-300">
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={newChName}
                      onChange={(e) => setNewChName(e.target.value)}
                      placeholder="New channel (e.g. design-review)"
                      className="sm:col-span-5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
                    />
                    <CustomSelect
                      ariaLabel="New channel kind"
                      size="sm"
                      value={newChKind}
                      onChange={(val) => setNewChKind(val as "text" | "voice")}
                      options={[
                        { value: "text", label: "Text Channel" },
                        { value: "voice", label: "Voice Room" },
                      ]}
                      className="sm:col-span-3"
                    />
                    <CustomSelect
                      ariaLabel="New channel visibility"
                      size="sm"
                      value={newChVis}
                      onChange={(val) => setNewChVis(val as "open" | "private")}
                      options={[
                        { value: "open", label: "Open" },
                        { value: "private", label: "Private" },
                      ]}
                      className="sm:col-span-2"
                    />
                    <button type="button" onClick={handleAddWizardChannel} className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 py-1.5 text-xs font-medium text-white">
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  </div>
                  {newChVis === "private" && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] text-amber-300 mr-1">Restrict to roles:</span>
                      {availableRoleNames.map((rn) => {
                        const sel = newChRoles.includes(rn);
                        return (
                          <button
                            key={rn}
                            type="button"
                            onClick={() => setNewChRoles((prev) => (sel ? prev.filter((x) => x !== rn) : [...prev, rn]))}
                            className={`rounded-full border px-2 py-0.5 text-[11px] ${
                              sel ? "border-amber-400 bg-amber-500/20 text-amber-200" : "border-zinc-800 bg-zinc-950 text-zinc-400"
                            }`}
                          >
                            {rn}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {setupStep === 4 && (
              <div className="space-y-4">
                <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs">
                    <input type="checkbox" checked={createShareLink} onChange={(e) => setCreateShareLink(e.target.checked)} className="accent-indigo-500 w-4 h-4" />
                    <div>
                      <p className="font-semibold text-white">Create a copyable Team Invite Link</p>
                      <p className="text-[11px] text-zinc-400">Share via messaging or email (expires in 7 days)</p>
                    </div>
                  </label>
                  {createShareLink && (
                    <CustomSelect
                      ariaLabel="Role assigned by invite link"
                      size="xs"
                      value={shareLinkRole}
                      onChange={setShareLinkRole}
                      options={availableRoleNames.map((r) => ({
                        value: r,
                        label: `Assign Role: ${r}`,
                      }))}
                      className="min-w-[180px]"
                    />
                  )}
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-3.5 space-y-3">
                  <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-sky-400" />
                    Invite Specific Teammates by Email (optional)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={inviteEmailDraft}
                      onChange={(e) => setInviteEmailDraft(e.target.value)}
                      placeholder="teammate@company.com, other@company.com"
                      className="sm:col-span-6 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100"
                    />
                    <CustomSelect
                      ariaLabel="Invite role"
                      size="sm"
                      value={inviteRoleDraft}
                      onChange={setInviteRoleDraft}
                      options={availableRoleNames.map((r) => ({ value: r, label: r }))}
                      className="sm:col-span-4"
                    />
                    <button
                      type="button"
                      onClick={handleAddQueuedEmail}
                      className="sm:col-span-2 rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 py-2 text-xs font-medium text-white"
                    >
                      Queue
                    </button>
                  </div>
                  <input
                    type="text"
                    value={inviteNoteDraft}
                    onChange={(e) => setInviteNoteDraft(e.target.value)}
                    placeholder="Optional personal note for invites..."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
                  />
                  {queuedInvites.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {queuedInvites.map((qi) => (
                        <div key={qi.email} className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs">
                          <span className="text-zinc-200">
                            {qi.email} <span className="text-indigo-300">→ {qi.role_name}</span>
                          </span>
                          <button type="button" onClick={() => setQueuedInvites((prev) => prev.filter((x) => x.email !== qi.email))} className="text-zinc-500 hover:text-red-300">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Wizard Navigation Buttons */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
              {setupStep > 1 ? (
                <button
                  type="button"
                  onClick={() => setSetupStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-xs font-medium text-zinc-200 transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>
              ) : (
                <span className="text-[11px] text-zinc-500">Step 1 of 4</span>
              )}

              {setupStep < 4 ? (
                <button
                  type="button"
                  onClick={advanceSetupStep}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-5 py-2.5 text-xs font-semibold text-zinc-950 transition"
                >
                  <span>Continue</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 px-5 py-2.5 text-xs font-semibold text-zinc-950 transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{loading ? "Launching Organization..." : "Launch Organization & Workspace"}</span>
                </button>
              )}
            </div>
          </form>
        )}

        {/* POST-SETUP INVITE SHARE SUMMARY */}
        {mode === "setup_done" && createdSession && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-1">
              <p className="text-sm font-bold text-emerald-200 flex items-center gap-2">
                <Building2 className="w-4 h-4" /> {orgName || "Your Organization"} is Live!
              </p>
              <p className="text-xs text-emerald-100/80">
                Copy any invite link below or send it directly via email, then launch into your workspace.
              </p>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto ow-scroll-gutter">
              {createdSession.invites.map((inv) => (
                <div key={inv.id} className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-indigo-300">{inv.code}</span>
                      {inv.email && <span className="text-zinc-200">{inv.email}</span>}
                      {inv.role_name && <RoleBadge compact roleName={inv.role_name} roleColor={inv.role_color} />}
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      {inv.email_status === "sent" ? "Email Sent" : inv.email ? "Ready for Email" : "Share Link"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-zinc-400 truncate">{inv.invite_url}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => copyLink(inv.id, inv.invite_url)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 hover:bg-zinc-800 px-2.5 py-1 text-[11px] text-white"
                      >
                        {copiedId === inv.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === inv.id ? "Copied" : "Copy"}</span>
                      </button>
                      {inv.email && (
                        <a
                          href={`mailto:${encodeURIComponent(inv.email)}?subject=${encodeURIComponent(`Join ${orgName} on OpenWork`)}&body=${encodeURIComponent(`Accept your invite here: ${inv.invite_url}\nCode: ${inv.code}`)}`}
                          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 text-[11px] text-white"
                        >
                          <Mail className="w-3 h-3" /> Email
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                setAccessToken(createdSession.token);
                onAuthenticated(createdSession.user);
              }}
              className="w-full rounded-xl bg-white hover:bg-zinc-200 py-2.5 text-sm font-semibold text-zinc-950 transition cursor-pointer"
            >
              Enter {orgName || "OpenWork"} Workspace →
            </button>
          </div>
        )}

        {/* JOIN VIA INVITE (INVITE-ONLY FIRST STEP WHEN MANUAL) */}
        {mode === "join" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[11px] font-semibold text-zinc-200">
                  Invite Code Required
                </label>
                {bootstrap?.registration_mode === "invite_only" && (
                  <span className="rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                    Invite-Only
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={inviteCodeInput}
                  onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                  placeholder="OW-XXXX-XXXX"
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 uppercase"
                />
                <button
                  type="button"
                  disabled={checkingInvite || !inviteCodeInput.trim()}
                  onClick={() => void loadInvitePreview(inviteCodeInput)}
                  className="rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-45 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
                >
                  {checkingInvite ? "Checking..." : "Verify"}
                </button>
              </div>
              {!invitePreview?.valid && (
                <p className="text-[11px] text-zinc-400 flex items-center gap-1.5 pt-0.5 leading-relaxed">
                  <Link2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>
                    {bootstrap?.registration_mode === "invite_only"
                      ? `${bootstrap.organization?.name || "This organization"} requires an invite code or invite link from an administrator before creating an account.`
                      : "Enter your OW-XXXX-XXXX invite code to join with your assigned server & role."}
                  </span>
                </p>
              )}
            </div>

            {invitePreview?.valid && (
              <div className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 p-3.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-300" />
                    Joining {invitePreview.organization_name}
                  </span>
                  {invitePreview.role_name && (
                    <RoleBadge compact roleName={invitePreview.role_name} roleColor={invitePreview.role_color} />
                  )}
                </div>
                <p className="text-[11px] text-zinc-300">
                  Server: <strong>{invitePreview.work_group_name || "Workspace"}</strong> · Invited by {invitePreview.invited_by}
                </p>
              </div>
            )}

            {(invitePreview?.valid || bootstrap?.registration_mode === "open") && (
              <form onSubmit={handleJoinRegister} className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-medium text-zinc-400">Work Email</label>
                    {checkingEmail ? (
                      <span className="text-[10px] text-zinc-400">Checking MX...</span>
                    ) : emailCheck && emailCheck.checkedFor === (invitePreview?.locked_email || email).trim().toLowerCase() ? (
                      <span className={`text-[10px] font-medium ${emailCheck.valid_syntax && emailCheck.mx_valid ? "text-emerald-400" : "text-amber-300"}`}>
                        {emailCheck.valid_syntax && emailCheck.mx_valid ? "✓ Verified domain" : emailCheck.reason}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      type="email"
                      required
                      readOnly={Boolean(invitePreview?.locked_email)}
                      value={invitePreview?.locked_email || email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setEmailCheck(null);
                      }}
                      onBlur={(e) => void runEmailCheck(e.target.value)}
                      placeholder="you@company.com"
                      className={`${inputClass} ${invitePreview?.locked_email ? "opacity-75 cursor-not-allowed" : ""}`}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">Username</label>
                    <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="alex" className={inputClass} />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-400 mb-1">Display Name</label>
                    <input type="text" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Alex Rivera" className={inputClass} />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">Password</label>
                  <PasswordInput required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Minimum 8 characters" className={inputClass} />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">Confirm Password</label>
                  <PasswordInput required minLength={8} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Repeat password" className={inputClass} />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-semibold text-zinc-950 transition cursor-pointer"
                >
                  {loading ? "Joining workspace..." : invitePreview?.valid ? "Accept Invite & Create Account" : "Create Account"}
                </button>
              </form>
            )}
          </div>
        )}

        {/* FORGOT PASSWORD FLOW */}
        {mode === "forgot" && (
          <div className="space-y-4">
            {forgotStep === 1 ? (
              <form onSubmit={handleForgotRequest} className="space-y-4">
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                    Account Email or Username
                  </label>
                  <input
                    type="text"
                    required
                    value={forgotIdent}
                    onChange={(e) => setForgotIdent(e.target.value)}
                    placeholder="amant.shekar@gmail.com"
                    className={inputClass}
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-semibold text-zinc-950 transition cursor-pointer"
                >
                  {loading ? "Sending reset email..." : "Send 6-Digit Reset Code"}
                </button>
                <div className="flex items-center justify-between text-xs pt-1">
                  <button type="button" onClick={() => setForgotStep(2)} className="text-indigo-300 hover:underline">
                    Already have a 6-digit code?
                  </button>
                  <button type="button" onClick={() => { setError(""); setMode("login"); }} className="text-zinc-400 hover:text-zinc-200">
                    Back to Sign In
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleForgotConfirm} className="space-y-3.5">
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2.5 text-xs text-indigo-100">
                  Enter the 6-digit code sent to your inbox along with your new password.
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">Account Email</label>
                  <input type="email" required value={forgotEmail} onChange={(e) => setForgotEmail(e.target.value)} placeholder="you@company.com" className={inputClass} />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">6-Digit Reset Code</label>
                  <input type="text" required value={forgotCode} onChange={(e) => setForgotCode(e.target.value)} placeholder="123456" className={`${inputClass} font-mono tracking-widest text-center`} />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">New Password</label>
                  <PasswordInput required minLength={8} value={forgotNewPassword} onChange={(e) => setForgotNewPassword(e.target.value)} placeholder="Minimum 8 characters" className={inputClass} />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-zinc-400 mb-1">Confirm New Password</label>
                  <PasswordInput required minLength={8} value={forgotConfirm} onChange={(e) => setForgotConfirm(e.target.value)} placeholder="Repeat password" className={inputClass} />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-semibold text-zinc-950 transition cursor-pointer"
                >
                  {loading ? "Resetting..." : "Update Password & Sign In"}
                </button>
                <button type="button" onClick={() => { setError(""); setMode("login"); }} className="w-full text-xs text-zinc-400 hover:text-zinc-200">
                  Back to Sign In
                </button>
              </form>
            )}
          </div>
        )}

        {/* 2FA STEP */}
        {mode === "2fa" && (
          <form onSubmit={handleVerify2FA} className="space-y-4">
            <div className="flex items-center gap-2 text-xs text-zinc-400 justify-center">
              <KeyRound className="w-4 h-4 text-zinc-300" />
              <span>Enter 6-digit authenticator or recovery code</span>
            </div>
            <input
              type="text"
              required
              autoFocus
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="000000"
              className="w-full rounded-xl border border-zinc-800/90 bg-zinc-900/50 px-3.5 py-2.5 text-center tracking-widest text-lg font-mono text-white focus:border-zinc-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-medium text-zinc-950 transition cursor-pointer"
            >
              {loading ? "Verifying..." : "Verify & Sign In"}
            </button>
            <button
              type="button"
              onClick={() => setMode("login")}
              className="w-full text-xs text-zinc-500 hover:text-zinc-300 transition"
            >
              Back to sign in
            </button>
          </form>
        )}

        <div className="mt-6 pt-4 border-t border-zinc-800/75 flex items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-400">Use as a standalone mobile or desktop app</span>
          <AppInstallTrigger onOpenGuide={() => setShowInstallModal(true)} variant="compact" />
        </div>
      </div>
      <AppInstallModal open={showInstallModal} onClose={() => setShowInstallModal(false)} />
    </div>
  );
}
