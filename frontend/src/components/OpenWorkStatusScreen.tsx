"use client";

import React, { useEffect, useState } from "react";
import { ArrowRight, RefreshCw, X } from "lucide-react";
import { OpenWorkLogo } from "./OpenWorkLogo";

export type OpenWorkStatusMode =
  | "loading"
  | "redirecting"
  | "error"
  | "offline"
  | "not_found"
  | "session_expired";

interface OpenWorkStatusScreenProps {
  mode: OpenWorkStatusMode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  redirectHref?: string;
  redirectSeconds?: number;
  fullScreen?: boolean;
}

/**
 * Unified fluid OpenWork loading, redirect, offline, 404, and error recovery view
 * powered by the animated OpenWork geometric monogram.
 */
export function OpenWorkStatusScreen({
  mode,
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondaryAction,
  redirectHref,
  redirectSeconds,
  fullScreen = true,
}: OpenWorkStatusScreenProps) {
  const [countdown, setCountdown] = useState<number | null>(
    typeof redirectSeconds === "number" && redirectSeconds > 0 ? redirectSeconds : null
  );
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    setCountdown(typeof redirectSeconds === "number" && redirectSeconds > 0 ? redirectSeconds : null);
    setPaused(false);
  }, [redirectSeconds, redirectHref, mode]);

  useEffect(() => {
    if (countdown === null || paused || (!redirectHref && !onAction)) return;
    if (countdown <= 0) {
      if (redirectHref && typeof window !== "undefined") {
        window.location.assign(redirectHref);
      } else {
        onAction?.();
      }
      return;
    }
    const timer = setTimeout(() => {
      setCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown, paused, redirectHref, onAction]);

  const logoVariant =
    mode === "error" || mode === "not_found"
      ? "error"
      : mode === "offline" || mode === "session_expired"
        ? "warning"
        : mode === "redirecting"
          ? "redirect"
          : "fluid";

  const showShimmerBar = mode === "loading" || mode === "redirecting" || (countdown !== null && !paused);

  const badgeText =
    mode === "not_found"
      ? "404 · Route Not Found"
      : mode === "session_expired"
        ? "Session Expired"
        : mode === "offline"
          ? "Connection Lost"
          : mode === "error"
            ? "Recovery Mode"
            : mode === "redirecting"
              ? "Redirecting"
              : "OpenWork";

  const badgeColorClass =
    mode === "error" || mode === "not_found"
      ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
      : mode === "offline" || mode === "session_expired"
        ? "border-zinc-700 bg-zinc-900 text-zinc-200"
        : mode === "redirecting"
          ? "border-sky-500/35 bg-sky-500/10 text-sky-200"
          : "border-zinc-800 bg-zinc-900 text-zinc-300";

  return (
    <div
      role={mode === "error" || mode === "offline" ? "alert" : "status"}
      className={`${
        fullScreen ? "min-h-[100dvh] pt-[calc(2.5rem+env(safe-area-inset-top,0px))] pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] ow-safe-x" : "h-full min-h-[320px] py-8"
      } w-full flex flex-col items-center justify-center bg-[#09090b] text-zinc-100 px-6 relative overflow-hidden`}
      style={{
        backgroundImage:
          "radial-gradient(ellipse at center, rgba(255,255,255,0.045) 0%, transparent 62%)",
      }}
    >
      <div className="w-full max-w-md flex flex-col items-center text-center space-y-6">
        {/* Fluid Morphing Monogram Stage */}
        <div className="flex flex-col items-center gap-3">
          <OpenWorkLogo size={64} variant={logoVariant} className="shadow-2xl shadow-white/10" />
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium tracking-wide uppercase ${badgeColorClass}`}
          >
            {badgeText}
          </span>
        </div>

        {/* Title & Explanation */}
        <div className="space-y-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">{title}</h1>
          {description && (
            <p className="text-sm text-zinc-400 leading-relaxed max-w-sm mx-auto">{description}</p>
          )}
        </div>

        {/* Fluid Shimmer / Auto-Redirect Progress Track */}
        {showShimmerBar && (
          <div className="w-full max-w-[260px] space-y-2">
            <div className="h-1.5 w-full rounded-full bg-zinc-900 border border-zinc-800/80 overflow-hidden relative">
              <div
                className={`h-full w-3/5 rounded-full ow-progress-glide ${
                  mode === "error" || mode === "not_found"
                    ? "bg-gradient-to-r from-rose-500/60 via-white to-rose-500/60"
                    : mode === "redirecting"
                      ? "bg-gradient-to-r from-sky-400/60 via-white to-sky-400/60"
                      : "bg-gradient-to-r from-zinc-700 via-white to-zinc-400"
                }`}
              />
            </div>
            {countdown !== null && !paused && (
              <p className="text-xs text-zinc-400 font-mono">
                Redirecting in {countdown}s...
              </p>
            )}
          </div>
        )}

        {/* Action Controls */}
        {(actionLabel || secondaryLabel || (countdown !== null && !paused)) && (
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {actionLabel && (onAction || redirectHref) && (
              <button
                type="button"
                onClick={() => {
                  if (onAction) onAction();
                  else if (redirectHref && typeof window !== "undefined") {
                    window.location.assign(redirectHref);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-white hover:bg-zinc-200 px-5 py-2.5 text-[13px] font-semibold text-zinc-950 transition shadow-lg shadow-white/5"
              >
                {mode === "error" || mode === "offline" ? (
                  <RefreshCw className="w-4 h-4" />
                ) : (
                  <ArrowRight className="w-4 h-4" />
                )}
                <span>{actionLabel}</span>
              </button>
            )}

            {secondaryLabel && onSecondaryAction && (
              <button
                type="button"
                onClick={onSecondaryAction}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-4 py-2.5 text-[13px] font-medium text-zinc-200 transition"
              >
                {secondaryLabel}
              </button>
            )}

            {countdown !== null && !paused && (
              <button
                type="button"
                onClick={() => setPaused(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800/80 bg-zinc-950 hover:bg-zinc-900 px-3.5 py-2.5 text-xs text-zinc-400 hover:text-zinc-200 transition"
              >
                <X className="w-3.5 h-3.5" /> Stay Here
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Compact inline fluid OpenWork logo loader for modals, drawers, and file viewers. */
export function OpenWorkInlineLoader({
  label = "Loading...",
  sublabel,
  size = 32,
  className = "",
}: {
  label?: string;
  sublabel?: string;
  size?: number;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={`flex flex-col items-center justify-center gap-2.5 py-8 text-center ${className}`}
    >
      <OpenWorkLogo size={size} variant="fluid" />
      <div className="space-y-0.5">
        <p className="text-[13px] font-medium text-zinc-200">{label}</p>
        {sublabel && <p className="text-xs text-zinc-400">{sublabel}</p>}
      </div>
    </div>
  );
}
