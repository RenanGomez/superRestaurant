import assert from "node:assert/strict";
import test from "node:test";
import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import {
  addRecipeChoice,
  recipeChoiceIssue,
  recipeChoicesOf,
  removeRecipeChoice,
  toggleRecipeChoiceOption,
  updateRecipeChoice,
  clampFreeIngredientCount,
  modifierGroupFreeQuantity,
  pizzaProductIssue,
  setModifierGroupFreeQuantity,
  setPizzaCustomizeAtOrder,
  setPizzaMode,
  togglePizzaBaseGroup,
  togglePizzaExtraOption,
  togglePizzaOrderChoiceGroup,
  togglePizzaRecipeOption,
  withImplicitPizzaConfig,
  withoutLegacyFractionForPizza,
} from "./menu-pizza.js";

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [G1, G2, G3, O1, O2, O3, O4] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7)];
const option = (optionId: string) => ({ active: true, displayOrder: 0, imagePath: null, maximumQuantity: 1, name: "o", optionId, unitPriceMinor: 0 });
const group = (groupId: string, options: readonly string[]) => ({ active: true, displayOrder: 0, groupId, maximumQuantity: 1, minimumQuantity: 0, name: "g", options: options.map(option) });
const groups = [group(G1, [O1, O2]), group(G2, [O3]), group(G3, [O4])] as unknown as MenuModifierGroupV1[];
const legacy = { active: true, modifierGroupIds: [G1, G2], name: "Pizza", productId: id(9) } as unknown as MenuProductV1;

test("setPizzaMode uses the canonical lists and strips every V2 field when cleared", () => {
  const pizza = setPizzaMode(legacy, "custom");
  assert.equal(pizza.pizzaMode, "custom");
  assert.deepEqual(pizza.baseGroupIds, []);
  assert.deepEqual(pizza.extraOptionIds, []);
  assert.equal(pizza.customizeAtOrder, true);
  assert.equal(pizza.freeIngredientCount, 0);
  assert.equal(setPizzaMode(pizza, "custom"), pizza);
  const fromLegacy = setPizzaMode({ ...legacy, baseGroupId: G1, extraGroupIds: [G2] } as unknown as MenuProductV1, "specialty");
  assert.deepEqual(fromLegacy.baseGroupIds, [G1]);
  assert.equal(Object.hasOwn(fromLegacy, "baseGroupId"), false);
  assert.equal(Object.hasOwn(fromLegacy, "extraGroupIds"), false);
  const back = setPizzaMode(pizza, null);
  for (const key of ["pizzaMode", "freeIngredientCount", "baseGroupIds", "baseGroupId", "defaultIngredientOptionIds", "customizeAtOrder", "extraOptionIds", "extraGroupIds"]) {
    assert.equal(Object.hasOwn(back, key), false, key);
  }
});

test("setPizzaCustomizeAtOrder unifies the mode and clears the recipe", () => {
  const specialty = { ...setPizzaMode(legacy, "specialty"), baseGroupIds: [G1], defaultIngredientOptionIds: [O1] } as MenuProductV1;
  const custom = setPizzaCustomizeAtOrder(specialty, true);
  assert.equal(custom.pizzaMode, "custom");
  assert.equal(custom.customizeAtOrder, true);
  assert.deepEqual(custom.defaultIngredientOptionIds, []);
  const withFree = { ...custom, freeIngredientCount: 3 } as MenuProductV1;
  const backToSpecialty = setPizzaCustomizeAtOrder(withFree, false);
  assert.equal(backToSpecialty.pizzaMode, "specialty");
  assert.equal(backToSpecialty.customizeAtOrder, false);
  assert.equal(backToSpecialty.freeIngredientCount, 0);
  assert.equal(setPizzaCustomizeAtOrder(legacy, true), legacy);
});

test("togglePizzaBaseGroup adds and removes base groups, pruning only their recipe", () => {
  const pizza = { ...setPizzaMode(legacy, "specialty"), baseGroupIds: [G1], defaultIngredientOptionIds: [O1, O3], extraOptionIds: [O2] } as MenuProductV1;
  const added = togglePizzaBaseGroup(pizza, groups[1]!);
  assert.deepEqual(added.baseGroupIds, [G1, G2]);
  const removed = togglePizzaBaseGroup(added, groups[0]!);
  assert.deepEqual(removed.baseGroupIds, [G2]);
  assert.deepEqual(removed.defaultIngredientOptionIds, [O3]);
  assert.deepEqual(removed.extraOptionIds, [O2]);
  assert.equal(togglePizzaBaseGroup(legacy, groups[0]!), legacy);
});

test("togglePizzaRecipeOption marks a recipe option and removes it from extras", () => {
  const pizza = { ...setPizzaMode(legacy, "specialty"), baseGroupIds: [G1], extraOptionIds: [O3] } as MenuProductV1;
  const added = togglePizzaRecipeOption(pizza, O3);
  assert.deepEqual(added.defaultIngredientOptionIds, [O3]);
  assert.deepEqual(added.extraOptionIds, []);
  const removed = togglePizzaRecipeOption(added, O3);
  assert.deepEqual(removed.defaultIngredientOptionIds, []);
  assert.deepEqual(removed.extraOptionIds, []);
});

test("togglePizzaExtraOption marks a loose extra and removes it from the recipe", () => {
  const pizza = { ...setPizzaMode(legacy, "specialty"), baseGroupIds: [G1], defaultIngredientOptionIds: [O1, O2] } as MenuProductV1;
  const added = togglePizzaExtraOption(pizza, O2);
  assert.deepEqual(added.extraOptionIds, [O2]);
  assert.deepEqual(added.defaultIngredientOptionIds, [O1]);
  const removed = togglePizzaExtraOption(added, O2);
  assert.deepEqual(removed.extraOptionIds, []);
  assert.deepEqual(removed.defaultIngredientOptionIds, [O1]);
});

test("clampFreeIngredientCount stays in range", () => {
  assert.equal(clampFreeIngredientCount(Number.NaN), 0);
  assert.equal(clampFreeIngredientCount(-3), 0);
  assert.equal(clampFreeIngredientCount(2.9), 2);
  assert.ok(clampFreeIngredientCount(10_000) < 10_000);
});

test("pizzaProductIssue reports what blocks publishing", () => {
  assert.equal(pizzaProductIssue(legacy, groups), null);
  const custom = setPizzaMode(legacy, "custom");
  assert.match(pizzaProductIssue(custom, groups) ?? "", /grupo base/u);
  const withBase = { ...custom, baseGroupIds: [G1] } as MenuProductV1;
  assert.equal(pizzaProductIssue(withBase, groups), null);
  assert.match(pizzaProductIssue({ ...withBase, baseGroupIds: [G3] } as MenuProductV1, groups) ?? "", /ya no está asignado/u);
  assert.match(pizzaProductIssue({ ...withBase, defaultIngredientOptionIds: [O3] } as MenuProductV1, groups) ?? "", /ya no existe/u);
  assert.match(pizzaProductIssue({ ...withBase, extraOptionIds: [O4] } as MenuProductV1, groups) ?? "", /no pertenece/u);
  assert.match(pizzaProductIssue({ ...withBase, defaultIngredientOptionIds: [O1], extraOptionIds: [O1] } as MenuProductV1, groups) ?? "", /receta y extra/u);
  assert.match(pizzaProductIssue({ ...withBase, freeIngredientCount: 41 } as MenuProductV1, groups) ?? "", /entero de 0/u);
  const specialty = { ...setPizzaMode(legacy, "specialty"), baseGroupIds: [G1] } as MenuProductV1;
  assert.match(pizzaProductIssue(specialty, groups) ?? "", /receta/u);
  assert.equal(pizzaProductIssue({ ...specialty, defaultIngredientOptionIds: [O1] } as MenuProductV1, groups), null);
});

test("withImplicitPizzaConfig derives base groups, recipe and implicit extras from assigned groups", () => {
  const specialty = { ...setPizzaMode(legacy, "specialty"), defaultIngredientOptionIds: [O1, O4] } as MenuProductV1;
  const normalized = withImplicitPizzaConfig(specialty, groups);
  assert.deepEqual(normalized.baseGroupIds, [G1, G2]);
  assert.deepEqual(normalized.defaultIngredientOptionIds, [O1]);
  assert.deepEqual(normalized.extraOptionIds, [O2, O3]);
  const custom = { ...setPizzaMode(legacy, "custom"), defaultIngredientOptionIds: [O1], extraOptionIds: [O2] } as MenuProductV1;
  const normalizedCustom = withImplicitPizzaConfig(custom, groups);
  assert.deepEqual(normalizedCustom.baseGroupIds, [G1, G2]);
  assert.deepEqual(normalizedCustom.defaultIngredientOptionIds, []);
  assert.deepEqual(normalizedCustom.extraOptionIds, []);
  assert.equal(withImplicitPizzaConfig(legacy, groups), legacy);
});

test("pizza V2 clears stale legacy fraction setup so publishing does not conflict", () => {
  const fraction = { enabled: false, excludableIngredientIds: [], extraGroupId: G2, flavorGroupId: G1, lockedIngredientOptionIds: [] };
  const variantFraction = { ...fraction, enabled: true };
  const stale = {
    ...legacy,
    fraction,
    variants: [{ active: true, displayOrder: 0, fraction: variantFraction, name: "Grande", sku: null, unitPriceMinor: 0, variantId: id(10) }],
  } as unknown as MenuProductV1;
  const converted = setPizzaMode(stale, "specialty");
  assert.equal(converted.pizzaMode, "specialty");
  assert.equal(converted.fraction, null);
  assert.equal(converted.variants?.[0]?.fraction, null);

  // Legacy server drafts saved before the fix may already carry both setups.
  const staleCustom = { ...stale, pizzaMode: "custom" } as MenuProductV1;
  const normalized = withoutLegacyFractionForPizza(staleCustom);
  assert.equal(normalized.fraction, null);
  assert.equal(normalized.variants?.[0]?.fraction, null);
  const normalizedForSave = withImplicitPizzaConfig(staleCustom, groups);
  assert.equal(normalizedForSave.fraction, null);
  assert.equal(normalizedForSave.variants?.[0]?.fraction, null);
  assert.deepEqual(normalizedForSave.baseGroupIds, [G1, G2]);
});

test("specialty order-choice groups and per-group free quotas normalize and validate", () => {
  const specialty = {
    ...legacy,
    baseGroupIds: [G1],
    customizeAtOrder: false,
    defaultIngredientOptionIds: [O1],
    extraOptionIds: [O2, O3, O4],
    freeIngredientCount: 0,
    modifierGroupIds: [G1, G2, G3],
    name: "Boneless",
    pizzaMode: "specialty",
  } as unknown as MenuProductV1;
  const chosen = togglePizzaOrderChoiceGroup(specialty, G1, true);
  assert.deepEqual(chosen.orderChoiceGroupIds, [G1]);
  const free = setModifierGroupFreeQuantity(chosen, G1, 2);
  assert.equal(modifierGroupFreeQuantity(free, G1), 2);
  assert.equal(modifierGroupFreeQuantity(setModifierGroupFreeQuantity(free, G1, 0), G1), 0);
  const normalized = withImplicitPizzaConfig(free, groups);
  assert.deepEqual(normalized.orderChoiceGroupIds, [G1]);
  // Options of an order-choice group are no longer implicit charged extras.
  assert.deepEqual(normalized.extraOptionIds, [O3, O4]);
  assert.equal(pizzaProductIssue(normalized, groups), null);
  assert.match(pizzaProductIssue({ ...normalized, orderChoiceGroupIds: [id(99)] }, groups) ?? "", /ya no est/);
  assert.match(pizzaProductIssue({ ...normalized, freeModifierGroupCounts: [{ freeQuantity: -1, groupId: G1 }] }, groups) ?? "", /gratis por grupo/);
});

test("recipe choices: fixed and alternative exclude each other, unfinished ones are not saved", () => {
  const specialty = { ...setPizzaMode(legacy, "specialty"), baseGroupIds: [G1, G2], defaultIngredientOptionIds: [O1] } as MenuProductV1;
  let product = addRecipeChoice(specialty);
  product = toggleRecipeChoiceOption(product, 0, O1);
  assert.deepEqual(recipeChoicesOf(product)[0]?.optionIds, []);
  product = toggleRecipeChoiceOption(product, 0, O2);
  assert.notEqual(recipeChoiceIssue(product, groups), null);
  assert.equal(Object.hasOwn(withImplicitPizzaConfig(product, groups), "recipeChoices"), false);
  product = updateRecipeChoice(toggleRecipeChoiceOption(product, 0, O3), 0, { pick: 9, required: false });
  assert.equal(recipeChoiceIssue(product, groups), null);
  // Losing the group of an alternative leaves one: it must block instead of vanishing from the saved catalog.
  assert.notEqual(recipeChoiceIssue({ ...product, modifierGroupIds: [G1] } as MenuProductV1, groups), null);
  const saved = withImplicitPizzaConfig(product, groups);
  assert.deepEqual(recipeChoicesOf(saved), [{ optionIds: [O2, O3], pick: 1, required: false }]);
  assert.equal(saved.extraOptionIds?.some((optionId) => optionId === O2 || optionId === O3), false);
  assert.equal(pizzaProductIssue(saved, groups), null);
  assert.deepEqual(recipeChoicesOf(toggleRecipeChoiceOption(addRecipeChoice(product), 1, O2))[1]?.optionIds, []);
  assert.deepEqual(recipeChoicesOf(togglePizzaRecipeOption(product, O2))[0]?.optionIds, [O3]);
  assert.equal(Object.hasOwn(removeRecipeChoice(product, 0), "recipeChoices"), false);
  assert.equal(Object.hasOwn(setPizzaMode(product, "custom"), "recipeChoices"), false);
  assert.equal(Object.hasOwn(setPizzaMode(product, null), "recipeChoices"), false);
});
