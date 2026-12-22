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
 *   total = base + sum(charged ingredient) + sum(extra)
 *   base  = max(full-pizza price of each half)
 *   N     = freeIngredientCount of the most expensive custom half (ties: smaller productId, then half-a);
 *           with a single custom half (mixed selection) it is that half's N, applied only to its ingredients
 *   ingredients are deduplicated by optionId BEFORE applying N (one option in both halves counts once)
 *   the first N unique ingredients by (price asc, groupId, optionId) are free
 *   a charged ingredient costs ceil(price / 2) per ingredient when in one half, the full price when in both
 *   extras never consume N and are charged the same way (ceil per extra, full when in both halves)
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
  /** Full-pizza price of the option; a half carries half of it (rounded up per option). */
  readonly priceMinor: number;
}

export interface PizzaHalfFreeGroupQuantity {
  readonly groupId: string;
  readonly freeQuantity: number;
}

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
  /** Custom or order-choice ingredients: the chosen ingredients. */
  readonly ingredients: readonly PizzaHalfOptionPrice[];
  readonly extras: readonly PizzaHalfOptionPrice[];
  /** Specialty only: removed recipe ingredients; removal never discounts. */
  readonly removedIngredientOptionIds: readonly string[];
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
  | "option_duplicate"
  | "option_role_conflict"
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
  readonly role: "ingredient" | "extra";
  readonly fractions: readonly PizzaHalfFraction[];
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
  /** optionIds that were free, in assignment order. */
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
    for (const [role, options] of [["ingredient", half.ingredients], ["extra", half.extras]] as const) {
      if (!unique(options.map((option) => option.optionId))) {
        issues.push({ code: "option_duplicate", fraction: half.fraction, detail: `an ${role} was selected more than once on the same half` });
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
  for (const optionId of ingredients.keys()) {
    if (extras.has(optionId)) {
      issues.push({ code: "option_role_conflict", optionId, detail: `option ${optionId} is both an included ingredient and a charged extra` });
    }
  }
  if (issues.length > 0) return deepFreeze(issues);

  // Base: the most expensive whole-pizza price (ties keep half-a, which never changes the amount).
  const baseHalf = halves.reduce(
    (best, half) => (half.basePriceMinor > best.basePriceMinor ? half : best),
    halves.find((half) => half.fraction === "half-a")!,
  );

  // N: from the most expensive free-rule half (custom or one choosing order ingredients); equal
  // prices fall to the smaller productId, then half-a.
  const freeRuleHalves = halves.filter((half) => half.kind === "custom" || half.ingredients.length > 0);
  const nHalf = freeRuleHalves.length === 0
    ? null
    : [...freeRuleHalves].sort((left, right) =>
      right.basePriceMinor - left.basePriceMinor
      || compareCodeUnits(left.productId, right.productId)
      || compareCodeUnits(left.fraction, right.fraction))[0]!;
  const freeCount = nHalf === null ? 0 : nHalf.freeIngredientCount;
  const groupQuotas = new Map((nHalf?.freeModifierGroupCounts ?? []).map((entry) => [entry.groupId, entry.freeQuantity] as const));
  const perGroupMode = groupQuotas.size > 0;

  const ordered = [...ingredients.values()].sort((left, right) =>
    left.option.priceMinor - right.option.priceMinor
    || compareCodeUnits(left.option.groupId, right.option.groupId)
    || compareCodeUnits(left.option.optionId, right.option.optionId));
  const charges: PizzaHalvesChargeSnapshot[] = [];
  const freeAssignmentOrder: string[] = [];
  const freeByGroup = new Map<string, number>();
  const freeOptions = new Set<string>();
  if (perGroupMode) {
    for (const entry of ordered) {
      const quota = groupQuotas.get(entry.option.groupId) ?? 0;
      const used = freeByGroup.get(entry.option.groupId) ?? 0;
      if (used >= quota) continue;
      freeByGroup.set(entry.option.groupId, used + 1);
      freeOptions.add(entry.option.optionId);
    }
  } else {
    for (const entry of ordered.slice(0, freeCount)) freeOptions.add(entry.option.optionId);
  }
  const charge = (role: "ingredient" | "extra", entry: MergedOption, free: boolean): void => {
    const full = new Money(entry.option.priceMinor, currency);
    const amount = free ? new Money(0, currency) : entry.fractions.length === 2 ? full : full.multiplyRatio(1n, 2n, "ceil");
    charges.push({
      amount,
      fractions: [...entry.fractions].sort(compareCodeUnits),
      free,
      groupId: entry.option.groupId,
      name: entry.option.name,
      optionId: entry.option.optionId,
      role,
    });
  };
  ordered.forEach((entry) => {
    const free = freeOptions.has(entry.option.optionId);
    if (free) freeAssignmentOrder.push(entry.option.optionId);
    charge("ingredient", entry, free);
  });
  for (const entry of [...extras.values()].sort((left, right) => compareCodeUnits(left.option.optionId, right.option.optionId))) {
    charge("extra", entry, false);
  }

  const basePrice = new Money(baseHalf.basePriceMinor, currency);
  const total = charges.reduce((sum, entry) => sum.add(entry.amount), basePrice);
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
    return {
      groupId: assertTextReturn(ownData(option, "groupId", "pizza option groupId"), "pizza option groupId"),
      name: assertTextReturn(ownData(option, "name", "pizza option name"), "pizza option name"),
      optionId: assertTextReturn(ownData(option, "optionId", "pizza option optionId"), "pizza option optionId"),
      priceMinor,
    };
  });
  const removedIngredientOptionIds = ownDataArray(record, "removedIngredientOptionIds", "pizza half removals")
    .map((id) => assertTextReturn(id, "pizza half removal"));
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
    ingredients: options("ingredients"),
    kind,
    productId,
    productName,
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
      if ((role !== "ingredient" && role !== "extra") || typeof free !== "boolean") throw new InvalidSnapshotError("pizza halves snapshot charge");
      return {
        amount: money(ownData(charge, "amount", "pizza halves snapshot amount"), "pizza halves snapshot amount"),
        fractions: ownDataArray(charge, "fractions", "pizza halves snapshot charge fractions")
          .map((item) => fraction(item, "pizza halves snapshot charge fraction")),
        free,
        groupId: assertTextReturn(ownData(charge, "groupId", "pizza halves snapshot groupId"), "pizza halves snapshot groupId"),
        name: assertTextReturn(ownData(charge, "name", "pizza halves snapshot charge name"), "pizza halves snapshot charge name"),
        optionId: assertTextReturn(ownData(charge, "optionId", "pizza halves snapshot optionId"), "pizza halves snapshot optionId"),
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
