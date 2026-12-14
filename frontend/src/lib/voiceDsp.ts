import type { AudioProcessorOptions, Track, TrackProcessor } from "livekit-client";
import type { VoiceAudioPrefs, VoiceAudioPresetId } from "./voiceSounds";

export interface VoiceDspPresetMeta {
  id: VoiceAudioPresetId;
  label: string;
  tagline: string;
  patch: Pick<
    VoiceAudioPrefs,
    | "audioPreset"
    | "dspEnabled"
    | "highPassFilter"
    | "clarityBoost"
    | "clarityGainDb"
    | "compressorEnabled"
    | "noiseGateEnabled"
    | "noiseGateDb"
  >;
}

export const VOICE_DSP_PRESETS: VoiceDspPresetMeta[] = [
  {
    id: "balanced",
    label: "Balanced",
    tagline: "Warm rumble cut & limiter",
    patch: {
      audioPreset: "balanced",
      dspEnabled: true,
      highPassFilter: true,
      clarityBoost: true,
      clarityGainDb: 2.0,
      compressorEnabled: true,
      noiseGateEnabled: false,
      noiseGateDb: -54,
    },
  },
  {
    id: "clarity",
    label: "Vocal Clarity",
    tagline: "Crisp speech + gentle gate",
    patch: {
      audioPreset: "clarity",
      dspEnabled: true,
      highPassFilter: true,
      clarityBoost: true,
      clarityGainDb: 3.5,
      compressorEnabled: true,
      noiseGateEnabled: true,
      noiseGateDb: -50,
    },
  },
  {
    id: "studio",
    label: "Studio",
    tagline: "Broadcast EQ + tight noise gate",
    patch: {
      audioPreset: "studio",
      dspEnabled: true,
      highPassFilter: true,
      clarityBoost: true,
      clarityGainDb: 4.8,
      compressorEnabled: true,
      noiseGateEnabled: true,
      noiseGateDb: -46,
    },
  },
  {
    id: "raw",
    label: "Raw Mic",
    tagline: "Bypass Web Audio DSP filters",
    patch: {
      audioPreset: "raw",
      dspEnabled: false,
      highPassFilter: false,
      clarityBoost: false,
      clarityGainDb: 0,
      compressorEnabled: false,
      noiseGateEnabled: false,
      noiseGateDb: -55,
    },
  },
];

export interface ResolvedDspChainConfig {
  enabled: boolean;
  highPassHz: number;
  mudCutDb: number;
  clarityFreqHz: number;
  clarityGainDb: number;
  airShelfLowpassHz: number;
  compressorThresholdDb: number;
  compressorRatio: number;
  makeupGainLinear: number;
  noiseGateEnabled: boolean;
  noiseGateThresholdDb: number;
  noiseGateFloorLinear: number;
}

export interface NoiseGateDecision {
  open: boolean;
  targetGain: number;
  holdUntilMs: number;
}

export interface VoiceDspLiveStats {
  active: boolean;
  stages: string[];
  gateOpen: boolean;
  inputDbfs: number;
  reductionDb: number;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

export function applyVoicePreset(prefs: VoiceAudioPrefs, presetId: VoiceAudioPresetId): VoiceAudioPrefs {
  const preset = VOICE_DSP_PRESETS.find((p) => p.id === presetId) ?? VOICE_DSP_PRESETS[0];
  return {
    ...prefs,
    ...preset.patch,
  };
}

export function resolveDspChainConfig(prefs: VoiceAudioPrefs): ResolvedDspChainConfig {
  if (!prefs.dspEnabled) {
    return {
      enabled: false,
      highPassHz: 20,
      mudCutDb: 0,
      clarityFreqHz: 3000,
      clarityGainDb: 0,
      airShelfLowpassHz: 20000,
      compressorThresholdDb: 0,
      compressorRatio: 1,
      makeupGainLinear: 1,
      noiseGateEnabled: false,
      noiseGateThresholdDb: -65,
      noiseGateFloorLinear: 1,
    };
  }

  const clarityDb = prefs.clarityBoost ? clamp(prefs.clarityGainDb, 0, 6) : 0;
  const mudCutDb = prefs.clarityBoost ? -Math.min(2.8, Number((clarityDb * 0.55).toFixed(2))) : 0;
  const highPassHz = prefs.audioPreset === "studio" ? 100 : prefs.audioPreset === "clarity" ? 90 : 85;
  const clarityFreqHz = prefs.audioPreset === "studio" ? 3200 : 3000;
  const isStudio = prefs.audioPreset === "studio";

  return {
    enabled: true,
    highPassHz: prefs.highPassFilter ? highPassHz : 20,
    mudCutDb,
    clarityFreqHz,
    clarityGainDb: clarityDb,
    airShelfLowpassHz: 14500,
    compressorThresholdDb: isStudio ? -24 : -20,
    compressorRatio: isStudio ? 4.5 : 3.2,
    makeupGainLinear: prefs.compressorEnabled ? (isStudio ? 1.18 : 1.1) : 1.0,
    noiseGateEnabled: Boolean(prefs.noiseGateEnabled),
    noiseGateThresholdDb: clamp(prefs.noiseGateDb, -65, -25),
    noiseGateFloorLinear: 0.06, // ~ -24 dB smooth floor so word tails stay natural
  };
}

export function computeClarityStages(prefs: VoiceAudioPrefs): string[] {
  if (!prefs.dspEnabled) return ["Bypassed (Raw Mic)"];
  const stages: string[] = [];
  if (prefs.highPassFilter) {
    const hz = prefs.audioPreset === "studio" ? 100 : prefs.audioPreset === "clarity" ? 90 : 85;
    stages.push(`${hz} Hz High-Pass`);
  }
  if (prefs.clarityBoost && prefs.clarityGainDb > 0) {
    stages.push(`+${prefs.clarityGainDb.toFixed(1)} dB Clarity`);
  }
  if (prefs.compressorEnabled) {
    stages.push("Studio Limiter");
  }
  if (prefs.noiseGateEnabled) {
    stages.push(`Gate ${Math.round(prefs.noiseGateDb)} dB`);
  }
  return stages.length > 0 ? stages : ["Unity Pass"];
}

export function computeRmsDbfs(samples: Float32Array): number {
  if (samples.length === 0) return -96;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 0.000015) return -96;
  return Math.max(-96, Math.min(0, 20 * Math.log10(rms)));
}

export function evaluateNoiseGateGain(
  inputDbfs: number,
  thresholdDb: number,
  currentlyOpen: boolean,
  holdUntilMs: number,
  nowMs: number,
  floorLinear = 0.06
): NoiseGateDecision {
  // 4 dB hysteresis avoids choppy chattering on quiet consonants
  const openThreshold = clamp(thresholdDb, -65, -25);
  const closeThreshold = openThreshold - 4;
  if (inputDbfs >= openThreshold) {
    return {
      open: true,
      targetGain: 1.0,
      holdUntilMs: nowMs + 220,
    };
  }
  if (currentlyOpen && (inputDbfs >= closeThreshold || nowMs < holdUntilMs)) {
    return {
      open: true,
      targetGain: 1.0,
      holdUntilMs,
    };
  }
  return {
    open: false,
    targetGain: clamp(floorLinear, 0.02, 1),
    holdUntilMs: 0,
  };
}

/**
 * Pure open-source Web Audio API voice clarity processor implementing LiveKit's TrackProcessor.
 * Signal path:
 *   rawMic -> HighPass (85-100 Hz) -> Room De-Mud (-2 dB @ 240 Hz) -> Vocal Clarity (+3 kHz EQ)
 *          -> Air Lowpass (14.5 kHz) -> DynamicsCompressor -> MakeupGain -> Soft Noise Gate -> Destination
 */
export class OpenWorkVoiceDspProcessor implements TrackProcessor<Track.Kind.Audio, AudioProcessorOptions> {
  readonly name = "openwork-web-audio-dsp";
  processedTrack?: MediaStreamTrack;

  private prefs: VoiceAudioPrefs;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private hpf: BiquadFilterNode | null = null;
  private mudCut: BiquadFilterNode | null = null;
  private clarityEq: BiquadFilterNode | null = null;
  private airLowpass: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private makeupGain: GainNode | null = null;
  private gateAnalyser: AnalyserNode | null = null;
  private gateGain: GainNode | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;
  private gateTimer: ReturnType<typeof setInterval> | null = null;
  private gateSampleBuf: Float32Array<ArrayBuffer> | null = null;
  private gateOpen = true;
  private gateHoldUntilMs = 0;
  private lastInputDbfs = -96;

  constructor(initialPrefs: VoiceAudioPrefs) {
    this.prefs = { ...initialPrefs };
  }

  async init(opts: AudioProcessorOptions): Promise<void> {
    this.teardownGraph();
    this.ctx = opts.audioContext;
    if (this.ctx.state === "suspended") {
      await this.ctx.resume().catch(() => {});
    }

    const stream = new MediaStream([opts.track]);
    this.source = this.ctx.createMediaStreamSource(stream);

    this.hpf = this.ctx.createBiquadFilter();
    this.hpf.type = "highpass";
    this.hpf.Q.value = 0.707;

    this.mudCut = this.ctx.createBiquadFilter();
    this.mudCut.type = "peaking";
    this.mudCut.frequency.value = 240;
    this.mudCut.Q.value = 1.05;

    this.clarityEq = this.ctx.createBiquadFilter();
    this.clarityEq.type = "peaking";
    this.clarityEq.Q.value = 1.1;

    this.airLowpass = this.ctx.createBiquadFilter();
    this.airLowpass.type = "lowpass";
    this.airLowpass.Q.value = 0.707;

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.knee.value = 16;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.18;

    this.makeupGain = this.ctx.createGain();
    this.gateAnalyser = this.ctx.createAnalyser();
    this.gateAnalyser.fftSize = 256;
    this.gateSampleBuf = new Float32Array(new ArrayBuffer(this.gateAnalyser.fftSize * 4));

    this.gateGain = this.ctx.createGain();
    this.gateGain.gain.value = 1.0;

    this.destination = this.ctx.createMediaStreamDestination();

    this.source
      .connect(this.hpf)
      .connect(this.mudCut)
      .connect(this.clarityEq)
      .connect(this.airLowpass)
      .connect(this.compressor)
      .connect(this.makeupGain);

    this.makeupGain.connect(this.gateAnalyser);
    this.makeupGain.connect(this.gateGain);
    this.gateGain.connect(this.destination);

    this.processedTrack = this.destination.stream.getAudioTracks()[0];
    this.applyParameters();
    this.startGateLoop();
  }

  async restart(opts: AudioProcessorOptions): Promise<void> {
    await this.init(opts);
  }

  async destroy(): Promise<void> {
    this.teardownGraph();
  }

  updatePrefs(nextPrefs: VoiceAudioPrefs) {
    this.prefs = { ...nextPrefs };
    this.applyParameters();
  }

  getLiveStats(): VoiceDspLiveStats {
    const compReduction = this.compressor ? Math.abs(this.compressor.reduction || 0) : 0;
    return {
      active: Boolean(this.processedTrack && this.prefs.dspEnabled),
      stages: computeClarityStages(this.prefs),
      gateOpen: this.gateOpen,
      inputDbfs: Math.round(this.lastInputDbfs),
      reductionDb: Number(compReduction.toFixed(1)),
    };
  }

  private applyParameters() {
    if (!this.ctx || !this.hpf || !this.mudCut || !this.clarityEq || !this.airLowpass || !this.compressor || !this.makeupGain || !this.gateGain) {
      return;
    }
    const cfg = resolveDspChainConfig(this.prefs);
    const now = this.ctx.currentTime;
    const tc = 0.025;

    this.hpf.frequency.setTargetAtTime(cfg.highPassHz, now, tc);
    this.mudCut.gain.setTargetAtTime(cfg.mudCutDb, now, tc);
    this.clarityEq.frequency.setTargetAtTime(cfg.clarityFreqHz, now, tc);
    this.clarityEq.gain.setTargetAtTime(cfg.clarityGainDb, now, tc);
    this.airLowpass.frequency.setTargetAtTime(cfg.airShelfLowpassHz, now, tc);

    if (cfg.enabled && this.prefs.compressorEnabled) {
      this.compressor.threshold.setTargetAtTime(cfg.compressorThresholdDb, now, tc);
      this.compressor.ratio.setTargetAtTime(cfg.compressorRatio, now, tc);
      this.makeupGain.gain.setTargetAtTime(cfg.makeupGainLinear, now, tc);
    } else {
      this.compressor.threshold.setTargetAtTime(0, now, tc);
      this.compressor.ratio.setTargetAtTime(1, now, tc);
      this.makeupGain.gain.setTargetAtTime(1, now, tc);
    }

    if (!cfg.noiseGateEnabled) {
      this.gateOpen = true;
      this.gateGain.gain.setTargetAtTime(1.0, now, tc);
    }
  }

  private startGateLoop() {
    if (this.gateTimer) {
      clearInterval(this.gateTimer);
      this.gateTimer = null;
    }
    this.gateTimer = setInterval(() => {
      if (!this.ctx || !this.gateAnalyser || !this.gateSampleBuf || !this.gateGain) return;
      this.gateAnalyser.getFloatTimeDomainData(this.gateSampleBuf);
      const dbfs = computeRmsDbfs(this.gateSampleBuf);
      this.lastInputDbfs = dbfs;
      const cfg = resolveDspChainConfig(this.prefs);
      if (!cfg.noiseGateEnabled) {
        this.gateOpen = true;
        return;
      }
      const decision = evaluateNoiseGateGain(
        dbfs,
        cfg.noiseGateThresholdDb,
        this.gateOpen,
        this.gateHoldUntilMs,
        Date.now(),
        cfg.noiseGateFloorLinear
      );
      this.gateOpen = decision.open;
      this.gateHoldUntilMs = decision.holdUntilMs;
      this.gateGain.gain.setTargetAtTime(decision.targetGain, this.ctx.currentTime, decision.open ? 0.012 : 0.09);
    }, 35);
  }

  private teardownGraph() {
    if (this.gateTimer) {
      clearInterval(this.gateTimer);
      this.gateTimer = null;
    }
    this.source?.disconnect();
    this.hpf?.disconnect();
    this.mudCut?.disconnect();
    this.clarityEq?.disconnect();
    this.airLowpass?.disconnect();
    this.compressor?.disconnect();
    this.makeupGain?.disconnect();
    this.gateAnalyser?.disconnect();
    this.gateGain?.disconnect();
    this.destination?.disconnect();
    this.processedTrack?.stop();

    this.source = null;
    this.hpf = null;
    this.mudCut = null;
    this.clarityEq = null;
    this.airLowpass = null;
    this.compressor = null;
    this.makeupGain = null;
    this.gateAnalyser = null;
    this.gateGain = null;
    this.destination = null;
    this.processedTrack = undefined;
    this.gateSampleBuf = null;
  }
}
