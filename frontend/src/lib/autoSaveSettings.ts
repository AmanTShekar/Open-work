export interface AutoSaveSettings {
  enabled: boolean;
  delaySeconds: number;
  showToastNotification: boolean;
}

export interface AutoSaveDelayOption {
  seconds: number;
  label: string;
}

export const AUTO_SAVE_DELAY_OPTIONS: AutoSaveDelayOption[] = [
  { seconds: 1.5, label: "1.5s (Fast)" },
  { seconds: 3, label: "3s (Recommended)" },
  { seconds: 5, label: "5s" },
  { seconds: 10, label: "10s" },
  { seconds: 30, label: "30s" },
];

export const DEFAULT_AUTO_SAVE_SETTINGS: AutoSaveSettings = {
  enabled: true,
  delaySeconds: 3,
  showToastNotification: true,
};

export const AUTO_SAVE_SETTINGS_EVENT = "ow:autosave-settings-changed";

function storageKey(userId?: string): string {
  return `ow_autosave_settings_${userId || "default"}`;
}

export function normalizeAutoSaveSettings(raw?: Partial<AutoSaveSettings> | null): AutoSaveSettings {
  const enabled = typeof raw?.enabled === "boolean" ? raw.enabled : DEFAULT_AUTO_SAVE_SETTINGS.enabled;
  const showToastNotification =
    typeof raw?.showToastNotification === "boolean"
      ? raw.showToastNotification
      : DEFAULT_AUTO_SAVE_SETTINGS.showToastNotification;

  const rawDelay = typeof raw?.delaySeconds === "number" ? raw.delaySeconds : DEFAULT_AUTO_SAVE_SETTINGS.delaySeconds;
  const clampedDelay =
    Number.isFinite(rawDelay) && rawDelay >= 1 && rawDelay <= 120
      ? rawDelay
      : DEFAULT_AUTO_SAVE_SETTINGS.delaySeconds;

  return {
    enabled,
    delaySeconds: clampedDelay,
    showToastNotification,
  };
}

export function readAutoSaveSettings(userId?: string): AutoSaveSettings {
  if (typeof window === "undefined") return DEFAULT_AUTO_SAVE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return DEFAULT_AUTO_SAVE_SETTINGS;
    return normalizeAutoSaveSettings(JSON.parse(raw) as Partial<AutoSaveSettings>);
  } catch {
    return DEFAULT_AUTO_SAVE_SETTINGS;
  }
}

export function writeAutoSaveSettings(
  next: Partial<AutoSaveSettings>,
  userId?: string
): AutoSaveSettings {
  const current = readAutoSaveSettings(userId);
  const merged = normalizeAutoSaveSettings({ ...current, ...next });
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(storageKey(userId), JSON.stringify(merged));
      window.dispatchEvent(
        new CustomEvent(AUTO_SAVE_SETTINGS_EVENT, { detail: merged })
      );
    } catch {
      // ignore storage quota errors
    }
  }
  return merged;
}

export function getSaveShortcutLabel(): string {
  if (typeof navigator !== "undefined") {
    const plat = `${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
    if (plat.includes("mac") || plat.includes("iphone") || plat.includes("ipad")) {
      return "⌘S";
    }
  }
  return "Ctrl+S";
}

export interface SaveIndicatorState {
  tone: "green" | "yellow" | "red" | "blue" | "muted";
  dotClass: string;
  badgeClass: string;
  label: string;
  detail: string;
}

export function resolveSaveIndicator(params: {
  canEdit: boolean;
  saving: boolean;
  dirty: boolean;
  autoSaveEnabled: boolean;
  delaySeconds: number;
  lastSaveMode: "manual" | "auto" | null;
  savedAt: string;
  error?: string;
}): SaveIndicatorState {
  if (!params.canEdit) {
    return {
      tone: "muted",
      dotClass: "bg-zinc-500",
      badgeClass: "border-zinc-800 bg-zinc-900/70 text-zinc-400",
      label: "Read-Only",
      detail: "View-only access",
    };
  }

  if (params.error) {
    return {
      tone: "red",
      dotClass: "bg-red-400",
      badgeClass: "border-red-500/45 bg-red-500/12 text-red-200",
      label: "Unsaved · Retry Save",
      detail: params.error,
    };
  }

  if (params.saving) {
    return {
      tone: "blue",
      dotClass: "bg-sky-400",
      badgeClass: "border-sky-500/40 bg-sky-500/12 text-sky-200",
      label: "Saving changes...",
      detail: "Syncing with workspace",
    };
  }

  if (params.dirty) {
    const shortcut = getSaveShortcutLabel();
    return {
      tone: "yellow",
      dotClass: "bg-amber-400",
      badgeClass: "border-amber-500/45 bg-amber-500/12 text-amber-200",
      label: params.autoSaveEnabled
        ? `Unsaved · Auto-save (${params.delaySeconds}s)`
        : `Unsaved · Press ${shortcut}`,
      detail: params.autoSaveEnabled
        ? `Auto-save runs ${params.delaySeconds}s after you pause typing`
        : "Auto-save is off — click Save or press shortcut",
    };
  }

  const timeSuffix = params.savedAt ? ` · ${params.savedAt}` : "";
  const modeLabel =
    params.lastSaveMode === "auto"
      ? `Auto-saved${timeSuffix}`
      : params.savedAt
        ? `Saved${timeSuffix}`
        : "Saved";

  return {
    tone: "green",
    dotClass: "bg-emerald-400",
    badgeClass: "border-emerald-500/35 bg-emerald-500/10 text-emerald-200",
    label: modeLabel,
    detail: params.autoSaveEnabled
      ? `Auto-save ON (${params.delaySeconds}s)`
      : "Auto-save OFF (Manual save)",
  };
}

/** Deterministic key-sorted JSON stringify so equivalent objects compare identically. */
export function stableJsonStringify(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJsonStringify(obj[k])}`).join(",")}}`;
}

interface RawCellVal {
  v?: unknown;
  m?: unknown;
  f?: unknown;
  bl?: unknown;
  it?: unknown;
  bg?: unknown;
  fc?: unknown;
  ct?: unknown;
}

interface RawSheetLike {
  name?: string;
  celldata?: { r: number; c: number; v: RawCellVal }[];
  data?: (RawCellVal | null)[][];
  config?: Record<string, unknown>;
}

function normalizeCellValue(raw: RawCellVal): Record<string, unknown> | null {
  const hasVal = raw.v !== undefined && raw.v !== null && raw.v !== "";
  const hasFormula = typeof raw.f === "string" && raw.f !== "";
  const hasBg = typeof raw.bg === "string" && raw.bg !== "";
  const hasFc = typeof raw.fc === "string" && raw.fc !== "";
  const hasBold = Number(raw.bl) === 1;
  const hasItalic = Number(raw.it) === 1;
  if (!hasVal && !hasFormula && !hasBg && !hasFc && !hasBold && !hasItalic) {
    return null;
  }
  const out: Record<string, unknown> = {
    v: raw.v ?? null,
  };
  if (typeof raw.m === "string" && raw.m !== "") out.m = raw.m;
  if (hasFormula) out.f = raw.f;
  if (hasBold) out.bl = 1;
  if (hasItalic) out.it = 1;
  if (hasBg) out.bg = raw.bg;
  if (hasFc) out.fc = raw.fc;
  if (raw.ct && typeof raw.ct === "object") out.ct = raw.ct;
  return out;
}

/**
 * Strips volatile runtime FortuneSheet UI/cache fields (selection, scroll, pixel layout, 2D data)
 * into clean deterministic `{ name, celldata, config? }` persistence sheets.
 */
export function compactSpreadsheetSheets(sheetsList: unknown[]): Record<string, unknown>[] {
  if (!Array.isArray(sheetsList) || sheetsList.length === 0) {
    return [{ name: "Sheet1", celldata: [] }];
  }
  return sheetsList.map((raw, idx) => {
    const sh = (raw || {}) as RawSheetLike;
    const celldata: { r: number; c: number; v: Record<string, unknown> }[] = [];

    if (Array.isArray(sh.data)) {
      sh.data.forEach((row, rIdx) => {
        if (!Array.isArray(row)) return;
        row.forEach((cell, cIdx) => {
          if (!cell) return;
          const norm = normalizeCellValue(cell);
          if (norm) celldata.push({ r: rIdx, c: cIdx, v: norm });
        });
      });
    } else if (Array.isArray(sh.celldata)) {
      for (const entry of sh.celldata) {
        if (!entry || !entry.v) continue;
        const norm = normalizeCellValue(entry.v);
        if (norm) celldata.push({ r: entry.r, c: entry.c, v: norm });
      }
    }

    celldata.sort((a, b) => (a.r !== b.r ? a.r - b.r : a.c - b.c));

    const out: Record<string, unknown> = {
      name: typeof sh.name === "string" && sh.name.trim() ? sh.name : `Sheet${idx + 1}`,
      celldata,
    };
    if (sh.config && typeof sh.config === "object" && Object.keys(sh.config).length > 0) {
      out.config = sh.config;
    }
    return out;
  });
}

/** Builds a canonical fingerprint string so no-op editor updates never trigger auto-save. */
export function buildPageSnapshotKey(params: {
  title: string;
  icon: string;
  contentJson: unknown;
  fallbackTitle?: string;
  fallbackIcon?: string;
}): string {
  const cleanTitle = params.title.trim() || params.fallbackTitle || "Untitled";
  const cleanIcon = params.icon.trim() || params.fallbackIcon || "doc";
  return stableJsonStringify({
    title: cleanTitle,
    icon: cleanIcon,
    content_json: params.contentJson ?? {},
  });
}
