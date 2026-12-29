import assert from "node:assert/strict";
import test from "node:test";
import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import { applyRemoval, removalNeedsConfirmation, unassignAllGroups, unassignGroup, type MenuDraftParts } from "./menu-removal.js";

const variant = (variantId: string, name: string) => ({ active: true, displayOrder: 1, name, sku: null, unitPriceMinor: 0, variantId });
const product = (productId: string, categoryId: string, groupIds: readonly string[] = [], variants: readonly ReturnType<typeof variant>[] = []): MenuProductV1 => ({
  active: true, categoryId, displayOrder: 1, imagePath: null, modifierGroupIds: groupIds, name: productId, productId, sku: null, stationId: "general",
  tax: null, unit: "pieza", unitPriceMinor: 100, variants,
});
const group = (groupId: string, productId: string | null, optionIds: readonly string[]): MenuModifierGroupV1 => ({
  active: true, displayOrder: 1, groupId, maximumQuantity: 1, minimumQuantity: 0, name: groupId, productId,
  options: optionIds.map((optionId) => ({ active: true, imagePath: null, maximumQuantity: null, name: optionId, optionId, unitPriceMinor: 0 })),
});
const category = (categoryId: string) => ({ active: true, categoryId, color: null, displayOrder: 1, imagePath: null, name: categoryId });

// g1 belongs only to p1, g2 only to p2, g3 is shared by both.
const draft: MenuDraftParts = {
  categories: [category("c1"), category("c2")],
  groups: [group("g1", "p1", ["o1", "o2"]), group("g2", "p2", ["o3"]), group("g3", null, ["o4"])],
  products: [product("p1", "c1", ["g1", "g3"], [variant("v1", ""), variant("v2", "Grande")]), product("p2", "c2", ["g2", "g3"])],
};

test("unassigning one group from a product keeps the others and empties a halves setup that used it", () => {
  const base = { ...product("p1", "c1", ["g1", "g3"]), fraction: { enabled: true, excludableIngredientIds: [], extraGroupId: "g3", flavorGroupId: "g1", lockedIngredientOptionIds: [] } };
  const result = unassignGroup(base, "g3");
  assert.deepEqual(result.modifierGroupIds, ["g1"]);
  assert.equal(result.fraction?.extraGroupId, null);
  assert.equal(result.fraction?.flavorGroupId, "g1");
  assert.deepEqual(base.modifierGroupIds, ["g1", "g3"]);
});

test("removing a freshly added size drops exactly that variant and nothing else", () => {
  const result = applyRemoval(draft, { groupId: "p1", id: "v1", kind: "variant", label: "tamaño nuevo", unnamed: true });
  assert.deepEqual(result.products[0]?.variants?.map((entry) => entry.variantId), ["v2"]);
  assert.equal(result.products[1], draft.products[1]);
  assert.equal(result.groups, draft.groups);
  assert.equal(draft.products[0]?.variants?.length, 2);
});

test("only a variant without a name skips the confirmation", () => {
  assert.equal(removalNeedsConfirmation({ groupId: "p1", id: "v1", kind: "variant", label: "x", unnamed: true }), false);
  assert.equal(removalNeedsConfirmation({ groupId: "p1", id: "v2", kind: "variant", label: "Grande", unnamed: false }), true);
  assert.equal(removalNeedsConfirmation({ id: "p1", kind: "product", label: "p1", unnamed: true }), true);
});

test("removing a category or a product keeps the catalog groups and refreshes the legacy owners", () => {
  const withoutCategory = applyRemoval(draft, { id: "c1", kind: "category", label: "c1" });
  assert.deepEqual(withoutCategory.categories.map((entry) => entry.categoryId), ["c2"]);
  assert.deepEqual(withoutCategory.products.map((entry) => entry.productId), ["p2"]);
  assert.deepEqual(withoutCategory.groups.map((entry) => entry.groupId), ["g1", "g2", "g3"]);
  // g1 is now unassigned, g3 has a single product left and becomes its legacy owner.
  assert.deepEqual(withoutCategory.groups.map((entry) => entry.productId), [null, "p2", "p2"]);
  const withoutProduct = applyRemoval(draft, { id: "p2", kind: "product", label: "p2" });
  assert.deepEqual(withoutProduct.groups.map((entry) => entry.groupId), ["g1", "g2", "g3"]);
  assert.deepEqual(withoutProduct.groups.map((entry) => entry.productId), ["p1", null, "p1"]);
});

test("removing a group deletes it from the catalog and from every product that offered it", () => {
  const result = applyRemoval(draft, { id: "g3", kind: "group", label: "g3" });
  assert.deepEqual(result.groups.map((entry) => entry.groupId), ["g1", "g2"]);
  assert.deepEqual(result.products.map((entry) => entry.modifierGroupIds), [["g1"], ["g2"]]);
  const withHalves: MenuDraftParts = {
    ...draft,
    products: [{ ...draft.products[0]!, fraction: { enabled: true, excludableIngredientIds: [], extraGroupId: null, flavorGroupId: "g3", lockedIngredientOptionIds: [] } }, draft.products[1]!],
  };
  assert.equal(applyRemoval(withHalves, { id: "g3", kind: "group", label: "g3" }).products[0]?.fraction?.flavorGroupId, null);
  assert.equal(result.products[1]?.productId, "p2");
});

test("removing an option touches only that element", () => {
  const withoutOption = applyRemoval(draft, { groupId: "g1", id: "o1", kind: "option", label: "o1" });
  assert.deepEqual(withoutOption.groups[0]?.options.map((entry) => entry.optionId), ["o2"]);
  assert.equal(withoutOption.groups[1], draft.groups[1]);
});

test("unassignAllGroups clears the product's list and any halves setup in one step", () => {
  const base = { ...product("p1", "c1", ["g1", "g3"]), fraction: { enabled: true, excludableIngredientIds: [], extraGroupId: "g3", flavorGroupId: "g1", lockedIngredientOptionIds: [] } };
  const result = unassignAllGroups(base, draft.groups);
  assert.deepEqual(result.modifierGroupIds, []);
  assert.equal(result.fraction?.extraGroupId, null);
  assert.equal(result.fraction?.flavorGroupId, null);
  assert.deepEqual(base.modifierGroupIds, ["g1", "g3"]);
});

test("unassigning all groups of a product keeps the groups, other products and clears dangling halves", () => {
  const withHalves: MenuDraftParts = {
    ...draft,
    products: [{ ...draft.products[0]!, fraction: { enabled: true, excludableIngredientIds: [], extraGroupId: null, flavorGroupId: "g1", lockedIngredientOptionIds: [] } }, draft.products[1]!],
  };
  const result = applyRemoval(withHalves, { id: "p1", kind: "groups", label: "todos los grupos de p1" });
  assert.deepEqual(result.groups.map((entry) => entry.groupId), ["g1", "g2", "g3"]);
  assert.deepEqual(result.products[0]?.modifierGroupIds, []);
  assert.deepEqual(result.products[1]?.modifierGroupIds, ["g2", "g3"]);
  assert.equal(result.products[0]?.fraction?.flavorGroupId, null);
  assert.equal(result.products[0]?.fraction?.enabled, true);
  assert.equal(result.products[1], withHalves.products[1]);
  const sizeSetup = { enabled: true, excludableIngredientIds: [], extraGroupId: "g1", flavorGroupId: null, lockedIngredientOptionIds: [] };
  const legacy = applyRemoval({ ...draft, products: [{ ...product("p1", "c1", ["g1"], [{ ...variant("v1", "Grande"), fraction: sizeSetup } as ReturnType<typeof variant>]), fraction: null }] }, { id: "p1", kind: "groups", label: "x" });
  assert.equal(legacy.products[0]?.variants?.[0]?.fraction?.extraGroupId, null);
  assert.equal(removalNeedsConfirmation({ id: "p1", kind: "groups", label: "x" }), true);
});

test("removing a component product or source group cleans the package metadata and generated groups", () => {
  const slotGroup = group("g-slot", null, ["o5"]);
  const freeGroup = group("g-free", null, ["o6"]);
  const sourceGroup = group("g-source", null, ["o7"]);
  const packageProduct: MenuProductV1 = {
    ...product("p-pack", "c1", ["g-slot", "g-free"]),
    package: {
      slots: [{ groupId: "g-slot", name: "Bebida", productIds: ["p-drink", "p-side"], slotId: "s1" }],
      freeGroups: [{ freeQuantity: 2, groupId: "g-free", sourceGroupId: "g-source" }],
    },
  };
  const draftWith = { ...draft, groups: [...draft.groups, slotGroup, freeGroup, sourceGroup], products: [...draft.products, packageProduct] };
  const afterOne = applyRemoval(draftWith, { id: "p-drink", kind: "product", label: "p-drink" });
  const onePack = afterOne.products.find((entry) => entry.productId === "p-pack")!;
  assert.deepEqual(onePack.package?.slots[0]?.productIds, ["p-side"]);
  assert.ok(afterOne.groups.some((entry) => entry.groupId === "g-slot"));
  const afterAll = applyRemoval(afterOne, { id: "p-side", kind: "product", label: "p-side" });
  const allPack = afterAll.products.find((entry) => entry.productId === "p-pack")!;
  assert.equal(allPack.package?.slots.length, 0);
  assert.deepEqual(allPack.modifierGroupIds, ["g-free"]);
  assert.equal(afterAll.groups.some((entry) => entry.groupId === "g-slot"), false);
  const afterSource = applyRemoval(afterAll, { id: "g-source", kind: "group", label: "g-source" });
  const sourcePack = afterSource.products.find((entry) => entry.productId === "p-pack")!;
  assert.equal(sourcePack.package, undefined);
  assert.deepEqual(sourcePack.modifierGroupIds, []);
  assert.equal(afterSource.groups.some((entry) => entry.groupId === "g-free"), false);
});

test("removing a package product also removes its generated catalog groups", () => {
  const slotGroup = group("g-slot", null, ["o5"]);
  const freeGroup = group("g-free", null, ["o6"]);
  const packageProduct: MenuProductV1 = {
    ...product("p-pack", "c1", ["g-slot", "g-free"]),
    package: {
      slots: [{ groupId: "g-slot", name: "Bebida", productIds: ["p-drink"], slotId: "s1" }],
      freeGroups: [{ freeQuantity: 1, groupId: "g-free", sourceGroupId: "g-source" }],
    },
  };
  const withPackage = { ...draft, groups: [...draft.groups, slotGroup, freeGroup], products: [...draft.products, packageProduct] };
  const result = applyRemoval(withPackage, { id: "p-pack", kind: "product", label: "p-pack" });
  assert.equal(result.groups.some((entry) => entry.groupId === "g-slot" || entry.groupId === "g-free"), false);
  assert.equal(result.groups.some((entry) => entry.groupId === "g1"), true, "regular catalog groups stay");
});
