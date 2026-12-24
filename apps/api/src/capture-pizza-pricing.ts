import {
  createMenuProductPriceSnapshot,
  Money,
  PIZZA_HALVES_RULE_V2,
  resolvePizzaHalvesPricing,
  validateMenuCatalog,
  type MenuCatalog,
  type MenuProductCatalog,
  type ModifierPriceSnapshot,
  type OrderItemPriceSnapshot,
  type PizzaHalfInputV2,
  type PizzaHalfOptionPrice,
  type ValidatedMenuCatalog,
} from "@super-restaurant/domain";
import type { CaptureSelectionLineV1 } from "@super-restaurant/shared-types";

import type { CapturePizzaHalfV2, CapturePizzaLineV2 } from "./capture-pizza-plan.js";

/** Any reason a pizza V2 line cannot be priced from the live catalog; callers map it to a 409. */
export class PizzaLinePricingError extends Error {
  public constructor(public readonly reason: string) {
    super(`PIZZA_LINE_${reason}`);
    this.name = "PizzaLinePricingError";
  }
}

const fail = (reason: string): never => { throw new PizzaLinePricingError(reason); };

type ValidatedProduct = ValidatedMenuCatalog["products"][number];
type ValidatedGroup = ValidatedMenuCatalog["modifierGroups"][number];

function taxKey(product: ValidatedProduct): string {
  const tax = product.tax;
  return tax === undefined ? "" : [tax.taxId, tax.taxRuleVersion, tax.rate.numerator.toString(), tax.rate.denominator.toString(), tax.inclusion].join("|");
}

/**
 * Groups priced by the halves rule instead of the regular pipeline: every base group plus the group that
 * offers each loose extra option (an extra may live in a group that is also a base group).
 */
function pizzaGroupIds(
  product: Pick<MenuProductCatalog, "baseGroupIds" | "orderChoiceGroupIds" | "extraOptionIds">,
  catalog: ValidatedMenuCatalog,
): readonly string[] {
  const extraGroupIds = (product.extraOptionIds ?? []).flatMap((optionId) => {
    const group = catalog.modifierGroups.find((candidate) => candidate.options.some((option) => option.id === optionId));
    return group === undefined ? [] : [group.id];
  });
  return [...(product.baseGroupIds ?? []), ...(product.orderChoiceGroupIds ?? []), ...extraGroupIds];
}

function optionPrice(group: ValidatedGroup, optionId: string): PizzaHalfOptionPrice {
  const option = group.options.find((candidate) => candidate.id === optionId);
  if (option === undefined || !option.active || !group.active) return fail("option");
  return {
    ...(option.alwaysCharged === true ? { alwaysCharged: true } : {}),
    groupId: group.id, name: option.name, optionId: option.id, priceMinor: option.unitPrice.amountMinor,
  };
}

/** Portions (repeated ids) of each option of one half against the option's own maximum. */
function assertOptionMaximums(catalog: ValidatedMenuCatalog, chosen: readonly PizzaHalfOptionPrice[], reason: string): void {
  for (const { groupId, optionId } of chosen) {
    const maximum = catalog.modifierGroups.find((group) => group.id === groupId)?.options.find((option) => option.id === optionId)?.maximumQuantity;
    if (maximum !== undefined && chosen.filter((entry) => entry.optionId === optionId).length > maximum) fail(reason);
  }
}

function resolveHalf(catalog: ValidatedMenuCatalog, half: CapturePizzaHalfV2): { input: PizzaHalfInputV2; sizeKey: string; taxKey: string; removedNames: ReadonlyMap<string, string> } {
  const product = catalog.products.find((candidate) => candidate.id === half.productId);
  const category = product === undefined ? undefined : catalog.categories.find((candidate) => candidate.id === product.categoryId);
  if (product === undefined || !product.active || category === undefined || !category.active || product.pizzaMode === undefined) return fail("product");

  const activeVariants = (product.variants ?? []).filter((variant) => variant.active);
  const variant = half.variantId === null ? undefined : activeVariants.find((candidate) => candidate.id === half.variantId);
  if (half.variantId === null ? activeVariants.length > 0 : variant === undefined) return fail("variant");

  const customizeAtOrder = product.customizeAtOrder === true;
  const defaults = product.defaultIngredientOptionIds ?? [];
  if (half.removedIngredientOptionIds.some((id) => !defaults.includes(id))) return fail("removal_not_in_recipe");

  const baseGroups = (product.baseGroupIds ?? []).map((groupId) => {
    const group = catalog.modifierGroups.find((candidate) => candidate.id === groupId);
    return group === undefined ? fail("base_group") : group;
  });
  if (product.pizzaMode === "custom" && baseGroups.length === 0) return fail("base_group");
  // Recipe with prices; an option retired from the catalog is neither included, charged nor replaceable.
  const recipeIngredients = defaults.flatMap((id) => {
    const group = baseGroups.find((candidate) => candidate.active && candidate.options.some((option) => option.id === id && option.active));
    return group === undefined ? [] : [optionPrice(group, id)];
  });
  const choiceGroupIds = product.pizzaMode === "custom" ? (product.baseGroupIds ?? []) : (product.orderChoiceGroupIds ?? []);
  const choiceGroups = choiceGroupIds.map((groupId) => {
    const group = catalog.modifierGroups.find((candidate) => candidate.id === groupId);
    return group === undefined ? fail("choice_group") : group;
  });
  // Recipe choices are chosen among the base groups; every other pick needs a group open at order time.
  const recipeChoiceIds = new Set((product.recipeChoices ?? []).flatMap((choice) => choice.optionIds));
  const ingredients = half.ingredientOptionIds.map((id) => {
    if (recipeChoiceIds.has(id)) {
      const recipeGroup = baseGroups.find((candidate) => candidate.active && candidate.options.some((option) => option.id === id && option.active));
      return recipeGroup === undefined ? fail("option") : optionPrice(recipeGroup, id);
    }
    const group = choiceGroups.find((candidate) => candidate.options.some((option) => option.id === id));
    return group === undefined ? fail("option") : optionPrice(group, id);
  });
  for (const group of choiceGroups) {
    // A group's limits are about what is added, not about the recipe.
    const chosen = ingredients.filter((ingredient) => ingredient.groupId === group.id && !recipeChoiceIds.has(ingredient.optionId)).length;
    if ((group.maximumQuantity !== 0 && chosen > group.maximumQuantity) || chosen < group.minimumQuantity) {
      return fail("ingredient_quantity");
    }
  }
  assertOptionMaximums(catalog, ingredients, "ingredient_quantity");
  const removedNames = new Map(half.removedIngredientOptionIds.map((id) => {
    const option = baseGroups.flatMap((group) => group.options).find((candidate) => candidate.id === id);
    return option === undefined ? fail("removal_not_in_base_group") : [id, option.name] as const;
  }));

  // Extras are the product's loose charged options, whatever group offers them and even when that group
  // is also a base group; the role is decided by the list the option arrives in, never by its group.
  // A specialty also sells one more portion of an ingredient its recipe keeps.
  const offeredExtraOptionIds = product.extraOptionIds ?? [];
  const extras = half.extraOptionIds.map((id) => {
    if (!offeredExtraOptionIds.includes(id)) {
      return (product.pizzaMode === "specialty" && !half.removedIngredientOptionIds.includes(id)
        ? recipeIngredients.find((option) => option.optionId === id) : undefined) ?? fail("option");
    }
    const group = catalog.modifierGroups.find((candidate) => candidate.options.some((option) => option.id === id));
    return group === undefined ? fail("extra_group") : optionPrice(group, id);
  });
  const extraGroups = new Map<string, ValidatedGroup>();
  for (const extra of extras) {
    const group = catalog.modifierGroups.find((candidate) => candidate.id === extra.groupId);
    if (group === undefined) return fail("extra_group");
    extraGroups.set(group.id, group);
  }
  for (const group of extraGroups.values()) {
    const chosen = extras.filter((extra) => extra.groupId === group.id).length;
    const offered = group.options.some((option) => offeredExtraOptionIds.includes(option.id));
    if ((group.maximumQuantity !== 0 && chosen > group.maximumQuantity)
      || (offered && (product.pizzaMode === "custom" || customizeAtOrder) && chosen < group.minimumQuantity)) {
      return fail("extra_quantity");
    }
  }
  assertOptionMaximums(catalog, extras, "extra_quantity");

  return {
    input: {
      basePriceMinor: (variant?.unitPrice ?? product.unitPrice).amountMinor,
      extras,
      fraction: half.fraction,
      freeIngredientCount: product.freeIngredientCount ?? 0,
      ...(product.freeModifierGroupCounts === undefined || product.freeModifierGroupCounts.length === 0 ? {} : {
        freeModifierGroupCounts: product.freeModifierGroupCounts.map((entry) => ({ freeQuantity: entry.freeQuantity, groupId: entry.groupId })),
      }),
      ingredientGroupIds: baseGroups.map((group) => group.id),
      ingredients,
      kind: product.pizzaMode,
      productId: product.id,
      productName: product.name,
      ...(product.recipeChoices === undefined ? {} : {
        // A required choice never asks for more than what is still on sale.
        availableChoiceOptionIds: [...recipeChoiceIds].filter((id) => baseGroups.some((group) =>
          group.active && group.options.some((option) => option.id === id && option.active))),
        recipeChoices: product.recipeChoices,
      }),
      recipeIngredients,
      removedIngredientOptionIds: half.removedIngredientOptionIds,
      sizeId: variant?.id ?? product.id,
      sizeName: variant?.name ?? "Única",
      stationId: product.stationId,
    },
    removedNames,
    sizeKey: variant === undefined ? "" : variant.name.trim().toLowerCase(),
    taxKey: taxKey(product),
  };
}

/**
 * Prices one two-halves pizza line (plan schemaVersion 2) from the live catalog and returns the frozen
 * snapshot the Order would carry: the half-a product and size, the rule's base as `unitPrice`, one modifier
 * per charge (free ones at zero) and per removal, `geometry: "halves"` and the full `pizzaHalves` snapshot.
 * Non-pizza groups of the product price exactly like a whole line. Throws `PizzaLinePricingError` (or the
 * domain's own error) for anything the rules reject; the server never trusts client amounts.
 */
export function pricePizzaLineSnapshot(
  domainCatalog: MenuCatalog,
  restaurantId: string,
  line: Pick<CaptureSelectionLineV1, "modifierGroups" | "productId" | "variantId">,
  pizza: CapturePizzaLineV2,
): OrderItemPriceSnapshot {
  const catalog = validateMenuCatalog(domainCatalog);
  const resolved = pizza.halves.map((half) => resolveHalf(catalog, half));
  const [first, second] = resolved;
  if (first === undefined || second === undefined) return fail("halves");
  // Both halves are the same physical pizza: same size and the same fiscal treatment.
  if (first.sizeKey !== second.sizeKey || first.taxKey !== second.taxKey) return fail("halves_differ");

  const priced = resolvePizzaHalvesPricing({
    currency: catalog.currency,
    halves: resolved.map((entry) => entry.input),
    ruleVersion: pizza.ruleVersion,
  });
  if (Array.isArray(priced)) return fail((priced as readonly { code: string }[])[0]?.code ?? "rule");
  const pizzaHalves = priced as Exclude<typeof priced, readonly unknown[]>;

  const lineProduct = domainCatalog.products.find((candidate) => candidate.id === line.productId);
  if (lineProduct === undefined) return fail("product");
  const ownGroupIds = new Set(pizzaGroupIds(lineProduct, catalog));
  // The base and extra groups are priced by the rule and must arrive empty, like the legacy fraction groups.
  if (line.modifierGroups.some((group) => ownGroupIds.has(group.groupId) && group.selections.length > 0)) {
    return fail("pizza_group_selection");
  }
  // Price the product's other groups with the regular pipeline on a catalog where the pizza fields and groups
  // of this one product are not part of the product (they are handled above).
  const plainProduct: Record<string, unknown> = { ...lineProduct };
  for (const key of ["baseGroupIds", "customizeAtOrder", "defaultIngredientOptionIds", "extraOptionIds", "freeIngredientCount", "freeModifierGroupCounts", "orderChoiceGroupIds", "pizzaMode", "recipeChoices"]) {
    delete plainProduct[key];
  }
  const regularCatalog: MenuCatalog = {
    ...domainCatalog,
    modifierGroups: domainCatalog.modifierGroups.map((group) => (ownGroupIds.has(group.id) ? { ...group, productId: null } : group)),
    products: domainCatalog.products.map((product) => (product.id === lineProduct.id
      ? { ...(plainProduct as unknown as typeof lineProduct), modifierGroupIds: lineProduct.modifierGroupIds.filter((id) => !ownGroupIds.has(id)) }
      : product)),
  };
  const regular = createMenuProductPriceSnapshot(regularCatalog, {
    currency: catalog.currency,
    fraction: null,
    productId: line.productId,
    restaurantId,
    variantId: line.variantId,
  }, line.modifierGroups.filter((group) => !ownGroupIds.has(group.groupId)));

  const zero = new Money(0, catalog.currency);
  const removedNames = new Map(resolved.flatMap((entry) => [...entry.removedNames]));
  const catalogVersion = catalog.catalogVersion;
  const charged: ModifierPriceSnapshot[] = pizzaHalves.charges.map((charge) => {
    const scope = charge.fractions.length === 2 ? "both" : charge.fractions[0];
    const portions = Math.max(1, ...(charge.quantities ?? []));
    return {
      groupCatalogVersion: catalogVersion,
      // Same mapping as confirm_capture_draft_v3: only `ingredient` has its own group.
      groupId: charge.role === "ingredient" ? "pizza-ingredient" : "pizza-extra",
      groupName: `${charge.role}:${scope}`,
      modifierId: `pizza-${charge.role}:${scope}:${charge.optionId}`,
      // `amount` already adds up every portion (some may be free), so the count goes in the name.
      name: portions > 1 ? `${charge.name} x${portions}` : charge.name,
      quantity: 1,
      unitPrice: charge.amount,
    };
  });
  const removed: ModifierPriceSnapshot[] = pizzaHalves.halves.flatMap((half) => half.removedIngredientOptionIds.map((id) => ({
    groupCatalogVersion: catalogVersion,
    groupId: "fraction-exclusion",
    groupName: `exclude:${half.fraction}`,
    modifierId: `exclude:${half.fraction}:${id}`,
    name: `Sin ${removedNames.get(id) ?? fail("removal_not_in_base_group")}`,
    quantity: 1,
    unitPrice: zero,
  })));

  if (pizzaHalves.ruleVersion !== PIZZA_HALVES_RULE_V2) return fail("rule");
  return Object.freeze({
    ...regular,
    geometry: "halves" as const,
    modifiers: Object.freeze([...regular.modifiers, ...charged, ...removed]),
    pizzaHalves,
    unitPrice: pizzaHalves.basePrice,
  });
}
