import type { ActiveRingStyle, PresenceSettings, StatusSource, UserSummary } from "./types";

export interface ThemePreset {
  id: string;
  label: string;
  description: string;
  banner_color: string;
  accent_color: string;
  active_color: string;
  inactive_color: string;
  online_color: string;
  idle_color: string;
  dnd_color: string;
  offline_color: string;
  active_ring_style: ActiveRingStyle;
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "openwork",
    label: "OpenWork Minimal",
    description: "Crisp monochrome chrome with emerald active highlights",
    banner_color: "#18181b",
    accent_color: "#6366f1",
    active_color: "#10b981",
    inactive_color: "#71717a",
    online_color: "#10b981",
    idle_color: "#f59e0b",
    dnd_color: "#ef4444",
    offline_color: "#71717a",
    active_ring_style: "glow",
  },
  {
    id: "teams",
    label: "Teams Indigo",
    description: "Microsoft Teams-inspired violet active & calm slate inactive",
    banner_color: "#1e1b4b",
    accent_color: "#6264a7",
    active_color: "#6264a7",
    inactive_color: "#64748b",
    online_color: "#22c55e",
    idle_color: "#eab308",
    dnd_color: "#dc2626",
    offline_color: "#64748b",
    active_ring_style: "solid",
  },
  {
    id: "cyan",
    label: "Cyber Cyan",
    description: "High-contrast cyan when active, steel gray when away",
    banner_color: "#083344",
    accent_color: "#06b6d4",
    active_color: "#06b6d4",
    inactive_color: "#52525b",
    online_color: "#22d3ee",
    idle_color: "#f59e0b",
    dnd_color: "#f43f5e",
    offline_color: "#52525b",
    active_ring_style: "pulse",
  },
  {
    id: "emerald",
    label: "Emerald Studio",
    description: "Rich forest teal with bright mint active indicators",
    banner_color: "#042f2e",
    accent_color: "#10b981",
    active_color: "#34d399",
    inactive_color: "#6b7280",
    online_color: "#10b981",
    idle_color: "#fbbf24",
    dnd_color: "#ef4444",
    offline_color: "#6b7280",
    active_ring_style: "glow",
  },
  {
    id: "rose",
    label: "Rose Noir",
    description: "Deep crimson slate with vibrant rose active glow",
    banner_color: "#450a0a",
    accent_color: "#f43f5e",
    active_color: "#fb7185",
    inactive_color: "#78716c",
    online_color: "#22c55e",
    idle_color: "#f59e0b",
    dnd_color: "#f43f5e",
    offline_color: "#78716c",
    active_ring_style: "pulse",
  },
  {
    id: "monochrome",
    label: "Pure Contrast",
    description: "White active signal and muted charcoal when inactive",
    banner_color: "#09090b",
    accent_color: "#e4e4e7",
    active_color: "#f4f4f5",
    inactive_color: "#52525b",
    online_color: "#4ade80",
    idle_color: "#facc15",
    dnd_color: "#f87171",
    offline_color: "#52525b",
    active_ring_style: "solid",
  },
];

export const DEFAULT_PRESENCE_SETTINGS: PresenceSettings = {
  theme_preset: "openwork",
  active_color: "#10b981",
  inactive_color: "#71717a",
  online_color: "#10b981",
  idle_color: "#f59e0b",
  dnd_color: "#ef4444",
  offline_color: "#71717a",
  active_ring_style: "glow",
  away_timeout_minutes: 5,
  away_on_tab_hidden: false,
  auto_dnd_in_call: true,
  auto_dnd_custom_text: "In a call",
  work_hours_enabled: false,
  work_hours_start: "09:00",
  work_hours_end: "18:00",
  work_days: [1, 2, 3, 4, 5],
  work_hours_status: "online",
  out_of_hours_status: "offline",
  out_of_hours_custom_text: "Outside work hours",
};

export function mergePresenceSettings(
  raw?: Partial<PresenceSettings>,
  fallbackAccent?: string
): PresenceSettings {
  return {
    ...DEFAULT_PRESENCE_SETTINGS,
    ...(fallbackAccent ? { active_color: fallbackAccent } : {}),
    ...(raw || {}),
    work_days:
      raw?.work_days && Array.isArray(raw.work_days)
        ? raw.work_days
        : DEFAULT_PRESENCE_SETTINGS.work_days,
  };
}

export function resolveStatusHexColor(
  status: UserSummary["status"] | string | undefined,
  settings?: Partial<PresenceSettings>
): string {
  const s = mergePresenceSettings(settings);
  switch (status) {
    case "online":
      return s.online_color || "#10b981";
    case "idle":
      return s.idle_color || "#f59e0b";
    case "dnd":
      return s.dnd_color || "#ef4444";
    default:
      return s.offline_color || "#71717a";
  }
}

export function resolveActiveInactiveHex(
  isActive: boolean,
  settings?: Partial<PresenceSettings>,
  fallbackAccent?: string
): string {
  const s = mergePresenceSettings(settings, fallbackAccent);
  return isActive ? s.active_color : s.inactive_color;
}

/** Picks dark or light text over a #RRGGBB background to guarantee readable contrast. */
export function getContrastTextHex(hexColor?: string): "#09090b" | "#ffffff" {
  const clean = (hexColor || "").trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#ffffff";
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#09090b" : "#ffffff";
}

export function formatStatusSourceLabel(source?: StatusSource): string | null {
  switch (source) {
    case "auto_away":
      return "Auto · Away";
    case "auto_call":
      return "Auto · In a call";
    case "auto_schedule":
      return "Auto · Work hours";
    default:
      return null;
  }
}

export type ExpiryPreset = "none" | "30m" | "1h" | "4h" | "today";

export function computeExpiryISO(preset: ExpiryPreset, now = new Date()): string | null {
  if (preset === "none") return null;
  const d = new Date(now.getTime());
  if (preset === "30m") {
    d.setMinutes(d.getMinutes() + 30);
    return d.toISOString();
  }
  if (preset === "1h") {
    d.setHours(d.getHours() + 1);
    return d.toISOString();
  }
  if (preset === "4h") {
    d.setHours(d.getHours() + 4);
    return d.toISOString();
  }
  d.setHours(23, 59, 59, 0);
  return d.toISOString();
}

function parseHHMMToMinutes(hhmm: string, fallbackMins: number): number {
  const m = /^(\d{2}):(\d{2})$/.exec((hhmm || "").trim());
  if (!m) return fallbackMins;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return fallbackMins;
  return h * 60 + min;
}

/** Checks whether `now` falls inside the user's configured work days and start..end HH:MM window. */
export function isWithinWorkHours(now: Date, settings: PresenceSettings): boolean {
  if (!settings.work_hours_enabled) return true;
  const days = settings.work_days || [1, 2, 3, 4, 5];
  if (days.length === 0) return false;

  const startMin = parseHHMMToMinutes(settings.work_hours_start, 9 * 60);
  const endMin = parseHHMMToMinutes(settings.work_hours_end, 18 * 60);
  const curMin = now.getHours() * 60 + now.getMinutes();
  const todayDay = now.getDay();

  if (startMin === endMin) {
    return days.includes(todayDay);
  }
  if (startMin < endMin) {
    return days.includes(todayDay) && curMin >= startMin && curMin < endMin;
  }
  // Overnight window (e.g. 22:00 -> 06:00): after startMin checks today, before endMin checks yesterday.
  if (curMin >= startMin) return days.includes(todayDay);
  if (curMin < endMin) {
    const yesterday = (todayDay + 6) % 7;
    return days.includes(yesterday);
  }
  return false;
}

export interface PresenceTickContext {
  nowMs: number;
  lastActivityAtMs: number;
  tabHiddenAtMs: number | null;
  inCall: boolean;
  user: Pick<
    UserSummary,
    "status" | "custom_status" | "status_source" | "custom_status_expires_at" | "presence_settings" | "accent_color"
  >;
  prevScheduleInside: boolean | null;
}

export interface PresenceTickDecision {
  nextScheduleInside: boolean;
  update?: {
    status: UserSummary["status"];
    custom_status: string;
    status_source: StatusSource;
    custom_status_expires_at?: string | null;
  };
}

/** Pure state-machine evaluator for custom-status expiry, work-hours auto-assign, and away detection. */
export function evaluatePresenceTick(ctx: PresenceTickContext): PresenceTickDecision {
  const settings = mergePresenceSettings(ctx.user.presence_settings, ctx.user.accent_color);
  const nowDate = new Date(ctx.nowMs);
  const inside = settings.work_hours_enabled ? isWithinWorkHours(nowDate, settings) : true;

  // 1. Auto-clear expired custom status text
  if (ctx.user.custom_status && ctx.user.custom_status_expires_at) {
    const expMs = Date.parse(ctx.user.custom_status_expires_at);
    if (!Number.isNaN(expMs) && ctx.nowMs >= expMs) {
      return {
        nextScheduleInside: inside,
        update: {
          status: ctx.user.status,
          custom_status: "",
          status_source: ctx.user.status_source || "manual",
          custom_status_expires_at: null,
        },
      };
    }
  }

  // 2. Teams-style work-hours boundary transition
  if (
    settings.work_hours_enabled &&
    ctx.prevScheduleInside !== null &&
    inside !== ctx.prevScheduleInside &&
    !ctx.inCall &&
    ctx.user.status_source !== "auto_call"
  ) {
    if (inside) {
      const clearOutText =
        ctx.user.status_source === "auto_schedule" &&
        ctx.user.custom_status === settings.out_of_hours_custom_text;
      return {
        nextScheduleInside: true,
        update: {
          status: settings.work_hours_status,
          custom_status: clearOutText ? "" : ctx.user.custom_status,
          status_source: "auto_schedule",
        },
      };
    }
    return {
      nextScheduleInside: false,
      update: {
        status: settings.out_of_hours_status,
        custom_status: settings.out_of_hours_custom_text || ctx.user.custom_status,
        status_source: "auto_schedule",
      },
    };
  }

  // 3. Teams-style inactivity & tab-hidden away detection (never overrides manual DND/Offline or active calls)
  if (!ctx.inCall && ctx.user.status === "online") {
    const timeoutExceeded =
      settings.away_timeout_minutes > 0 &&
      ctx.nowMs - ctx.lastActivityAtMs >= settings.away_timeout_minutes * 60_000;
    const tabHiddenExceeded =
      settings.away_on_tab_hidden &&
      ctx.tabHiddenAtMs !== null &&
      ctx.nowMs - ctx.tabHiddenAtMs >= 20_000;

    if (timeoutExceeded || tabHiddenExceeded) {
      return {
        nextScheduleInside: inside,
        update: {
          status: "idle",
          custom_status: ctx.user.custom_status,
          status_source: "auto_away",
        },
      };
    }
  }

  return { nextScheduleInside: inside };
}

