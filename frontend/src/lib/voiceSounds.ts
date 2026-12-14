export type DiscordToneKind = "mute" | "unmute" | "deafen" | "undeafen" | "join" | "leave";

export type VoiceAudioPresetId = "balanced" | "clarity" | "studio" | "raw";

export interface VoiceAudioPrefs {
  inputDeviceId: string;
  outputDeviceId: string;
  videoDeviceId: string;
  outputVolume: number; // 0..100
  autoSensitivity: boolean;
  manualSensitivity: number; // 0.05..0.90
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  soundEffects: boolean;
  audioPreset: VoiceAudioPresetId;
  dspEnabled: boolean;
  highPassFilter: boolean;
  clarityBoost: boolean;
  clarityGainDb: number; // 0..6 dB around 3.0 kHz
  compressorEnabled: boolean;
  noiseGateEnabled: boolean;
  noiseGateDb: number; // -65..-25 dB soft floor gate
}

export const DEFAULT_VOICE_PREFS: VoiceAudioPrefs = {
  inputDeviceId: "",
  outputDeviceId: "",
  videoDeviceId: "",
  outputVolume: 100,
  autoSensitivity: true,
  manualSensitivity: 0.25,
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  soundEffects: true,
  audioPreset: "clarity",
  dspEnabled: true,
  highPassFilter: true,
  clarityBoost: true,
  clarityGainDb: 3.5,
  compressorEnabled: true,
  noiseGateEnabled: false,
  noiseGateDb: -50,
};

const PREFS_KEY = "nexus_voice_audio_prefs_v1";

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function loadVoicePrefs(): VoiceAudioPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_VOICE_PREFS };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_VOICE_PREFS };
    const parsed = JSON.parse(raw) as Partial<VoiceAudioPrefs>;
    const merged: VoiceAudioPrefs = {
      ...DEFAULT_VOICE_PREFS,
      ...parsed,
      outputVolume: clampNumber(parsed.outputVolume, 0, 100, DEFAULT_VOICE_PREFS.outputVolume),
      manualSensitivity: clampNumber(parsed.manualSensitivity, 0.05, 0.9, DEFAULT_VOICE_PREFS.manualSensitivity),
      clarityGainDb: clampNumber(parsed.clarityGainDb, 0, 6, DEFAULT_VOICE_PREFS.clarityGainDb),
      noiseGateDb: clampNumber(parsed.noiseGateDb, -65, -25, DEFAULT_VOICE_PREFS.noiseGateDb),
    };
    if (
      merged.audioPreset !== "balanced" &&
      merged.audioPreset !== "clarity" &&
      merged.audioPreset !== "studio" &&
      merged.audioPreset !== "raw"
    ) {
      merged.audioPreset = DEFAULT_VOICE_PREFS.audioPreset;
    }
    return merged;
  } catch {
    return { ...DEFAULT_VOICE_PREFS };
  }
}

export function saveVoicePrefs(prefs: VoiceAudioPrefs) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage limits
  }
}

let toneCtx: AudioContext | null = null;

function scheduleChimeStep(ctx: AudioContext, freq: number, delaySec: number, durSec: number, gainPeak = 0.06) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const startAt = ctx.currentTime + delaySec;
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(gainPeak, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durSec);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + durSec + 0.02);
}

/** Synthesizes crisp, subtle Discord-style Web Audio chimes for voice state transitions. */
export function playDiscordTone(kind: DiscordToneKind, enabled = true) {
  if (!enabled || typeof window === "undefined") return;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    if (!toneCtx || toneCtx.state === "closed") {
      toneCtx = new AudioCtx();
    }
    if (toneCtx.state === "suspended") {
      toneCtx.resume().catch(() => {});
    }

    switch (kind) {
      case "mute":
        scheduleChimeStep(toneCtx, 520, 0, 0.09);
        scheduleChimeStep(toneCtx, 380, 0.06, 0.11);
        break;
      case "unmute":
        scheduleChimeStep(toneCtx, 420, 0, 0.08);
        scheduleChimeStep(toneCtx, 620, 0.055, 0.11);
        break;
      case "deafen":
        scheduleChimeStep(toneCtx, 460, 0, 0.09);
        scheduleChimeStep(toneCtx, 310, 0.065, 0.13);
        break;
      case "undeafen":
        scheduleChimeStep(toneCtx, 360, 0, 0.08);
        scheduleChimeStep(toneCtx, 560, 0.06, 0.12);
        break;
      case "join":
        scheduleChimeStep(toneCtx, 523.25, 0, 0.09);
        scheduleChimeStep(toneCtx, 659.25, 0.065, 0.12);
        scheduleChimeStep(toneCtx, 783.99, 0.13, 0.15);
        break;
      case "leave":
        scheduleChimeStep(toneCtx, 523.25, 0, 0.09);
        scheduleChimeStep(toneCtx, 392.0, 0.07, 0.14);
        break;
    }
  } catch {
    // ignore autoplay restriction before first user gesture
  }
}
