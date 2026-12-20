import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AUTO_SAVE_SETTINGS,
  normalizeAutoSaveSettings,
  resolveSaveIndicator,
} from "./autoSaveSettings.ts";

test("normalizeAutoSaveSettings clamps invalid delays and preserves booleans", () => {
  const def = normalizeAutoSaveSettings(undefined);
  assert.deepEqual(def, DEFAULT_AUTO_SAVE_SETTINGS);

  const custom = normalizeAutoSaveSettings({
    enabled: false,
    delaySeconds: 10,
    showToastNotification: false,
  });
  assert.equal(custom.enabled, false);
  assert.equal(custom.delaySeconds, 10);
  assert.equal(custom.showToastNotification, false);

  const outOfRange = normalizeAutoSaveSettings({ delaySeconds: 999 });
  assert.equal(outOfRange.delaySeconds, DEFAULT_AUTO_SAVE_SETTINGS.delaySeconds);
});

test("resolveSaveIndicator distinguishes yellow unsaved, green saved, blue saving, and error states", () => {
  const dirtyAuto = resolveSaveIndicator({
    canEdit: true,
    saving: false,
    dirty: true,
    autoSaveEnabled: true,
    delaySeconds: 3,
    lastSaveMode: null,
    savedAt: "",
  });
  assert.equal(dirtyAuto.tone, "yellow");
  assert.ok(dirtyAuto.label.includes("Unsaved"));
  assert.ok(dirtyAuto.label.includes("3s"));

  const dirtyManual = resolveSaveIndicator({
    canEdit: true,
    saving: false,
    dirty: true,
    autoSaveEnabled: false,
    delaySeconds: 5,
    lastSaveMode: null,
    savedAt: "",
  });
  assert.equal(dirtyManual.tone, "yellow");
  assert.ok(dirtyManual.label.includes("Unsaved"));

  const savedAuto = resolveSaveIndicator({
    canEdit: true,
    saving: false,
    dirty: false,
    autoSaveEnabled: true,
    delaySeconds: 3,
    lastSaveMode: "auto",
    savedAt: "2:15 PM",
  });
  assert.equal(savedAuto.tone, "green");
  assert.equal(savedAuto.label, "Auto-saved · 2:15 PM");

  const errored = resolveSaveIndicator({
    canEdit: true,
    saving: false,
    dirty: true,
    autoSaveEnabled: true,
    delaySeconds: 3,
    lastSaveMode: null,
    savedAt: "",
    error: "Network error",
  });
  assert.equal(errored.tone, "red");
});
