import {
  MAX_ORDER_ITEM_MODIFIER_GROUPS,
  MENU_CATALOG_MAX_SIZE_PRESETS,
  MENU_CATALOG_SCHEMA_VERSION,
  MENU_CATEGORY_COLORS,
  parseMenuCatalogStateV1,
  parseMenuCatalogV1,
  parseMenuProductsOrderUsageQueryV1,
  parseMenuProductsOrderUsageResultV1,
  parseMenuSizePresetV1,
  parseSaveMenuCatalogCommandV1,
  parseUploadMenuImageCommandV1,
  parseCopyMenuImageCommandV1,
} from "./index.js";

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const categoryId = "d6f3073e-4d2d-4b9f-90ea-926e5a86ff02";
const productId = "9544c299-d25b-44ce-98ed-d30116610887";
const groupId = "a409ec59-9f5e-496d-a45d-b83a46b49674";
const optionId = "c483b6e7-e102-4cc5-a887-d30712c85e52";

function command(): Record<string, unknown> {
  return {
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope: { restaurantId, branchId },
    eventId: "e74df54b-30a7-449b-a23f-c4ca6f93bda4",
    idempotencyKey: "8cc7eb84-af2a-4e84-95de-967c39af86ab",
    deviceId: "a72573ec-6224-4857-bc4a-f3d1d07b6d83",
    occurredAt: "2026-09-02T22:00:00.000Z",
    expectedVersion: 0,
    catalogVersion: "ee50f0f6-746f-47cb-8383-ad7834ef3ef0",
    currency: "MXN",
    categories: [{ categoryId, name: "Alimentos", active: true, displayOrder: 0 }],
    products: [{
      productId,
      categoryId,
      name: "Hamburguesa",
      sku: "HAM-001",
      active: true,
      displayOrder: 0,
      stationId: "kitchen",
      unit: "piece",
      unitPriceMinor: 12_500,
      imagePath: `${restaurantId}/products/${productId}/00000000000000000000000000000000.jpg`,
      tax: {
        taxId: "vat",
        name: "IVA",
        taxRuleVersion: "mx-v1",
        rateNumerator: 16,
        rateDenominator: 100,
        inclusion: "excluded",
      },
    }],
    modifierGroups: [{
      groupId,
      productId,
      name: "Extras",
      active: true,
      displayOrder: 0,
      minimumQuantity: 0,
      maximumQuantity: 2,
      options: [{
        optionId, name: "Queso", unitPriceMinor: 1_500, active: true, maximumQuantity: 2,
        imagePath: `${restaurantId}/options/${optionId}/11111111111111111111111111111111.png`,
      }],
    }],
  };
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function expectDefined<T>(value: T | undefined, message: string): asserts value is T {
  expect(value !== undefined, message);
}

function expectRejected(value: unknown, message: string): void {
  expect(parseSaveMenuCatalogCommandV1(value) === undefined, message);
}

const parsed = parseSaveMenuCatalogCommandV1(command());
expectDefined(parsed, "valid menu catalog command parses");
expect(Object.isFrozen(parsed), "command is frozen");
expect(Object.isFrozen(parsed.scope), "scope is frozen");
expect(Object.isFrozen(parsed.categories), "category collection is frozen");
expect(Object.isFrozen(parsed.products[0]?.tax), "tax snapshot is frozen");
expect(Object.isFrozen(parsed.modifierGroups[0]?.options), "modifier options are frozen");

const response = parseMenuCatalogV1({
  catalogVersion: parsed.catalogVersion,
  currency: parsed.currency,
  categories: parsed.categories,
  products: parsed.products,
  modifierGroups: parsed.modifierGroups,
  version: 1,
  updatedAt: "2026-09-02T22:00:01.000Z",
  updatedBy: "5ed22a92-a93d-4034-9661-4df2b523517b",
  replayed: false,
});
expectDefined(response, "menu catalog response parses");
expectDefined(parseMenuCatalogStateV1({ schemaVersion: 1, scope: parsed.scope, catalog: response }), "populated menu state parses");
expectDefined(parseMenuCatalogStateV1({ schemaVersion: 1, scope: parsed.scope, catalog: null }), "empty menu state parses");

expectRejected({ ...command(), schemaVersion: 2 }, "unknown schema version is rejected");
expectRejected({ ...command(), currency: "mxn" }, "non-canonical currency is rejected");
expectRejected({ ...command(), expectedVersion: -1 }, "negative expected version is rejected");
expectRejected({ ...command(), unexpected: true }, "extra command field is rejected");

const missingCategory = command();
missingCategory.categories = [];
expectRejected(missingCategory, "unresolved product category is rejected");

const duplicateSku = command();
duplicateSku.products = [
  ...(duplicateSku.products as readonly unknown[]),
  { ...(duplicateSku.products as readonly Record<string, unknown>[])[0], productId: "72371a5f-2056-448d-9ddb-14ab6664a4e8" },
];
expectRejected(duplicateSku, "duplicate product SKU is rejected");

const unknownProduct = command();
unknownProduct.modifierGroups = [{
  ...(unknownProduct.modifierGroups as readonly Record<string, unknown>[])[0],
  productId: "72371a5f-2056-448d-9ddb-14ab6664a4e8",
}];
expectRejected(unknownProduct, "modifier group with unknown product is rejected");

const invalidBounds = command();
invalidBounds.modifierGroups = [{
  ...(invalidBounds.modifierGroups as readonly Record<string, unknown>[])[0],
  minimumQuantity: 3,
  maximumQuantity: 2,
}];
expectRejected(invalidBounds, "invalid modifier bounds are rejected");

const unlimitedBounds = command();
unlimitedBounds.modifierGroups = [{
  ...(unlimitedBounds.modifierGroups as readonly Record<string, unknown>[])[0],
  minimumQuantity: 2,
  maximumQuantity: 0,
}];
const parsedUnlimited = parseSaveMenuCatalogCommandV1(unlimitedBounds);
expectDefined(parsedUnlimited, "maximum 0 is accepted as unlimited");
expect(parsedUnlimited.modifierGroups[0]?.maximumQuantity === 0, "maximum 0 is preserved as unlimited");

const groupTemplate = (command().modifierGroups as readonly Record<string, unknown>[])[0];
if (groupTemplate === undefined) throw new Error("TEST_GROUP_TEMPLATE_MISSING");
const requiredGroups = Array.from({ length: MAX_ORDER_ITEM_MODIFIER_GROUPS + 1 }, (_, index) => ({
  ...groupTemplate,
  displayOrder: index,
  groupId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  minimumQuantity: 1,
  options: [{
    ...((groupTemplate.options as readonly Record<string, unknown>[])[0] ?? {}),
    optionId: `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  }],
}));
const tooManyRequiredGroups = command();
tooManyRequiredGroups.modifierGroups = requiredGroups;
expectRejected(
  tooManyRequiredGroups,
  "a product cannot require more modifier groups than one order-item command can carry",
);

const maximumRequiredGroups = command();
maximumRequiredGroups.modifierGroups = requiredGroups.slice(0, MAX_ORDER_ITEM_MODIFIER_GROUPS);
expectDefined(
  parseSaveMenuCatalogCommandV1(maximumRequiredGroups),
  "the exact order-item modifier-group limit remains publishable",
);

const extraInactiveGroup = command();
extraInactiveGroup.modifierGroups = requiredGroups.map((group, index) => (
  index === MAX_ORDER_ITEM_MODIFIER_GROUPS ? { ...group, active: false } : group
));
expectDefined(
  parseSaveMenuCatalogCommandV1(extraInactiveGroup),
  "inactive groups do not consume the order-item command limit",
);

const invalidTax = command();
invalidTax.products = [{
  ...(invalidTax.products as readonly Record<string, unknown>[])[0],
  tax: {
    ...((invalidTax.products as readonly Record<string, unknown>[])[0]?.tax as Record<string, unknown>),
    rateDenominator: 0,
  },
}];
expectRejected(invalidTax, "zero tax denominator is rejected");

const accessor = command();
Object.defineProperty(accessor, "currency", { enumerable: true, get: () => "MXN" });
expectRejected(accessor, "accessor fields are rejected without invocation");
expectRejected(new Proxy(command(), { ownKeys: () => { throw new Error("hostile"); } }), "hostile proxies fail closed");

expect(parsed.products[0]?.imagePath === `${restaurantId}/products/${productId}/00000000000000000000000000000000.jpg`,
  "product imagePath round-trips");
expect(parsed.modifierGroups[0]?.options[0]?.imagePath
  === `${restaurantId}/options/${optionId}/11111111111111111111111111111111.png`, "option imagePath round-trips");

const nullImagePaths = command();
nullImagePaths.products = [{ ...(nullImagePaths.products as readonly Record<string, unknown>[])[0], imagePath: null }];
nullImagePaths.modifierGroups = [{
  ...(nullImagePaths.modifierGroups as readonly Record<string, unknown>[])[0],
  options: [{ ...((nullImagePaths.modifierGroups as readonly Record<string, unknown>[])[0]?.options as readonly Record<string, unknown>[])[0], imagePath: null }],
}];
const nullImageParsed = parseSaveMenuCatalogCommandV1(nullImagePaths);
expectDefined(nullImageParsed, "null imagePath is accepted on both product and option");
expect(nullImageParsed.products[0]?.imagePath === null, "product imagePath stays null");

const missingImagePath = command();
missingImagePath.products = [{ ...(missingImagePath.products as readonly Record<string, unknown>[])[0] }];
delete (missingImagePath.products as Record<string, unknown>[])[0]?.imagePath;
const absentParsed = parseSaveMenuCatalogCommandV1(missingImagePath);
expectDefined(absentParsed, "an omitted imagePath (older producer) still parses");
expect(absentParsed.products[0]?.imagePath === null, "an omitted product imagePath normalizes to null");
const absentOption = command();
absentOption.modifierGroups = [{
  ...(absentOption.modifierGroups as readonly Record<string, unknown>[])[0],
  options: [{ optionId, name: "Queso", unitPriceMinor: 1_500, active: true, maximumQuantity: 2 }],
}];
const absentOptionParsed = parseSaveMenuCatalogCommandV1(absentOption);
expectDefined(absentOptionParsed, "an option without imagePath still parses");
expect(absentOptionParsed.modifierGroups[0]?.options[0]?.imagePath === null, "an omitted option imagePath normalizes to null");

const malformedImagePath = command();
malformedImagePath.products = [{
  ...(malformedImagePath.products as readonly Record<string, unknown>[])[0], imagePath: "../../etc/passwd",
}];
expectRejected(malformedImagePath, "a malformed imagePath shape is rejected");

const wrongExtensionImagePath = command();
wrongExtensionImagePath.products = [{
  ...(wrongExtensionImagePath.products as readonly Record<string, unknown>[])[0],
  imagePath: `${restaurantId}/products/${productId}/00000000000000000000000000000000.gif`,
}];
expectRejected(wrongExtensionImagePath, "an unsupported image extension is rejected");

function uploadCommand(): Record<string, unknown> {
  return {
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope: { restaurantId, branchId },
    target: "product",
    targetId: productId,
    contentType: "image/jpeg",
    dataBase64: "/9j/4AAQSkZJRgABAQEASABIAAD/",
    eventId: "9e113c0b-9f7f-4e8d-8d1e-9b6a7c1b0001",
    idempotencyKey: "9e113c0b-9f7f-4e8d-8d1e-9b6a7c1b0002",
    deviceId: "9e113c0b-9f7f-4e8d-8d1e-9b6a7c1b0003",
    occurredAt: "2026-10-04T00:00:00.000Z",
  };
}

const uploadParsed = parseUploadMenuImageCommandV1(uploadCommand());
expectDefined(uploadParsed, "valid upload-menu-image command parses");
expect(Object.isFrozen(uploadParsed), "upload command is frozen");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), target: "option" }) !== undefined, "option target is accepted");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), target: "ingredient" }) === undefined, "unknown target is rejected");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), contentType: "image/gif" }) === undefined, "unsupported content type is rejected");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), dataBase64: "" }) === undefined, "empty payload is rejected");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), dataBase64: "not base64 at all!" }) === undefined, "non-base64 payload is rejected");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), dataBase64: "A".repeat(3_000_000) }) === undefined, "oversized payload is rejected");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), unexpected: true }) === undefined, "extra upload command field is rejected");

function copyImageCommand(): Record<string, unknown> {
  return {
    schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
    scope: { restaurantId, branchId },
    target: "product",
    targetId: productId,
    sourceImagePath: `${restaurantId}/products/${productId}/00000000000000000000000000000000.jpg`,
    eventId: "9e113c0b-9f7f-4e8d-8d1e-9b6a7c1b0001",
    idempotencyKey: "9e113c0b-9f7f-4e8d-8d1e-9b6a7c1b0002",
    deviceId: "9e113c0b-9f7f-4e8d-8d1e-9b6a7c1b0003",
    occurredAt: "2026-10-04T00:00:00.000Z",
  };
}

const copyImageParsed = parseCopyMenuImageCommandV1(copyImageCommand());
expectDefined(copyImageParsed, "valid copy-menu-image command parses");
expect(Object.isFrozen(copyImageParsed), "copy image command is frozen");
expect(parseCopyMenuImageCommandV1({ ...copyImageCommand(), target: "category" }) !== undefined, "copy accepts a category target");
expect(parseCopyMenuImageCommandV1({ ...copyImageCommand(), sourceImagePath: `${restaurantId}/categories/${categoryId}/00000000000000000000000000000000.webp` }) !== undefined, "copy accepts a category source");
expect(parseCopyMenuImageCommandV1({ ...copyImageCommand(), sourceImagePath: `2e37ae13-8507-484c-969f-2176f77b7000/products/${productId}/00000000000000000000000000000000.jpg` }) === undefined, "copy rejects a source from another restaurant");
expect(parseCopyMenuImageCommandV1({ ...copyImageCommand(), sourceImagePath: "../../etc/passwd" }) === undefined, "copy rejects a malformed source path");
expect(parseCopyMenuImageCommandV1({ ...copyImageCommand(), unexpected: true }) === undefined, "copy rejects extra fields");

expect(parseMenuCatalogStateV1({ schemaVersion: 1, scope: parsed.scope, catalog: undefined }) === undefined, "undefined catalog state is rejected");
expect(parseMenuCatalogV1({ ...response, version: 0 }) === undefined, "non-positive response version is rejected");

// Product variants (sizes): optional on input, always present on output.
expect(Array.isArray(parsed.products[0]?.variants) && parsed.products[0]?.variants?.length === 0, "variants default to []");
const variantA = "6a1d2c3e-4f50-4a61-8b72-93a4b5c6d7e8";
const variantB = "7b2e3d4f-5061-4b72-9c83-a4b5c6d7e8f9";
const sized = command();
const sizedProduct = (sized.products as Record<string, unknown>[])[0]!;
sizedProduct.variants = [
  { variantId: variantB, name: "Grande", unitPriceMinor: 20_000, active: true, displayOrder: 1, sku: null },
  { variantId: variantA, name: "Chica", unitPriceMinor: 12_000, active: true, displayOrder: 0, sku: "HAM-S" },
];
const parsedSized = parseSaveMenuCatalogCommandV1(sized);
expectDefined(parsedSized, "command with variants parses");
expect(parsedSized.products[0]?.variants?.map(({ name }) => name).join() === "Chica,Grande", "variants are ordered");
expect(Object.isFrozen(parsedSized.products[0]?.variants?.[0]), "variant is frozen");

function withVariants(variants: unknown): Record<string, unknown> {
  const next = command();
  (next.products as Record<string, unknown>[])[0]!.variants = variants;
  return next;
}
expectRejected(withVariants([
  { variantId: variantA, name: "Chica", unitPriceMinor: 1, active: true, displayOrder: 0, sku: null },
  { variantId: variantB, name: " chica".trim().toUpperCase(), unitPriceMinor: 1, active: true, displayOrder: 1, sku: null },
]), "duplicate variant name is rejected");
expectRejected(withVariants([
  { variantId: variantA, name: "A", unitPriceMinor: 1, active: true, displayOrder: 0, sku: null },
  { variantId: variantA, name: "B", unitPriceMinor: 1, active: true, displayOrder: 1, sku: null },
]), "duplicate variant id is rejected");
expectRejected(withVariants([{ variantId: variantA, name: "A", unitPriceMinor: -1, active: true, displayOrder: 0, sku: null }]), "negative variant price is rejected");
expectRejected(withVariants([{ variantId: variantA, name: "A", unitPriceMinor: 1.5, active: true, displayOrder: 0, sku: null }]), "fractional variant price is rejected");
expectRejected(withVariants(Array.from({ length: 13 }, (_, index) => ({
  variantId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  name: `V${index}`, unitPriceMinor: 1, active: true, displayOrder: index, sku: null,
}))), "more than 12 variants is rejected");
expectRejected(withVariants([{ variantId: variantA, name: "A", unitPriceMinor: 1, active: true, displayOrder: 0, sku: null, extra: 1 }]), "extra variant field is rejected");

// Half-and-half configuration of a size: optional on input, normalized to null, groups must belong to the product.
const optionIdA = "11111111-2222-4333-8444-555555555555";
const optionIdB = "22222222-3333-4444-8555-666666666666";
const extraGroup2Id = "33333333-4444-4555-8666-777777777777";
const fractionConfig = { enabled: true, flavorGroupId: groupId, extraGroupId: null, excludableIngredientIds: ["cebolla"] };
const baseVariant = { variantId: variantA, name: "Grande", unitPriceMinor: 15_000, active: true, displayOrder: 0, sku: null };
const parsedFraction = parseSaveMenuCatalogCommandV1(withVariants([{ ...baseVariant, fraction: fractionConfig }]));
expectDefined(parsedFraction, "variant with fraction config parses");
expect(parsedFraction.products[0]?.variants?.[0]?.fraction?.flavorGroupId === groupId, "fraction config is preserved");
expect(parsedFraction.products[0]?.variants?.[0]?.fraction?.lockedIngredientOptionIds.length === 0, "lockedIngredientOptionIds defaults to []");
expect(parseSaveMenuCatalogCommandV1(withVariants([baseVariant]))?.products[0]?.variants?.[0]?.fraction === null, "fraction defaults to null");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, flavorGroupId: null } }]), "enabled fraction needs a flavor group");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, flavorGroupId: "9a1d2c3e-4f50-4a61-8b72-93a4b5c6d7e8" } }]), "foreign flavor group is rejected");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, extraGroupId: groupId } }]), "same group for flavors and extras is rejected");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, excludableIngredientIds: ["a", "a"] } }]), "duplicate excludable ingredient is rejected");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, lockedIngredientOptionIds: [optionIdA] } }]), "locked ingredient option ids without extraGroupId is rejected");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, extraGroupId: extraGroup2Id, lockedIngredientOptionIds: [optionIdA, optionIdA] } }]), "duplicate locked ingredient option id is rejected");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, extraGroupId: extraGroup2Id, lockedIngredientOptionIds: ["not-a-uuid"] } }]), "invalid locked ingredient option id is rejected");
expectRejected(withVariants([{ ...baseVariant, fraction: { ...fractionConfig, extraGroupId: extraGroup2Id, lockedIngredientOptionIds: Array.from({ length: 41 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`) } }]), "more than 40 locked ingredient option ids is rejected");

// Half-and-half configuration of the product: optional on input, normalized to null, groups must belong to the product.
function withProductFraction(fraction: unknown): Record<string, unknown> {
  const next = command();
  (next.products as Record<string, unknown>[])[0]!.fraction = fraction;
  return next;
}
function withTwoGroupsFraction(fraction: unknown): Record<string, unknown> {
  const next = command();
  const extraGroup = {
    groupId: extraGroup2Id,
    productId,
    name: "Ingredientes",
    active: true,
    displayOrder: 1,
    minimumQuantity: 0,
    maximumQuantity: 5,
    options: [{
      optionId: optionIdA, name: "Cebolla", unitPriceMinor: 0, active: true, maximumQuantity: 1, imagePath: null,
    }, {
      optionId: optionIdB, name: "Champiñones", unitPriceMinor: 0, active: true, maximumQuantity: 1, imagePath: null,
    }],
  };
  (next.modifierGroups as Record<string, unknown>[]).push(extraGroup);
  (next.products as Record<string, unknown>[])[0]!.fraction = fraction;
  return next;
}
const parsedProductFraction = parseSaveMenuCatalogCommandV1(withProductFraction(fractionConfig));
expectDefined(parsedProductFraction, "product with fraction config parses");
expect(parsedProductFraction.products[0]?.fraction?.flavorGroupId === groupId, "product fraction config is preserved");
expect(parsedProductFraction.products[0]?.fraction?.lockedIngredientOptionIds.length === 0, "product fraction lockedIngredientOptionIds defaults to []");
expect(Object.isFrozen(parsedProductFraction.products[0]?.fraction), "product fraction is frozen");
expect(parseSaveMenuCatalogCommandV1(withProductFraction(null))?.products[0]?.fraction === null, "explicit null product fraction parses");
expect(parseSaveMenuCatalogCommandV1(command())?.products[0]?.fraction === null, "product fraction defaults to null");
expect(parsedProductFraction.products[0]?.variants?.length === 0, "a product without sizes keeps its fraction");
expectRejected(withProductFraction({ ...fractionConfig, flavorGroupId: null }), "enabled product fraction needs a flavor group");
expectRejected(withProductFraction({ ...fractionConfig, flavorGroupId: "9a1d2c3e-4f50-4a61-8b72-93a4b5c6d7e8" }), "foreign product flavor group is rejected");
expectRejected(withProductFraction({ ...fractionConfig, extraGroupId: groupId }), "same group for product flavors and ingredients is rejected");
expectRejected(withProductFraction({ ...fractionConfig, excludableIngredientIds: ["a", "a"] }), "duplicate product excludable ingredient is rejected");
expectRejected(withProductFraction({ ...fractionConfig, extra: 1 }), "extra product fraction field is rejected");
expectRejected(withProductFraction({ ...fractionConfig, lockedIngredientOptionIds: [optionIdA] }), "product fraction locked options without extra group is rejected");
const parsedWithLockedOnly = parseSaveMenuCatalogCommandV1(withTwoGroupsFraction({ enabled: true, flavorGroupId: groupId, extraGroupId: extraGroup2Id, lockedIngredientOptionIds: [optionIdA, optionIdB] }));
expectDefined(parsedWithLockedOnly, "product fraction with lockedIngredientOptionIds and omitted excludableIngredientIds parses");
expect(parsedWithLockedOnly.products[0]?.fraction?.lockedIngredientOptionIds.length === 2, "lockedIngredientOptionIds parsed");
expect(parsedWithLockedOnly.products[0]?.fraction?.excludableIngredientIds?.length === 0, "omitted excludableIngredientIds normalizes to []");

// Category appearance: colour token and image path are optional on input and normalized to null.
function withCategory(extra: Record<string, unknown>): Record<string, unknown> {
  const next = command();
  next.categories = [{ categoryId, name: "Alimentos", active: true, displayOrder: 0, ...extra }];
  return next;
}
const categoryImage = `${restaurantId}/categories/${categoryId}/00000000000000000000000000000000.png`;
const plainCategory = parseSaveMenuCatalogCommandV1(command());
expectDefined(plainCategory, "category without appearance parses");
expect(plainCategory.categories[0]?.color === null && plainCategory.categories[0]?.imagePath === null, "appearance defaults to null");
const styledCategory = parseSaveMenuCatalogCommandV1(withCategory({ color: "lilac", imagePath: categoryImage }));
expectDefined(styledCategory, "category with appearance parses");
expect(styledCategory.categories[0]?.color === "lilac" && styledCategory.categories[0]?.imagePath === categoryImage, "appearance is preserved");
expect(Object.isFrozen(styledCategory.categories[0]), "category is frozen");
expect(parseSaveMenuCatalogCommandV1(withCategory({ color: null, imagePath: null }))?.categories[0]?.color === null, "explicit null appearance parses");
for (const color of MENU_CATEGORY_COLORS) {
  expect(parseSaveMenuCatalogCommandV1(withCategory({ color }))?.categories[0]?.color === color, `palette token ${color} is accepted`);
}
expect(MENU_CATEGORY_COLORS.length === 8, "palette has eight tokens");
expectRejected(withCategory({ color: "#ffcccc" }), "hex colour is rejected");
expectRejected(withCategory({ color: "red" }), "colour outside the palette is rejected");
expectRejected(withCategory({ color: 3 }), "non-string colour is rejected");
expectRejected(withCategory({ imagePath: `${restaurantId}/products/${categoryId}/00000000000000000000000000000000.png` }), "a products path is not a category image");
expectRejected(withCategory({ imagePath: "categories/x.png" }), "malformed category image path is rejected");
expectRejected(withCategory({ extra: 1 }), "extra category field is rejected");
expectRejected(withCategory({ imagePath: `${restaurantId}/categories/zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz/00000000000000000000000000000000.png` }), "malformed category id segment is rejected");
expectRejected(withCategory({ imagePath: `${restaurantId}/categories/${productId}/00000000000000000000000000000000.png` }), "another category's image is rejected");
expectRejected(withCategory({ imagePath: `not-a-uuid-not-a-uuid-not-a-uuid-123456/categories/${categoryId}/00000000000000000000000000000000.png` }), "malformed restaurant segment is rejected");
expectRejected({ ...command(), products: [{ ...(command().products as Record<string, unknown>[])[0], imagePath: categoryImage }] }, "a categories path is not a product image");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), target: "category" }) !== undefined, "category target is accepted");
expect(parseUploadMenuImageCommandV1({ ...uploadCommand(), target: "other" }) === undefined, "other target is rejected");

// Size presets (MenuSizePresetV1): optional on input, defaults to [] on output.
expect(MENU_CATALOG_MAX_SIZE_PRESETS === 24, "catalog allows at most 24 size presets");
const preset1Id = "44444444-1111-4111-8111-111111111111";
const preset2Id = "55555555-2222-4222-8222-222222222222";
const preset3Id = "66666666-3333-4333-8333-333333333333";

expect(parseMenuSizePresetV1({ id: preset1Id, name: "Chica", displayOrder: 0, active: true }) !== undefined, "valid size preset parses");
expect(parseMenuSizePresetV1({ id: "not-a-uuid", name: "Chica", displayOrder: 0, active: true }) === undefined, "invalid preset id is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: "", displayOrder: 0, active: true }) === undefined, "empty preset name is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: " Chica", displayOrder: 0, active: true }) === undefined, "untrimmed preset name is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: "a".repeat(81), displayOrder: 0, active: true }) === undefined, "preset name > 80 chars is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: "Chica\u0000", displayOrder: 0, active: true }) === undefined, "control char in preset name is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: "Chica", displayOrder: -1, active: true }) === undefined, "negative preset displayOrder is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: "Chica", displayOrder: 0, active: "true" }) === undefined, "non-boolean active is rejected");
expect(parseMenuSizePresetV1({ id: preset1Id, name: "Chica", displayOrder: 0, active: true, extra: 1 }) === undefined, "extra field on preset is rejected");

// Default when absent
const commandNoPresets = command();
const parsedNoPresets = parseSaveMenuCatalogCommandV1(commandNoPresets);
expectDefined(parsedNoPresets, "command without sizePresets parses");
expect(Array.isArray(parsedNoPresets.sizePresets) && parsedNoPresets.sizePresets.length === 0, "sizePresets defaults to []");

// Command with sizePresets
const commandWithPresets = {
  ...command(),
  sizePresets: [
    { id: preset2Id, name: "Grande", displayOrder: 1, active: true },
    { id: preset1Id, name: "Chica", displayOrder: 0, active: true },
    { id: preset3Id, name: "Mediana", displayOrder: 2, active: false },
  ],
};
const parsedWithPresets = parseSaveMenuCatalogCommandV1(commandWithPresets);
expectDefined(parsedWithPresets, "command with sizePresets parses");
expect(parsedWithPresets.sizePresets?.length === 3, "sizePresets length is 3");
expect(parsedWithPresets.sizePresets?.[0]?.name === "Chica", "sizePresets are sorted by displayOrder");
expect(Object.isFrozen(parsedWithPresets.sizePresets), "sizePresets array is frozen");
expect(Object.isFrozen(parsedWithPresets.sizePresets?.[0]), "sizePreset item is frozen");

// Rejections for sizePresets
expectRejected({ ...command(), sizePresets: "not-an-array" }, "non-array sizePresets is rejected");
expectRejected({ ...command(), sizePresets: [
  { id: preset1Id, name: "Chica", displayOrder: 0, active: true },
  { id: preset1Id, name: "Grande", displayOrder: 1, active: true },
] }, "duplicate size preset id is rejected");
expectRejected({ ...command(), sizePresets: [
  { id: preset1Id, name: "Chica", displayOrder: 0, active: true },
  { id: preset2Id, name: "chica", displayOrder: 1, active: true },
] }, "duplicate lower(name) size preset is rejected");
expectRejected({ ...command(), sizePresets: [
  { id: preset1Id, name: "Chica", displayOrder: 0, active: true },
  { id: preset2Id, name: " CHICA ", displayOrder: 1, active: true },
] }, "untrimmed duplicate name is rejected");

// Max 24 size presets
const max24Presets = Array.from({ length: 24 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  name: `Preset ${i}`,
  displayOrder: i,
  active: true,
}));
expect(parseSaveMenuCatalogCommandV1({ ...command(), sizePresets: max24Presets }) !== undefined, "24 size presets is accepted");
const max25Presets = Array.from({ length: 25 }, (_, i) => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  name: `Preset ${i}`,
  displayOrder: i,
  active: true,
}));
expectRejected({ ...command(), sizePresets: max25Presets }, "more than 24 size presets is rejected");

// Variant sizePresetId: absent defaults to null, explicit null parses to null, valid uuid parses to lowercase uuid
const variantWithPreset = { ...baseVariant, sizePresetId: preset1Id };
const parsedVariantWithPreset = parseSaveMenuCatalogCommandV1(withVariants([variantWithPreset]));
expectDefined(parsedVariantWithPreset, "variant with sizePresetId parses");
expect(parsedVariantWithPreset.products[0]?.variants?.[0]?.sizePresetId === preset1Id, "variant sizePresetId is preserved");

const variantWithNullPreset = { ...baseVariant, sizePresetId: null };
const parsedVariantWithNullPreset = parseSaveMenuCatalogCommandV1(withVariants([variantWithNullPreset]));
expectDefined(parsedVariantWithNullPreset, "variant with sizePresetId: null parses");
expect(parsedVariantWithNullPreset.products[0]?.variants?.[0]?.sizePresetId === null, "variant sizePresetId is null");

const parsedVariantAbsentPreset = parseSaveMenuCatalogCommandV1(withVariants([baseVariant]));
expectDefined(parsedVariantAbsentPreset, "variant with absent sizePresetId parses");
expect(parsedVariantAbsentPreset.products[0]?.variants?.[0]?.sizePresetId === null, "variant sizePresetId defaults to null");

expectRejected(withVariants([{ ...baseVariant, sizePresetId: "not-a-uuid" }]), "invalid sizePresetId is rejected");
expectRejected(withVariants([{ ...baseVariant, sizePresetId: 123 }]), "non-string non-null sizePresetId is rejected");

// MenuCatalogV1 with sizePresets parses and normalizes
const catalogWithPresets = parseMenuCatalogV1({
  catalogVersion: parsedWithPresets.catalogVersion,
  currency: parsedWithPresets.currency,
  categories: parsedWithPresets.categories,
  products: parsedWithPresets.products,
  modifierGroups: parsedWithPresets.modifierGroups,
  sizePresets: parsedWithPresets.sizePresets,
  version: 1,
  updatedAt: "2026-09-02T22:00:01.000Z",
  updatedBy: "5ed22a92-a93d-4034-9661-4df2b523517b",
  replayed: false,
});
expectDefined(catalogWithPresets, "catalog with sizePresets parses");
expect(catalogWithPresets.sizePresets?.length === 3, "catalog sizePresets preserved");

// --- Product order usage ---
const usageQuery = parseMenuProductsOrderUsageQueryV1({
  schemaVersion: MENU_CATALOG_SCHEMA_VERSION,
  scope: { restaurantId, branchId },
  productIds: [productId],
});
expectDefined(usageQuery, "menu product usage query parses");
expect(parseMenuProductsOrderUsageQueryV1({
  schemaVersion: MENU_CATALOG_SCHEMA_VERSION, scope: { restaurantId, branchId }, productIds: [productId, productId],
}) === undefined, "usage query rejects duplicate ids");
const usageResult = parseMenuProductsOrderUsageResultV1({ schemaVersion: MENU_CATALOG_SCHEMA_VERSION, usedProductIds: [productId] });
expectDefined(usageResult, "menu product usage result parses");
expect(parseMenuProductsOrderUsageResultV1({ schemaVersion: MENU_CATALOG_SCHEMA_VERSION, usedProductIds: [] })?.usedProductIds.length === 0,
  "usage result accepts empty list");

// Modifier group imagePath round-trips and rejects wrong segment.
const groupImagePath = `${restaurantId}/groups/${groupId}/22222222222222222222222222222222.jpg`;
const grouped = command();
grouped.modifierGroups = [{
  ...((grouped.modifierGroups as readonly Record<string, unknown>[])[0] ?? {}),
  imagePath: groupImagePath,
}];
const parsedGroupImage = parseSaveMenuCatalogCommandV1(grouped);
expectDefined(parsedGroupImage, "modifier group imagePath parses");
expect(parsedGroupImage.modifierGroups[0]?.imagePath === groupImagePath, "modifier group imagePath round-trips");
const wrongGroupImage = command();
wrongGroupImage.modifierGroups = [{
  ...((wrongGroupImage.modifierGroups as readonly Record<string, unknown>[])[0] ?? {}),
  imagePath: `${restaurantId}/options/${groupId}/22222222222222222222222222222222.jpg`,
}];
expectRejected(wrongGroupImage, "a group imagePath must use the groups segment");
