import { MENU_CATALOG_SCHEMA_VERSION, parseMenuCatalogDraftV1, parseSaveMenuCatalogCommandV1 } from "./index.js";

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const categoryId = "d6f3073e-4d2d-4b9f-90ea-926e5a86ff02";
const pizzaId = "9544c299-d25b-44ce-98ed-d30116610887";
const baseGroupId = "a409ec59-9f5e-496d-a45d-b83a46b49674";
const veggieGroupId = "b509ec59-9f5e-496d-a45d-b83a46b49675";
const extraGroupId = "c609ec59-9f5e-496d-a45d-b83a46b49676";
const ghostGroupId = "d709ec59-9f5e-496d-a45d-b83a46b49677";
const optionA = "c483b6e7-e102-4cc5-a887-d30712c85e52";
const optionB = "d483b6e7-e102-4cc5-a887-d30712c85e53";
const veggieOption = "e483b6e7-e102-4cc5-a887-d30712c85e54";
const extraOption = "f483b6e7-e102-4cc5-a887-d30712c85e55";

type Json = Record<string, unknown>;

function product(extra: Json = {}): Json {
  return {
    productId: pizzaId, categoryId, name: "Pizza", sku: "PIZ-1", active: true, displayOrder: 0, stationId: "kitchen",
    unit: "piece", unitPriceMinor: 10_000, tax: null, modifierGroupIds: [baseGroupId, extraGroupId], ...extra,
  };
}

function option(optionId: string, active = true): Json {
  return { optionId, name: `O-${optionId.slice(0, 4)}`, unitPriceMinor: 1_000, active, maximumQuantity: 1 };
}

function group(id: string, optionIds: readonly string[], inactive: readonly string[] = []): Json {
  return {
    groupId: id, name: `G-${id.slice(0, 4)}`, active: true, displayOrder: 0, minimumQuantity: 0, maximumQuantity: 5,
    productId: null,
    options: optionIds.map((optionId) => option(optionId, !inactive.includes(optionId))),
  };
}

function command(products: readonly Json[], modifierGroups?: readonly Json[]): Json {
  return {
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope: { restaurantId, branchId },
    eventId: "e74df54b-30a7-449b-a23f-c4ca6f93bda4",
    idempotencyKey: "8cc7eb84-af2a-4e84-95de-967c39af86ab",
    deviceId: "a72573ec-6224-4857-bc4a-f3d1d07b6d83",
    occurredAt: "2026-11-01T22:00:00.000Z",
    expectedVersion: 0,
    catalogVersion: "ee50f0f6-746f-47cb-8383-ad7834ef3ef0",
    currency: "MXN",
    categories: [{ categoryId, name: "Pizzas", active: true, displayOrder: 0 }],
    products,
    modifierGroups: modifierGroups ?? [
      group(baseGroupId, [optionA, optionB]),
      group(veggieGroupId, [veggieOption]),
      group(extraGroupId, [extraOption]),
    ],
  };
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function rejected(products: readonly Json[], message: string, modifierGroups?: readonly Json[]): void {
  expect(parseSaveMenuCatalogCommandV1(command(products, modifierGroups)) === undefined, message);
}

// A legacy product (no pizzaMode) parses unchanged and carries no V2 field.
const legacy = parseSaveMenuCatalogCommandV1(command([product()]));
expect(legacy !== undefined, "a legacy product parses");
expect(legacy?.products[0]?.pizzaMode === undefined && legacy?.products[0]?.freeIngredientCount === undefined, "a legacy product carries no V2 field");

// A custom base with N = 2, several base groups and a loose extra option.
const custom = parseSaveMenuCatalogCommandV1(command([product({
  pizzaMode: "custom",
  freeIngredientCount: 2,
  baseGroupIds: [baseGroupId, veggieGroupId],
  defaultIngredientOptionIds: [veggieOption],
  extraOptionIds: [extraOption],
  customizeAtOrder: true,
  modifierGroupIds: [baseGroupId, veggieGroupId, extraGroupId],
})]));
expect(custom !== undefined, "a custom pizza product parses");
expect(custom?.products[0]?.pizzaMode === "custom" && custom.products[0].freeIngredientCount === 2, "mode and one N are kept");
expect(custom?.products[0]?.baseGroupIds?.length === 2 && Object.isFrozen(custom.products[0].baseGroupIds), "both base groups are kept and frozen");
expect(custom?.products[0]?.defaultIngredientOptionIds?.[0] === veggieOption, "the recipe may come from the second base group");
expect(custom?.products[0]?.extraOptionIds?.[0] === extraOption && Object.isFrozen(custom.products[0].extraOptionIds), "the extra option is kept and frozen");
expect(!Object.hasOwn(custom!.products[0]!, "baseGroupId") && !Object.hasOwn(custom!.products[0]!, "extraGroupIds"), "legacy forms are never emitted");

// The legacy parser normalizes baseGroupId to [id] and extraGroupIds to the active options of those groups.
const normalized = parseSaveMenuCatalogCommandV1(command([product({
  pizzaMode: "custom", freeIngredientCount: 1, baseGroupId, extraGroupIds: [extraGroupId],
})], [group(baseGroupId, [optionA]), group(extraGroupId, [extraOption, optionB], [optionB])]));
expect(normalized?.products[0]?.baseGroupIds?.length === 1 && normalized.products[0].baseGroupIds[0] === baseGroupId, "baseGroupId becomes baseGroupIds");
expect(JSON.stringify(normalized?.products[0]?.extraOptionIds) === JSON.stringify([extraOption]), "extraGroupIds expand to the active options only");
expect(!Object.hasOwn(normalized!.products[0]!, "baseGroupId") && !Object.hasOwn(normalized!.products[0]!, "extraGroupIds"), "legacy forms are not emitted");

// A specialty with a recipe from a base group parses; N defaults to 0 and the flag to false.
const specialty = parseSaveMenuCatalogCommandV1(command([product({ pizzaMode: "specialty", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: [optionA, optionB] })]));
expect(specialty?.products[0]?.freeIngredientCount === 0 && specialty.products[0].customizeAtOrder === false, "specialty defaults");
expect(specialty?.products[0]?.defaultIngredientOptionIds?.length === 2, "the recipe is kept");

// N = 0 is valid.
expect(parseSaveMenuCatalogCommandV1(command([product({ pizzaMode: "custom", freeIngredientCount: 0, baseGroupIds: [baseGroupId] })])) !== undefined, "N = 0 parses");

// Rejections.
rejected([product({ freeIngredientCount: 1 })], "a V2 field without pizzaMode is rejected");
rejected([product({ pizzaMode: "mixed" })], "an unknown pizzaMode is rejected");
rejected([product({ pizzaMode: "custom" })], "a custom pizza needs a base group");
rejected([product({ pizzaMode: "custom", baseGroupId: null })], "a null legacy base group is not a base group");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], freeIngredientCount: -1 })], "a negative N is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], freeIngredientCount: 1.5 })], "a fractional N is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], freeIngredientCount: 41 })], "an N above the bound is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [ghostGroupId] })], "a base group the product does not list is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], extraOptionIds: [ghostGroupId] })], "an extra option the product does not offer is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: [extraOption] })], "a recipe option outside the base groups is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: [optionA], extraOptionIds: [optionA] })], "an option cannot be a recipe item and an extra");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId, baseGroupId] })], "repeated base groups are rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], extraOptionIds: [extraOption, extraOption] })], "repeated extra options are rejected");
rejected([product({ pizzaMode: "specialty", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: [optionA, optionA] })], "repeated recipe ids are rejected");
rejected([product({ pizzaMode: "specialty", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: ["not-a-uuid"] })], "a non-UUID recipe id is rejected");
rejected([product({ pizzaMode: "custom", baseGroupId, baseGroupIds: [baseGroupId] })], "both base group forms are rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], extraGroupIds: [extraGroupId], extraOptionIds: [extraOption] })], "both extra forms are rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], customizeAtOrder: "yes" })], "a non-boolean customize flag is rejected");

// An extra option may belong to a group that is also a base group; only the same option is a conflict.
expect(parseSaveMenuCatalogCommandV1(command([product({
  pizzaMode: "custom", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: [optionA], extraOptionIds: [optionB],
})])) !== undefined, "an extra option from a base group parses");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], extraOptionIds: [extraOption], modifierGroupIds: [baseGroupId, veggieGroupId] })], "an extra option from an unassigned group is rejected");

// Named case: base groups missing from the product's modifierGroupIds are rejected.
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], modifierGroupIds: [extraGroupId] })], "a base group missing from modifierGroupIds is rejected");
rejected([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId, veggieGroupId], modifierGroupIds: [baseGroupId, extraGroupId] })], "a second missing base group is rejected");

// Parity with domain (menu-pizza-v2.test.ts): 40 recipe ids / N 40 / 200 extra options pass; 41 and 201 fail.
const uuid = (prefix: number, index: number): string => `${prefix.toString(16).padStart(8, "0")}-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;
const manyOptionIds = (prefix: number, count: number): string[] => Array.from({ length: count }, (_, index) => uuid(prefix, index + 1));
const withGroups = (recipeOptionIds: readonly string[], extraGroups: readonly (readonly [string, readonly string[]])[], extra: Json): Json => {
  const extraIds = extraGroups.map(([id]) => id);
  return command(
    [product({ modifierGroupIds: [baseGroupId, ...extraIds], ...extra })],
    [group(baseGroupId, recipeOptionIds), ...extraGroups.map(([id, options]) => group(id, options))],
  );
};
const accepts = (value: Json): boolean => parseSaveMenuCatalogCommandV1(value) !== undefined;
const recipe40 = manyOptionIds(0xb0, 40);
const recipe41 = manyOptionIds(0xb0, 41);
const extras200 = manyOptionIds(0xc0, 200);
const extras201a = manyOptionIds(0xc0, 101);
const extras201b = manyOptionIds(0xd0, 100);
const extraGroupB = uuid(0xe0, 1);
expect(accepts(withGroups(recipe40, [], { pizzaMode: "specialty", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: recipe40 })), "40 recipe ids parse");
expect(!accepts(withGroups(recipe41, [], { pizzaMode: "specialty", baseGroupIds: [baseGroupId], defaultIngredientOptionIds: recipe41 })), "41 recipe ids are rejected");
expect(accepts(withGroups([optionA], [[extraGroupId, extras200]], { pizzaMode: "custom", baseGroupIds: [baseGroupId], extraOptionIds: extras200 })), "200 extra options parse");
expect(!accepts(withGroups([optionA], [[extraGroupId, extras201a], [extraGroupB, extras201b]], { pizzaMode: "custom", baseGroupIds: [baseGroupId], extraOptionIds: [...extras201a, ...extras201b] })), "201 extra options are rejected");
expect(accepts(command([product({ pizzaMode: "custom", baseGroupIds: [baseGroupId], freeIngredientCount: 40 })])), "N = 40 parses");

// Recipe choices (specialty only): kept and frozen; an absent or empty list emits no key.
const choice = (optionIds: readonly unknown[], pick: unknown = 1, required: unknown = true): Json => ({ optionIds, pick, required });
const withChoices = (recipeChoices: unknown, extra: Json = {}): Json =>
  product({ pizzaMode: "specialty", baseGroupIds: [baseGroupId], recipeChoices, ...extra });
const chosen = parseSaveMenuCatalogCommandV1(command([withChoices([choice([optionA, optionB.toUpperCase()])])]))?.products[0];
expect(JSON.stringify(chosen?.recipeChoices) === JSON.stringify([choice([optionA, optionB])]) && Object.isFrozen(chosen?.recipeChoices?.[0]?.optionIds), "recipe choices are kept and frozen");
expect(!Object.hasOwn(parseSaveMenuCatalogCommandV1(command([withChoices([])]))!.products[0]!, "recipeChoices"), "an empty list is left out");
expect(!Object.hasOwn(specialty!.products[0]!, "recipeChoices"), "a specialty without choices carries no key");
const implicitExtras = parseSaveMenuCatalogCommandV1(command([withChoices([choice([optionA, optionB])], { extraGroupIds: [baseGroupId, extraGroupId] })]));
expect(JSON.stringify(implicitExtras?.products[0]?.extraOptionIds) === JSON.stringify([extraOption]), "the options of a choice are never implicit extras");
rejected([withChoices([choice([optionA])])], "a choice needs two options");
rejected([withChoices([choice([optionA, optionA])])], "repeated options are rejected");
rejected([withChoices([choice([optionA, optionB], 2)])], "pick must be below the number of options");
rejected([withChoices([choice([optionA, optionB], 0)])], "pick must be positive");
rejected([withChoices([choice([optionA, optionB], 1, "yes")])], "required must be a boolean");
rejected([withChoices([{ ...choice([optionA, optionB]), name: "x" }])], "unknown choice keys are rejected");
rejected([withChoices(null)], "a null list is rejected");
rejected([withChoices([choice([optionA, extraOption])])], "a choice option outside the base groups is rejected");
rejected([withChoices([choice([optionA, optionB])], { defaultIngredientOptionIds: [optionA] })], "a choice option cannot be a fixed ingredient");
rejected([withChoices([choice([optionA, optionB])], { extraOptionIds: [optionB] })], "a choice option cannot be an extra");
rejected([withChoices([choice([optionA, optionB])], { pizzaMode: "custom" })], "only a specialty has recipe choices");
rejected([product({ recipeChoices: [] })], "recipe choices need a pizzaMode");
const choiceOptions = manyOptionIds(0xf0, 22);
const pairs = (count: number): Json[] => Array.from({ length: count }, (_, index) => choice(choiceOptions.slice(index * 2, index * 2 + 2)));
const manyChoices = (count: number): Json => withGroups(choiceOptions, [], { pizzaMode: "specialty", baseGroupIds: [baseGroupId], recipeChoices: pairs(count) });
expect(accepts(manyChoices(10)) && !accepts(manyChoices(11)), "at most 10 choices");
rejected([withChoices([choice([optionA, optionB]), choice([optionB, veggieOption])], { baseGroupIds: [baseGroupId, veggieGroupId], modifierGroupIds: [baseGroupId, veggieGroupId] })], "an option belongs to one choice");
const draftOf = (item: Json): Json => {
  const { catalogVersion, categories, currency, modifierGroups, products } = command([item]);
  return {
    catalogVersion, categories, currency, modifierGroups, products, sizePresets: [], baseCatalogVersion: null, baseVersion: 0, revision: 1,
    updatedAt: "2026-11-01T22:00:00.000Z", updatedBy: restaurantId,
  };
};
expect(parseMenuCatalogDraftV1(draftOf(withChoices([choice([optionA, optionB])])))?.products[0]?.recipeChoices?.length === 1, "a draft keeps its recipe choices");
expect(parseMenuCatalogDraftV1(draftOf(product({ pizzaMode: "specialty", baseGroupIds: [baseGroupId] }))) !== undefined, "a draft without the field still parses");

// Options that are always charged: only `true` is kept, so catalogs without the field read the same.
const withAlwaysCharged = (alwaysCharged?: unknown): Json => {
  const base = command([product({})]);
  const [first, ...rest] = base.modifierGroups as Json[];
  const [option, ...others] = first!.options as Json[];
  return { ...base, modifierGroups: [{ ...first, options: [{ ...option, ...(alwaysCharged === undefined ? {} : { alwaysCharged }) }, ...others] }, ...rest] };
};
const flagged = (value?: unknown): string => JSON.stringify(parseSaveMenuCatalogCommandV1(withAlwaysCharged(value))?.modifierGroups);
expect(flagged(true)?.split('"alwaysCharged":true').length === 2, "an always charged option keeps its flag");
expect(flagged() !== undefined && flagged(false) === flagged() && !flagged().includes("alwaysCharged"), "false and absent read the same");
expect(!accepts(withAlwaysCharged("yes")) && !accepts(withAlwaysCharged(null)), "the flag must be a boolean");

// Package builder metadata (slots + free groups) round-trips through the product parser.
const packageSlotGroup = extraGroupId;
const packageFreeGroup = veggieGroupId;
const packageSourceGroup = baseGroupId;
const packageOtherProduct = "1111ec59-9f5e-496d-a45d-b83a46b49671";
const packageSlotId = "5555ec59-9f5e-496d-a45d-b83a46b49675";
const packageConfig = {
  slots: [{ slotId: packageSlotId, name: "Pizza", groupId: packageSlotGroup, productIds: [packageOtherProduct] }],
  freeGroups: [{ sourceGroupId: packageSourceGroup, groupId: packageFreeGroup, freeQuantity: 2 }],
};
const packageOther = { ...product({ modifierGroupIds: [] }), productId: packageOtherProduct, sku: "REF-1", name: "Refresco" };
const packaged = parseSaveMenuCatalogCommandV1(command([product({ package: packageConfig, modifierGroupIds: [baseGroupId, packageSlotGroup, packageFreeGroup] }), packageOther]));
expect(packaged?.products[0]?.package?.slots[0]?.groupId === packageSlotGroup && packaged.products[0].package.slots[0].productIds[0] === packageOtherProduct, "package slots parse");
expect(packaged?.products[0]?.package?.freeGroups[0]?.freeQuantity === 2 && Object.isFrozen(packaged.products[0].package), "package free groups parse and freeze");
expect(!accepts(command([product({ package: { slots: [{ slotId: packageSlotId, name: "Pizza", groupId: packageSlotGroup, productIds: [] }], freeGroups: [] } })])), "an empty slot is rejected");
expect(!accepts(command([product({ package: { slots: [{ slotId: packageSlotId, name: "Pizza", groupId: packageSlotGroup, productIds: [packageOtherProduct] }], freeGroups: [{ sourceGroupId: packageSourceGroup, groupId: packageSlotGroup, freeQuantity: 1 }] } })])), "a group cannot be a slot and a free copy");
expect(!accepts(command([product({ package: { slots: [], freeGroups: [{ sourceGroupId: packageSourceGroup, groupId: packageFreeGroup, freeQuantity: 0 }] } })])), "a zero free quantity is rejected");
expect(!accepts(command([product({ package: { slots: [], freeGroups: [], extra: true } })])), "unknown package keys are rejected");

// Per-group free quotas parse on regular products (no pizzaMode) as long as the group is assigned.
const regularQuota = parseSaveMenuCatalogCommandV1(command([product({ modifierGroupIds: [baseGroupId], freeModifierGroupCounts: [{ groupId: baseGroupId, freeQuantity: 2 }] })]));
expect(regularQuota?.products[0]?.pizzaMode === undefined && regularQuota?.products[0]?.freeModifierGroupCounts?.[0]?.freeQuantity === 2, "non-pizza free quotas parse");
expect(!accepts(command([product({ modifierGroupIds: [baseGroupId], freeModifierGroupCounts: [{ groupId: ghostGroupId, freeQuantity: 1 }] })])), "a free quota group must be assigned");
