import assert from "node:assert/strict";
import test from "node:test";

import { INITIAL_SETTING_SWITCH, reduceSettingSwitch, type SettingSwitchEvent } from "./setting-switch.js";

const run = (...events: readonly SettingSwitchEvent[]) => events.reduce(reduceSettingSwitch, INITIAL_SETTING_SWITCH);

test("a failed read leaves the value unknown", () => {
  assert.deepEqual(run({ type: "failed", message: "sin lectura" }), { value: null, phase: "idle", failure: { operation: "load", message: "sin lectura" } });
});

test("a save keeps the confirmed value until the server answers, and on failure", () => {
  const saving = run({ type: "confirmed", value: false }, { type: "save-started" });
  assert.equal(saving.value, false);
  const failed = reduceSettingSwitch(saving, { type: "failed", message: "no se guardó" });
  assert.deepEqual(failed, { value: false, phase: "idle", failure: { operation: "save", message: "no se guardó" } });
});

test("a retry clears the failure and applies what the server confirms", () => {
  const state = run({ type: "confirmed", value: false }, { type: "save-started" }, { type: "failed", message: "x" },
    { type: "save-started" }, { type: "confirmed", value: true });
  assert.deepEqual(state, { value: true, phase: "idle", failure: null });
});
