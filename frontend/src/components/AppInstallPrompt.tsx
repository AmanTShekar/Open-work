"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  Download,
  Laptop,
  Monitor,
  Share,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { type InstallPlatform, useAppInstall } from "@/hooks/useAppInstall";

function platformLabel(platform: InstallPlatform): string {
  switch (platform) {
    case "ios":
      return "iPhone (iOS)";
    case "ipados":
      return "iPadOS";
    case "android":
      return "Android";
    case "macos":
      return "macOS";
    case "windows":
      return "Windows";
    case "linux":
      return "Linux";
    default:
      return "This Device";
  }
}

export function AppInstallPanel({
  onClose,
  compact = false,
}: {
  onClose?: () => void;
  compact?: boolean;
}) {
  const {
    canOneClickInstall,
    isStandalone,
    platform,
    isSafari,
    promptInstall,
  } = useAppInstall();
  const [installing, setInstalling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleInstallClick = async () => {
    setInstalling(true);
    setStatusMessage(null);
    const outcome = await promptInstall();
    setInstalling(false);
    if (outcome === "accepted") {
      setStatusMessage("OpenWork is installing onto your device home screen / app launcher.");
    } else if (outcome === "dismissed") {
      setStatusMessage("Install cancelled — you can install OpenWork anytime from here or your browser menu.");
    } else {
      setStatusMessage("Use the steps below to add OpenWork as a standalone app on this browser.");
    }
  };

  return (
    <div className={compact ? "space-y-4" : "space-y-5"}>
      <div className="flex items-start justify-between gap-3 rounded-xl border border-zinc-800/90 bg-zinc-900/60 p-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-white p-1.5 shrink-0 flex items-center justify-center shadow-sm">
            <Image
              src="/icon-192.png"
              alt="OpenWork"
              width={40}
              height={40}
              unoptimized
              className="w-full h-full object-contain rounded-lg"
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-zinc-100">OpenWork Native App</h3>
              <span className="inline-flex items-center rounded-md border border-zinc-700/80 bg-zinc-950 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
                {platformLabel(platform)}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
              Run OpenWork fullscreen without browser tabs, with an app icon on your phone home screen or desktop taskbar/dock.
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install dialog"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {isStandalone ? (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <div>
            <p className="font-medium text-emerald-100">Already running in Native App Mode</p>
            <p className="text-emerald-300/80 mt-0.5">
              This device is currently running OpenWork as a standalone installed application.
            </p>
          </div>
        </div>
      ) : canOneClickInstall ? (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
              One-Click App Install Ready
            </p>
            <p className="text-xs text-zinc-300">
              Install OpenWork directly onto {platformLabel(platform)} with instant app launch and offline shell caching.
            </p>
          </div>
          <button
            type="button"
            disabled={installing}
            onClick={handleInstallClick}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-white px-4 py-2.5 text-xs font-semibold text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 transition-colors shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {installing ? "Installing..." : "Install App Now"}
          </button>
        </div>
      ) : null}

      {statusMessage && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300">
          {statusMessage}
        </p>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Mobile App Install Card */}
        <div
          className={`rounded-xl border p-4 space-y-2.5 ${
            platform === "ios" || platform === "ipados" || platform === "android"
              ? "border-zinc-700 bg-zinc-900/80"
              : "border-zinc-800/80 bg-zinc-900/40"
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
            <Smartphone className="w-4 h-4 text-zinc-300" />
            <span>Mobile App (Android &amp; iOS)</span>
          </div>

          {platform === "ios" || platform === "ipados" ? (
            <ol className="space-y-2 text-xs text-zinc-300">
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  Open this page in <strong className="text-zinc-100">Safari</strong> and tap the{" "}
                  <span className="inline-flex items-center gap-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[11px] font-medium text-zinc-100">
                    <Share className="w-3 h-3" /> Share
                  </span>{" "}
                  button in the toolbar.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  Scroll down and tap <strong className="text-zinc-100">Add to Home Screen</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  3
                </span>
                <span>
                  Tap <strong className="text-zinc-100">Add</strong> — OpenWork launches fullscreen like a native iOS app.
                </span>
              </li>
            </ol>
          ) : (
            <ol className="space-y-2 text-xs text-zinc-400">
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  1
                </span>
                <span>
                  <strong className="text-zinc-200">Android (Chrome/Edge):</strong> Tap <strong className="text-zinc-200">Install App Now</strong> above or open menu <span className="text-zinc-200">&#8942;</span> &rarr; <strong className="text-zinc-200">Install app</strong>.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  2
                </span>
                <span>
                  <strong className="text-zinc-200">iPhone / iPad (Safari):</strong> Tap <strong className="text-zinc-200">Share</strong> &rarr; <strong className="text-zinc-200">Add to Home Screen</strong>.
                </span>
              </li>
            </ol>
          )}
        </div>

        {/* Desktop App Install Card */}
        <div
          className={`rounded-xl border p-4 space-y-2.5 ${
            platform === "windows" || platform === "macos" || platform === "linux"
              ? "border-zinc-700 bg-zinc-900/80"
              : "border-zinc-800/80 bg-zinc-900/40"
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
            <Monitor className="w-4 h-4 text-zinc-300" />
            <span>Desktop App (Windows, Mac, Linux)</span>
          </div>

          <ol className="space-y-2 text-xs text-zinc-400">
            <li className="flex items-start gap-2">
              <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <span>
                {isSafari && platform === "macos" ? (
                  <>
                    In <strong className="text-zinc-200">Safari (macOS)</strong>, click{" "}
                    <strong className="text-zinc-200">File &rarr; Add to Dock</strong> to pin OpenWork as a dedicated Mac app.
                  </>
                ) : (
                  <>
                    In <strong className="text-zinc-200">Chrome or Edge</strong>, click <strong className="text-zinc-200">Install App Now</strong> above or click the <strong className="text-zinc-200">Install icon</strong> in the address bar.
                  </>
                )}
              </span>
            </li>
            <li className="flex items-start gap-2">
              <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <span className="flex items-start gap-1.5">
                <Laptop className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-zinc-200">Dedicated Desktop Build:</strong> The repository includes a standalone Electron wrapper in <code className="text-zinc-200 bg-zinc-800 px-1 py-0.5 rounded">desktop/</code> with system tray support for <code className="text-zinc-300">.exe</code>, <code className="text-zinc-300">.dmg</code>, and <code className="text-zinc-300">.AppImage</code>.
                </span>
              </span>
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}

export function AppInstallModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[220] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Install OpenWork App"
        className="w-full sm:max-w-xl max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-zinc-950 p-4 sm:p-5 shadow-2xl ow-safe-bottom"
      >
        <AppInstallPanel onClose={onClose} />
      </div>
    </div>,
    document.body
  );
}

export function AppInstallTrigger({
  onOpenGuide,
  variant = "compact",
  className = "",
}: {
  onOpenGuide: () => void;
  variant?: "compact" | "row" | "icon";
  className?: string;
}) {
  const { canOneClickInstall, isStandalone, promptInstall } = useAppInstall();

  const handleClick = async () => {
    if (canOneClickInstall) {
      const result = await promptInstall();
      if (result === "accepted") return;
    }
    onOpenGuide();
  };

  if (variant === "row") {
    return (
      <button
        type="button"
        onClick={handleClick}
        className={`w-full flex items-center justify-between gap-2.5 rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer ${
          isStandalone
            ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15"
            : canOneClickInstall
              ? "border-indigo-500/35 bg-indigo-500/15 text-indigo-100 hover:bg-indigo-500/25"
              : "border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800/80 hover:text-zinc-100"
        } ${className}`}
        title={isStandalone ? "OpenWork App Info" : "Install OpenWork on Phone or Desktop"}
      >
        <span className="flex items-center gap-2 min-w-0">
          {isStandalone ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          ) : (
            <Download className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate font-medium">
            {isStandalone ? "Native App Active" : canOneClickInstall ? "Install App" : "Get Mobile / Desktop App"}
          </span>
        </span>
        {!isStandalone && (
          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-950/70 text-zinc-300 shrink-0">
            {canOneClickInstall ? "1-Click" : "Guide"}
          </span>
        )}
      </button>
    );
  }

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={handleClick}
        aria-label={isStandalone ? "OpenWork app status" : "Install OpenWork app"}
        title={isStandalone ? "Running in App Mode" : "Install OpenWork App"}
        className={`relative p-2 rounded-lg border transition-colors cursor-pointer ${
          isStandalone
            ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
            : "border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:text-white hover:bg-zinc-800"
        } ${className}`}
      >
        {isStandalone ? <CheckCircle2 className="w-4 h-4" /> : <Download className="w-4 h-4" />}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
        isStandalone
          ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/15"
          : canOneClickInstall
            ? "border-indigo-500/35 bg-indigo-500/15 text-indigo-100 hover:bg-indigo-500/25"
            : "border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800"
      } ${className}`}
    >
      {isStandalone ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Download className="w-3.5 h-3.5" />}
      <span>{isStandalone ? "App Mode" : "Install App"}</span>
    </button>
  );
}
