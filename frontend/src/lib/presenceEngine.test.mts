import test from "node:test";
import assert from "node:assert/strict";
import {
  computeExpiryISO,
  evaluatePresenceTick,
  getContrastTextHex,
  isWithinWorkHours,
  mergePresenceSettings,
  resolveActiveInactiveHex,
  resolveStatusHexColor,
} from "./presenceEngine.ts";

test("custom active vs inactive and per-status hex colors resolve cleanly", () => {
  const settings = mergePresenceSettings(
    {
      active_color: "#22d3ee",
      inactive_color: "#475569",
      online_color: "#00ff88",
      idle_color: "#ffcc00",
      dnd_color: "#ff3366",
      offline_color: "#3f3f46",
    },
    "#6366f1"
  );
  assert.equal(resolveActiveInactiveHex(true, settings), "#22d3ee");
  assert.equal(resolveActiveInactiveHex(false, settings), "#475569");
  assert.equal(resolveStatusHexColor("online", settings), "#00ff88");
  assert.equal(resolveStatusHexColor("idle", settings), "#ffcc00");
  assert.equal(resolveStatusHexColor("dnd", settings), "#ff3366");
  assert.equal(resolveStatusHexColor("offline", settings), "#3f3f46");
  assert.equal(getContrastTextHex("#f4f4f5"), "#09090b");
  assert.equal(getContrastTextHex("#1e1b4b"), "#ffffff");
});

test("work hours schedule supports both weekday daytimes and overnight spans", () => {
  const daySettings = mergePresenceSettings({
    work_hours_enabled: true,
    work_hours_start: "09:00",
    work_hours_end: "18:00",
    work_days: [1, 2, 3, 4, 5],
  });
  // Wednesday Dec 9, 2026 at 10:30 local
  assert.equal(isWithinWorkHours(new Date(2026, 11, 9, 10, 30, 0), daySettings), true);
  // Wednesday Dec 9, 2026 at 20:00 local
  assert.equal(isWithinWorkHours(new Date(2026, 11, 9, 20, 0, 0), daySettings), false);
  // Saturday Dec 12, 2026 at 11:00 local
  assert.equal(isWithinWorkHours(new Date(2026, 11, 12, 11, 0, 0), daySettings), false);

  const nightSettings = mergePresenceSettings({
    work_hours_enabled: true,
    work_hours_start: "22:00",
    work_hours_end: "06:00",
    work_days: [1, 2, 3, 4, 5], // Mon..Fri nights
  });
  // Saturday 02:00 counts inside Friday's overnight shift
  assert.equal(isWithinWorkHours(new Date(2026, 11, 12, 2, 0, 0), nightSettings), true);
});

test("evaluatePresenceTick triggers away detection, schedule transition, and expiry", () => {
  const settings = mergePresenceSettings({
    away_timeout_minutes: 5,
    away_on_tab_hidden: true,
    work_hours_enabled: false,
  });

  // Inactivity timeout triggers auto_away when online and not in call
  const awayRes = evaluatePresenceTick({
    nowMs: 600_000,
    lastActivityAtMs: 0,
    tabHiddenAtMs: null,
    inCall: false,
    prevScheduleInside: true,
    user: {
      status: "online",
      custom_status: "Shipping v2",
      status_source: "manual",
      presence_settings: settings,
    },
  });
  assert.equal(awayRes.update?.status, "idle");
  assert.equal(awayRes.update?.status_source, "auto_away");
  assert.equal(awayRes.update?.custom_status, "Shipping v2");

  // Never triggers auto-away while in an active voice/video call
  const inCallRes = evaluatePresenceTick({
    nowMs: 600_000,
    lastActivityAtMs: 0,
    tabHiddenAtMs: null,
    inCall: true,
    prevScheduleInside: true,
    user: {
      status: "online",
      custom_status: "",
      status_source: "manual",
      presence_settings: settings,
    },
  });
  assert.equal(inCallRes.update, undefined);

  // Never overrides manual DND
  const manualDndRes = evaluatePresenceTick({
    nowMs: 600_000,
    lastActivityAtMs: 0,
    tabHiddenAtMs: 500_000,
    inCall: false,
    prevScheduleInside: true,
    user: {
      status: "dnd",
      custom_status: "Deep Focus",
      status_source: "manual",
      presence_settings: settings,
    },
  });
  assert.equal(manualDndRes.update, undefined);

  // Expired custom status auto-clears
  const expRes = evaluatePresenceTick({
    nowMs: 2_000_000,
    lastActivityAtMs: 1_999_000,
    tabHiddenAtMs: null,
    inCall: false,
    prevScheduleInside: true,
    user: {
      status: "online",
      custom_status: "In a sprint",
      status_source: "manual",
      custom_status_expires_at: new Date(1_000_000).toISOString(),
      presence_settings: settings,
    },
  });
  assert.equal(expRes.update?.custom_status, "");
  assert.equal(expRes.update?.custom_status_expires_at, null);

  assert.equal(computeExpiryISO("none"), null);
  assert.ok(computeExpiryISO("1h", new Date(1_000_000)) !== null);
});
