"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, Shield, Users } from "lucide-react";
import { api, tryRefreshSession } from "@/lib/api";
import type { InvitePreviewResponse, UserSummary } from "@/lib/types";
import { AuthView } from "@/components/AuthView";
import { OpenWorkLogo } from "@/components/OpenWorkLogo";
import { OpenWorkStatusScreen } from "@/components/OpenWorkStatusScreen";
import { RoleBadge } from "@/components/IdentityBadges";

export default function InviteLandingPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const code = (params?.code || "").toString().toUpperCase();

  const [checking, setChecking] = useState(true);
  const [signedInUser, setSignedInUser] = useState<UserSummary | null>(null);
  const [preview, setPreview] = useState<InvitePreviewResponse | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const ok = await tryRefreshSession();
        if (ok) {
          const [me, prev] = await Promise.all([
            api.me().catch(() => null),
            code ? api.previewInvite(code).catch(() => null) : Promise.resolve(null),
          ]);
          if (active) {
            if (me?.user) setSignedInUser(me.user);
            if (prev) setPreview(prev);
          }
        }
      } finally {
        if (active) setChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [code]);

  async function handleAcceptAsExistingUser() {
    if (!code) return;
    setError("");
    setAccepting(true);
    try {
      await api.acceptInvite(code);
      setAccepted(true);
      window.setTimeout(() => {
        router.push("/");
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept invite");
    } finally {
      setAccepting(false);
    }
  }

  if (checking) {
    return (
      <OpenWorkStatusScreen
        mode="loading"
        title="Checking Workspace Invitation"
        description="Validating invite code and organization access..."
      />
    );
  }

  if (!signedInUser) {
    return (
      <AuthView
        initialInviteCode={code}
        onAuthenticated={() => {
          router.push("/");
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#09090b] text-zinc-100 p-4">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-7 space-y-5 shadow-2xl">
        <div className="flex items-center gap-3">
          <OpenWorkLogo size={40} />
          <div>
            <h1 className="text-lg font-bold text-white">
              {preview?.organization_name || "OpenWork"} Invitation
            </h1>
            <p className="text-xs text-zinc-400">Signed in as @{signedInUser.username}</p>
          </div>
        </div>

        {preview ? (
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-indigo-400" />
                Server: {preview.work_group_name || "Workspace"}
              </span>
              {preview.role_name && (
                <RoleBadge compact roleName={preview.role_name} roleColor={preview.role_color} />
              )}
            </div>
            <p className="text-zinc-400">Invited by {preview.invited_by}</p>
            {!preview.valid && preview.reason && (
              <p className="text-red-300 font-medium pt-1">{preview.reason}</p>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            Could not verify invite code <span className="font-mono">{code}</span>.
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        {accepted ? (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Joined successfully! Redirecting to OpenWork...</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              disabled={accepting || !preview?.valid}
              onClick={handleAcceptAsExistingUser}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-45 py-2.5 text-sm font-semibold text-zinc-950 transition cursor-pointer"
            >
              <Shield className="w-4 h-4" />
              <span>{accepting ? "Joining..." : "Accept Invite & Join"}</span>
            </button>
            <button
              type="button"
              onClick={() => router.push("/")}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 py-2 text-xs text-zinc-300 transition"
            >
              <span>Go to Workspace</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
