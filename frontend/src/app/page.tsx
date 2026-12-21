"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  api,
  checkApiHealth,
  setAccessToken,
  subscribeSessionExpired,
  tryRefreshSession,
} from "@/lib/api";
import type { UserSummary } from "@/lib/types";
import { AuthView } from "@/components/AuthView";
import { OpenWorkStatusScreen } from "@/components/OpenWorkStatusScreen";
import { WorkspaceShell } from "@/components/WorkspaceShell";
import { isChunkLoadError, purgeCachesAndReload, recoverFromChunkError } from "@/lib/chunkRecovery";
import { clearAllFastCache } from "@/lib/fastCache";

export default function HomePage() {
  const [loading, setLoading] = useState(true);
  const [backendOffline, setBackendOffline] = useState(false);
  const [chunkUpdating, setChunkUpdating] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [authNotice, setAuthNotice] = useState("");
  const [user, setUser] = useState<UserSummary | null>(null);
  const [twoFA, setTwoFA] = useState(false);
  const [inviteParam, setInviteParam] = useState("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const code = new URLSearchParams(window.location.search).get("invite") || "";
      if (code.trim()) setInviteParam(code.trim().toUpperCase());
    }
  }, []);

  const bootSession = useCallback(async () => {
    setLoading(true);
    setBackendOffline(false);
    const ok = await tryRefreshSession();
    if (ok) {
      try {
        const me = await api.me();
        setUser(me.user);
        setTwoFA(me.two_fa);
        setSessionExpired(false);
      } catch {
        setAccessToken("");
      }
    } else {
      const healthy = await checkApiHealth();
      if (!healthy) {
        setBackendOffline(true);
      }
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    bootSession();
  }, [bootSession]);

  useEffect(() => {
    if (!backendOffline) return;
    const onOnline = () => {
      bootSession();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [backendOffline, bootSession]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleChunkFailure = (errVal: unknown) => {
      if (!isChunkLoadError(errVal)) return;
      setChunkUpdating(true);
      recoverFromChunkError();
    };
    const onError = (e: ErrorEvent) => handleChunkFailure(e.error || e.message);
    const onRejection = (e: PromiseRejectionEvent) => handleChunkFailure(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  useEffect(() => {
    return subscribeSessionExpired(() => {
      clearAllFastCache();
      setUser(null);
      setSessionExpired(true);
    });
  }, []);

  useEffect(() => {
    if (!sessionExpired) return;
    const timer = window.setTimeout(() => {
      setSessionExpired(false);
      setAuthNotice("Your session expired for security. Please sign in again.");
    }, 2200);
    return () => window.clearTimeout(timer);
  }, [sessionExpired]);

  async function handleLogout() {
    clearAllFastCache();
    try {
      await api.logout();
    } finally {
      setAccessToken("");
      setSessionExpired(false);
      setAuthNotice("");
      setUser(null);
    }
  }

  if (chunkUpdating) {
    return (
      <OpenWorkStatusScreen
        mode="redirecting"
        title="Refreshing OpenWork Assets"
        description="Syncing latest workspace modules after an app update..."
        actionLabel="Reload Now"
        onAction={() => void purgeCachesAndReload()}
      />
    );
  }

  if (loading) {
    return (
      <OpenWorkStatusScreen
        mode="loading"
        title="Initializing OpenWork"
        description="Restoring your encrypted session and preparing docs, tasks, channels, and voice..."
      />
    );
  }

  if (sessionExpired) {
    return (
      <OpenWorkStatusScreen
        mode="session_expired"
        title="Session Expired"
        description="Your authentication token expired or was revoked. Redirecting cleanly back to sign in..."
        actionLabel="Sign In Now"
        onAction={() => {
          setSessionExpired(false);
          setAuthNotice("Your session expired for security. Please sign in again.");
        }}
      />
    );
  }

  if (backendOffline && !user) {
    return (
      <OpenWorkStatusScreen
        mode="offline"
        title="Unable to Reach OpenWork"
        description="The OpenWork workspace server did not respond. Retry reconnecting or continue to the sign-in view."
        actionLabel="Retry Connection"
        onAction={() => bootSession()}
        secondaryLabel="Open Sign In"
        onSecondaryAction={() => setBackendOffline(false)}
      />
    );
  }

  if (!user) {
    return (
      <AuthView
        notice={authNotice}
        initialInviteCode={inviteParam}
        onAuthenticated={async (loggedInUser) => {
          setAuthNotice("");
          setSessionExpired(false);
          setUser(loggedInUser);
          try {
            const me = await api.me();
            setTwoFA(me.two_fa);
          } catch {
            // ignore
          }
        }}
      />
    );
  }

  return <WorkspaceShell user={user} initialTwoFA={twoFA} onLogout={handleLogout} />;
}
