"use client";

import React, { useEffect, useState } from "react";
import Image from "next/image";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  Download,
  Monitor,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from "lucide-react";
import { type InstallPlatform, useAppInstall } from "@/hooks/useAppInstall";

function platformLabel(platform: InstallPlatform): string {
  switch (platform) {
    case "ios":
      return "iPhone";
    case "ipados":
      return "iPad";
    case "android":
      return "Android";
    case "macos":
      return "macOS";
    case "windows":
      return "Windows";
    case "linux":
      return "Linux";
    default:
      return "This device";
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
  const isMobileDevice =
    platform === "ios" || platform === "ipados" || platform === "android";
  const [selectedTab, setSelectedTab] = useState<"desktop" | "mobile">(
    isMobileDevice ? "mobile" : "desktop"
  );
  const [installing, setInstalling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    setSelectedTab(isMobileDevice ? "mobile" : "desktop");
  }, [isMobileDevice]);

  const handleInstallClick = async () => {
    setInstalling(true);
    setStatusMessage(null);
    const outcome = await promptInstall();
    setInstalling(false);
    if (outcome === "accepted") {
      setStatusMessage("Installing OpenWork to your device.");
    } else if (outcome === "dismissed") {
      setStatusMessage("Cancelled. You can install OpenWork anytime from here.");
    } else {
      setStatusMessage("Follow the steps below to add OpenWork in this browser.");
    }
  };

  return (
    <div className={compact ? "space-y-4" : "space-y-4"}>
      {/* Clean Flat Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-white p-1.5 shrink-0 flex items-center justify-center shadow-sm">
            <Image
              src="/icon-192.png"
              alt="OpenWork"
              width={36}
              height={36}
              unoptimized
              className="w-full h-full object-contain rounded-lg"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-[15px] font-semibold tracking-tight text-white">
                Install OpenWork
              </h3>
              <span className="rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                {platformLabel(platform)}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Opens fullscreen with its own app icon.
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install dialog"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900 transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Primary Action (Only When Relevant) */}
      {isStandalone ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-medium">Already running as an installed app.</span>
        </div>
      ) : canOneClickInstall ? (
        <button
          type="button"
          disabled={installing}
          onClick={handleInstallClick}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-zinc-200 disabled:opacity-60 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
          {installing ? "Installing..." : `Install on ${platformLabel(platform)}`}
        </button>
      ) : null}

      {statusMessage && (
        <p className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs text-zinc-300">
          {statusMessage}
        </p>
      )}

      {/* Segmented Device Switcher */}
      <div className="space-y-3">
        <div
          role="tablist"
          aria-label="Choose device instructions"
          className="grid grid-cols-2 rounded-xl border border-zinc-800/90 bg-zinc-900/70 p-1 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={selectedTab === "desktop"}
            onClick={() => setSelectedTab("desktop")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors cursor-pointer ${
              selectedTab === "desktop"
                ? "bg-zinc-800 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>Desktop</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={selectedTab === "mobile"}
            onClick={() => setSelectedTab("mobile")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors cursor-pointer ${
              selectedTab === "mobile"
                ? "bg-zinc-800 text-white shadow-sm"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Phone &amp; Tablet</span>
          </button>
        </div>

        {/* Focused Single Instructions Card */}
        {selectedTab === "desktop" ? (
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/40 divide-y divide-zinc-800/70">
            {isSafari && platform === "macos" ? (
              <div className="p-3.5 space-y-2">
                <p className="text-xs font-medium text-zinc-200">Safari on macOS</p>
                <ol className="space-y-2 text-xs text-zinc-400">
                  <li className="flex items-center gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <span>
                      Click <strong className="text-zinc-200">File</strong> in the menu bar.
                    </span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <span>
                      Select <strong className="text-zinc-200">Add to Dock</strong> and confirm.
                    </span>
                  </li>
                </ol>
              </div>
            ) : (
              <div className="p-3.5 space-y-2">
                <p className="text-xs font-medium text-zinc-200">Chrome or Edge</p>
                <ol className="space-y-2 text-xs text-zinc-400">
                  <li className="flex items-center gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <span>
                      Click the{" "}
                      <span className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/90 px-1.5 py-0.5 text-[11px] text-zinc-200">
                        <Download className="w-3 h-3" /> Install
                      </span>{" "}
                      icon in the address bar.
                    </span>
                  </li>
                  <li className="flex items-center gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <span>
                      Confirm <strong className="text-zinc-200">Install</strong> to add OpenWork to your taskbar or dock.
                    </span>
                  </li>
                </ol>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/40 divide-y divide-zinc-800/70">
            <div className="p-3.5 space-y-2">
              <p className="text-xs font-medium text-zinc-200">iPhone &amp; iPad (Safari)</p>
              <ol className="space-y-2 text-xs text-zinc-400">
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    Tap{" "}
                    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/90 px-1.5 py-0.5 text-[11px] text-zinc-200">
                      <Share className="w-3 h-3" /> Share
                    </span>{" "}
                    in the browser bar.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Tap{" "}
                    <span className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/90 px-1.5 py-0.5 text-[11px] text-zinc-200">
                      <PlusSquare className="w-3 h-3" /> Add to Home Screen
                    </span>
                    .
                  </span>
                </li>
              </ol>
            </div>
            <div className="p-3.5 space-y-2">
              <p className="text-xs font-medium text-zinc-200">Android (Chrome or Edge)</p>
              <ol className="space-y-2 text-xs text-zinc-400">
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    Tap{" "}
                    <span className="inline-flex items-center gap-0.5 rounded-md border border-zinc-700 bg-zinc-800/90 px-1.5 py-0.5 text-[11px] text-zinc-200">
                      <MoreVertical className="w-3 h-3" /> Menu
                    </span>{" "}
                    in the top corner.
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-zinc-800 text-zinc-200 text-[10px] font-semibold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Tap <strong className="text-zinc-200">Install app</strong> or <strong className="text-zinc-200">Add to Home screen</strong>.
                  </span>
                </li>
              </ol>
            </div>
          </div>
        )}
      </div>

      {/* Minimal Metadata Footer */}
      <p className="text-[11px] text-zinc-500 text-center">
        Fullscreen · Fast cached launch · Updates automatically
      </p>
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
        className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl ow-safe-bottom"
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
