"use client";

import { useCallback, useEffect, useState } from "react";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform?: string }>;
  prompt(): Promise<void>;
}

export type InstallPlatform = "ios" | "ipados" | "android" | "macos" | "windows" | "linux" | "unknown";

function detectClientPlatform(): {
  platform: InstallPlatform;
  isMobile: boolean;
  isSafari: boolean;
  isFirefox: boolean;
} {
  if (typeof navigator === "undefined") {
    return { platform: "unknown", isMobile: false, isSafari: false, isFirefox: false };
  }
  const ua = navigator.userAgent || "";
  const touchMac =
    typeof document !== "undefined" &&
    /Macintosh/i.test(ua) &&
    typeof navigator.maxTouchPoints === "number" &&
    navigator.maxTouchPoints > 1;
  const isIOS = /iPhone|iPod/i.test(ua);
  const isIPadOS = /iPad/i.test(ua) || touchMac;
  const isAndroid = /Android/i.test(ua);
  const isMac = !isIPadOS && /Macintosh|Mac OS X/i.test(ua);
  const isWin = /Windows/i.test(ua);
  const isLinux = /Linux/i.test(ua) && !isAndroid;

  const isFirefox = /Firefox|FxiOS/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|EdgiOS|EdgA|OPR|Firefox|FxiOS|SamsungBrowser/i.test(ua);

  const platform: InstallPlatform = isIOS
    ? "ios"
    : isIPadOS
      ? "ipados"
      : isAndroid
        ? "android"
        : isMac
          ? "macos"
          : isWin
            ? "windows"
            : isLinux
              ? "linux"
              : "unknown";

  return {
    platform,
    isMobile: isIOS || isIPadOS || isAndroid || /Mobile/i.test(ua),
    isSafari,
    isFirefox,
  };
}

function detectStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const mediaStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: window-controls-overlay)").matches ||
    window.matchMedia?.("(display-mode: minimal-ui)").matches;
  const iosStandalone = Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  const electronDesktop = (window.navigator.userAgent || "").includes("OpenWorkDesktop");
  return Boolean(mediaStandalone || iosStandalone || electronDesktop);
}

export function useAppInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(false);
  const [justInstalled, setJustInstalled] = useState<boolean>(false);
  const [clientInfo, setClientInfo] = useState<{
    platform: InstallPlatform;
    isMobile: boolean;
    isSafari: boolean;
    isFirefox: boolean;
  }>({ platform: "unknown", isMobile: false, isSafari: false, isFirefox: false });

  useEffect(() => {
    setClientInfo(detectClientPlatform());
    setIsStandalone(detectStandaloneMode());

    const mqStandalone = window.matchMedia?.("(display-mode: standalone)");
    const mqWco = window.matchMedia?.("(display-mode: window-controls-overlay)");
    const syncStandalone = () => setIsStandalone(detectStandaloneMode());
    mqStandalone?.addEventListener?.("change", syncStandalone);
    mqWco?.addEventListener?.("change", syncStandalone);

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setJustInstalled(true);
      setIsStandalone(true);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      mqStandalone?.removeEventListener?.("change", syncStandalone);
      mqWco?.removeEventListener?.("change", syncStandalone);
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "unavailable"> => {
    if (!deferredPrompt) return "unavailable";
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        setDeferredPrompt(null);
        setJustInstalled(true);
        return "accepted";
      }
      return "dismissed";
    } catch {
      return "unavailable";
    }
  }, [deferredPrompt]);

  return {
    canOneClickInstall: deferredPrompt !== null && !isStandalone,
    isStandalone: isStandalone || justInstalled,
    justInstalled,
    platform: clientInfo.platform,
    isMobile: clientInfo.isMobile,
    isSafari: clientInfo.isSafari,
    isFirefox: clientInfo.isFirefox,
    promptInstall,
  };
}
