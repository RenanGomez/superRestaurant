import assert from "node:assert/strict";
import test from "node:test";

import { isCurrentSettingsSection, visibleSettingsSections } from "./settings-sections.js";

test("Sistema is listed only with system administration access", () => {
  const labels = (access: boolean) => visibleSettingsSections(access).map((section) => section.label);
  assert.deepEqual(labels(false), ["General", "Clientes", "Entregas", "Conexión", "Cuenta"]);
  assert.deepEqual(labels(true), ["General", "Clientes", "Entregas", "Conexión", "Cuenta", "Sistema"]);
});

test("exactly one section is current, General on the index", () => {
  const current = (path: string) => visibleSettingsSections(true).filter((section) => isCurrentSettingsSection(path, section.href)).map((section) => section.label);
  assert.deepEqual(current("/app/settings"), ["General"]);
  assert.deepEqual(current("/app/settings/entregas"), ["Entregas"]);
});
