import { DomainError, InvalidSnapshotError } from "./errors.js";
import { Money } from "./money.js";
import type { ModifierPriceSnapshot, OrderItemPriceSnapshot, TaxSnapshot } from "./order-totals.js";

/** v1 supports only whole pizzas or two halves; quarters and other geometries are rejected. */
export type PizzaFraction = "whole" | "half-a" | "half-b";
export type FractionGeometry = "whole" | "halves";
export type FractionPricingActorRole = "staff" | "manager";

const MAX_EXTRAS_PER_FRACTION = 5;

/**
 * A half "built ingredient by ingredient" has no flavor option. The frozen breakdown entry keeps the
 * non-empty text shape older snapshots use, so it carries this sentinel id and display name instead.
 */
export const FRACTION_CUSTOM_FLAVOR_ID = "custom";
export const FRACTION_CUSTOM_FLAVOR_NAME = "Armada";

export interface FractionFlavorOption {
  readonly optionId: string;
  readonly name: string;
  /** Price of this flavor as a whole pizza; halves are priced by the maximum selected flavor price. */
  readonly priceMinor: number;
  /** Branch supervisor availability flag; false blocks selection regardless of station. */
  readonly active: boolean;
}

export interface FractionExtraOption {
  readonly optionId: string;
  readonly name: string;
  /** Full charge when applied to a whole pizza; halved (rounded up) when applied to one half. */
  readonly priceMinor: number;
  readonly active: boolean;
}

export interface FractionIncludedIngredient {
  readonly ingredientId: string;
  readonly name: string;
}

export interface FractionComboSubstitutionOption {
  readonly optionId: string;
  readonly name: string;
  /** Equivalence group; substituting within the default option's group is free. */
  readonly groupId: string;
  /** Explicit surcharge charged only when the chosen option's group differs from the default's. */
  readonly surchargeMinor: number;
  readonly active: boolean;
}

export interface FractionComboSlot {
  readonly slotId: string;
  readonly defaultOptionId: string;
  readonly options: readonly FractionComboSubstitutionOption[];
}

/** Historical catalog facts for one configured pizza variant; read once, then frozen into a snapshot. */
export interface FractionPricingVariant {
  readonly restaurantId: string;
  readonly catalogVersion: string;
  readonly variantId: string;
  readonly productId: string;
  readonly name: string;
  readonly sku?: string;
  readonly stationId: string;
  readonly unit: string;
  readonly currency: string;
  /** Branch supervisor availability flag for the whole variant. */
  readonly active: boolean;
  readonly flavors: readonly FractionFlavorOption[];
  /**
   * Base price of a half built ingredient by ingredient (the size price, or the product price when
   * it has no sizes). Absent means the product allows no custom half: a null flavor is rejected.
   */
  readonly customHalfPriceMinor?: number;
  readonly extras: readonly FractionExtraOption[];
  readonly includedIngredients: readonly FractionIncludedIngredient[];
  readonly comboSlots: readonly FractionComboSlot[];
  readonly tax?: TaxSnapshot;
}

export interface ResolveFractionSlotSelection {
  readonly fraction: PizzaFraction;
  /** `null` is a half built ingredient by ingredient; at least one half of a pizza must name a flavor. */
  readonly flavorOptionId: string | null;
  readonly extraOptionIds: readonly string[];
  readonly excludedIngredientIds: readonly string[];
}

export interface ResolveFractionComboSubstitutionSelection {
  readonly slotId: string;
  readonly optionId: string;
}

export interface ResolveFractionPricingInput {
  readonly restaurantId: string;
  readonly catalogVersion: string;
  readonly variantId: string;
  readonly geometry: FractionGeometry;
  readonly slots: readonly ResolveFractionSlotSelection[];
  readonly comboSubstitutions: readonly ResolveFractionComboSubstitutionSelection[];
}

export interface ResolveFractionPricingContext {
  readonly actorId: string;
  readonly actorRole: FractionPricingActorRole;
  /** Required, audited, only honored when actorRole is "manager", to exceed the 5-extras-per-fraction limit. */
  readonly overrideReason?: string;
}

export type FractionPricingIssueCode =
  | "invalid_geometry"
  | "slot_mismatch"
  | "fraction_both_custom"
  | "custom_half_unavailable"
  | "variant_scope_mismatch"
  | "variant_inactive"
  | "flavor_not_found"
  | "flavor_inactive"
  | "extra_not_found"
  | "extra_inactive"
  | "extra_duplicate"
  | "extra_limit_exceeded"
  | "extra_override_authorization_required"
  | "extra_override_reason_required"
  | "exclusion_not_found"
  | "exclusion_duplicate"
  | "combo_slot_not_found"
  | "combo_slot_duplicate"
  | "combo_option_not_found"
  | "combo_option_inactive";

export interface FractionPricingIssue {
  readonly code: FractionPricingIssueCode;
  readonly fraction?: PizzaFraction;
  readonly detail: string;
}

export interface FractionPriceBreakdownEntry {
  readonly fraction: PizzaFraction;
  readonly flavorOptionId: string;
  /** Frozen display name of the flavor, so kitchen tickets never re-read the catalog. */
  readonly flavorName: string;
  readonly amountMinor: number;
}

/** Additive, optional extension of the frozen order-item snapshot; existing consumers ignore these fields. */
export interface FractionOrderItemPriceSnapshot extends OrderItemPriceSnapshot {
  readonly variantId: string;
  readonly geometry: FractionGeometry;
  readonly fractionBreakdown: readonly FractionPriceBreakdownEntry[];
}

/**
 * Resolves the frozen, historical price snapshot for one configured pizza selection.
 *
 * Pure and total: never throws for a well-formed but rule-violating selection (returns issues
 * instead); throws only for structurally malformed arguments (wrong shapes/types), consistent
 * with the domain's other snapshot boundaries. The returned snapshot never re-reads the catalog;
 * it is the sole pricing authority for the resulting order item.
 */
export function resolveFractionPricing(
  variantValue: FractionPricingVariant,
  inputValue: ResolveFractionPricingInput,
  contextValue: ResolveFractionPricingContext,
): FractionOrderItemPriceSnapshot | readonly FractionPricingIssue[] {
  const variant = normalizeVariant(variantValue);
  const input = normalizeInput(inputValue);
  const context = normalizeContext(contextValue);
  const issues: FractionPricingIssue[] = [];

  if (input.geometry !== "whole" && input.geometry !== "halves") {
    issues.push({ code: "invalid_geometry", detail: "geometry must be whole or halves; quarters are not supported in v1" });
    return deepFreeze(issues);
  }

  const expectedFractions: readonly PizzaFraction[] = input.geometry === "whole" ? ["whole"] : ["half-a", "half-b"];
  const slotFractions = input.slots.map((slot) => slot.fraction);
  const matchesGeometry = expectedFractions.length === slotFractions.length
    && expectedFractions.every((fraction) => slotFractions.includes(fraction))
    && new Set(slotFractions).size === slotFractions.length;
  if (!matchesGeometry) {
    issues.push({ code: "slot_mismatch", detail: `geometry ${input.geometry} requires exactly the fractions ${expectedFractions.join(", ")}` });
    return deepFreeze(issues);
  }

  if (input.geometry === "halves" && input.slots.every((slot) => slot.flavorOptionId === null)) {
    issues.push({ code: "fraction_both_custom", detail: "at least one half must be a flavor; two custom halves are a whole pizza built with ordinary modifiers" });
    return deepFreeze(issues);
  }

  if (variant.restaurantId !== input.restaurantId || variant.catalogVersion !== input.catalogVersion || variant.variantId !== input.variantId) {
    issues.push({ code: "variant_scope_mismatch", detail: "the selection does not match the variant's restaurant, catalogVersion, and variantId" });
    return deepFreeze(issues);
  }

  if (!variant.active) {
    issues.push({ code: "variant_inactive", detail: "the variant is marked unavailable for its branch" });
    return deepFreeze(issues);
  }

  const flavorsById = new Map(variant.flavors.map((flavor) => [flavor.optionId, flavor]));
  const extrasById = new Map(variant.extras.map((extra) => [extra.optionId, extra]));
  const ingredientsById = new Map(variant.includedIngredients.map((ingredient) => [ingredient.ingredientId, ingredient]));

  const modifiers: ModifierPriceSnapshot[] = [];
  const fractionBreakdown: FractionPriceBreakdownEntry[] = [];

  for (const slot of input.slots) {
    if (slot.flavorOptionId === null) {
      if (slot.fraction === "whole" || variant.customHalfPriceMinor === undefined) {
        issues.push({ code: "custom_half_unavailable", fraction: slot.fraction, detail: "a half built ingredient by ingredient needs a half-and-half product with an ingredient group" });
        continue;
      }
      fractionBreakdown.push({
        amountMinor: variant.customHalfPriceMinor,
        flavorName: FRACTION_CUSTOM_FLAVOR_NAME,
        flavorOptionId: FRACTION_CUSTOM_FLAVOR_ID,
        fraction: slot.fraction,
      });
    } else {
      const flavor = flavorsById.get(slot.flavorOptionId);
      if (flavor === undefined) {
        issues.push({ code: "flavor_not_found", fraction: slot.fraction, detail: `flavor ${slot.flavorOptionId} does not exist on this variant` });
        continue;
      }
      if (!flavor.active) {
        issues.push({ code: "flavor_inactive", fraction: slot.fraction, detail: `flavor ${slot.flavorOptionId} is unavailable for its branch` });
        continue;
      }
      fractionBreakdown.push({ amountMinor: flavor.priceMinor, flavorName: flavor.name, flavorOptionId: flavor.optionId, fraction: slot.fraction });
    }

    if (new Set(slot.extraOptionIds).size !== slot.extraOptionIds.length) {
      issues.push({ code: "extra_duplicate", fraction: slot.fraction, detail: "an extra was selected more than once on the same fraction" });
    }
    if (new Set(slot.excludedIngredientIds).size !== slot.excludedIngredientIds.length) {
      issues.push({ code: "exclusion_duplicate", fraction: slot.fraction, detail: "an ingredient was excluded more than once on the same fraction" });
    }

    if (slot.extraOptionIds.length > MAX_EXTRAS_PER_FRACTION) {
      if (context.actorRole !== "manager") {
        issues.push({ code: "extra_override_authorization_required", fraction: slot.fraction, detail: "exceeding 5 extras on one fraction requires a manager override" });
      } else if (context.overrideReason === undefined || context.overrideReason.trim().length === 0) {
        issues.push({ code: "extra_override_reason_required", fraction: slot.fraction, detail: "a manager override to exceed 5 extras requires a non-empty reason" });
      }
    }

    for (const extraOptionId of slot.extraOptionIds) {
      const extra = extrasById.get(extraOptionId);
      if (extra === undefined) {
        issues.push({ code: "extra_not_found", fraction: slot.fraction, detail: `extra ${extraOptionId} does not exist on this variant` });
        continue;
      }
      if (!extra.active) {
        issues.push({ code: "extra_inactive", fraction: slot.fraction, detail: `extra ${extraOptionId} is unavailable for its branch` });
        continue;
      }
      const charged = slot.fraction === "whole"
        ? new Money(extra.priceMinor, variant.currency)
        : new Money(extra.priceMinor, variant.currency).multiplyRatio(1n, 2n, "ceil");
      modifiers.push(deepFreeze({
        groupId: "fraction-extra",
        groupCatalogVersion: variant.catalogVersion,
        groupName: `extra:${slot.fraction}`,
        modifierId: `extra:${slot.fraction}:${extraOptionId}`,
        name: extra.name,
        quantity: 1,
        unitPrice: charged,
      }));
    }

    for (const ingredientId of slot.excludedIngredientIds) {
      const ingredient = ingredientsById.get(ingredientId);
      if (ingredient === undefined) {
        issues.push({ code: "exclusion_not_found", fraction: slot.fraction, detail: `included ingredient ${ingredientId} does not exist on this variant` });
        continue;
      }
      modifiers.push(deepFreeze({
        groupId: "fraction-exclusion",
        groupCatalogVersion: variant.catalogVersion,
        groupName: `exclude:${slot.fraction}`,
        modifierId: `exclude:${slot.fraction}:${ingredientId}`,
        name: `Sin ${ingredient.name}`,
        // Quantity 1 at a zero price: order-item snapshots reject non-positive quantities.
        quantity: 1,
        unitPrice: new Money(0, variant.currency),
      }));
    }
  }

  if (new Set(input.comboSubstitutions.map((selection) => selection.slotId)).size !== input.comboSubstitutions.length) {
    issues.push({ code: "combo_slot_duplicate", detail: "a combo slot was substituted more than once" });
  }
  const comboSlotsById = new Map(variant.comboSlots.map((slot) => [slot.slotId, slot]));
  for (const selection of input.comboSubstitutions) {
    const comboSlot = comboSlotsById.get(selection.slotId);
    if (comboSlot === undefined) {
      issues.push({ code: "combo_slot_not_found", detail: `combo slot ${selection.slotId} does not exist on this variant` });
      continue;
    }
    const chosen = comboSlot.options.find((option) => option.optionId === selection.optionId);
    if (chosen === undefined) {
      issues.push({ code: "combo_option_not_found", detail: `combo option ${selection.optionId} does not exist in slot ${selection.slotId}` });
      continue;
    }
    if (!chosen.active) {
      issues.push({ code: "combo_option_inactive", detail: `combo option ${selection.optionId} is unavailable for its branch` });
      continue;
    }
    if (chosen.optionId === comboSlot.defaultOptionId) {
      continue;
    }
    const defaultOption = comboSlot.options.find((option) => option.optionId === comboSlot.defaultOptionId);
    const withinGroup = defaultOption !== undefined && defaultOption.groupId === chosen.groupId;
    modifiers.push(deepFreeze({
      groupId: "combo-substitution",
      groupCatalogVersion: variant.catalogVersion,
      groupName: `combo:${comboSlot.slotId}`,
      modifierId: `combo:${comboSlot.slotId}:${chosen.optionId}`,
      name: chosen.name,
      quantity: 1,
      unitPrice: withinGroup ? new Money(0, variant.currency) : new Money(chosen.surchargeMinor, variant.currency),
    }));
  }

  if (issues.length > 0) {
    return deepFreeze(issues);
  }

  const unitPriceMinor = fractionBreakdown.reduce((max, entry) => Math.max(max, entry.amountMinor), 0);

  return deepFreeze({
    catalogVersion: variant.catalogVersion,
    fractionBreakdown,
    geometry: input.geometry,
    modifiers,
    name: variant.name,
    productId: variant.productId,
    ...(variant.sku === undefined ? {} : { sku: variant.sku }),
    stationId: variant.stationId,
    ...(variant.tax === undefined ? {} : { tax: variant.tax }),
    unit: variant.unit,
    unitPrice: new Money(unitPriceMinor, variant.currency),
    variantId: variant.variantId,
  });
}

/*
 * Normalization below deliberately duplicates the "own data descriptor" boundary pattern used by
 * order-totals.ts / configured-catalog.ts / configured-selection.ts (own asPlainRecord/ownData/
 * ownDataArray helpers per file) rather than importing theirs: every one of those modules keeps its
 * own copy so a change to one boundary can never silently loosen another's. Every record read goes
 * through `ownData`/`optionalOwnData`, which fail closed on a missing own-value descriptor — so a
 * getter, an inherited/prototype value, or a Proxy whose `get` trap fabricates a value is rejected
 * instead of silently accepted. Reading `Reflect.ownKeys`/`Object.getPrototypeOf` on a hostile Proxy
 * that throws from those traps propagates that throw here, which normalizeVariant/normalizeInput/
 * normalizeContext funnel into InvalidSnapshotError via atFractionPricingBoundary.
 */

function normalizeVariant(value: unknown): FractionPricingVariant {
  return atFractionPricingBoundary("fraction pricing variant", () => {
    const record = asPlainRecord(value, "fraction pricing variant");
    const restaurantId = ownData(record, "restaurantId", "variant restaurantId");
    const catalogVersion = ownData(record, "catalogVersion", "variant catalogVersion");
    const variantId = ownData(record, "variantId", "variant variantId");
    const productId = ownData(record, "productId", "variant productId");
    const name = ownData(record, "name", "variant name");
    const sku = optionalOwnData(record, "sku", "variant sku");
    const stationId = ownData(record, "stationId", "variant stationId");
    const unit = ownData(record, "unit", "variant unit");
    const currencyValue = ownData(record, "currency", "variant currency");
    const active = ownData(record, "active", "variant active");
    const tax = optionalOwnData(record, "tax", "variant tax");
    const customHalfPrice = optionalOwnData(record, "customHalfPriceMinor", "variant customHalfPriceMinor");
    assertText(restaurantId as string, "variant restaurantId");
    assertText(catalogVersion as string, "variant catalogVersion");
    assertText(variantId as string, "variant variantId");
    assertText(productId as string, "variant productId");
    assertText(name as string, "variant name");
    if (sku !== undefined) assertText(sku as string, "variant sku");
    assertText(stationId as string, "variant stationId");
    assertText(unit as string, "variant unit");
    const currency = new Money(0, currencyValue as string).currency;
    if (typeof active !== "boolean") throw new InvalidSnapshotError("variant active");

    const customHalfPriceMinor = customHalfPrice === undefined
      ? undefined
      : new Money(customHalfPrice as number, currency).amountMinor;
    if (customHalfPriceMinor !== undefined && customHalfPriceMinor < 0) throw new InvalidSnapshotError("variant customHalfPriceMinor");

    const flavors = ownDataArray(record, "flavors", "variant flavors").map((flavor) => normalizeFlavor(flavor, currency));
    if (flavors.length === 0) throw new InvalidSnapshotError("variant flavors");
    if (!unique(flavors.map((flavor) => flavor.optionId))) throw new InvalidSnapshotError("variant flavors optionId");

    const extras = ownDataArray(record, "extras", "variant extras").map((extra) => normalizeExtra(extra, currency));
    if (!unique(extras.map((extra) => extra.optionId))) throw new InvalidSnapshotError("variant extras optionId");

    const includedIngredients = ownDataArray(record, "includedIngredients", "variant includedIngredients").map(normalizeIngredient);
    if (!unique(includedIngredients.map((ingredient) => ingredient.ingredientId))) {
      throw new InvalidSnapshotError("variant includedIngredients ingredientId");
    }

    const comboSlots = ownDataArray(record, "comboSlots", "variant comboSlots").map(normalizeComboSlot);
    if (!unique(comboSlots.map((slot) => slot.slotId))) throw new InvalidSnapshotError("variant comboSlots slotId");

    return deepFreeze({
      active,
      catalogVersion: catalogVersion as string,
      comboSlots,
      currency,
      ...(customHalfPriceMinor === undefined ? {} : { customHalfPriceMinor }),
      extras,
      flavors,
      includedIngredients,
      name: name as string,
      productId: productId as string,
      restaurantId: restaurantId as string,
      ...(sku === undefined ? {} : { sku: sku as string }),
      stationId: stationId as string,
      ...(tax === undefined ? {} : { tax: normalizeTaxSnapshot(tax) }),
      unit: unit as string,
      variantId: variantId as string,
    });
  });
}

function normalizeFlavor(value: unknown, currency: string): FractionFlavorOption {
  const record = asPlainRecord(value, "fraction flavor option");
  const optionId = ownData(record, "optionId", "flavor optionId");
  const name = ownData(record, "name", "flavor name");
  const priceMinorValue = ownData(record, "priceMinor", "flavor priceMinor");
  const active = ownData(record, "active", "flavor active");
  assertText(optionId as string, "flavor optionId");
  assertText(name as string, "flavor name");
  const priceMinor = new Money(priceMinorValue as number, currency).amountMinor;
  if (priceMinor < 0) throw new InvalidSnapshotError("flavor priceMinor");
  if (typeof active !== "boolean") throw new InvalidSnapshotError("flavor active");
  return deepFreeze({ active, name: name as string, optionId: optionId as string, priceMinor });
}

function normalizeExtra(value: unknown, currency: string): FractionExtraOption {
  const record = asPlainRecord(value, "fraction extra option");
  const optionId = ownData(record, "optionId", "extra optionId");
  const name = ownData(record, "name", "extra name");
  const priceMinorValue = ownData(record, "priceMinor", "extra priceMinor");
  const active = ownData(record, "active", "extra active");
  assertText(optionId as string, "extra optionId");
  assertText(name as string, "extra name");
  const priceMinor = new Money(priceMinorValue as number, currency).amountMinor;
  if (priceMinor < 0) throw new InvalidSnapshotError("extra priceMinor");
  if (typeof active !== "boolean") throw new InvalidSnapshotError("extra active");
  return deepFreeze({ active, name: name as string, optionId: optionId as string, priceMinor });
}

function normalizeIngredient(value: unknown): FractionIncludedIngredient {
  const record = asPlainRecord(value, "fraction included ingredient");
  const ingredientId = ownData(record, "ingredientId", "ingredient ingredientId");
  const name = ownData(record, "name", "ingredient name");
  assertText(ingredientId as string, "ingredient ingredientId");
  assertText(name as string, "ingredient name");
  return deepFreeze({ ingredientId: ingredientId as string, name: name as string });
}

function normalizeComboSlot(value: unknown): FractionComboSlot {
  const record = asPlainRecord(value, "fraction combo slot");
  const slotId = ownData(record, "slotId", "combo slot slotId");
  const defaultOptionId = ownData(record, "defaultOptionId", "combo slot defaultOptionId");
  assertText(slotId as string, "combo slot slotId");
  assertText(defaultOptionId as string, "combo slot defaultOptionId");
  const options = ownDataArray(record, "options", "combo slot options").map(normalizeComboOption);
  if (options.length === 0) throw new InvalidSnapshotError("combo slot options");
  if (!unique(options.map((option) => option.optionId))) throw new InvalidSnapshotError("combo slot options optionId");
  if (!options.some((option) => option.optionId === defaultOptionId)) {
    throw new InvalidSnapshotError("combo slot defaultOptionId");
  }
  return deepFreeze({ defaultOptionId: defaultOptionId as string, options, slotId: slotId as string });
}

function normalizeComboOption(value: unknown): FractionComboSubstitutionOption {
  const record = asPlainRecord(value, "fraction combo option");
  const optionId = ownData(record, "optionId", "combo option optionId");
  const name = ownData(record, "name", "combo option name");
  const groupId = ownData(record, "groupId", "combo option groupId");
  const surchargeMinor = ownData(record, "surchargeMinor", "combo option surchargeMinor");
  const active = ownData(record, "active", "combo option active");
  assertText(optionId as string, "combo option optionId");
  assertText(name as string, "combo option name");
  assertText(groupId as string, "combo option groupId");
  if (!Number.isSafeInteger(surchargeMinor) || (surchargeMinor as number) < 0) {
    throw new InvalidSnapshotError("combo option surchargeMinor");
  }
  if (typeof active !== "boolean") throw new InvalidSnapshotError("combo option active");
  return deepFreeze({
    active,
    groupId: groupId as string,
    name: name as string,
    optionId: optionId as string,
    surchargeMinor: surchargeMinor as number,
  });
}

function normalizeInput(value: unknown): ResolveFractionPricingInput {
  return atFractionPricingBoundary("fraction pricing selection", () => {
    const record = asPlainRecord(value, "fraction pricing selection");
    const restaurantId = ownData(record, "restaurantId", "selection restaurantId");
    const catalogVersion = ownData(record, "catalogVersion", "selection catalogVersion");
    const variantId = ownData(record, "variantId", "selection variantId");
    const geometry = ownData(record, "geometry", "selection geometry");
    assertText(restaurantId as string, "selection restaurantId");
    assertText(catalogVersion as string, "selection catalogVersion");
    assertText(variantId as string, "selection variantId");
    if (typeof geometry !== "string") throw new InvalidSnapshotError("selection geometry");

    const slots = ownDataArray(record, "slots", "selection slots").map(normalizeSlotSelection);
    if (slots.length === 0) throw new InvalidSnapshotError("selection slots");
    const comboSubstitutions = ownDataArray(record, "comboSubstitutions", "selection comboSubstitutions").map(normalizeComboSelection);

    return deepFreeze({
      catalogVersion: catalogVersion as string,
      comboSubstitutions,
      geometry: geometry as FractionGeometry,
      restaurantId: restaurantId as string,
      slots,
      variantId: variantId as string,
    });
  });
}

function normalizeSlotSelection(value: unknown): ResolveFractionSlotSelection {
  const record = asPlainRecord(value, "fraction slot selection");
  const fraction = ownData(record, "fraction", "slot fraction");
  const flavorOptionId = ownData(record, "flavorOptionId", "slot flavorOptionId");
  if (fraction !== "whole" && fraction !== "half-a" && fraction !== "half-b") {
    throw new InvalidSnapshotError("slot fraction");
  }
  if (flavorOptionId !== null) assertText(flavorOptionId as string, "slot flavorOptionId");
  const extraOptionIds = ownDataArray(record, "extraOptionIds", "slot extraOptionIds")
    .map((id) => assertTextReturn(id, "slot extraOptionId"));
  const excludedIngredientIds = ownDataArray(record, "excludedIngredientIds", "slot excludedIngredientIds")
    .map((id) => assertTextReturn(id, "slot excludedIngredientId"));
  return deepFreeze({
    excludedIngredientIds,
    extraOptionIds,
    flavorOptionId: flavorOptionId as string | null,
    fraction,
  });
}

function normalizeComboSelection(value: unknown): ResolveFractionComboSubstitutionSelection {
  const record = asPlainRecord(value, "fraction combo selection");
  const slotId = ownData(record, "slotId", "combo selection slotId");
  const optionId = ownData(record, "optionId", "combo selection optionId");
  assertText(slotId as string, "combo selection slotId");
  assertText(optionId as string, "combo selection optionId");
  return deepFreeze({ optionId: optionId as string, slotId: slotId as string });
}

function normalizeContext(value: unknown): ResolveFractionPricingContext {
  return atFractionPricingBoundary("fraction pricing context", () => {
    const record = asPlainRecord(value, "fraction pricing context");
    const actorId = ownData(record, "actorId", "context actorId");
    const actorRole = ownData(record, "actorRole", "context actorRole");
    const overrideReason = optionalOwnData(record, "overrideReason", "context overrideReason");
    assertText(actorId as string, "context actorId");
    if (actorRole !== "staff" && actorRole !== "manager") throw new InvalidSnapshotError("context actorRole");
    if (overrideReason !== undefined && typeof overrideReason !== "string") {
      throw new InvalidSnapshotError("context overrideReason");
    }
    return deepFreeze({
      actorId: actorId as string,
      actorRole,
      ...(overrideReason === undefined ? {} : { overrideReason: overrideReason as string }),
    });
  });
}

function normalizeTaxSnapshot(value: unknown): TaxSnapshot {
  const record = asPlainRecord(value, "variant tax snapshot");
  const taxId = ownData(record, "taxId", "tax taxId");
  const name = ownData(record, "name", "tax name");
  const taxRuleVersion = ownData(record, "taxRuleVersion", "tax taxRuleVersion");
  const inclusion = ownData(record, "inclusion", "tax inclusion");
  const rate = asPlainRecord(ownData(record, "rate", "tax rate"), "tax rate");
  const numerator = ownData(rate, "numerator", "tax rate numerator");
  const denominator = ownData(rate, "denominator", "tax rate denominator");
  assertText(taxId as string, "tax taxId");
  assertText(name as string, "tax name");
  assertText(taxRuleVersion as string, "tax taxRuleVersion");
  if (inclusion !== "included" && inclusion !== "excluded") throw new InvalidSnapshotError("tax inclusion");
  if (typeof numerator !== "bigint" || typeof denominator !== "bigint" || numerator < 0n || denominator <= 0n) {
    throw new InvalidSnapshotError("tax rate");
  }
  return deepFreeze({
    inclusion,
    name: name as string,
    rate: deepFreeze({ denominator, numerator }),
    taxId: taxId as string,
    taxRuleVersion: taxRuleVersion as string,
  });
}

function asPlainRecord(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new InvalidSnapshotError(field);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new InvalidSnapshotError(field);
  return value as Record<string, unknown>;
}

function ownData(record: Record<string, unknown>, key: string, field: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (descriptor === undefined || !("value" in descriptor)) throw new InvalidSnapshotError(field);
  return descriptor.value;
}

function optionalOwnData(record: Record<string, unknown>, key: string, field: string): unknown | undefined {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  if (descriptor === undefined) return undefined;
  if (!("value" in descriptor)) throw new InvalidSnapshotError(field);
  return descriptor.value;
}

function ownDataArray(record: Record<string, unknown>, key: string, field: string): readonly unknown[] {
  const value = ownData(record, key, field);
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new InvalidSnapshotError(field);
  const length = Object.getOwnPropertyDescriptor(value, "length");
  if (length === undefined || !("value" in length) || !Number.isSafeInteger(length.value) || length.value < 0) {
    throw new InvalidSnapshotError(field);
  }
  const items: unknown[] = [];
  for (let index = 0; index < length.value; index += 1) {
    items.push(ownData(value as unknown as Record<string, unknown>, String(index), field));
  }
  return items;
}

function assertText(value: string, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) throw new InvalidSnapshotError(field);
}

function assertTextReturn(value: unknown, field: string): string {
  assertText(value as string, field);
  return value as string;
}

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function atFractionPricingBoundary<T>(field: string, operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new InvalidSnapshotError(field);
  }
}

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value !== null && typeof value === "object" && !seen.has(value)) {
    seen.add(value);
    for (const child of Object.values(value)) deepFreeze(child, seen);
    Object.freeze(value);
  }
  return value;
}

/*
 * Pizza halves V2 (P3-1). Pure and independent of the legacy flavor model above: the legacy rule keeps
 * rejecting two custom halves (`fraction_both_custom`); V2 prices them with one formula:
 *
 *   total = base + sum(other half's recipe) + sum(charged ingredient) + sum(extra)
 *   base  = max(full-pizza price of each half), which includes that half's recipe; between equal prices, the
 *           base that gives the smaller total (then half-a)
 *   other half's recipe: each ingredient not removed there that the base half does not bring (recipe not
 *           removed, or chosen) costs its full price and never consumes N
 *   an option chosen on the other half that the base half's recipe brings costs 0 and never consumes N
 *   replacement: each removed recipe ingredient lets the same half swap in one chosen option of an ingredient
 *           group, priced like the original: free when it was included, at most its charge otherwise. The most
 *           expensive options are swapped first; asking again for a removed ingredient is not a swap; no N spent
 *   N     = freeIngredientCount of the most expensive custom half (ties: smaller productId, then half-a);
 *           with a single custom half (mixed selection) it is that half's N, applied only to its ingredients
 *   portions: an option may be repeated on a half. Its portions are numbered per half, starting after the one its own
 *           kept recipe brings (asking for a recipe ingredient again is an additional portion); the k-th portion of
 *           both halves is the same one, so an option is paid max(half-a, half-b) times. "Option" below is a portion
 *   the first N portions still payable by (price asc, groupId, optionId) are free
 *   every charged portion costs its full price once, whether it goes on one half or on both
 *   an `alwaysCharged` option never takes a free slot, decides N or replaces a removed ingredient; it is only
 *           included when a specialty's recipe brings it
 *   extras never consume N
 *   an ingredient of one half that is an extra of the other covers the whole pizza: the extra pays it once, in full
 *   two identical halves are a whole pizza: the recipe is included and every other charged option costs its full price
 *   recipe choices (specialty): up to `pick` chosen options of each choice, the most expensive first, are recipe of
 *           that half (included, or charged like the rest of the other half's recipe), but stay listed as ingredients
 *           so the kitchen reads them; the ones beyond `pick` cost their full price. None of them takes a free slot,
 *           decides N or replaces a removed ingredient. A `required` choice needs `pick` options, or as many as are
 *           still available (none available: nothing is required); fewer is an issue
 */
export const PIZZA_HALVES_RULE_V1 = "pizza-halves-v1";
export const PIZZA_HALVES_RULE_V2 = "pizza-halves-v2";
/** Version of the frozen snapshot shape; readers fail closed on any other value. */
export const PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION = 1;

export type PizzaHalfKind = "specialty" | "custom";
export type PizzaHalfFraction = Exclude<PizzaFraction, "whole">;

export interface PizzaHalfOptionPrice {
  readonly optionId: string;
  readonly groupId: string;
  readonly name: string;
  /** Full price of one portion, on one half or on both. */
  readonly priceMinor: number;
  /** Never free: it takes no free slot and replaces nothing. */
  readonly alwaysCharged?: boolean;
}

export interface PizzaHalfFreeGroupQuantity {
  readonly groupId: string;
  readonly freeQuantity: number;
}

/** One "this or that" of a specialty's recipe: up to `pick` of `optionIds` are part of the recipe. */
export interface PizzaRecipeChoice {
  readonly optionIds: readonly string[];
  readonly pick: number;
  readonly required: boolean;
}
export const PIZZA_MAX_RECIPE_CHOICES = 10;

export interface PizzaHalfInputV2 {
  readonly fraction: PizzaHalfFraction;
  /** Stable product UUID; the deterministic tie-break between two equally priced custom halves. */
  readonly productId: string;
  readonly productName: string;
  /** Preparation station of this half's product, frozen so the kitchen never re-reads the catalog. */
  readonly stationId: string;
  /** Chosen size of this half (the size id and its frozen display name). */
  readonly sizeId: string;
  readonly sizeName: string;
  readonly kind: PizzaHalfKind;
  /** Whole-pizza price of this half's product at the chosen size. */
  readonly basePriceMinor: number;
  readonly freeIngredientCount: number;
  /** Per-group free quotas; when present they replace `freeIngredientCount` for the chosen ingredients. */
  readonly freeModifierGroupCounts?: readonly PizzaHalfFreeGroupQuantity[];
  /** Custom or order-choice ingredients: the chosen ingredients, one entry per portion. */
  readonly ingredients: readonly PizzaHalfOptionPrice[];
  /** One entry per portion. */
  readonly extras: readonly PizzaHalfOptionPrice[];
  /** Specialty only: removed recipe ingredients; removal never discounts. */
  readonly removedIngredientOptionIds: readonly string[];
  /** Full recipe of the product with its prices (removals included); only a specialty's recipe counts. */
  readonly recipeIngredients?: readonly PizzaHalfOptionPrice[];
  /** Specialty only: recipe parts chosen at order time; the chosen options arrive in `ingredients`. */
  readonly recipeChoices?: readonly PizzaRecipeChoice[];
  /** Options of `recipeChoices` that can be chosen today (active, in an active group); absent means all of them. */
  readonly availableChoiceOptionIds?: readonly string[];
  /** Groups whose options may replace a removed recipe ingredient; crusts and dressings stay out. */
  readonly ingredientGroupIds?: readonly string[];
}

export interface ResolvePizzaHalvesPricingInput {
  readonly ruleVersion: string;
  readonly currency: string;
  readonly halves: readonly PizzaHalfInputV2[];
}

export type PizzaHalvesPricingIssueCode =
  | "rule_version_unknown"
  | "rule_version_legacy"
  | "fraction_both_custom"
  | "halves_mismatch"
  | "specialty_ingredients_not_allowed"
  | "removal_not_allowed"
  | "option_role_conflict"
  | "recipe_choice_missing"
  | "pizza_ingredient_price_conflict"
  | "pizza_extra_price_conflict";

export interface PizzaHalvesPricingIssue {
  readonly code: PizzaHalvesPricingIssueCode;
  readonly fraction?: PizzaHalfFraction;
  readonly optionId?: string;
  readonly detail: string;
}

export interface PizzaHalvesChargeSnapshot {
  readonly optionId: string;
  readonly groupId: string;
  readonly name: string;
  /** `recipe`: an ingredient of the cheaper half's own recipe that the base half does not bring. */
  readonly role: "ingredient" | "extra" | "recipe";
  readonly fractions: readonly PizzaHalfFraction[];
  /** Portions chosen on each half, in the order of `fractions`; present only when some half has more than one. */
  readonly quantities?: readonly number[];
  /** No portion is charged: it took a free slot (then listed in `freeAssignmentOrder`), the base half's recipe brings it, it replaces an included ingredient, it is a chosen part of the recipe, or its extra pays it. */
  readonly free: boolean;
  readonly amount: Money;
}

/** Frozen, versioned snapshot of a V2 halves price; kitchen and tickets read from it, never the catalog. */
export interface PizzaHalvesPriceSnapshotV2 {
  readonly schemaVersion: typeof PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION;
  readonly ruleVersion: typeof PIZZA_HALVES_RULE_V2;
  readonly currency: string;
  readonly basePrice: Money;
  /** Half whose whole-pizza price set the base. */
  readonly baseFraction: PizzaHalfFraction;
  /** N applied, and the half it came from (`null` when no half is custom). */
  readonly freeIngredientCount: number;
  readonly freeIngredientCountFraction: PizzaHalfFraction | null;
  /** optionIds that were free, in assignment order; repeated once per free portion. */
  readonly freeAssignmentOrder: readonly string[];
  readonly charges: readonly PizzaHalvesChargeSnapshot[];
  readonly halves: readonly {
    readonly fraction: PizzaHalfFraction;
    readonly productId: string;
    readonly productName: string;
    readonly stationId: string;
    readonly sizeId: string;
    readonly sizeName: string;
    readonly kind: PizzaHalfKind;
    readonly basePriceMinor: number;
    readonly freeIngredientCount: number;
    readonly removedIngredientOptionIds: readonly string[];
  }[];
  readonly total: Money;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Prices one two-halves pizza under the V2 rules. Returns issues for rule violations (including the
 * legacy version with two custom halves, which stays rejected); throws InvalidSnapshotError for
 * structurally malformed values (non-integer or negative money, empty ids).
 */
export function resolvePizzaHalvesPricing(
  inputValue: ResolvePizzaHalvesPricingInput,
): PizzaHalvesPriceSnapshotV2 | readonly PizzaHalvesPricingIssue[] {
  return atFractionPricingBoundary("pizza halves pricing input", () => resolvePizzaHalvesPricingCanonical(inputValue));
}

type MergedOption = { readonly option: PizzaHalfOptionPrice; readonly fractions: PizzaHalfFraction[] };
type MergedPortion = MergedOption & { readonly portion: number };

/** One chosen portion. `choice`: it answers a recipe choice, within `pick` (part of the recipe) or over it. */
interface PizzaPortion {
  readonly option: PizzaHalfOptionPrice;
  readonly role: "ingredient" | "extra";
  readonly portion: number;
  readonly choice?: "pick" | "over";
}

const portionKey = (optionId: string, portion: number): string => `${optionId}:${portion}`;
const keyOf = (entry: { readonly option: PizzaHalfOptionPrice; readonly portion: number }): string => portionKey(entry.option.optionId, entry.portion);

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const leftIds = new Set(left);
  const rightIds = new Set(right);
  return leftIds.size === rightIds.size && [...leftIds].every((id) => rightIds.has(id));
}

function sameIdList(left: readonly string[], right: readonly string[]): boolean {
  const sorted = [...right].sort(compareCodeUnits);
  return left.length === right.length && [...left].sort(compareCodeUnits).every((id, index) => id === sorted[index]);
}

/** Two identical halves (same portions too) are how a whole pizza is sent. */
function isWholePizza(first: PizzaHalfInputV2, second: PizzaHalfInputV2): boolean {
  const ids = (options: readonly PizzaHalfOptionPrice[]): readonly string[] => options.map((option) => option.optionId);
  return first.productId === second.productId && first.sizeId === second.sizeId && first.kind === second.kind
    && sameIdList(ids(first.ingredients), ids(second.ingredients))
    && sameIdList(ids(first.extras), ids(second.extras))
    && sameIdSet(first.removedIngredientOptionIds, second.removedIngredientOptionIds);
}

/** A specialty's recipe without what was removed from it. */
function keptRecipe(half: PizzaHalfInputV2): readonly PizzaHalfOptionPrice[] {
  return half.kind !== "specialty" ? []
    : (half.recipeIngredients ?? []).filter((option) => !half.removedIngredientOptionIds.includes(option.optionId));
}

/** Every chosen portion of a half; the one its own kept recipe brings is always the first of that option. */
function portionsOf(half: PizzaHalfInputV2): readonly PizzaPortion[] {
  const recipe = new Set(keptRecipe(half).map((option) => option.optionId));
  const numbered = (role: PizzaPortion["role"], options: readonly PizzaHalfOptionPrice[]): readonly PizzaPortion[] => options.map((option, index) => ({
    option,
    portion: options.slice(0, index + 1).filter((entry) => entry.optionId === option.optionId).length + (recipe.has(option.optionId) ? 1 : 0),
    role,
  }));
  const ingredients = numbered("ingredient", half.ingredients);
  const choices = new Map((half.recipeChoices ?? []).flatMap((choice) => ingredients
    .filter(({ option }) => choice.optionIds.includes(option.optionId))
    .sort((left, right) => right.option.priceMinor - left.option.priceMinor
      || compareCodeUnits(left.option.optionId, right.option.optionId) || left.portion - right.portion)
    .map((entry, index) => [keyOf(entry), index < choice.pick ? "pick" as const : "over" as const] as const)));
  return [...ingredients.map((entry): PizzaPortion => {
    const choice = choices.get(keyOf(entry));
    return choice === undefined ? entry : { ...entry, choice };
  }), ...numbered("extra", half.extras)];
}

function resolvePizzaHalvesPricingCanonical(
  inputValue: ResolvePizzaHalvesPricingInput,
): PizzaHalvesPriceSnapshotV2 | readonly PizzaHalvesPricingIssue[] {
  const record = asPlainRecord(inputValue, "pizza halves pricing input");
  const ruleVersion = ownData(record, "ruleVersion", "pizza halves ruleVersion");
  const currency = new Money(0, ownData(record, "currency", "pizza halves currency") as string).currency;
  const halves = ownDataArray(record, "halves", "pizza halves").map((half) => normalizePizzaHalf(half, currency));

  const fractions = halves.map((half) => half.fraction);
  if (halves.length !== 2 || !fractions.includes("half-a") || !fractions.includes("half-b")) {
    return deepFreeze([{ code: "halves_mismatch", detail: "exactly the halves half-a and half-b are required" }]);
  }
  if (ruleVersion === PIZZA_HALVES_RULE_V1) {
    return deepFreeze([halves.every((half) => half.kind === "custom")
      ? { code: "fraction_both_custom", detail: "the legacy rule rejects two custom halves; an updated client must send pizza-halves-v2" }
      : { code: "rule_version_legacy", detail: "pizza-halves-v1 selections are priced by resolveFractionPricing" }]);
  }
  if (ruleVersion !== PIZZA_HALVES_RULE_V2) {
    return deepFreeze([{ code: "rule_version_unknown", detail: "unknown pizza halves rule version; failing closed" }]);
  }

  const issues: PizzaHalvesPricingIssue[] = [];
  for (const half of halves) {
    if (half.kind === "custom" && half.removedIngredientOptionIds.length > 0) {
      issues.push({ code: "removal_not_allowed", fraction: half.fraction, detail: "only a specialty can remove recipe ingredients" });
    }
    for (const choice of half.recipeChoices ?? []) {
      const available = choice.optionIds.filter((id) => half.availableChoiceOptionIds?.includes(id) ?? true).length;
      const needed = choice.required ? Math.min(choice.pick, available) : 0;
      if (half.ingredients.filter((option) => choice.optionIds.includes(option.optionId)).length < needed) {
        issues.push({ code: "recipe_choice_missing", fraction: half.fraction, detail: `the recipe needs ${needed} of its options to be chosen` });
      }
    }
  }

  const merge = (role: "ingredient" | "extra"): Map<string, MergedOption> => {
    const merged = new Map<string, MergedOption>();
    for (const half of halves) {
      for (const option of role === "ingredient" ? half.ingredients : half.extras) {
        const existing = merged.get(option.optionId);
        if (existing === undefined) {
          merged.set(option.optionId, { option, fractions: [half.fraction] });
        } else if (existing.option.priceMinor !== option.priceMinor || existing.option.groupId !== option.groupId) {
          issues.push({
            code: role === "ingredient" ? "pizza_ingredient_price_conflict" : "pizza_extra_price_conflict",
            optionId: option.optionId,
            detail: `${role} ${option.optionId} has different prices or groups in the two halves`,
          });
        } else if (!existing.fractions.includes(half.fraction)) {
          existing.fractions.push(half.fraction);
        }
      }
    }
    return merged;
  };
  const ingredients = merge("ingredient");
  const extras = merge("extra");
  for (const [optionId, ingredient] of ingredients) {
    const extra = extras.get(optionId);
    // Across halves the extra pays it once, in full (see below); on one half, or with drifting prices, it stays ambiguous.
    if (extra !== undefined && (extra.fractions.some((fraction) => ingredient.fractions.includes(fraction))
      || extra.option.priceMinor !== ingredient.option.priceMinor || extra.option.groupId !== ingredient.option.groupId)) {
      issues.push({ code: "option_role_conflict", optionId, detail: `option ${optionId} is both an included ingredient and a charged extra` });
    }
  }
  if (issues.length > 0) return deepFreeze(issues);

  // N: from the most expensive free-rule half (custom or one choosing order ingredients); equal
  // prices fall to the smaller productId, then half-a.
  // An always charged option uses no free slot, so it does not decide N either.
  const portionsByHalf = new Map(halves.map((half) => [half.fraction, portionsOf(half)] as const));
  const choicesByHalf = new Map([...portionsByHalf].map(([fraction, portions]) => [fraction, new Map(portions.flatMap((entry) =>
    entry.choice === undefined ? [] : [[keyOf(entry), entry.choice] as const]))] as const));
  const recipeChoice = (fraction: PizzaHalfFraction, key: string): "pick" | "over" | undefined => choicesByHalf.get(fraction)?.get(key);
  const alwaysCharged = new Set(halves.flatMap((half) => [...half.ingredients, ...half.extras])
    .filter((option) => option.alwaysCharged === true).map((option) => option.optionId));
  const freeRuleHalves = halves.filter((half) => half.kind === "custom"
    || portionsByHalf.get(half.fraction)!.some((entry) => entry.role === "ingredient" && entry.choice === undefined && !alwaysCharged.has(entry.option.optionId)));
  const nHalf = freeRuleHalves.length === 0
    ? null
    : [...freeRuleHalves].sort((left, right) =>
      right.basePriceMinor - left.basePriceMinor
      || compareCodeUnits(left.productId, right.productId)
      || compareCodeUnits(left.fraction, right.fraction))[0]!;
  const freeCount = nHalf === null ? 0 : nHalf.freeIngredientCount;
  const groupQuotas = new Map((nHalf?.freeModifierGroupCounts ?? []).map((entry) => [entry.groupId, entry.freeQuantity] as const));
  const perGroupMode = groupQuotas.size > 0;

  const wholePizza = isWholePizza(halves[0]!, halves[1]!);
  const ordered = [...ingredients.values()].sort((left, right) =>
    left.option.priceMinor - right.option.priceMinor
    || compareCodeUnits(left.option.groupId, right.option.groupId)
    || compareCodeUnits(left.option.optionId, right.option.optionId));
  const mergePortions = (role: PizzaPortion["role"]): ReadonlyMap<string, MergedPortion> => {
    const merged = new Map<string, MergedPortion>();
    for (const [fraction, portions] of portionsByHalf) {
      for (const entry of portions) {
        if (entry.role !== role) continue;
        const existing = merged.get(keyOf(entry));
        if (existing === undefined) merged.set(keyOf(entry), { fractions: [fraction], option: entry.option, portion: entry.portion });
        else existing.fractions.push(fraction);
      }
    }
    return merged;
  };
  const ingredientPortions = mergePortions("ingredient");
  const extraPortions = mergePortions("extra");
  const orderedPortions = [...ingredientPortions.values()].sort((left, right) =>
    left.option.priceMinor - right.option.priceMinor
    || compareCodeUnits(left.option.groupId, right.option.groupId)
    || compareCodeUnits(left.option.optionId, right.option.optionId)
    || left.portion - right.portion);
  const orderedExtras = [...extras.values()].sort((left, right) => compareCodeUnits(left.option.optionId, right.option.optionId));

  const priceFrom = (baseHalf: PizzaHalfInputV2) => {
    const basePortions = portionsByHalf.get(baseHalf.fraction)!;
    const baseRecipe = new Set([...keptRecipe(baseHalf).map((option) => portionKey(option.optionId, 1)),
      ...basePortions.filter((entry) => entry.choice === "pick").map(keyOf)]);
    const baseBrings = new Set([...baseRecipe, ...basePortions.map(keyOf)]);
    const covered = (fraction: PizzaHalfFraction, key: string): boolean =>
      !wholePizza && fraction !== baseHalf.fraction && baseRecipe.has(key);
    // A chosen part of the recipe is included like the rest of that half's recipe.
    const includedChoice = (fraction: PizzaHalfFraction, key: string): boolean => recipeChoice(fraction, key) === "pick"
      && (wholePizza || fraction === baseHalf.fraction || baseBrings.has(key));

    // Replacements: what each swapped portion of a half pays instead of its own price.
    const replaced = new Map<string, number>();
    const swapKey = (fraction: PizzaHalfFraction, key: string): string => `${fraction}:${key}`;
    for (const half of halves) {
      if (half.kind !== "specialty") continue;
      const removed = new Set(half.removedIngredientOptionIds);
      const included = (optionId: string): boolean => wholePizza || half.fraction === baseHalf.fraction || baseBrings.has(portionKey(optionId, 1));
      const originals = (half.recipeIngredients ?? []).filter((option) => removed.has(option.optionId))
        .map((option) => included(option.optionId) ? 0 : option.priceMinor)
        .sort((left, right) => left - right);
      // A portion the other half pays anyway is not worth a swap, unless that half may swap it too.
      const other = halves.find((candidate) => candidate.fraction !== half.fraction)!;
      const otherSwaps = other.kind === "specialty"
        && (other.recipeIngredients ?? []).some((option) => other.removedIngredientOptionIds.includes(option.optionId));
      const paidByOther = (key: string): boolean => recipeChoice(other.fraction, key) !== "pick"
        && (!otherSwaps || recipeChoice(other.fraction, key) === "over") && !covered(other.fraction, key)
        && portionsByHalf.get(other.fraction)!.some((entry) => keyOf(entry) === key);
      const candidates = portionsByHalf.get(half.fraction)!
        .filter((entry) => entry.choice === undefined && (half.ingredientGroupIds ?? []).includes(entry.option.groupId)
          && !alwaysCharged.has(entry.option.optionId) && !removed.has(entry.option.optionId)
          && !covered(half.fraction, keyOf(entry)) && !paidByOther(keyOf(entry)))
        .sort((left, right) => right.option.priceMinor - left.option.priceMinor
          || compareCodeUnits(left.option.optionId, right.option.optionId) || left.portion - right.portion);
      originals.slice(0, candidates.length).forEach((cap, index) => {
        const candidate = candidates[index]!;
        if (cap < candidate.option.priceMinor) replaced.set(swapKey(half.fraction, keyOf(candidate)), cap);
      });
    }

    // A portion is charged once at its own price while any half that chose it neither gets it from the base
    // recipe nor swaps it; between an ingredient and the same extra on the other half, the extra pays.
    const isPaid = (entry: MergedPortion | undefined): boolean => entry !== undefined && entry.fractions.some((fraction) =>
      !covered(fraction, keyOf(entry)) && !includedChoice(fraction, keyOf(entry)) && !replaced.has(swapKey(fraction, keyOf(entry))));
    const ingredientPays = (entry: MergedPortion): boolean => isPaid(entry) && !isPaid(extraPortions.get(keyOf(entry)));
    // What a recipe choice still has to pay, or an option that is always charged, is never forgiven by a free slot.
    const slotless = (entry: MergedPortion): boolean => alwaysCharged.has(entry.option.optionId) || entry.fractions.some((fraction) =>
      recipeChoice(fraction, keyOf(entry)) !== undefined && !covered(fraction, keyOf(entry)) && !includedChoice(fraction, keyOf(entry)));

    const freeAssignmentOrder: string[] = [];
    const freePortions = new Set<string>();
    const freeByGroup = new Map<string, number>();
    for (const entry of orderedPortions.filter((candidate) => ingredientPays(candidate) && !slotless(candidate))) {
      const { option } = entry;
      const used = perGroupMode ? freeByGroup.get(option.groupId) ?? 0 : freeAssignmentOrder.length;
      if (used >= (perGroupMode ? groupQuotas.get(option.groupId) ?? 0 : freeCount)) continue;
      freeByGroup.set(option.groupId, used + 1);
      freeAssignmentOrder.push(option.optionId);
      freePortions.add(keyOf(entry));
    }

    const charges: PizzaHalvesChargeSnapshot[] = [];
    // One entry per option and role: it adds up what each of its portions costs.
    const charge = (role: "ingredient" | "extra", { fractions: chosen, option }: MergedOption): void => {
      const amounts = [...(role === "ingredient" ? ingredientPortions : extraPortions).values()]
        .filter((entry) => entry.option.optionId === option.optionId)
        .map((entry) => {
          const key = keyOf(entry);
          const pays = role === "extra" ? isPaid(entry) : ingredientPays(entry) && !freePortions.has(key);
          // What the swaps of this portion cost, unless its own price is already being paid (or took a free slot).
          const swapped = isPaid(ingredientPortions.get(key)) || isPaid(extraPortions.get(key)) ? 0
            : entry.fractions.reduce((sum, fraction) => sum + (replaced.get(swapKey(fraction, key)) ?? 0), 0);
          return { free: !pays && swapped === 0, minor: pays ? option.priceMinor : swapped };
        });
      const fractions = [...chosen].sort(compareCodeUnits);
      const quantities = fractions.map((fraction) => portionsByHalf.get(fraction)!
        .filter((entry) => entry.role === role && entry.option.optionId === option.optionId).length);
      charges.push({
        amount: amounts.reduce((sum, entry) => sum.add(new Money(entry.minor, currency)), new Money(0, currency)),
        fractions,
        free: amounts.every((entry) => entry.free),
        groupId: option.groupId,
        name: option.name,
        optionId: option.optionId,
        ...(quantities.some((quantity) => quantity > 1) ? { quantities } : {}),
        role,
      });
    };
    for (const entry of ordered) charge("ingredient", entry);
    for (const entry of orderedExtras) charge("extra", entry);
    const otherHalf = halves.find((half) => half.fraction !== baseHalf.fraction)!;
    const ownRecipe = wholePizza ? [] : keptRecipe(otherHalf).filter((option) => !baseBrings.has(portionKey(option.optionId, 1)));
    for (const option of [...ownRecipe].sort((left, right) => compareCodeUnits(left.optionId, right.optionId))) {
      charges.push({
        amount: new Money(option.priceMinor, currency),
        fractions: [otherHalf.fraction],
        free: false,
        groupId: option.groupId,
        name: option.name,
        optionId: option.optionId,
        role: "recipe",
      });
    }
    const basePrice = new Money(baseHalf.basePriceMinor, currency);
    return { baseHalf, basePrice, charges, freeAssignmentOrder, total: charges.reduce((sum, entry) => sum.add(entry.amount), basePrice) };
  };

  // Base: the most expensive whole-pizza price; equal prices keep the smaller total, then half-a.
  const topPrice = Math.max(...halves.map((half) => half.basePriceMinor));
  const { baseHalf, basePrice, charges, freeAssignmentOrder, total } = halves
    .filter((half) => half.basePriceMinor === topPrice)
    .sort((left, right) => compareCodeUnits(left.fraction, right.fraction))
    .map(priceFrom)
    .reduce((best, candidate) => (candidate.total.amountMinor < best.total.amountMinor ? candidate : best));
  return deepFreeze({
    basePrice,
    baseFraction: baseHalf.fraction,
    charges,
    currency,
    freeAssignmentOrder,
    freeIngredientCount: perGroupMode ? freeAssignmentOrder.length : freeCount,
    freeIngredientCountFraction: nHalf === null ? null : nHalf.fraction,
    halves: [...halves].sort((left, right) => compareCodeUnits(left.fraction, right.fraction)).map((half) => ({
      basePriceMinor: half.basePriceMinor,
      fraction: half.fraction,
      freeIngredientCount: half.freeIngredientCount,
      kind: half.kind,
      productId: half.productId,
      productName: half.productName,
      removedIngredientOptionIds: half.removedIngredientOptionIds,
      sizeId: half.sizeId,
      sizeName: half.sizeName,
      stationId: half.stationId,
    })),
    ruleVersion: PIZZA_HALVES_RULE_V2,
    schemaVersion: PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION,
    total,
  });
}

/** Strict reader of a product's recipe choices: bounded, `1 <= pick < options`, and no option in two choices. */
export function normalizePizzaRecipeChoices(value: unknown): readonly PizzaRecipeChoice[] {
  const label = "pizza recipeChoices";
  const choices = ownDataArray({ value }, "value", label).map((rawChoice) => {
    const choice = asPlainRecord(rawChoice, label);
    const optionIds = ownDataArray(choice, "optionIds", label).map((id) => assertTextReturn(id, label));
    const pick = ownData(choice, "pick", label);
    const required = ownData(choice, "required", label);
    if (Object.keys(choice).length !== 3 || typeof pick !== "number" || !Number.isSafeInteger(pick) || pick < 1
      || pick >= optionIds.length || typeof required !== "boolean") throw new InvalidSnapshotError(label);
    return Object.freeze({ optionIds: Object.freeze(optionIds), pick, required });
  });
  if (choices.length > PIZZA_MAX_RECIPE_CHOICES || !unique(choices.flatMap((choice) => choice.optionIds))) throw new InvalidSnapshotError(label);
  return Object.freeze(choices);
}

function normalizePizzaHalf(value: unknown, currency: string): PizzaHalfInputV2 {
  const record = asPlainRecord(value, "pizza half");
  const fraction = ownData(record, "fraction", "pizza half fraction");
  if (fraction !== "half-a" && fraction !== "half-b") throw new InvalidSnapshotError("pizza half fraction");
  const kind = ownData(record, "kind", "pizza half kind");
  if (kind !== "specialty" && kind !== "custom") throw new InvalidSnapshotError("pizza half kind");
  const productId = assertTextReturn(ownData(record, "productId", "pizza half productId"), "pizza half productId");
  const productName = assertTextReturn(ownData(record, "productName", "pizza half productName"), "pizza half productName");
  const basePriceMinor = new Money(ownData(record, "basePriceMinor", "pizza half basePriceMinor") as number, currency).amountMinor;
  const freeIngredientCount = ownData(record, "freeIngredientCount", "pizza half freeIngredientCount");
  if (basePriceMinor < 0 || typeof freeIngredientCount !== "number" || !Number.isSafeInteger(freeIngredientCount) || freeIngredientCount < 0) {
    throw new InvalidSnapshotError("pizza half price or free count");
  }
  const options = (key: string): readonly PizzaHalfOptionPrice[] => ownDataArray(record, key, `pizza half ${key}`).map((optionValue) => {
    const option = asPlainRecord(optionValue, `pizza half ${key} option`);
    const priceMinor = new Money(ownData(option, "priceMinor", "pizza option priceMinor") as number, currency).amountMinor;
    if (priceMinor < 0) throw new InvalidSnapshotError("pizza option priceMinor");
    const alwaysCharged = optionalOwnData(option, "alwaysCharged", "pizza option alwaysCharged");
    if (alwaysCharged !== undefined && typeof alwaysCharged !== "boolean") throw new InvalidSnapshotError("pizza option alwaysCharged");
    return {
      ...(alwaysCharged === true ? { alwaysCharged } : {}),
      groupId: assertTextReturn(ownData(option, "groupId", "pizza option groupId"), "pizza option groupId"),
      name: assertTextReturn(ownData(option, "name", "pizza option name"), "pizza option name"),
      optionId: assertTextReturn(ownData(option, "optionId", "pizza option optionId"), "pizza option optionId"),
      priceMinor,
    };
  });
  const removedIngredientOptionIds = ownDataArray(record, "removedIngredientOptionIds", "pizza half removals")
    .map((id) => assertTextReturn(id, "pizza half removal"));
  const recipeIngredients = Object.hasOwn(record, "recipeIngredients") ? options("recipeIngredients") : [];
  if (!unique(recipeIngredients.map((option) => option.optionId))) throw new InvalidSnapshotError("pizza half recipe duplicate");
  const recipeChoices = Object.hasOwn(record, "recipeChoices")
    ? normalizePizzaRecipeChoices(ownData(record, "recipeChoices", "pizza half recipeChoices"))
    : [];
  if (recipeChoices.length > 0 && kind !== "specialty") throw new InvalidSnapshotError("pizza half recipeChoices");
  const availableChoiceOptionIds = Object.hasOwn(record, "availableChoiceOptionIds")
    ? ownDataArray(record, "availableChoiceOptionIds", "pizza half availableChoiceOptionIds").map((id) => assertTextReturn(id, "pizza half availableChoiceOptionIds"))
    : undefined;
  const ingredientGroupIds = Object.hasOwn(record, "ingredientGroupIds")
    ? ownDataArray(record, "ingredientGroupIds", "pizza half ingredientGroupIds").map((id) => assertTextReturn(id, "pizza half ingredientGroupIds"))
    : [];
  const freeModifierGroupCounts: PizzaHalfFreeGroupQuantity[] = Object.hasOwn(record, "freeModifierGroupCounts")
    ? ownDataArray(record, "freeModifierGroupCounts", "pizza half freeModifierGroupCounts").map((entryValue) => {
      const entry = asPlainRecord(entryValue, "pizza half freeModifierGroupCounts entry");
      const keys = Object.keys(entry);
      if (keys.length !== 2 || !keys.includes("groupId") || !keys.includes("freeQuantity")) {
        throw new InvalidSnapshotError("pizza half freeModifierGroupCounts entry");
      }
      const groupId = assertTextReturn(ownData(entry, "groupId", "pizza half freeModifierGroupCounts groupId"), "pizza half freeModifierGroupCounts groupId");
      const freeQuantity = ownData(entry, "freeQuantity", "pizza half freeModifierGroupCounts freeQuantity");
      if (typeof freeQuantity !== "number" || !Number.isSafeInteger(freeQuantity) || freeQuantity < 0) {
        throw new InvalidSnapshotError("pizza half freeModifierGroupCounts freeQuantity");
      }
      return { freeQuantity, groupId };
    })
    : [];
  if (new Set(freeModifierGroupCounts.map((entry) => entry.groupId)).size !== freeModifierGroupCounts.length) {
    throw new InvalidSnapshotError("pizza half freeModifierGroupCounts duplicate");
  }
  return {
    basePriceMinor,
    extras: options("extras"),
    fraction,
    freeIngredientCount,
    ...(freeModifierGroupCounts.length === 0 ? {} : { freeModifierGroupCounts }),
    ingredientGroupIds,
    ingredients: options("ingredients"),
    kind,
    productId,
    productName,
    ...(recipeChoices.length === 0 ? {} : { recipeChoices }),
    ...(availableChoiceOptionIds === undefined ? {} : { availableChoiceOptionIds }),
    recipeIngredients,
    removedIngredientOptionIds,
    sizeId: assertTextReturn(ownData(record, "sizeId", "pizza half sizeId"), "pizza half sizeId"),
    sizeName: assertTextReturn(ownData(record, "sizeName", "pizza half sizeName"), "pizza half sizeName"),
    stationId: assertTextReturn(ownData(record, "stationId", "pizza half stationId"), "pizza half stationId"),
  };
}

/**
 * Fail-closed reader of a persisted V2 snapshot: rejects an unknown schemaVersion/ruleVersion or any
 * missing frozen fact (per-half station, size, N, charges) with InvalidSnapshotError. Money fields are
 * rebuilt from `{ amountMinor, currency }`, so a JSON round trip reads back identically.
 */
export function readPizzaHalvesPriceSnapshot(value: unknown): PizzaHalvesPriceSnapshotV2 {
  return atFractionPricingBoundary("pizza halves snapshot", () => {
    const record = asPlainRecord(value, "pizza halves snapshot");
    if (ownData(record, "schemaVersion", "pizza halves snapshot schemaVersion") !== PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION) {
      throw new InvalidSnapshotError("pizza halves snapshot schemaVersion");
    }
    if (ownData(record, "ruleVersion", "pizza halves snapshot ruleVersion") !== PIZZA_HALVES_RULE_V2) {
      throw new InvalidSnapshotError("pizza halves snapshot ruleVersion");
    }
    const currency = new Money(0, ownData(record, "currency", "pizza halves snapshot currency") as string).currency;
    const money = (field: unknown, label: string): Money => {
      const entry = asPlainRecord(field, label);
      if (ownData(entry, "currency", label) !== currency) throw new InvalidSnapshotError(label);
      return new Money(ownData(entry, "amountMinor", label) as number, currency);
    };
    const fraction = (field: unknown, label: string): PizzaHalfFraction => {
      if (field !== "half-a" && field !== "half-b") throw new InvalidSnapshotError(label);
      return field;
    };
    const nFraction = ownData(record, "freeIngredientCountFraction", "pizza halves snapshot N fraction");
    const freeIngredientCount = ownData(record, "freeIngredientCount", "pizza halves snapshot N");
    if (typeof freeIngredientCount !== "number" || !Number.isSafeInteger(freeIngredientCount) || freeIngredientCount < 0) {
      throw new InvalidSnapshotError("pizza halves snapshot N");
    }
    const halves = ownDataArray(record, "halves", "pizza halves snapshot halves").map((entry) => {
      const half = asPlainRecord(entry, "pizza halves snapshot half");
      const kind = ownData(half, "kind", "pizza halves snapshot kind");
      if (kind !== "specialty" && kind !== "custom") throw new InvalidSnapshotError("pizza halves snapshot kind");
      const base = ownData(half, "basePriceMinor", "pizza halves snapshot basePriceMinor");
      const count = ownData(half, "freeIngredientCount", "pizza halves snapshot half N");
      if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new InvalidSnapshotError("pizza halves snapshot half N");
      return {
        basePriceMinor: new Money(base as number, currency).amountMinor,
        fraction: fraction(ownData(half, "fraction", "pizza halves snapshot fraction"), "pizza halves snapshot fraction"),
        freeIngredientCount: count,
        kind,
        productId: assertTextReturn(ownData(half, "productId", "pizza halves snapshot productId"), "pizza halves snapshot productId"),
        productName: assertTextReturn(ownData(half, "productName", "pizza halves snapshot productName"), "pizza halves snapshot productName"),
        removedIngredientOptionIds: ownDataArray(half, "removedIngredientOptionIds", "pizza halves snapshot removals")
          .map((id) => assertTextReturn(id, "pizza halves snapshot removal")),
        sizeId: assertTextReturn(ownData(half, "sizeId", "pizza halves snapshot sizeId"), "pizza halves snapshot sizeId"),
        sizeName: assertTextReturn(ownData(half, "sizeName", "pizza halves snapshot sizeName"), "pizza halves snapshot sizeName"),
        stationId: assertTextReturn(ownData(half, "stationId", "pizza halves snapshot stationId"), "pizza halves snapshot stationId"),
      } satisfies PizzaHalvesPriceSnapshotV2["halves"][number];
    });
    if (halves.length !== 2 || new Set(halves.map((half) => half.fraction)).size !== 2) {
      throw new InvalidSnapshotError("pizza halves snapshot halves");
    }
    const charges = ownDataArray(record, "charges", "pizza halves snapshot charges").map((entry) => {
      const charge = asPlainRecord(entry, "pizza halves snapshot charge");
      const role = ownData(charge, "role", "pizza halves snapshot role");
      const free = ownData(charge, "free", "pizza halves snapshot free");
      if ((role !== "ingredient" && role !== "extra" && role !== "recipe") || typeof free !== "boolean") throw new InvalidSnapshotError("pizza halves snapshot charge");
      const fractions = ownDataArray(charge, "fractions", "pizza halves snapshot charge fractions")
        .map((item) => fraction(item, "pizza halves snapshot charge fraction"));
      const quantities = Object.hasOwn(charge, "quantities")
        ? ownDataArray(charge, "quantities", "pizza halves snapshot quantities").map((quantity) => {
          if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) throw new InvalidSnapshotError("pizza halves snapshot quantities");
          return quantity;
        })
        : undefined;
      if (quantities !== undefined && quantities.length !== fractions.length) throw new InvalidSnapshotError("pizza halves snapshot quantities");
      return {
        amount: money(ownData(charge, "amount", "pizza halves snapshot amount"), "pizza halves snapshot amount"),
        fractions,
        free,
        groupId: assertTextReturn(ownData(charge, "groupId", "pizza halves snapshot groupId"), "pizza halves snapshot groupId"),
        name: assertTextReturn(ownData(charge, "name", "pizza halves snapshot charge name"), "pizza halves snapshot charge name"),
        optionId: assertTextReturn(ownData(charge, "optionId", "pizza halves snapshot optionId"), "pizza halves snapshot optionId"),
        ...(quantities === undefined ? {} : { quantities }),
        role,
      } satisfies PizzaHalvesChargeSnapshot;
    });
    const basePrice = money(ownData(record, "basePrice", "pizza halves snapshot basePrice"), "pizza halves snapshot basePrice");
    const total = money(ownData(record, "total", "pizza halves snapshot total"), "pizza halves snapshot total");
    if (charges.reduce((sum, entry) => sum.add(entry.amount), basePrice).amountMinor !== total.amountMinor) {
      throw new InvalidSnapshotError("pizza halves snapshot total");
    }
    return deepFreeze({
      basePrice,
      baseFraction: fraction(ownData(record, "baseFraction", "pizza halves snapshot baseFraction"), "pizza halves snapshot baseFraction"),
      charges,
      currency,
      freeAssignmentOrder: ownDataArray(record, "freeAssignmentOrder", "pizza halves snapshot free order")
        .map((id) => assertTextReturn(id, "pizza halves snapshot free order")),
      freeIngredientCount,
      freeIngredientCountFraction: nFraction === null ? null : fraction(nFraction, "pizza halves snapshot N fraction"),
      halves,
      ruleVersion: PIZZA_HALVES_RULE_V2,
      schemaVersion: PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION,
      total,
    });
  });
}
