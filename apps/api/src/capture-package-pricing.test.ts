import assert from "node:assert/strict";
import test from "node:test";

import { createMenuProductPriceSnapshot } from "@super-restaurant/domain";
import { parseConfirmCaptureDraftCommandV2, type MenuCatalogV1 } from "@super-restaurant/shared-types";

import { packageModifierParents, resolvePackageLinePricing } from "./capture-package-pricing.js";
import { materializeCaptureSelectionOrder } from "./capture-repeat-order-plan.js";
import { toDomainMenuCatalog } from "./menu-catalog-domain.js";

const RESTAURANT = "1e37ae13-8507-484c-969f-2176f77b7000";
const BRANCH = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const VERSION = "47f7f293-b155-42b9-bdc7-f9be3846f44e";
const CATEGORY = "a409ec59-9f5e-496d-a45d-b83a46b49674";
const PACKAGE = "ec5e7c30-edac-4b79-bf8c-e363b041c59f";
const MINI_PIZZA = "ec5e7c30-edac-4b79-bf8c-e363b041c5a0";
const SLOT_GROUP = "8c3f4e50-6172-4c83-8d94-b5c6d7e8f900";
const INGREDIENTS = "8c3f4e50-6172-4c83-8d94-b5c6d7e8f901";
const DRESSING = "8c3f4e50-6172-4c83-8d94-b5c6d7e8f902";
const SLOT_OPTION = "9d405f61-7283-4d94-9ea5-c6d7e8f90a10";
const TOMATO = "9d405f61-7283-4d94-9ea5-c6d7e8f90a11";
const CHEESE = "9d405f61-7283-4d94-9ea5-c6d7e8f90a12";
const RANCH = "9d405f61-7283-4d94-9ea5-c6d7e8f90a13";
const DRAFT = "ee50f0f6-746f-47cb-8383-ad7834ef3ef0";

const option = (optionId: string, name: string, unitPriceMinor: number) =>
  ({ active: true, imagePath: null, maximumQuantity: null, name, optionId, unitPriceMinor });

function catalogWith(pizzaOverrides: Record<string, unknown> = {}): MenuCatalogV1 {
  return {
    catalogVersion: VERSION, currency: "MXN", replayed: false, updatedAt: "2026-12-21T12:00:00.000Z",
    updatedBy: "00000000-0000-4000-8000-000000000001", version: 1,
    categories: [{ categoryId: CATEGORY, name: "Pizzas", active: true, color: null, displayOrder: 0, imagePath: null }],
    products: [
      {
        productId: PACKAGE, categoryId: CATEGORY, name: "Mini Paquete", sku: null, active: true, displayOrder: 0,
        stationId: "kitchen", unit: "paquete", unitPriceMinor: 7_000, tax: null, imagePath: null, variants: [],
        modifierGroupIds: [SLOT_GROUP, INGREDIENTS],
        freeModifierGroupCounts: [{ groupId: INGREDIENTS, freeQuantity: 2 }],
        package: {
          slots: [{ groupId: SLOT_GROUP, name: "Nuevo componente", productIds: [MINI_PIZZA], slotId: "s1" }],
          freeGroups: [{ groupId: INGREDIENTS, sourceGroupId: INGREDIENTS, freeQuantity: 2 }],
        },
      },
      {
        productId: MINI_PIZZA, categoryId: CATEGORY, name: "Mini Pizza", sku: null, active: true, displayOrder: 1,
        stationId: "kitchen", unit: "pieza", unitPriceMinor: 4_000, tax: null, imagePath: null, variants: [],
        modifierGroupIds: [INGREDIENTS, DRESSING],
        freeModifierGroupCounts: [{ groupId: INGREDIENTS, freeQuantity: 2 }],
        ...pizzaOverrides,
      },
    ],
    modifierGroups: [
      { groupId: SLOT_GROUP, name: "Paquete · Nuevo componente", active: true, displayOrder: 0, minimumQuantity: 1, maximumQuantity: 1, productId: PACKAGE, imagePath: null,
        options: [option(SLOT_OPTION, "Mini Pizza", 0)] },
      { groupId: INGREDIENTS, name: "Ingredientes", active: true, displayOrder: 1, minimumQuantity: 0, maximumQuantity: 10, productId: null, imagePath: null,
        options: [option(TOMATO, "Tomate", 1_500), option(CHEESE, "Queso", 2_000)] },
      { groupId: DRESSING, name: "Aderezos", active: true, displayOrder: 2, minimumQuantity: 0, maximumQuantity: 0, productId: null, imagePath: null,
        options: [option(RANCH, "Ranch", 1_500)] },
    ],
  } as unknown as MenuCatalogV1;
}

const line = {
  productId: PACKAGE,
  variantId: null,
  note: null,
  quantity: 2,
  fraction: null,
  modifierGroups: [
    { groupId: SLOT_GROUP, selections: [{ optionId: SLOT_OPTION, quantity: 1 }] },
    { groupId: INGREDIENTS, selections: [{ optionId: TOMATO, quantity: 2 }, { optionId: CHEESE, quantity: 1 }] },
    { groupId: DRESSING, selections: [{ optionId: RANCH, quantity: 1 }] },
  ],
};

test("package lines price their selected component's own modifiers with the component quota", () => {
  const catalog = catalogWith();
  const domainCatalog = toDomainMenuCatalog(catalog, RESTAURANT);
  const resolved = resolvePackageLinePricing(catalog, domainCatalog, line);
  const snapshot = createMenuProductPriceSnapshot(resolved, {
    currency: "MXN", productId: PACKAGE, restaurantId: RESTAURANT, variantId: null, fraction: null,
  }, line.modifierGroups);
  assert.equal(snapshot.unitPrice.amountMinor, 7_000);
  const modifierTotal = snapshot.modifiers.reduce((sum, modifier) => sum + modifier.unitPrice.amountMinor * modifier.quantity, 0);
  assert.equal(modifierTotal, 3_500, "2 Tomate free, 1 Queso 2000, 1 Ranch 1500");
  assert.deepEqual(snapshot.modifiers.map((modifier) => [modifier.groupId, modifier.modifierId, modifier.quantity, modifier.unitPrice.amountMinor]), [
    [SLOT_GROUP, SLOT_OPTION, 1, 0],
    [INGREDIENTS, TOMATO, 2, 0],
    [INGREDIENTS, CHEESE, 1, 2_000],
    [DRESSING, RANCH, 1, 1_500],
  ]);

  // Tomate marked as always charged stays out of the quota: one of the two free slots goes to the only Queso.
  const marked = { ...catalog, modifierGroups: catalog.modifierGroups.map((group) => ({ ...group,
    options: group.options.map((entry) => (entry.optionId === TOMATO ? { ...entry, alwaysCharged: true } : entry)) })) };
  const charged = createMenuProductPriceSnapshot(resolvePackageLinePricing(marked, toDomainMenuCatalog(marked, RESTAURANT), line), {
    currency: "MXN", productId: PACKAGE, restaurantId: RESTAURANT, variantId: null, fraction: null,
  }, line.modifierGroups);
  assert.deepEqual(charged.modifiers.filter((modifier) => modifier.groupId === INGREDIENTS)
    .map((modifier) => [modifier.modifierId, modifier.quantity, modifier.unitPrice.amountMinor]), [[TOMATO, 2, 1_500], [CHEESE, 1, 0]]);

  const command = parseConfirmCaptureDraftCommandV2({
    schemaVersion: 2, scope: { restaurantId: RESTAURANT, branchId: BRANCH }, captureDraftId: DRAFT, expectedVersion: 1,
    eventId: "00000000-0000-4000-8000-000000000010", idempotencyKey: "00000000-0000-4000-8000-000000000011",
    deviceId: "00000000-0000-4000-8000-000000000012", occurredAt: "2026-12-21T12:00:00.000Z",
    attentionLeaseId: "00000000-0000-4000-8000-000000000013", orderId: "00000000-0000-4000-8000-000000000014",
    shiftId: "00000000-0000-4000-8000-000000000015", tableId: null, currency: "MXN", timeZone: "America/Mexico_City",
  });
  assert.ok(command);
  const materialized = materializeCaptureSelectionOrder(command, "00000000-0000-4000-8000-000000000016", "counter", {
    catalogVersion: VERSION,
    lines: [{
      lineId: "00000000-0000-4000-8000-000000000017", productId: PACKAGE, variantId: null,
      quantity: line.quantity, modifierGroups: line.modifierGroups, note: null,
    }],
  }, catalog);
  assert.equal(materialized.order.items[0]?.snapshot.modifiers.length, 4);
});

test("legacy component freeIngredientCount applies to the first base group only", () => {
  const base = catalogWith({
    pizzaMode: "custom", baseGroupIds: [INGREDIENTS, DRESSING],
    freeIngredientCount: 2, freeModifierGroupCounts: [],
  });
  const catalog = {
    ...base,
    products: base.products.map((product) => product.productId === PACKAGE
      ? { ...product, freeModifierGroupCounts: [], package: { ...product.package!, freeGroups: [] } }
      : product),
  } as MenuCatalogV1;
  const domainCatalog = toDomainMenuCatalog(catalog, RESTAURANT);
  const legacyLine = {
    productId: PACKAGE,
    variantId: null,
    note: null,
    quantity: 1,
    fraction: null,
    modifierGroups: [
      { groupId: SLOT_GROUP, selections: [{ optionId: SLOT_OPTION, quantity: 1 }] },
      { groupId: INGREDIENTS, selections: [{ optionId: TOMATO, quantity: 1 }] },
      { groupId: DRESSING, selections: [{ optionId: RANCH, quantity: 1 }] },
    ],
  };
  const resolved = resolvePackageLinePricing(catalog, domainCatalog, legacyLine);
  const snapshot = createMenuProductPriceSnapshot(resolved, {
    currency: "MXN", productId: PACKAGE, restaurantId: RESTAURANT, variantId: null, fraction: null,
  }, legacyLine.modifierGroups);
  const modifierTotal = snapshot.modifiers.reduce((sum, modifier) => sum + modifier.unitPrice.amountMinor * modifier.quantity, 0);
  assert.equal(modifierTotal, 1_500, "Tomate is free from the legacy quota; Ranch (second base group) is paid");
});

test("package pricing stays closed for groups not configured on the package or its selected component", () => {
  const catalog = catalogWith();
  const domainCatalog = toDomainMenuCatalog(catalog, RESTAURANT);
  const resolved = resolvePackageLinePricing(catalog, domainCatalog, {
    ...line,
    modifierGroups: [
      line.modifierGroups[0]!,
      { groupId: INGREDIENTS, selections: [{ optionId: TOMATO, quantity: 1 }] },
      { groupId: "8c3f4e50-6172-4c83-8d94-b5c6d7e8f9ff", selections: [{ optionId: RANCH, quantity: 1 }] },
    ],
  });
  assert.throws(() => createMenuProductPriceSnapshot(resolved, {
    currency: "MXN", productId: PACKAGE, restaurantId: RESTAURANT, variantId: null, fraction: null,
  }, [
    line.modifierGroups[0]!,
    { groupId: INGREDIENTS, selections: [{ optionId: TOMATO, quantity: 1 }] },
    { groupId: "8c3f4e50-6172-4c83-8d94-b5c6d7e8f9ff", selections: [{ optionId: RANCH, quantity: 1 }] },
  ]));
});

test("ticket grouping attributes a component's frozen modifiers to its choice, by name", () => {
  const frozen = [
    { groupId: SLOT_GROUP, modifierId: SLOT_OPTION, name: "Mini Pizza" },
    { groupId: DRESSING, modifierId: RANCH, name: "Ranch" },
    { groupId: INGREDIENTS, modifierId: TOMATO, name: "Tomate" },
  ];
  const catalog = catalogWith();
  const component = catalog.products.find((product) => product.productId === MINI_PIZZA)!;
  const owns = (groupId: string) => (component.modifierGroupIds ?? []).includes(groupId);
  assert.deepEqual(packageModifierParents(catalog, PACKAGE, frozen),
    frozen.map((modifier) => modifier.groupId !== SLOT_GROUP && owns(modifier.groupId) ? SLOT_OPTION : undefined));
  assert.equal(packageModifierParents(catalog, PACKAGE, frozen)[2], SLOT_OPTION);
  assert.deepEqual(packageModifierParents(catalog, MINI_PIZZA, frozen), [undefined, undefined, undefined]);
});
