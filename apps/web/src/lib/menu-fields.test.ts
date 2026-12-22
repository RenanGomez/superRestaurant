import assert from "node:assert/strict";
import test from "node:test";
import { MENU_FIELD_AUXILIARY_CLASS, MENU_FIELD_CONTROL_CLASS, MENU_FIELD_LABEL_CLASS, stationValues, unitOptions } from "./menu-fields.js";

test("field layout constants define compact labels and responsive controls", () => {
  assert.match(MENU_FIELD_LABEL_CLASS, /min-h-5/);
  assert.match(MENU_FIELD_CONTROL_CLASS, /min-h-11/);
  assert.match(MENU_FIELD_CONTROL_CLASS, /h-11/);
  assert.doesNotMatch(MENU_FIELD_CONTROL_CLASS, /lg:h-9/);
  assert.doesNotMatch(MENU_FIELD_AUXILIARY_CLASS, /min-h-4/);
});

test("unit list is fixed and keeps an unknown stored unit as an extra selected option", () => {
  assert.deepEqual(unitOptions("pieza").map((option) => option.value),
    ["pieza", "porción", "orden", "rebanada", "paquete", "g", "kg", "ml", "L"]);
  const legacy = unitOptions("cubeta");
  assert.equal(legacy.length, 10);
  assert.deepEqual(legacy[9], { label: "cubeta", value: "cubeta" });
});

test("station values are distinct, trimmed, include general first and the current value", () => {
  assert.deepEqual(stationValues(["pizzas", "barra", "pizzas", " "], "cocina"), ["general", "barra", "cocina", "pizzas"]);
  assert.deepEqual(stationValues([], "general"), ["general"]);
});

import { invalidPresetNameIds } from "./menu-fields.js";

test("preset names reject blanks and trimmed case-insensitive duplicates", () => {
  assert.deepEqual([...invalidPresetNameIds([{ id: "a", name: "  " }, { id: "b", name: " Grande " }, { id: "c", name: "grande" }, { id: "d", name: "Chica" }])], ["a", "b", "c"]);
  assert.equal(invalidPresetNameIds([{ id: "a", name: "Chica" }]).size, 0);
});
