import {
  MENU_PIZZA_MAX_EXTRA_OPTIONS,
  MENU_PIZZA_MAX_FREE_INGREDIENTS,
  MENU_PIZZA_MAX_GROUP_FREE_QUANTITY,
  MENU_PIZZA_MAX_RECIPE_CHOICE_OPTIONS,
  MENU_PIZZA_MAX_RECIPE_CHOICES,
  type MenuModifierGroupV1,
  type MenuPizzaModeV1,
  type MenuProductV1,
} from "@super-restaurant/shared-types";

const PIZZA_KEYS = [
  "pizzaMode", "freeIngredientCount", "baseGroupIds", "baseGroupId",
  "orderChoiceGroupIds", "freeModifierGroupCounts",
  "defaultIngredientOptionIds", "customizeAtOrder", "extraOptionIds", "extraGroupIds", "recipeChoices",
] as const;

/** «Elección» of a specialty recipe: the operator picks `pick` of these alternatives when taking the order. */
export interface PizzaRecipeChoice {
  readonly optionIds: readonly string[];
  readonly pick: number;
  readonly required: boolean;
}

type ProductWithChoices = MenuProductV1 & { readonly recipeChoices?: readonly PizzaRecipeChoice[] };

export function recipeChoicesOf(product: MenuProductV1): readonly PizzaRecipeChoice[] {
  return (product as ProductWithChoices).recipeChoices ?? [];
}

/** Writes the choices; an empty list removes the field so products without choices keep their old shape. */
export function withRecipeChoices(product: MenuProductV1, choices: readonly PizzaRecipeChoice[]): MenuProductV1 {
  const copy: Record<string, unknown> = { ...product };
  if (choices.length === 0) delete copy.recipeChoices;
  else copy.recipeChoices = choices;
  return copy as unknown as MenuProductV1;
}

/** At least one alternative stays out of the pick, otherwise there is nothing to choose. */
function clampPick(pick: number, alternatives: number): number {
  const whole = Number.isFinite(pick) ? Math.trunc(pick) : 1;
  return Math.min(Math.max(1, alternatives - 1), Math.max(1, whole));
}

export function addRecipeChoice(product: MenuProductV1): MenuProductV1 {
  if (recipeChoicesOf(product).length >= MENU_PIZZA_MAX_RECIPE_CHOICES) return product;
  return withRecipeChoices(product, [...recipeChoicesOf(product), { optionIds: [], pick: 1, required: true }]);
}

export function removeRecipeChoice(product: MenuProductV1, index: number): MenuProductV1 {
  return withRecipeChoices(product, recipeChoicesOf(product).filter((_, position) => position !== index));
}

export function updateRecipeChoice(
  product: MenuProductV1, index: number, patch: Partial<Pick<PizzaRecipeChoice, "pick" | "required">>,
): MenuProductV1 {
  return withRecipeChoices(product, recipeChoicesOf(product).map((choice, position) => position !== index ? choice
    : { ...choice, ...patch, pick: clampPick(patch.pick ?? choice.pick, choice.optionIds.length) }));
}

/** Adds or removes one alternative. A fixed ingredient, or one of another choice, cannot be added. */
export function toggleRecipeChoiceOption(product: MenuProductV1, index: number, optionId: string): MenuProductV1 {
  const choices = recipeChoicesOf(product);
  const current = choices[index];
  if (current === undefined) return product;
  const has = current.optionIds.includes(optionId);
  if (!has && (current.optionIds.length >= MENU_PIZZA_MAX_RECIPE_CHOICE_OPTIONS
    || (product.defaultIngredientOptionIds ?? []).includes(optionId)
    || choices.some((choice) => choice.optionIds.includes(optionId)))) return product;
  const optionIds = has ? current.optionIds.filter((id) => id !== optionId) : [...current.optionIds, optionId];
  return withRecipeChoices(product, choices.map((choice, position) => position !== index ? choice : { ...choice, optionIds }));
}

/**
 * Each choice as it would be saved: only alternatives the assigned groups still offer, not fixed in the recipe and
 * not in an earlier choice.
 */
function survivingRecipeChoices(product: MenuProductV1, catalogGroups: readonly MenuModifierGroupV1[]): readonly PizzaRecipeChoice[] {
  const assigned = new Set(product.modifierGroupIds ?? catalogGroups
    .filter((group) => group.productId === product.productId).map((group) => group.groupId));
  const offered = new Set(catalogGroups.filter((group) => assigned.has(group.groupId))
    .flatMap((group) => group.options.map((option) => option.optionId)));
  const taken = new Set(product.defaultIngredientOptionIds ?? []);
  return recipeChoicesOf(product).map((choice) => {
    const optionIds = [...new Set(choice.optionIds)].filter((id) => offered.has(id) && !taken.has(id));
    for (const id of optionIds) taken.add(id);
    return { optionIds, pick: clampPick(choice.pick, optionIds.length), required: choice.required };
  });
}

/**
 * A choice that cannot be saved (the contract needs 2 alternatives). Saving and publishing are blocked, so it is
 * never dropped silently.
 */
export function recipeChoiceIssue(product: MenuProductV1, catalogGroups: readonly MenuModifierGroupV1[]): string | null {
  if (product.pizzaMode !== "specialty") return null;
  return survivingRecipeChoices(product, catalogGroups).some((choice) => choice.optionIds.length < 2)
    ? "Cada elección necesita al menos 2 alternativas que no sean fijas y estén en los grupos del producto; complétala o quítala."
    : null;
}

/** Product without any pizza V2 field: the contract rejects V2 fields while `pizzaMode` is absent. */
function withoutPizza(product: MenuProductV1): MenuProductV1 {
  const copy: Record<string, unknown> = { ...product };
  for (const key of PIZZA_KEYS) delete copy[key];
  return copy as unknown as MenuProductV1;
}

/**
 * Pizza V2 and the legacy halves setup are mutually exclusive: the server rejects a V2 product
 * that still carries a legacy fraction setup (even switched off) on the product or its sizes.
 * Clearing the stale fraction while keeping the V2 fields is idempotent and safe for old drafts.
 */
export function withoutLegacyFractionForPizza(product: MenuProductV1): MenuProductV1 {
  if (product.pizzaMode === undefined) return product;
  const hasLegacyProductFraction = product.fraction !== null && product.fraction !== undefined;
  const hasLegacyVariantFraction = (product.variants ?? []).some((variant) => variant.fraction !== null && variant.fraction !== undefined);
  if (!hasLegacyProductFraction && !hasLegacyVariantFraction) return product;
  let normalized: MenuProductV1 = product;
  if (hasLegacyProductFraction) normalized = { ...normalized, fraction: null };
  if (hasLegacyVariantFraction) {
    normalized = {
      ...normalized,
      variants: (product.variants ?? []).map((variant) => variant.fraction === null || variant.fraction === undefined ? variant : { ...variant, fraction: null }),
    };
  }
  return normalized;
}

/** Switches a product to a pizza V2 mode (with empty defaults) or back to a legacy product (`null`). */
export function setPizzaMode(product: MenuProductV1, mode: MenuPizzaModeV1 | null): MenuProductV1 {
  if (mode === null) return withoutPizza(product);
  if (product.pizzaMode === mode) return withoutLegacyFractionForPizza(product);
  const orderChoiceGroupIds = mode === "specialty" ? (product.orderChoiceGroupIds ?? []) : [];
  return withoutLegacyFractionForPizza({
    ...withoutPizza(product),
    baseGroupIds: product.baseGroupIds ?? (product.baseGroupId == null ? [] : [product.baseGroupId]),
    customizeAtOrder: mode === "custom",
    defaultIngredientOptionIds: mode === "custom" ? [] : (product.defaultIngredientOptionIds ?? []),
    extraOptionIds: product.extraOptionIds ?? [],
    freeIngredientCount: mode === "custom" ? (product.freeIngredientCount ?? 0) : 0,
    ...(product.freeModifierGroupCounts === undefined ? {} : { freeModifierGroupCounts: product.freeModifierGroupCounts }),
    ...(orderChoiceGroupIds.length === 0 ? {} : { orderChoiceGroupIds }),
    ...(mode !== "specialty" || recipeChoicesOf(product).length === 0 ? {} : { recipeChoices: recipeChoicesOf(product) }),
    pizzaMode: mode,
  });
}

/** Sets (or clears when 0) the number of free picks of one modifier group. */
export function setModifierGroupFreeQuantity(product: MenuProductV1, groupId: string, freeQuantity: number): MenuProductV1 {
  const quantity = Number.isFinite(freeQuantity)
    ? Math.min(MENU_PIZZA_MAX_GROUP_FREE_QUANTITY, Math.max(0, Math.trunc(freeQuantity)))
    : 0;
  const current = product.freeModifierGroupCounts ?? [];
  const next = quantity <= 0
    ? current.filter((entry) => entry.groupId !== groupId)
    : current.some((entry) => entry.groupId === groupId)
      ? current.map((entry) => entry.groupId === groupId ? { ...entry, freeQuantity: quantity } : { ...entry })
      : [...current.map((entry) => ({ ...entry })), { freeQuantity: quantity, groupId }];
  return { ...product, freeModifierGroupCounts: next };
}

export function modifierGroupFreeQuantity(product: MenuProductV1, groupId: string): number {
  return product.freeModifierGroupCounts?.find((entry) => entry.groupId === groupId)?.freeQuantity ?? 0;
}

/** Marks one assigned group of a specialty as chosen at order time (or removes the mark). */
export function togglePizzaOrderChoiceGroup(product: MenuProductV1, groupId: string, enabled: boolean): MenuProductV1 {
  if (product.pizzaMode !== "specialty") return product;
  const current = product.orderChoiceGroupIds ?? [];
  const next = enabled
    ? (current.includes(groupId) ? current : [...current, groupId])
    : current.filter((id) => id !== groupId);
  return { ...product, orderChoiceGroupIds: next };
}

/** The unified block: a specialty is a marked recipe, a custom pizza is chosen while taking the order. */
export function setPizzaCustomizeAtOrder(product: MenuProductV1, customize: boolean): MenuProductV1 {
  if (product.pizzaMode === undefined) return product;
  return setPizzaMode(product, customize ? "custom" : "specialty");
}

/**
 * Adds or removes an assigned group from the free base groups. Removing a base group drops the recipe options
 * that lived in it; extras of that same group are kept because a group may also offer extras.
 */
export function togglePizzaBaseGroup(product: MenuProductV1, group: MenuModifierGroupV1): MenuProductV1 {
  if (product.pizzaMode === undefined) return product;
  const baseGroupIds = product.baseGroupIds ?? [];
  if (!baseGroupIds.includes(group.groupId)) return { ...product, baseGroupIds: [...baseGroupIds, group.groupId] };
  const removedOptions = new Set(group.options.map((option) => option.optionId));
  return {
    ...product,
    baseGroupIds: baseGroupIds.filter((groupId) => groupId !== group.groupId),
    defaultIngredientOptionIds: (product.defaultIngredientOptionIds ?? []).filter((optionId) => !removedOptions.has(optionId)),
  };
}

/** Marks a recipe option of a specialty; a recipe option can never also be a charged extra. */
export function togglePizzaRecipeOption(product: MenuProductV1, optionId: string): MenuProductV1 {
  if (product.pizzaMode === undefined) return product;
  const defaults = product.defaultIngredientOptionIds ?? [];
  if (defaults.includes(optionId)) return { ...product, defaultIngredientOptionIds: defaults.filter((id) => id !== optionId) };
  // A fixed ingredient stops being an alternative: it cannot be both.
  return withRecipeChoices({
    ...product,
    defaultIngredientOptionIds: [...defaults, optionId],
    extraOptionIds: (product.extraOptionIds ?? []).filter((id) => id !== optionId),
  }, recipeChoicesOf(product).map((choice) => choice.optionIds.includes(optionId)
    ? { ...choice, optionIds: choice.optionIds.filter((id) => id !== optionId) } : choice));
}

/** Marks a loose charged option of any assigned group; it never consumes N and cannot be part of the recipe. */
export function togglePizzaExtraOption(product: MenuProductV1, optionId: string): MenuProductV1 {
  if (product.pizzaMode === undefined) return product;
  const extras = product.extraOptionIds ?? [];
  if (extras.includes(optionId)) return { ...product, extraOptionIds: extras.filter((id) => id !== optionId) };
  return {
    ...product,
    extraOptionIds: [...extras, optionId],
    defaultIngredientOptionIds: (product.defaultIngredientOptionIds ?? []).filter((id) => id !== optionId),
  };
}

/**
 * Derives the implicit pizza setup from the modifier groups assigned to the product:
 * all assigned groups are base groups; for a specialty, every active option of those groups
 * that is not part of the recipe becomes a charged extra; a custom pizza keeps no recipe and
 * no separate extras (its ingredients count against N). Run before validating/publishing.
 */
export function withImplicitPizzaConfig(
  product: MenuProductV1,
  catalogGroups: readonly MenuModifierGroupV1[],
): MenuProductV1 {
  if (product.pizzaMode === undefined) return product;
  const normalized = withoutLegacyFractionForPizza(product);
  const assigned = normalized.modifierGroupIds ?? catalogGroups
    .filter((group) => group.productId === normalized.productId)
    .map((group) => group.groupId);
  const assignedSet = new Set(assigned);
  const baseGroupIds = [...assignedSet];
  if (normalized.pizzaMode === "custom") {
    return withRecipeChoices({ ...normalized, orderChoiceGroupIds: [], baseGroupIds, defaultIngredientOptionIds: [], extraOptionIds: [] }, []);
  }
  const groups = catalogGroups.filter((group) => assignedSet.has(group.groupId));
  const optionIds = new Set(groups.flatMap((group) => group.options.map((option) => option.optionId)));
  const recipe = [...new Set(normalized.defaultIngredientOptionIds ?? [])].filter((id) => optionIds.has(id));
  const recipeSet = new Set(recipe);
  const orderChoice = new Set(normalized.orderChoiceGroupIds ?? []);
  // Unfinished choices never reach the payload (the editor blocks saving while there is one).
  const choices = survivingRecipeChoices(normalized, catalogGroups).filter((choice) => choice.optionIds.length >= 2);
  // An alternative is offered by its choice only: the server rejects one that is also an extra.
  const alternatives = new Set(choices.flatMap((choice) => choice.optionIds));
  const extras = [...new Set(groups.flatMap((group) => group.options
    .filter((option) => option.active && !recipeSet.has(option.optionId) && !alternatives.has(option.optionId)
      && !orderChoice.has(group.groupId))
    .map((option) => option.optionId)))];
  return withRecipeChoices({
    ...normalized,
    baseGroupIds,
    defaultIngredientOptionIds: recipe,
    extraOptionIds: extras,
    orderChoiceGroupIds: [...orderChoice],
  }, choices);
}

/** Clamps a typed free-ingredient count into the contract range (integers only, never NaN). */
export function clampFreeIngredientCount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(MENU_PIZZA_MAX_FREE_INGREDIENTS, Math.max(0, Math.trunc(value)));
}

/**
 * Visible validation of a pizza V2 product against the groups the product offers. The server revalidates;
 * this only stops an obviously invalid draft from being published. `null` means no issue (or a legacy product).
 */
export function pizzaProductIssue(product: MenuProductV1, catalogGroups: readonly MenuModifierGroupV1[]): string | null {
  if (product.pizzaMode === undefined) return null;
  const assigned = new Set(product.modifierGroupIds ?? []);
  const baseGroupIds = product.baseGroupIds ?? [];
  if (new Set(baseGroupIds).size !== baseGroupIds.length) return "Un grupo base está repetido; revisa los grupos del producto.";
  const baseGroups = baseGroupIds.map((groupId) => catalogGroups.find((group) => group.groupId === groupId));
  if (baseGroupIds.some((groupId, index) => baseGroups[index] === undefined || !assigned.has(groupId))) {
    return "Un grupo base ya no está asignado a este producto; elígelo de nuevo.";
  }
  if (product.pizzaMode === "custom" && baseGroupIds.length === 0) return "Elige al menos un grupo base para la pizza personalizada.";
  const baseOptionIds = new Set(baseGroups.flatMap((group) => group?.options.map((option) => option.optionId) ?? []));
  const defaults = product.defaultIngredientOptionIds ?? [];
  if (defaults.some((optionId) => !baseOptionIds.has(optionId))) {
    return "La receta incluye un ingrediente que ya no existe en los grupos base; revísala.";
  }
  const orderChoiceGroupIds = product.orderChoiceGroupIds ?? [];
  if (product.pizzaMode === "specialty" && defaults.length === 0 && orderChoiceGroupIds.length === 0 && recipeChoicesOf(product).length === 0) {
    return "Marca los ingredientes de la receta o activa «Elegir en la orden» en al menos un grupo.";
  }
  const extras = product.extraOptionIds ?? [];
  if (extras.length > MENU_PIZZA_MAX_EXTRA_OPTIONS) return `Máximo ${MENU_PIZZA_MAX_EXTRA_OPTIONS} extras.`;
  if (orderChoiceGroupIds.some((groupId) => !assigned.has(groupId))) {
    return "Un grupo elegido en la orden ya no está asignado a este producto; actualízalo.";
  }
  if (new Set(orderChoiceGroupIds).size !== orderChoiceGroupIds.length) return "Hay un grupo elegido en la orden repetido; revísalo.";
  if (product.pizzaMode === "custom" && orderChoiceGroupIds.length > 0) return "Una pizza armable ya elige todos sus grupos base en la orden.";
  const freeCounts = product.freeModifierGroupCounts ?? [];
  const freeGroupIds = new Set<string>();
  for (const entry of freeCounts) {
    if (!assigned.has(entry.groupId) || freeGroupIds.has(entry.groupId)) return "La configuración de opciones gratis tiene un grupo inválido o repetido.";
    if (!Number.isSafeInteger(entry.freeQuantity) || entry.freeQuantity < 0 || entry.freeQuantity > MENU_PIZZA_MAX_GROUP_FREE_QUANTITY) {
      return "Las opciones gratis por grupo deben ser un entero de 0 a 1000.";
    }
    freeGroupIds.add(entry.groupId);
  }
  const assignedOptionIds = new Set(catalogGroups
    .filter((group) => assigned.has(group.groupId))
    .flatMap((group) => group.options.map((option) => option.optionId)));
  if (extras.some((optionId) => !assignedOptionIds.has(optionId))) {
    return "Un extra ya no pertenece a un grupo asignado a este producto; elígelo de nuevo.";
  }
  if (extras.some((optionId) => defaults.includes(optionId))) return "Un ingrediente no puede ser receta y extra a la vez.";
  const freeCount = product.freeIngredientCount ?? 0;
  if (!Number.isInteger(freeCount) || freeCount < 0 || freeCount > MENU_PIZZA_MAX_FREE_INGREDIENTS) {
    return `Los ingredientes gratis deben ser un entero de 0 a ${MENU_PIZZA_MAX_FREE_INGREDIENTS}.`;
  }
  return null;
}
