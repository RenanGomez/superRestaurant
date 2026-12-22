import assert from "node:assert/strict";
import test from "node:test";
import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { applyPackageConfig, emptyPackageConfig, freeGroupQuantityMap, hasPizzaAndPackage, normalizePackageProduct, packageConfigOf, packageDraftIssue } from "./menu-packages.js";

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

test("applying a package creates required zero-price component groups and zero-price capped free groups", () => {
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
  assert.equal(applied.groups.length, 4);
  assert.deepEqual(applied.product.modifierGroupIds, [slotDrink, slotPizza, freeIngredients, freeDressing]);
  assert.deepEqual(applied.product.package, draft);
  assert.equal(applied.product.package, draft, "metadata is stored as given");
  const drinkGroup = applied.groups.find((entry) => entry.groupId === slotDrink)!;
  assert.equal(drinkGroup.minimumQuantity, 1);
  assert.equal(drinkGroup.maximumQuantity, 1);
  assert.deepEqual(drinkGroup.options.map((entry) => [entry.name, entry.unitPriceMinor]), [["Refresco", 0]]);
  assert.equal(drinkGroup.name, "Paquete · Refresco");
  assert.equal(drinkGroup.productId, "p-target");
  const freeIng = applied.groups.find((entry) => entry.groupId === freeIngredients)!;
  assert.equal(freeIng.productId, "p-target");
  assert.equal(freeIng.minimumQuantity, 0);
  assert.equal(freeIng.maximumQuantity, 2);
  assert.deepEqual(freeIng.options.map((entry) => [entry.name, entry.unitPriceMinor]), [["Tomate", 0], ["Queso", 0]]);
  assert.equal(freeIng.name, "Ingredientes · gratis");
  assert.notEqual(freeIng.options[0]?.optionId, "o1", "cloned options get fresh ids and cannot collide with other groups");
  // Original groups stay untouched for other products.
  assert.equal(ingredients.options[0]?.unitPriceMinor, 1500);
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
  assert.match(packageDraftIssue({ freeGroups: [], slots: [] }) ?? "", /componente o un grupo/);
  assert.equal(packageDraftIssue({ freeGroups: [{ freeQuantity: 2, groupId: "g", sourceGroupId: "s" }], slots: [] }), null, "free-group-only drafts apply to ordinary products");
  assert.notEqual(packageDraftIssue({ freeGroups: [{ freeQuantity: 1, groupId: "g", sourceGroupId: "s" }, { freeQuantity: 1, groupId: "g2", sourceGroupId: "s" }], slots: [] }), null, "a source group can only be copied once");
});

test("applying a free-group-only draft keeps the product as a product, not a combo", () => {
  const applied = applyPackageConfig(target, [target, drinks], [ingredients], {
    freeGroups: [{ freeQuantity: 2, groupId: freeIngredients, sourceGroupId: "g-ing" }],
    slots: [],
  }, newId);
  assert.deepEqual(applied.product.modifierGroupIds, [freeIngredients]);
  assert.deepEqual(applied.product.package, { freeGroups: [{ freeQuantity: 2, groupId: freeIngredients, sourceGroupId: "g-ing" }], slots: [] });
  assert.equal(applied.groups.find((entry) => entry.groupId === freeIngredients)?.maximumQuantity, 2);
});

test("freeGroupQuantityMap lists package free copies and Pizza V2 group quotas", () => {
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
  assert.deepEqual([...packageMap.entries()].sort(), [["g-free-a", 2], ["g-free-b", 1]]);
  const withPizza = { ...target, freeModifierGroupCounts: [{ freeQuantity: 3, groupId: "g-choice" }, { freeQuantity: 0, groupId: "g-zero" }] };
  assert.deepEqual([...freeGroupQuantityMap(withPizza).entries()], [["g-choice", 3]]);
  const combined = { ...withPizza, package: { freeGroups: [{ freeQuantity: 2, groupId: "g-choice", sourceGroupId: "g-src" }, { freeQuantity: 1, groupId: "g-free-b", sourceGroupId: "g-b" }], slots: [] } };
  assert.deepEqual([...freeGroupQuantityMap(combined).entries()].sort(), [["g-choice", 3], ["g-free-b", 1]]);
});

test("normalizePackageProduct strips pizza recipe fields and old base groups while keeping the package", () => {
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
  assert.equal(normalized.package, legacyPizza.package);
  assert.deepEqual(normalized.modifierGroupIds, ["g-free", "g-generated"]);
  for (const key of ["pizzaMode", "freeIngredientCount", "baseGroupIds", "baseGroupId", "defaultIngredientOptionIds", "extraOptionIds", "customizeAtOrder"]) {
    assert.equal(Object.hasOwn(normalized, key), false, `${key} is removed`);
  }
  assert.equal(hasPizzaAndPackage(normalized), false);
  assert.equal(normalizePackageProduct(target), target, "products without package are untouched");
  const pizzaOnly: MenuProductV1 = { ...target, pizzaMode: "specialty", baseGroupIds: ["g-base"], modifierGroupIds: ["g-base"] };
  assert.equal(normalizePackageProduct(pizzaOnly), pizzaOnly, "pizza without package is untouched");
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
  assert.deepEqual(applied.product.modifierGroupIds, [slotDrink, freeIngredients]);
  assert.equal(applied.product.package?.freeGroups[0]?.freeQuantity, 2);
});
