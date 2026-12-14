import test from "node:test";
import assert from "node:assert/strict";
import {
  VOICE_DSP_PRESETS,
  applyVoicePreset,
  computeClarityStages,
  computeRmsDbfs,
  evaluateNoiseGateGain,
  resolveDspChainConfig,
} from "./voiceDsp.ts";
import { DEFAULT_VOICE_PREFS } from "./voiceSounds.ts";

test("applyVoicePreset maps studio, clarity, balanced, and raw presets accurately", () => {
  const studio = applyVoicePreset(DEFAULT_VOICE_PREFS, "studio");
  assert.equal(studio.audioPreset, "studio");
  assert.equal(studio.dspEnabled, true);
  assert.equal(studio.noiseGateEnabled, true);
  assert.equal(studio.clarityGainDb, 4.8);

  const raw = applyVoicePreset(studio, "raw");
  assert.equal(raw.audioPreset, "raw");
  assert.equal(raw.dspEnabled, false);
  assert.equal(raw.clarityBoost, false);
  assert.equal(raw.compressorEnabled, false);
  assert.deepEqual(computeClarityStages(raw), ["Bypassed (Raw Mic)"]);
  assert.equal(VOICE_DSP_PRESETS.length, 4);
});

test("resolveDspChainConfig computes clamped high-pass, clarity EQ, and compressor targets", () => {
  const cfg = resolveDspChainConfig({
    ...DEFAULT_VOICE_PREFS,
    audioPreset: "clarity",
    dspEnabled: true,
    highPassFilter: true,
    clarityBoost: true,
    clarityGainDb: 99, // clamps at 6 dB
    compressorEnabled: true,
    noiseGateEnabled: true,
    noiseGateDb: -10, // clamps at -25 dB
  });

  assert.equal(cfg.enabled, true);
  assert.equal(cfg.highPassHz, 90);
  assert.equal(cfg.clarityGainDb, 6);
  assert.equal(cfg.mudCutDb, -2.8);
  assert.equal(cfg.noiseGateThresholdDb, -25);
  assert.equal(cfg.compressorRatio, 3.2);
});

test("computeRmsDbfs and evaluateNoiseGateGain apply soft hysteresis cleanly", () => {
  const silence = new Float32Array(256);
  assert.equal(computeRmsDbfs(silence), -96);

  const loud = new Float32Array(256).fill(0.5);
  const db = computeRmsDbfs(loud);
  assert.ok(db > -7 && db < -5);

  const openDecision = evaluateNoiseGateGain(-38, -48, false, 0, 1000);
  assert.equal(openDecision.open, true);
  assert.equal(openDecision.targetGain, 1);
  assert.equal(openDecision.holdUntilMs, 1220);

  // Within hold window stays open
  const holdDecision = evaluateNoiseGateGain(-62, -48, true, 1220, 1100);
  assert.equal(holdDecision.open, true);

  // Past hold window & below close hysteresis drops smoothly to attenuated floor
  const closedDecision = evaluateNoiseGateGain(-62, -48, true, 1220, 1500, 0.06);
  assert.equal(closedDecision.open, false);
  assert.equal(closedDecision.targetGain, 0.06);
});
