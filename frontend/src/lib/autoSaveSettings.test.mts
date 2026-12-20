import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPageSnapshotKey,
  compactSpreadsheetSheets,
  DEFAULT_AUTO_SAVE_SETTINGS,
  normalizeAutoSaveSettings,
  resolveSaveIndicator,
  stableJsonStringify,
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

test("buildPageSnapshotKey and compactSpreadsheetSheets ignore key order and transient grid UI state", () => {
  const k1 = buildPageSnapshotKey({
    title: "Roadmap",
    icon: "doc",
    contentJson: { type: "doc", attrs: { b: 2, a: 1 } },
  });
  const k2 = buildPageSnapshotKey({
    title: "  Roadmap ",
    icon: "doc",
    contentJson: { attrs: { a: 1, b: 2 }, type: "doc" },
  });
  assert.equal(k1, k2);
  assert.equal(stableJsonStringify({ z: 1, a: 2 }), stableJsonStringify({ a: 2, z: 1 }));

  const rawBefore = [{ name: "Sheet1", celldata: [{ r: 0, c: 0, v: { v: "OK", m: "OK" } }] }];
  const rawAfterSelectAndScroll = [
    {
      name: "Sheet1",
      scrollLeft: 120,
      scrollTop: 40,
      luckysheet_select_save: [{ row: [0, 0], column: [0, 0] }],
      data: [[{ v: "OK", m: "OK", bl: 0, it: 0 }]],
    },
  ];
  assert.deepEqual(
    compactSpreadsheetSheets(rawBefore),
    compactSpreadsheetSheets(rawAfterSelectAndScroll)
  );
});
