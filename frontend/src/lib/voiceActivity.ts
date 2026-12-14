export interface VadSampleState {
  noiseFloor: number;
  speaking: boolean;
  holdUntil: number;
  level: number;
  inputLevel: number;
  bands: number[];
}

export interface VadMeasurementInput {
  timeSamples: Float32Array;
  freqBins: Uint8Array;
  sampleRate: number;
  fftSize: number;
  now: number;
  livekitAudioLevel?: number;
  /** Optional normalized manual gate [0..1] overriding auto adaptive floor (null = Auto). */
  manualSensitivity?: number | null;
  bandCount?: number;
}

const DEFAULT_BAND_COUNT = 8;

function extractVocalBands(
  freqBins: Uint8Array,
  sampleRate: number,
  fftSize: number,
  bandCount: number
): { bands: number[]; bandMean: number; bandMax: number } {
  const binHz = sampleRate / Math.max(1, fftSize);
  const startBin = Math.max(1, Math.floor(120 / binHz));
  const endBin = Math.min(freqBins.length - 1, Math.ceil(3800 / binHz));
  const totalBins = Math.max(1, endBin - startBin + 1);

  let bandSum = 0;
  let bandMax = 0;
  for (let b = startBin; b <= endBin; b++) {
    const norm = freqBins[b] / 255;
    bandSum += norm;
    if (norm > bandMax) bandMax = norm;
  }
  const bandMean = bandSum / totalBins;

  const bands: number[] = [];
  for (let i = 0; i < bandCount; i++) {
    const lo = startBin + Math.floor((i * totalBins) / bandCount);
    const hi = Math.max(lo, startBin + Math.floor(((i + 1) * totalBins) / bandCount) - 1);
    let peak = 0;
    let sum = 0;
    let count = 0;
    for (let b = lo; b <= hi && b <= endBin; b++) {
      const val = freqBins[b] / 255;
      if (val > peak) peak = val;
      sum += val;
      count++;
    }
    const blended = count > 0 ? peak * 0.65 + (sum / count) * 0.35 : 0;
    bands.push(Number(Math.min(1, blended).toFixed(2)));
  }

  return { bands, bandMean, bandMax };
}

/** Synthesizes dynamic vocal-contour spectrum bands when only a scalar WebRTC level is available. */
export function shapeEnvelopeBands(scalarLevel: number, now: number, bandCount = DEFAULT_BAND_COUNT): number[] {
  const clamped = Math.max(0, Math.min(1, scalarLevel));
  if (clamped <= 0.02) {
    return new Array<number>(bandCount).fill(0);
  }
  const t = now / 95;
  const out: number[] = [];
  for (let i = 0; i < bandCount; i++) {
    const centerBias = 1 - Math.abs(i - (bandCount - 1) / 2) / (bandCount * 0.72);
    const wave = 0.72 + 0.28 * Math.sin(t + i * 1.35);
    out.push(Number(Math.min(1, Math.max(0.14, clamped * centerBias * wave)).toFixed(2)));
  }
  return out;
}

/**
 * Evaluates human-speech voice activity using time-domain RMS, speech-band
 * FFT spectrum (~120Hz-3.8kHz), adaptive noise floor (or manual sensitivity), and hysteresis.
 */
export function evaluateSpeechActivity(
  prev: VadSampleState | undefined,
  input: VadMeasurementInput
): VadSampleState {
  const bandCount = input.bandCount ?? DEFAULT_BAND_COUNT;
  const state: VadSampleState = prev
    ? { ...prev, bands: [...prev.bands] }
    : {
        noiseFloor: 0.006,
        speaking: false,
        holdUntil: 0,
        level: 0,
        inputLevel: 0,
        bands: new Array<number>(bandCount).fill(0),
      };

  const { timeSamples, freqBins, sampleRate, fftSize, now, livekitAudioLevel = 0, manualSensitivity = null } = input;

  let sqSum = 0;
  for (let i = 0; i < timeSamples.length; i++) {
    const s = timeSamples[i];
    sqSum += s * s;
  }
  const timeRms = timeSamples.length > 0 ? Math.sqrt(sqSum / timeSamples.length) : 0;

  const { bands, bandMean, bandMax } = extractVocalBands(freqBins, sampleRate, fftSize, bandCount);
  const rawInputLevel = Math.min(1, Math.max(timeRms * 7.5, bandMean * 1.4, livekitAudioLevel * 2.2));
  state.inputLevel = Number(rawInputLevel.toFixed(2));

  // Slowly adapt background noise floor only when idle in auto mode.
  if (manualSensitivity === null && !state.speaking && timeRms < state.noiseFloor * 1.8 && bandMean < 0.14) {
    const nextFloor = state.noiseFloor * 0.92 + timeRms * 0.08;
    state.noiseFloor = Math.max(0.004, Math.min(0.02, nextFloor));
  }

  let detected = false;
  if (manualSensitivity !== null) {
    // Manual Discord-style sensitivity gate (0.0 .. 1.0 mapped to inputLevel gate)
    const gate = Math.max(0.04, Math.min(0.95, manualSensitivity));
    const sustainGate = Math.max(0.02, gate * 0.72);
    detected = state.speaking ? rawInputLevel >= sustainGate : rawInputLevel >= gate;
  } else {
    const attackRmsThreshold = Math.max(0.016, state.noiseFloor * 2.6);
    const sustainRmsThreshold = Math.max(0.011, state.noiseFloor * 1.7);

    const webAudioAttack =
      (timeRms >= attackRmsThreshold && (bandMean >= 0.08 || bandMax >= 0.22)) ||
      (bandMean >= 0.24 && timeRms >= 0.008);
    const webAudioSustain =
      (timeRms >= sustainRmsThreshold && (bandMean >= 0.04 || bandMax >= 0.14)) ||
      (bandMean >= 0.16 && timeRms >= 0.006);

    const lkSpeech = livekitAudioLevel >= 0.045;
    const lkSustain = livekitAudioLevel >= 0.025;

    detected = state.speaking ? webAudioSustain || lkSustain : webAudioAttack || lkSpeech;
  }

  const hasFreqEnergy = bandMax > 0.04;
  if (detected) {
    state.speaking = true;
    state.holdUntil = now + 240;
    state.level = Math.max(0.28, state.inputLevel);
    state.bands = hasFreqEnergy ? bands : shapeEnvelopeBands(state.level, now, bandCount);
  } else if (state.holdUntil > now) {
    state.speaking = true;
    state.level = Math.max(0.18, Number((state.level * 0.8).toFixed(2)));
    state.bands = hasFreqEnergy
      ? bands.map((v, idx) => Number(Math.max(v, (state.bands[idx] ?? 0) * 0.65).toFixed(2)))
      : shapeEnvelopeBands(state.level, now, bandCount);
  } else {
    state.speaking = false;
    state.holdUntil = 0;
    state.level = 0;
    state.bands = new Array<number>(bandCount).fill(0);
  }

  return state;
}
