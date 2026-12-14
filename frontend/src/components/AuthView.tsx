"use client";

import React, { useState } from "react";
import { KeyRound } from "lucide-react";
import { api, setAccessToken } from "@/lib/api";
import type { UserSummary } from "@/lib/types";
import { OpenWorkLogo } from "./OpenWorkLogo";

interface AuthViewProps {
  onAuthenticated: (user: UserSummary) => void;
  notice?: string;
}

export function AuthView({ onAuthenticated, notice }: AuthViewProps) {
  const [mode, setMode] = useState<"login" | "register" | "2fa">("login");
  const [identifier, setIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [pending2FAToken, setPending2FAToken] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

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

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await api.register({ email, username, display_name: displayName, password });
      setAccessToken(res.access_token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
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

  const inputClass =
    "w-full rounded-xl border border-zinc-800/90 bg-zinc-900/60 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-400 focus:bg-zinc-900 focus:outline-none transition";

  return (
    <div
      style={{
        backgroundImage:
          "radial-gradient(ellipse at top, rgba(255,255,255,0.055), transparent 58%)",
      }}
      className="min-h-screen flex items-center justify-center bg-[#09090b] text-zinc-100 p-4"
    >
      <div className="w-full max-w-[420px] rounded-2xl border border-zinc-800/85 bg-zinc-950/95 p-8 shadow-2xl shadow-black/75">
        {/* Minimalist Brand Header */}
        <div className="flex flex-col items-center text-center mb-7">
          <OpenWorkLogo
            size={46}
            variant={loading ? "fluid" : "static"}
            className="shadow-lg shadow-white/5 mb-3.5"
          />
          <h1 className="text-2xl font-bold tracking-tight text-white">OpenWork</h1>
          <p className="text-[13px] text-zinc-400 mt-1">Docs · Tasks · Voice · Chat · Git</p>
        </div>

        {/* Clean Monochrome Mode Toggle */}
        {mode !== "2fa" && (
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
                setMode("register");
              }}
              className={`rounded-lg py-2 font-medium transition ${
                mode === "register"
                  ? "bg-white text-zinc-950 font-semibold shadow-sm"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        {notice && !error && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
          >
            {notice}
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300">
            {error}
          </div>
        )}

        {mode === "login" && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                Email or Username
              </label>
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
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                Password
              </label>
              <input
                type="password"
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
              className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-medium text-zinc-950 transition mt-1 cursor-pointer"
            >
              {loading ? "Signing in..." : "Continue"}
            </button>
          </form>
        )}

        {mode === "register" && (
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                Work Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex@company.com"
                className={inputClass}
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                  Username
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="alex"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                  Display Name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Alex Rivera"
                  className={inputClass}
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className={inputClass}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 py-2.5 text-sm font-medium text-zinc-950 transition mt-1 cursor-pointer"
            >
              {loading ? "Creating account..." : "Create Account"}
            </button>
          </form>
        )}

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
      </div>
    </div>
  );
}
