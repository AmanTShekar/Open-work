"use client";

import { useCallback, useEffect, useRef } from "react";
import { api } from "@/lib/api";
import {
  evaluatePresenceTick,
  isWithinWorkHours,
  mergePresenceSettings,
} from "@/lib/presenceEngine";
import type { StatusSource, UserSummary } from "@/lib/types";

interface UsePresenceAutomationProps {
  user: UserSummary;
  inCall: boolean;
  callRoomName?: string;
  onUserUpdated: (updated: UserSummary) => void;
}

export function usePresenceAutomation({
  user,
  inCall,
  callRoomName,
  onUserUpdated,
}: UsePresenceAutomationProps) {
  const userRef = useRef(user);
  const inCallRef = useRef(inCall);
  const onUserUpdatedRef = useRef(onUserUpdated);

  const lastActivityAtRef = useRef<number>(Date.now());
  const lastActivityEventAtRef = useRef<number>(0);
  const tabHiddenAtRef = useRef<number | null>(null);
  const prevScheduleInsideRef = useRef<boolean | null>(null);
  const preCallSnapshotRef = useRef<{
    status: UserSummary["status"];
    custom_status: string;
    status_source: StatusSource;
  } | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    inCallRef.current = inCall;
  }, [inCall]);

  useEffect(() => {
    onUserUpdatedRef.current = onUserUpdated;
  }, [onUserUpdated]);

  const commitPresence = useCallback(
    async (
      nextStatus: UserSummary["status"],
      nextCustomStatus: string,
      nextSource: StatusSource,
      expiresAt?: string | null
    ) => {
      const cur = userRef.current;
      if (inFlightRef.current) return;
      if (
        cur.status === nextStatus &&
        cur.custom_status === nextCustomStatus &&
        (cur.status_source || "manual") === nextSource &&
        expiresAt === undefined
      ) {
        return;
      }

      inFlightRef.current = true;
      const optimistic: UserSummary = {
        ...cur,
        status: nextStatus,
        custom_status: nextCustomStatus,
        status_source: nextSource,
        ...(expiresAt !== undefined ? { custom_status_expires_at: expiresAt } : {}),
      };
      onUserUpdatedRef.current(optimistic);
      try {
        const res = await api.updatePresence(nextStatus, nextCustomStatus, {
          status_source: nextSource,
          ...(expiresAt !== undefined ? { custom_status_expires_at: expiresAt } : {}),
        });
        if (res.user) {
          onUserUpdatedRef.current(res.user);
        }
      } catch {
        // Keep silent in background automation loops; revert cleanly to prior snapshot
        onUserUpdatedRef.current(cur);
      } finally {
        inFlightRef.current = false;
      }
    },
    []
  );

  // Sync user activity listeners + immediate resume from Auto-Away
  useEffect(() => {
    const handleActivity = () => {
      const now = Date.now();
      const cur = userRef.current;
      lastActivityAtRef.current = now;
      tabHiddenAtRef.current = null;

      if (now - lastActivityEventAtRef.current < 1500 && cur.status_source !== "auto_away") {
        return;
      }
      lastActivityEventAtRef.current = now;

      if (!inCallRef.current && cur.status_source === "auto_away" && cur.status === "idle") {
        const settings = mergePresenceSettings(cur.presence_settings, cur.accent_color);
        const targetStatus =
          settings.work_hours_enabled && !isWithinWorkHours(new Date(now), settings)
            ? settings.out_of_hours_status
            : "online";
        const targetSource: StatusSource =
          settings.work_hours_enabled ? "auto_schedule" : "manual";
        void commitPresence(targetStatus, cur.custom_status, targetSource);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        tabHiddenAtRef.current = Date.now();
      } else {
        tabHiddenAtRef.current = null;
        handleActivity();
      }
    };

    const events: (keyof WindowEventMap)[] = [
      "pointerdown",
      "keydown",
      "mousemove",
      "wheel",
      "touchstart",
      "focus",
    ];
    for (const ev of events) {
      window.addEventListener(ev, handleActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, handleActivity);
      }
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [commitPresence]);

  const autoDndInCall = mergePresenceSettings(user.presence_settings, user.accent_color).auto_dnd_in_call;
  const autoDndCustomText = mergePresenceSettings(user.presence_settings, user.accent_color).auto_dnd_custom_text;

  // Teams-style Auto-Busy ("In a call") on Voice / Video call join + restore on hangup
  useEffect(() => {
    const cur = userRef.current;

    if (inCall) {
      if (!autoDndInCall || cur.status === "offline") return;
      if (!preCallSnapshotRef.current && cur.status_source !== "auto_call") {
        preCallSnapshotRef.current = {
          status: cur.status,
          custom_status: cur.custom_status,
          status_source: cur.status_source || "manual",
        };
      }
      const baseText = autoDndCustomText || "In a call";
      const label = callRoomName ? `${baseText} · #${callRoomName}`.slice(0, 80) : baseText;
      if (cur.status !== "dnd" || cur.status_source !== "auto_call" || cur.custom_status !== label) {
        void commitPresence("dnd", label, "auto_call");
      }
      return;
    }

    if (preCallSnapshotRef.current) {
      const snap = preCallSnapshotRef.current;
      preCallSnapshotRef.current = null;
      if (cur.status_source === "auto_call") {
        void commitPresence(snap.status, snap.custom_status, snap.status_source);
      }
    } else if (cur.status_source === "auto_call") {
      void commitPresence("online", "", "manual");
    }
  }, [inCall, callRoomName, autoDndInCall, autoDndCustomText, commitPresence]);

  // Periodic background tick (every 15s) for away timeout, work hours schedule, and status expiry
  useEffect(() => {
    const runTick = () => {
      const cur = userRef.current;
      const res = evaluatePresenceTick({
        nowMs: Date.now(),
        lastActivityAtMs: lastActivityAtRef.current,
        tabHiddenAtMs: tabHiddenAtRef.current,
        inCall: inCallRef.current,
        user: cur,
        prevScheduleInside: prevScheduleInsideRef.current,
      });
      prevScheduleInsideRef.current = res.nextScheduleInside;
      if (res.update) {
        void commitPresence(
          res.update.status,
          res.update.custom_status,
          res.update.status_source,
          res.update.custom_status_expires_at
        );
      }
    };

    runTick();
    const id = window.setInterval(runTick, 15_000);
    return () => window.clearInterval(id);
  }, [commitPresence, user.presence_settings]);

  // Teams-style "Reset status" (re-arms auto detection & aligns to active work schedule)
  const resetAutoStatus = useCallback(async () => {
    const cur = userRef.current;
    const settings = mergePresenceSettings(cur.presence_settings, cur.accent_color);
    lastActivityAtRef.current = Date.now();
    tabHiddenAtRef.current = null;

    if (inCallRef.current && settings.auto_dnd_in_call) {
      const label = callRoomName
        ? `${settings.auto_dnd_custom_text || "In a call"} · #${callRoomName}`.slice(0, 80)
        : settings.auto_dnd_custom_text || "In a call";
      await commitPresence("dnd", label, "auto_call", null);
      return;
    }

    if (settings.work_hours_enabled) {
      const inside = isWithinWorkHours(new Date(), settings);
      prevScheduleInsideRef.current = inside;
      if (inside) {
        await commitPresence(settings.work_hours_status, "", "auto_schedule", null);
      } else {
        await commitPresence(
          settings.out_of_hours_status,
          settings.out_of_hours_custom_text || "",
          "auto_schedule",
          null
        );
      }
      return;
    }

    await commitPresence("online", "", "manual", null);
  }, [callRoomName, commitPresence]);

  return { resetAutoStatus };
}
