import assert from "node:assert/strict";
import test from "node:test";
import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import {
  autoSelectSingleChoiceGroups, componentFreeGroupQuotaMap, effectiveGroupQuota, effectivePackageGroups,
  packageComponentOptionName, packageSlotOptionImagePaths, prunePackageSelections, selectedPackageComponents,
} from "./package-components.js";
import { estimateSelectionWithQuotaMap } from "./capture-selection.js";
import { orderTicketModifiers } from "./capture-ticket-order.js";

const option = (optionId: string, name: string, unitPriceMinor: number, active = true) => ({
  active, imagePath: null, maximumQuantity: null, name, optionId, unitPriceMinor,
});
const group = (groupId: string, name: string, options: readonly ReturnType<typeof option>[], overrides: Partial<MenuModifierGroupV1> = {}): MenuModifierGroupV1 => ({
  active: true, displayOrder: 0, groupId, maximumQuantity: 10, minimumQuantity: 0, name, options, productId: null, ...overrides,
});
const product = (productId: string, name: string, overrides: Partial<MenuProductV1> = {}): MenuProductV1 => ({
  active: true, categoryId: "c", displayOrder: 0, imagePath: null, name, productId, sku: null, stationId: "general",
  tax: null, unit: "pieza", unitPriceMinor: 4000, variants: [], modifierGroupIds: [], ...overrides,
});

const ingredients = group("g-ing", "Ingredientes", [option("o-tomate", "Tomate", 1500), option("o-queso", "Queso", 2000)]);
const dressing = group("g-dress", "Aderezos", [option("o-ranch", "Ranch", 1500)]);
const slotGroup = group("g-slot", "Paquete · Nuevo componente", [option("o-mini", "Mini Pizza", 0)], {
  maximumQuantity: 1, minimumQuantity: 1,
});
const miniPizza = product("p-pizza", "Mini Pizza", {
  modifierGroupIds: ["g-ing", "g-dress"],
  freeModifierGroupCounts: [{ freeQuantity: 2, groupId: "g-ing" }],
});
const packageProduct = product("p-pkg", "Mini Paquete", {
  modifierGroupIds: ["g-slot", "g-ing"],
  freeModifierGroupCounts: [{ freeQuantity: 2, groupId: "g-ing" }],
  package: {
    freeGroups: [{ freeQuantity: 2, groupId: "g-ing", sourceGroupId: "g-ing" }],
    slots: [{ groupId: "g-slot", name: "Nuevo componente", productIds: ["p-pizza"], slotId: "s1" }],
  },
});
const catalogGroups = [ingredients, dressing, slotGroup];
const catalogProducts = [packageProduct, miniPizza];

test("single required slot groups auto-select without forcing a tap", () => {
  assert.deepEqual(autoSelectSingleChoiceGroups([slotGroup, ingredients], {}), { "g-slot": ["o-mini"] });
  const already = { "g-slot": [] as readonly string[] };
  assert.deepEqual(autoSelectSingleChoiceGroups([slotGroup], already), { "g-slot": ["o-mini"] });
  const chosenOther = { "g-slot": ["o-other"] };
  assert.equal(autoSelectSingleChoiceGroups([slotGroup], chosenOther), chosenOther, "an existing pick is never overwritten");
  const twoOptions = group("g-two", "Paquete · Bebida", [option("a", "A", 0), option("b", "B", 0)], { maximumQuantity: 1, minimumQuantity: 1 });
  assert.deepEqual(autoSelectSingleChoiceGroups([twoOptions], {}), {}, "multi-option slots still require a choice");
});

test("effective package groups include the selected component's own modifiers with merged quotas", () => {
  const selections = { "g-slot": ["o-mini"] };
  assert.deepEqual(selectedPackageComponents(packageProduct, catalogProducts, catalogGroups, selections).map((entry) => entry.product.productId), ["p-pizza"]);
  const effective = effectivePackageGroups(packageProduct, catalogProducts, catalogGroups, selections);
  assert.deepEqual(effective.map((entry) => entry.group.groupId), ["g-ing", "g-slot", "g-dress"]);
  assert.deepEqual(effective.map((entry) => entry.quota), [2, 0, 0]);
  const shared = effective.find((entry) => entry.group.groupId === "g-ing")!;
  assert.equal(shared.isPackageGroup, true);
  assert.equal(shared.packageQuota, 2);
  assert.equal(shared.componentQuota, 2);
  assert.deepEqual(shared.componentProductIds, ["p-pizza"]);
  assert.equal(effectiveGroupQuota(shared), 2);
  const componentOnly = effective.find((entry) => entry.group.groupId === "g-dress")!;
  assert.equal(componentOnly.isPackageGroup, false);
  assert.equal(effectiveGroupQuota(componentOnly), 0);
  assert.deepEqual(effectivePackageGroups(packageProduct, catalogProducts, catalogGroups, {}).map((entry) => entry.group.groupId), ["g-ing", "g-slot"]);
});

test("package slot options resolve the component product image", () => {
  const withPhoto = { ...miniPizza, imagePath: "restaurant/products/p/mini-pizza.jpg" };
  const paths = packageSlotOptionImagePaths(packageProduct, [packageProduct, withPhoto], catalogGroups);
  assert.equal(paths.get("g-slot:o-mini"), "restaurant/products/p/mini-pizza.jpg");
  assert.equal(packageSlotOptionImagePaths(packageProduct, [packageProduct], catalogGroups).has("g-slot:o-mini"), false);
});

test("component legacy free ingredient count maps to the first base group", () => {
  const legacy = product("p-legacy", "Mini Pizza", {
    pizzaMode: "custom", baseGroupIds: ["g-ing", "g-dress"], freeIngredientCount: 2, modifierGroupIds: ["g-ing", "g-dress"],
  });
  assert.equal(componentFreeGroupQuotaMap(legacy).get("g-ing"), 2);
  assert.equal(componentFreeGroupQuotaMap(legacy).get("g-dress"), undefined);
  const perGroup = product("p-per", "Mini Pizza", {
    pizzaMode: "custom", baseGroupIds: ["g-ing", "g-dress"], freeIngredientCount: 9,
    freeModifierGroupCounts: [{ freeQuantity: 1, groupId: "g-dress" }], modifierGroupIds: ["g-ing", "g-dress"],
  });
  assert.equal(componentFreeGroupQuotaMap(perGroup).get("g-ing"), undefined);
  assert.equal(componentFreeGroupQuotaMap(perGroup).get("g-dress"), 1);
});

test("web estimate mirrors the server for package component quotas", () => {
  const selections = { "g-slot": ["o-mini"], "g-ing": ["o-tomate", "o-queso"], "g-dress": ["o-ranch"] };
  const effective = effectivePackageGroups(packageProduct, catalogProducts, catalogGroups, selections);
  const quotas = new Map(effective.map((entry) => [entry.group.groupId, effectiveGroupQuota(entry)]));
  assert.equal(estimateSelectionWithQuotaMap(packageProduct, effective.map((entry) => entry.group), quotas, selections, 1), 5500);
  assert.equal(estimateSelectionWithQuotaMap(packageProduct, effective.map((entry) => entry.group), quotas, selections, 2), 11000);
});

test("capture ticket shows component modifiers right after the component choice", () => {
  const modifiers = [
    { groupId: "g-slot", name: "Mini Pizza", optionId: "o-mini", quantity: 1 },
    { groupId: "g-side", name: "Porcion de papas", optionId: "o-side", quantity: 1 },
    { groupId: "g-ing", name: "Champinones", optionId: "o-tomate", quantity: 1 },
    { groupId: "g-dress", name: "Ranch", optionId: "o-ranch", quantity: 1 },
  ];
  const ordered = orderTicketModifiers(packageProduct, { modifierGroups: catalogGroups, products: catalogProducts }, modifiers);
  assert.deepEqual(ordered.map((entry) => [entry.modifier.name, entry.colon]), [
    ["Mini Pizza", true],
    ["Champinones", false],
    ["Ranch", false],
    ["Porcion de papas", false],
  ]);
  assert.deepEqual(orderTicketModifiers(undefined, null, modifiers).map((entry) => entry.modifier.name),
    modifiers.map((modifier) => modifier.name));
});

test("switching or clearing a component prunes its stale modifier selections", () => {
  const selections = { "g-slot": ["o-mini"], "g-ing": ["o-tomate"], "g-dress": ["o-ranch"] };
  assert.deepEqual(prunePackageSelections(packageProduct, catalogProducts, catalogGroups, selections), selections);
  const cleared = prunePackageSelections(packageProduct, catalogProducts, catalogGroups, { "g-slot": [], "g-ing": ["o-tomate"], "g-dress": ["o-ranch"] });
  assert.deepEqual(cleared, { "g-slot": [], "g-ing": ["o-tomate"] });
  assert.equal(packageComponentOptionName("  Mini Pizza  "), "Mini Pizza");
  assert.equal(packageComponentOptionName("   "), "Producto");
});
