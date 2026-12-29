import assert from "node:assert/strict";
import test from "node:test";
import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { applyPackageConfig, emptyPackageConfig, freeGroupQuantityMap, hasPizzaAndPackage, newPackageFreeGroup, normalizePackageCatalog, normalizePackageProduct, packageConfigOf, packageDraftIssue } from "./menu-packages.js";

let seq = 0;
const newId = (): string => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
const product = (productId: string, name: string, active = true): MenuProductV1 => ({
  active, categoryId: "c", displayOrder: 0, imagePath: null, name, productId, sku: null, stationId: "general",
  tax: null, unit: "pieza", unitPriceMinor: 100, variants: [],
});
const option = (optionId: string, name: string, unitPriceMinor: number) => ({
  active: true, imagePath: null, maximumQuantity: null, name, optionId, unitPriceMinor,
});
const group = (groupId: string, name: string, options: readonly ReturnType<typeof option>[]): MenuModifierGroupV1 => ({
  active: true, displayOrder: 0, groupId, maximumQuantity: 10, minimumQuantity: 0, name, options, productId: null,
});

const target = product("p-target", "Mini Paquete");
const drinks = product("p-drink", "Refresco");
const pizza = product("p-pizza", "Mini Pizza");
const sides = product("p-sides", "Papas");
const ingredients = group("g-ing", "Ingredientes", [option("o1", "Tomate", 1500), option("o2", "Queso", 2000)]);
const dressing = group("g-dress", "Aderezos", [option("o3", "Ranch", 1500)]);
const slotDrink = newId();
const slotPizza = newId();
const freeIngredients = newId();
const freeDressing = newId();

test("applying a package creates required zero-price component groups and keeps source groups with free quotas", () => {
  const draft = {
    freeGroups: [
      { freeQuantity: 2, groupId: freeIngredients, sourceGroupId: "g-ing" },
      { freeQuantity: 1, groupId: freeDressing, sourceGroupId: "g-dress" },
    ],
    slots: [
      { groupId: slotDrink, name: "Refresco", productIds: ["p-drink", "p-target"], slotId: "s1" },
      { groupId: slotPizza, name: "Pizza", productIds: ["p-pizza", "p-sides", "p-drink"], slotId: "s2" },
    ],
  };
  assert.equal(packageDraftIssue(draft), null);
  const applied = applyPackageConfig(target, [target, drinks, pizza, sides], [ingredients, dressing], draft, newId);
  assert.equal(applied.groups.length, 4, "source groups stay plus the two generated component groups");
  assert.equal(applied.groups.some((entry) => entry.groupId === freeIngredients), false, "no free copy group is created");
  assert.deepEqual(applied.product.modifierGroupIds, [slotDrink, slotPizza, "g-ing", "g-dress"]);
  assert.deepEqual(applied.product.package, {
    freeGroups: [
      { freeQuantity: 2, groupId: "g-ing", sourceGroupId: "g-ing" },
      { freeQuantity: 1, groupId: "g-dress", sourceGroupId: "g-dress" },
    ],
    slots: draft.slots,
  });
  assert.deepEqual(applied.product.freeModifierGroupCounts, [
    { freeQuantity: 2, groupId: "g-ing" },
    { freeQuantity: 1, groupId: "g-dress" },
  ]);
  const drinkGroup = applied.groups.find((entry) => entry.groupId === slotDrink)!;
  assert.equal(drinkGroup.minimumQuantity, 1);
  assert.equal(drinkGroup.maximumQuantity, 1);
  assert.deepEqual(drinkGroup.options.map((entry) => [entry.name, entry.unitPriceMinor]), [["Refresco", 0]]);
  assert.equal(drinkGroup.name, "Paquete · Refresco");
  assert.equal(drinkGroup.productId, "p-target");
  // The source groups keep their real prices for capture; the quota lives on the product.
  assert.deepEqual(applied.groups.find((entry) => entry.groupId === "g-ing")?.options.map((entry) => entry.unitPriceMinor), [1500, 2000]);
  assert.equal(ingredients.options[0]?.unitPriceMinor, 1500);
});

test("newPackageFreeGroup references the source group directly", () => {
  assert.deepEqual(newPackageFreeGroup("g-ing", 2), { freeQuantity: 2, groupId: "g-ing", sourceGroupId: "g-ing" });
});

test("re-applying replaces only the previous package groups and removes dropped components", () => {
  const first = applyPackageConfig(target, [target, drinks, pizza], [ingredients], {
    freeGroups: [{ freeQuantity: 1, groupId: freeIngredients, sourceGroupId: "g-ing" }],
    slots: [{ groupId: slotDrink, name: "Refresco", productIds: ["p-drink"], slotId: "s1" }],
  }, newId);
  const manual = group("g-manual", "Manual", [option("m1", "Manual", 500)]);
  const withManual = { ...first.product, modifierGroupIds: [...(first.product.modifierGroupIds ?? []), "g-manual"] };
  const second = applyPackageConfig(withManual, [target, drinks, pizza], [...first.groups, manual], {
    freeGroups: [],
    slots: [{ groupId: slotPizza, name: "Pizza", productIds: ["p-pizza"], slotId: "s2" }],
  }, newId);
  assert.deepEqual(second.groups.map((entry) => entry.groupId).sort(), ["g-ing", "g-manual", slotPizza].sort());
  assert.deepEqual(second.product.modifierGroupIds, ["g-manual", slotPizza]);
  assert.equal(second.product.freeModifierGroupCounts, undefined, "dropped package quota is removed");
  assert.equal(packageConfigOf(second.product).slots[0]?.name, "Pizza");
  const cleared = applyPackageConfig(second.product, [target, drinks, pizza], second.groups, emptyPackageConfig(), newId);
  assert.deepEqual(cleared.product.modifierGroupIds, ["g-manual"]);
  assert.equal(cleared.product.package, undefined);
  assert.deepEqual(cleared.groups.map((entry) => entry.groupId).sort(), ["g-ing", "g-manual"].sort());
});

test("package draft validation reports missing components and empty slots", () => {
  assert.notEqual(packageDraftIssue(emptyPackageConfig()), null);
  assert.match(packageDraftIssue({ freeGroups: [], slots: [{ groupId: "g", name: "Pizza", productIds: [], slotId: "s" }] }) ?? "", /Elige al menos un producto/);
  assert.notEqual(packageDraftIssue({ freeGroups: [{ freeQuantity: 0, groupId: "g", sourceGroupId: "s" }], slots: [{ groupId: "g2", name: "Pizza", productIds: ["p"], slotId: "s" }] }), null);
  assert.match(packageDraftIssue({ freeGroups: [], slots: [] }) ?? "", /componente o un cupo/);
  assert.equal(packageDraftIssue({ freeGroups: [{ freeQuantity: 2, groupId: "g", sourceGroupId: "s" }], slots: [] }), null, "free-group-only drafts apply to ordinary products");
  assert.notEqual(packageDraftIssue({ freeGroups: [{ freeQuantity: 1, groupId: "g", sourceGroupId: "s" }, { freeQuantity: 1, groupId: "g2", sourceGroupId: "s" }], slots: [] }), null, "a source group can only be added once");
});

test("applying a free-group-only draft keeps the product as a product and assigns the source group", () => {
  const applied = applyPackageConfig(target, [target, drinks], [ingredients], {
    freeGroups: [{ freeQuantity: 2, groupId: freeIngredients, sourceGroupId: "g-ing" }],
    slots: [],
  }, newId);
  assert.deepEqual(applied.product.modifierGroupIds, ["g-ing"]);
  assert.deepEqual(applied.product.package, { freeGroups: [{ freeQuantity: 2, groupId: "g-ing", sourceGroupId: "g-ing" }], slots: [] });
  assert.deepEqual(applied.product.freeModifierGroupCounts, [{ freeQuantity: 2, groupId: "g-ing" }]);
  assert.deepEqual(applied.groups.map((entry) => entry.groupId), ["g-ing"], "the catalog keeps the source group only");
});

test("freeGroupQuantityMap maps source groups for packages and Pizza V2 group quotas", () => {
  const withPackage = {
    ...target,
    package: {
      freeGroups: [
        { freeQuantity: 2, groupId: "g-free-a", sourceGroupId: "g-a" },
        { freeQuantity: 1, groupId: "g-free-b", sourceGroupId: "g-b" },
      ],
      slots: [],
    },
  };
  const packageMap = freeGroupQuantityMap(withPackage);
  assert.deepEqual([...packageMap.entries()].sort(), [["g-a", 2], ["g-b", 1]]);
  const withPizza = { ...target, freeModifierGroupCounts: [{ freeQuantity: 3, groupId: "g-choice" }, { freeQuantity: 0, groupId: "g-zero" }] };
  assert.deepEqual([...freeGroupQuantityMap(withPizza).entries()], [["g-choice", 3]]);
  const combined = { ...withPizza, package: { freeGroups: [{ freeQuantity: 2, groupId: "g-choice", sourceGroupId: "g-choice" }, { freeQuantity: 1, groupId: "g-free-b", sourceGroupId: "g-b" }], slots: [] } };
  assert.deepEqual([...freeGroupQuantityMap(combined).entries()].sort(), [["g-choice", 3], ["g-b", 1]]);
});

test("normalizePackageProduct strips pizza fields, removes legacy free copies and keeps source groups with quotas", () => {
  const legacyPizza: MenuProductV1 = {
    ...target,
    pizzaMode: "custom",
    freeIngredientCount: 2,
    baseGroupIds: ["g-base", "g-side"],
    baseGroupId: null,
    defaultIngredientOptionIds: ["o1"],
    extraOptionIds: ["o2"],
    customizeAtOrder: true,
    modifierGroupIds: ["g-base", "g-free", "g-generated", "g-side"],
    package: {
      freeGroups: [{ freeQuantity: 1, groupId: "g-generated", sourceGroupId: "g-base" }],
      slots: [],
    },
  };
  assert.equal(hasPizzaAndPackage(legacyPizza), true);
  const normalized = normalizePackageProduct(legacyPizza);
  assert.deepEqual(normalized.package, {
    freeGroups: [{ freeQuantity: 1, groupId: "g-base", sourceGroupId: "g-base" }],
    slots: [],
  });
  assert.deepEqual(normalized.modifierGroupIds, ["g-base", "g-free"]);
  assert.deepEqual(normalized.freeModifierGroupCounts, [{ freeQuantity: 1, groupId: "g-base" }]);
  for (const key of ["pizzaMode", "freeIngredientCount", "baseGroupIds", "baseGroupId", "defaultIngredientOptionIds", "extraOptionIds", "customizeAtOrder"]) {
    assert.equal(Object.hasOwn(normalized, key), false, `${key} is removed`);
  }
  assert.equal(hasPizzaAndPackage(normalized), false);
  assert.equal(normalizePackageProduct(target), target, "products without package are untouched");
  const pizzaOnly: MenuProductV1 = { ...target, pizzaMode: "specialty", baseGroupIds: ["g-base"], modifierGroupIds: ["g-base"] };
  assert.equal(normalizePackageProduct(pizzaOnly), pizzaOnly, "pizza without package is untouched");
});

test("normalizePackageProduct converts legacy free copies into source groups with quotas and drops the copy groups", () => {
  const legacyCopy: MenuProductV1 = {
    ...target,
    modifierGroupIds: ["g-slot", "g-copy", "g-other"],
    package: {
      freeGroups: [{ freeQuantity: 2, groupId: "g-copy", sourceGroupId: "g-src" }],
      slots: [{ groupId: "g-slot", name: "Bebida", productIds: ["p-drink"], slotId: "s1" }],
    },
  };
  const normalized = normalizePackageProduct(legacyCopy);
  assert.deepEqual(normalized.modifierGroupIds, ["g-slot", "g-src", "g-other"]);
  assert.deepEqual(normalized.package?.freeGroups, [{ freeQuantity: 2, groupId: "g-src", sourceGroupId: "g-src" }]);
  assert.deepEqual(normalized.freeModifierGroupCounts, [{ freeQuantity: 2, groupId: "g-src" }]);
  assert.equal(normalizePackageProduct(normalized), normalized, "already canonical packages are untouched");
  const groups = [group("g-copy", "Ingredientes · gratis", []), group("g-src", "Ingredientes", [])];
  const catalog = normalizePackageCatalog([legacyCopy], groups);
  assert.deepEqual(catalog.groups.map((entry) => entry.groupId), ["g-src"]);
  assert.equal(catalog.products[0], normalized);
});

test("applying a package to a pizza product converts it into a package product", () => {
  const pizzaProduct: MenuProductV1 = {
    ...target,
    pizzaMode: "specialty",
    freeIngredientCount: 0,
    baseGroupIds: ["g-ing"],
    defaultIngredientOptionIds: [],
    extraOptionIds: [],
    modifierGroupIds: ["g-ing"],
  };
  const applied = applyPackageConfig(pizzaProduct, [pizzaProduct, drinks], [ingredients], {
    freeGroups: [{ freeQuantity: 2, groupId: freeIngredients, sourceGroupId: "g-ing" }],
    slots: [{ groupId: slotDrink, name: "Bebida", productIds: ["p-drink"], slotId: "s1" }],
  }, newId);
  assert.equal(applied.product.pizzaMode, undefined);
  assert.equal(Object.hasOwn(applied.product, "baseGroupIds"), false);
  assert.deepEqual(applied.product.modifierGroupIds, ["g-ing", slotDrink]);
  assert.equal(applied.product.package?.freeGroups[0]?.freeQuantity, 2);
  assert.deepEqual(applied.product.freeModifierGroupCounts, [{ freeQuantity: 2, groupId: "g-ing" }]);
});

test("normalizePackageProduct restores missing package group assignments and source quotas", () => {
  const broken: MenuProductV1 = {
    ...target,
    modifierGroupIds: [],
    package: {
      freeGroups: [{ freeQuantity: 2, groupId: "g-src", sourceGroupId: "g-src" }],
      slots: [{ groupId: "g-slot", name: "Bebida", productIds: ["p-drink"], slotId: "s1" }],
    },
  };
  const normalized = normalizePackageProduct(broken);
  assert.deepEqual(normalized.modifierGroupIds, ["g-slot", "g-src"]);
  assert.deepEqual(normalized.freeModifierGroupCounts, [{ freeQuantity: 2, groupId: "g-src" }]);
  assert.equal(normalizePackageProduct(normalized), normalized, "already valid packages are untouched");
});
