import type { CaptureLineQuoteResultV1, MenuModifierGroupV1, MenuModifierOptionV1, MenuProductV1, MenuProductVariantV1 } from "@super-restaurant/shared-types";

import { recipeChoicesOf } from "./menu-pizza";

/**
 * Pizza V2 capture helpers (pure). The client only assembles ids: it never prices anything. Amounts come from the
 * server quote, and the server revalidates every reference, count and rule.
 */
export const PIZZA_RULE_V2 = "pizza-halves-v2" as const;

export type PizzaHalfFraction = "half-a" | "half-b";
export type PizzaOptionRole = "ingredientOptionIds" | "extraOptionIds" | "removedIngredientOptionIds";

/** Wire shape of one half, identical to what the API parses. */
export interface PizzaHalfV2 {
  readonly fraction: PizzaHalfFraction;
  readonly productId: string;
  readonly variantId: string | null;
  readonly ingredientOptionIds: readonly string[];
  readonly extraOptionIds: readonly string[];
  readonly removedIngredientOptionIds: readonly string[];
}

export interface PizzaLineV2 {
  readonly ruleVersion: typeof PIZZA_RULE_V2;
  readonly halves: readonly [PizzaHalfV2, PizzaHalfV2];
}

/** What the operator picks for one half; the product's own groups define which role each option plays. */
export interface PizzaHalfDraft {
  readonly productId: string;
  readonly ingredientOptionIds: readonly string[];
  readonly extraOptionIds: readonly string[];
  readonly removedIngredientOptionIds: readonly string[];
}

export interface PizzaDraft {
  /** `false`: one product for the whole pizza (half B mirrors half A). */
  readonly split: boolean;
  readonly a: PizzaHalfDraft;
  readonly b: PizzaHalfDraft | null;
}

export function isPizzaProduct(product: MenuProductV1): boolean {
  return product.pizzaMode !== undefined;
}

export function emptyPizzaHalf(productId: string): PizzaHalfDraft {
  return { extraOptionIds: [], ingredientOptionIds: [], productId, removedIngredientOptionIds: [] };
}

/** Initial draft: the saved line when editing, otherwise a whole pizza of `productId`. */
export function pizzaDraftFromLine(line: PizzaLineV2 | undefined, productId: string): PizzaDraft {
  const half = (entry: PizzaHalfV2): PizzaHalfDraft => ({
    extraOptionIds: entry.extraOptionIds, ingredientOptionIds: entry.ingredientOptionIds,
    productId: entry.productId, removedIngredientOptionIds: entry.removedIngredientOptionIds,
  });
  if (line === undefined) return { a: emptyPizzaHalf(productId), b: null, split: false };
  const [first, second] = line.halves;
  return { a: half(first), b: first.productId === second.productId && sameHalfPicks(first, second) ? null : half(second),
    split: !(first.productId === second.productId && sameHalfPicks(first, second)) };
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && [...left].sort().every((id, index) => id === [...right].sort()[index]);
}

function sameHalfPicks(left: PizzaHalfDraft | PizzaHalfV2, right: PizzaHalfDraft | PizzaHalfV2): boolean {
  return sameIds(left.ingredientOptionIds, right.ingredientOptionIds) && sameIds(left.extraOptionIds, right.extraOptionIds)
    && sameIds(left.removedIngredientOptionIds, right.removedIngredientOptionIds);
}

function countOf(ids: readonly string[], optionId: string): number {
  return ids.reduce((total, id) => total + (id === optionId ? 1 : 0), 0);
}

/** One portion more or less of an option. Both maximums count portions (0 or `null` is unlimited). */
export function stepPizzaOption(
  half: PizzaHalfDraft, role: PizzaOptionRole, optionId: string, delta: -1 | 1, groupOptionIds: readonly string[],
  groupMaximum: number, optionMaximum: number | null = null,
): PizzaHalfDraft {
  const current = half[role];
  if (delta === -1) {
    const index = current.lastIndexOf(optionId);
    return index < 0 ? half : { ...half, [role]: current.filter((_, position) => position !== index) };
  }
  if (groupMaximum === 1) return { ...half, [role]: [...current.filter((id) => !groupOptionIds.includes(id)), optionId] };
  if (groupMaximum > 1 && current.filter((id) => groupOptionIds.includes(id)).length >= groupMaximum) return half;
  if (optionMaximum !== null && countOf(current, optionId) >= optionMaximum) return half;
  return { ...half, [role]: [...current, optionId] };
}

/** Removes or restores a recipe ingredient; a removed one cannot keep added portions. */
export function togglePizzaRemoved(half: PizzaHalfDraft, optionId: string): PizzaHalfDraft {
  const next = togglePizzaOption(half, "removedIngredientOptionIds", optionId);
  if (!next.removedIngredientOptionIds.includes(optionId)) return next;
  return { ...next, extraOptionIds: next.extraOptionIds.filter((id) => id !== optionId),
    ingredientOptionIds: next.ingredientOptionIds.filter((id) => id !== optionId) };
}

/** Takes every portion of the option off, or adds one. */
export function togglePizzaOption(half: PizzaHalfDraft, role: PizzaOptionRole, optionId: string): PizzaHalfDraft {
  const current = half[role];
  const next = current.includes(optionId) ? current.filter((id) => id !== optionId) : [...current, optionId];
  return { ...half, [role]: next };
}

/**
 * Pizza offered for half B before the operator picks one: the custom pizza of half A, otherwise the dearest custom
 * one (ties by id) sold in this size. `undefined` when there is none, so the flavor has to be chosen.
 */
export function defaultSecondHalfProduct(
  productA: MenuProductV1, candidates: readonly MenuProductV1[], sizeName: string | null,
): MenuProductV1 | undefined {
  const priced = candidates.flatMap((product) => {
    const variantId = matchingVariantId(product, sizeName);
    if (product.pizzaMode !== "custom" || variantId === undefined) return [];
    const priceMinor = product.variants?.find((variant) => variant.variantId === variantId)?.unitPriceMinor ?? product.unitPriceMinor;
    return [{ priceMinor, product }];
  }).sort((left, right) => right.priceMinor - left.priceMinor || (left.product.productId < right.product.productId ? -1 : 1));
  return (priced.find(({ product }) => product.productId === productA.productId) ?? priced[0])?.product;
}

/**
 * Carries to half B the portions added to (or taken off) half A since `previousA`. One portion more is added to B
 * when B offers that ingredient, its maximums allow it and the price does not move; portions taken off A leave B only
 * while B still had as many as A. A whole pizza leaves the half B it kept untouched. Recipe removals, recipe choices and whole-pizza options are never carried.
 */
export function followPizzaHalfA(previousA: PizzaHalfDraft, draft: PizzaDraft, context: PizzaInheritContext): PizzaDraft {
  const halfB = draft.b;
  if (!draft.split || halfB === null) return draft;
  const productA = context.productsById.get(draft.a.productId);
  const productB = context.productsById.get(halfB.productId);
  if (productA === undefined || productB === undefined) return draft;
  const setupA = pizzaHalfSetup(productA, context.catalogGroups);
  const setupB = pizzaHalfSetup(productB, context.catalogGroups);
  const ingredientGroupIds = pizzaIngredientGroupIds([...context.productsById.values()], context.catalogGroups);
  // Where half B offers each ingredient, with the options that share its group maximum.
  const offer = [
    ...setupB.choiceGroups.flatMap(({ group, options }) => options.map((option) =>
      ({ group, option, role: "ingredientOptionIds" as const, ids: options.map((entry) => entry.optionId) }))),
    ...setupB.extraOptions.map(({ group, option }) => ({ group, option, role: "extraOptionIds" as const,
      ids: setupB.extraOptions.filter((entry) => entry.group.groupId === group.groupId).map((entry) => entry.option.optionId) })),
  ].filter(({ group }) => ingredientGroupIds.has(group.groupId));
  const choicesA = choiceOptionIds(setupA);
  const picksOf = (half: PizzaHalfDraft): readonly string[] => [...half.ingredientOptionIds, ...half.extraOptionIds];
  const inRecipe = (product: MenuProductV1, setup: PizzaHalfSetup, half: PizzaHalfDraft, optionId: string): boolean =>
    product.pizzaMode === "specialty" && !half.removedIngredientOptionIds.includes(optionId)
    && setup.recipeOptions.some((option) => option.optionId === optionId);
  const priceWith = (b: PizzaHalfDraft): number | null => pizzaDraftUnitMinor({ a: draft.a, b, split: true }, context);

  const changes = [...new Set([...picksOf(draft.a), ...picksOf(previousA)])]
    .filter((optionId) => !choicesA.has(optionId) && offer.some((entry) => entry.option.optionId === optionId))
    .map((optionId) => {
      // What A adds that B's recipe already brings, and A's does not, is on B already.
      const wanted = (half: PizzaHalfDraft): number => Math.max(0, countOf(picksOf(half), optionId)
        - (inRecipe(productB, setupB, halfB, optionId) && !inRecipe(productA, setupA, half, optionId) ? 1 : 0));
      return { optionId, before: wanted(previousA), after: wanted(draft.a) };
    });
  let b = halfB;
  // Removals first: they free the room a swap in a single-pick group needs.
  for (const { optionId, before, after } of changes) {
    if (after >= before || countOf(picksOf(halfB), optionId) !== before) continue;
    for (let portion = after; portion < before; portion += 1) {
      const role: PizzaOptionRole = b.extraOptionIds.includes(optionId) ? "extraOptionIds" : "ingredientOptionIds";
      b = stepPizzaOption(b, role, optionId, -1, [], 0);
    }
  }
  for (const { optionId, before, after } of changes) {
    for (let portion = before; portion < after; portion += 1) {
      if (b.removedIngredientOptionIds.includes(optionId)) break;
      const role: PizzaOptionRole = draft.a.ingredientOptionIds.includes(optionId) ? "ingredientOptionIds" : "extraOptionIds";
      // Same role as on A when B has it; the two roles never hold the same ingredient.
      const held = b.ingredientOptionIds.includes(optionId) ? "ingredientOptionIds"
        : b.extraOptionIds.includes(optionId) ? "extraOptionIds" : null;
      const offers = offer.filter((entry) => entry.option.optionId === optionId && (held === null || entry.role === held));
      const found = offers.find((entry) => entry.role === role) ?? offers[0];
      if (found === undefined) break;
      const { group, ids, option } = found;
      if (group.maximumQuantity > 0 && b[found.role].filter((id) => ids.includes(id)).length >= group.maximumQuantity) break;
      if (option.maximumQuantity !== null && countOf(b[found.role], optionId) >= option.maximumQuantity) break;
      const next = { ...b, [found.role]: [...b[found.role], optionId] };
      const price = priceWith(b);
      if (price === null || priceWith(next) !== price) break;
      b = next;
    }
  }
  return b === halfB ? draft : { ...draft, b };
}

/** A new flavor on half B: its own picks are dropped and what half A added is inherited again. */
export function pickSecondHalf(draft: PizzaDraft, productId: string, context: PizzaInheritContext): PizzaDraft {
  return followPizzaHalfA(emptyPizzaHalf(draft.a.productId), { ...draft, b: pickHalfProduct(productId) }, context);
}

/**
 * A new flavor on half A: its picks are dropped, what half B only had by inheritance goes with them, and the
 * whole-pizza options stay as far as the new product offers them.
 */
export function switchPizzaHalfA(draft: PizzaDraft, productId: string, context: PizzaInheritContext): PizzaDraft {
  const next = context.productsById.get(productId);
  if (next === undefined || productId === draft.a.productId) return draft;
  const cleared = followPizzaHalfA(draft.a, { ...draft, a: emptyPizzaHalf(draft.a.productId) }, context);
  const offer = pizzaSharedOptions(pizzaHalfSetup(next, context.catalogGroups),
    pizzaIngredientGroupIds([...context.productsById.values()], context.catalogGroups));
  let a = emptyPizzaHalf(productId);
  for (const optionId of [...draft.a.ingredientOptionIds, ...draft.a.extraOptionIds]) {
    const entry = offer.find((candidate) => candidate.option.optionId === optionId);
    if (entry !== undefined) a = { ...a, [entry.role]: [...a[entry.role], optionId] };
  }
  return { ...cleared, a };
}

/** Changes the picks of half A; half B follows. */
export function changePizzaHalfA(draft: PizzaDraft, a: PizzaHalfDraft, context: PizzaInheritContext): PizzaDraft {
  return followPizzaHalfA(draft.a, { ...draft, a }, context);
}

/**
 * Whole or two halves. A half B already chosen is kept; otherwise it starts as `second`, with what half A added.
 */
export function splitPizzaDraft(
  draft: PizzaDraft, split: boolean, second: MenuProductV1 | undefined, context: PizzaInheritContext,
): PizzaDraft {
  if (split && draft.b === null && second !== undefined) return pickSecondHalf({ ...draft, split }, second.productId, context);
  return { ...draft, split };
}

/** Switching the product of a half drops every pick: they belong to the previous product's groups. */
export function pickHalfProduct(productId: string): PizzaHalfDraft {
  return emptyPizzaHalf(productId);
}

/** One base group of the product with its active, selectable options. */
export interface PizzaSetupGroup {
  readonly group: MenuModifierGroupV1;
  readonly options: readonly MenuModifierOptionV1[];
}

/** One loose charged option and the group that offers it (the group may also be a base group). */
export interface PizzaExtraChoice {
  readonly group: MenuModifierGroupV1;
  readonly option: MenuModifierOptionV1;
}

export interface PizzaHalfSetup {
  /** Every free/base group of a custom pizza; also the recipe source of a specialty. */
  readonly baseGroups: readonly PizzaSetupGroup[];
  /** Groups the operator chooses from at order time (custom base groups, or a specialty's order-choice groups). */
  readonly choiceGroups: readonly PizzaSetupGroup[];
  /** Per-group free pick quotas; empty means the legacy global `freeIngredientCount` applies. */
  readonly freeGroupCounts: ReadonlyMap<string, number>;
  /** Recipe options of a specialty, taken from any base group. */
  readonly recipeOptions: readonly MenuModifierOptionV1[];
  /** Loose charged options; they never consume N and are never merged with ingredients. */
  readonly extraOptions: readonly PizzaExtraChoice[];
  /** Specialty «elecciones»: alternatives of the recipe picked at order time. */
  readonly recipeChoices: readonly PizzaSetupChoice[];
  /** There are groups to choose from at order time. */
  readonly canChooseIngredients: boolean;
  /** Specialty: recipe ingredients can always be removed. */
  readonly canRemove: boolean;
  /** Extras are offered when the pizza is custom or the specialty allows customizing at order time. */
  readonly canAddExtras: boolean;
}

/** One «elección» with its still selectable alternatives and the group that offers each. */
export interface PizzaSetupChoice {
  readonly options: readonly PizzaExtraChoice[];
  readonly pick: number;
  readonly required: boolean;
}

/** «Pimiento verde o jalapeño», «A, B o C». */
export function pizzaChoiceName(choice: PizzaSetupChoice): string {
  const names = choice.options.map(({ option }) => option.name);
  return names.length <= 1 ? names[0] ?? "Sin alternativas disponibles"
    : `${names.slice(0, -1).join(", ")} o ${names[names.length - 1]}`;
}

/**
 * Chosen ids of the choices, split into the `pick` dearest of each (included; ties by option id, as the domain
 * does) and the rest (paid in full).
 */
export function pizzaChoicePicks(setup: PizzaHalfSetup, half: Pick<PizzaHalfDraft, "ingredientOptionIds">): {
  readonly included: ReadonlySet<string>;
  readonly additional: ReadonlySet<string>;
} {
  const included = new Set<string>();
  const additional = new Set<string>();
  for (const choice of setup.recipeChoices) {
    const prices = new Map(choice.options.map(({ option }) => [option.optionId, option.unitPriceMinor] as const));
    half.ingredientOptionIds.filter((id) => prices.has(id))
      .sort((left, right) => prices.get(right)! - prices.get(left)! || (left < right ? -1 : left > right ? 1 : 0))
      .forEach((id, position) => (position < choice.pick ? included : additional).add(id));
  }
  return { additional, included };
}

function choiceOptionIds(setup: PizzaHalfSetup): ReadonlySet<string> {
  return new Set(setup.recipeChoices.flatMap((choice) => choice.options.map(({ option }) => option.optionId)));
}

/** Selects or unselects one alternative; past `pick` it is kept as a paid additional. */
export function togglePizzaChoice(half: PizzaHalfDraft, optionId: string): PizzaHalfDraft {
  return togglePizzaOption(half, "ingredientOptionIds", optionId);
}

/**
 * Lines saved before a choice existed may carry an alternative as extra or removed: alternatives only travel in
 * `ingredientOptionIds`. Returns the same draft when nothing has to move.
 */
export function normalizePizzaChoices(
  draft: PizzaDraft, productsById: ReadonlyMap<string, MenuProductV1>, catalogGroups: readonly MenuModifierGroupV1[],
): PizzaDraft {
  const half = (picks: PizzaHalfDraft): PizzaHalfDraft => {
    const product = productsById.get(picks.productId);
    if (product === undefined) return picks;
    const ids = choiceOptionIds(pizzaHalfSetup(product, catalogGroups));
    if (!picks.extraOptionIds.some((id) => ids.has(id)) && !picks.removedIngredientOptionIds.some((id) => ids.has(id))) return picks;
    return {
      ...picks,
      extraOptionIds: picks.extraOptionIds.filter((id) => !ids.has(id)),
      ingredientOptionIds: [...picks.ingredientOptionIds,
        ...picks.extraOptionIds.filter((id) => ids.has(id) && !picks.ingredientOptionIds.includes(id))],
      removedIngredientOptionIds: picks.removedIngredientOptionIds.filter((id) => !ids.has(id)),
    };
  };
  const a = half(draft.a);
  const b = draft.b === null ? null : half(draft.b);
  return a === draft.a && b === draft.b ? draft : { ...draft, a, b };
}

/** The legacy singular fields are still read and normalized here; the editor never emits them. */
function baseGroupIds(product: MenuProductV1): readonly string[] {
  return product.baseGroupIds ?? (product.baseGroupId == null ? [] : [product.baseGroupId]);
}

function looseExtras(
  product: MenuProductV1,
  catalogGroups: readonly MenuModifierGroupV1[],
  excludedGroupIds: ReadonlySet<string> = new Set(),
): readonly PizzaExtraChoice[] {
  const activeGroups = catalogGroups.filter((group) => group.active !== false && !excludedGroupIds.has(group.groupId));
  const find = (optionId: string): PizzaExtraChoice | undefined => {
    for (const group of activeGroups) {
      const option = group.options.find((candidate) => candidate.optionId === optionId && candidate.active);
      if (option !== undefined) return { group, option };
    }
    return undefined;
  };
  if (product.extraOptionIds !== undefined) {
    return product.extraOptionIds.flatMap((optionId) => find(optionId) ?? []);
  }
  // Legacy `extraGroupIds` expands to the active options of those groups, the same offer the old model had.
  return (product.extraGroupIds ?? []).flatMap((groupId) => {
    const group = activeGroups.find((candidate) => candidate.groupId === groupId);
    return group === undefined ? [] : group.options.filter((option) => option.active).map((option) => ({ group, option }));
  });
}

export function pizzaHalfSetup(product: MenuProductV1, catalogGroups: readonly MenuModifierGroupV1[]): PizzaHalfSetup {
  const custom = product.pizzaMode === "custom";
  const baseGroups = baseGroupIds(product).flatMap((groupId) => {
    const group = catalogGroups.find((candidate) => candidate.groupId === groupId);
    return group === undefined ? [] : [{ group, options: group.options.filter((option) => option.active) }];
  });
  const recipeIds = new Set(product.defaultIngredientOptionIds ?? []);
  const recipeChoices = custom ? [] : recipeChoicesOf(product).map(({ optionIds, pick, required }) => {
    const options = optionIds.flatMap((optionId) => {
      for (const { group, options: list } of baseGroups) {
        const option = list.find((candidate) => candidate.optionId === optionId);
        if (option !== undefined && !recipeIds.has(optionId)) return [{ group, option }];
      }
      return [];
    });
    return { options, pick: Math.min(pick, options.length), required };
  }).filter((choice) => choice.options.length > 0);
  const alternativeIds = new Set(recipeChoices.flatMap((choice) => choice.options.map(({ option }) => option.optionId)));
  const orderChoiceIds = custom ? [] : (product.orderChoiceGroupIds ?? []);
  const orderChoiceSet = new Set(orderChoiceIds);
  const choiceGroupIds = custom ? baseGroupIds(product) : orderChoiceIds;
  const choiceGroups = choiceGroupIds.flatMap((groupId) => {
    const group = catalogGroups.find((candidate) => candidate.groupId === groupId);
    if (group === undefined) return [];
    // A specialty's recipe ingredient can be asked for again, as an additional portion.
    const options = group.options.filter((option) => option.active && (custom || !alternativeIds.has(option.optionId)));
    return [{ group, options }];
  });
  const freeGroupCounts = new Map((product.freeModifierGroupCounts ?? []).map((entry) => [entry.groupId, entry.freeQuantity] as const));
  // Alternatives are offered only by their choice (also as additional), never twice.
  const loose = looseExtras(product, catalogGroups, orderChoiceSet).filter(({ option }) => !alternativeIds.has(option.optionId));
  // A specialty also sells one more portion of each recipe ingredient: as an ingredient where a group is open at order
  // time (above), as an extra otherwise.
  const offered = new Set([...loose.map(({ option }) => option.optionId),
    ...choiceGroups.flatMap(({ options }) => options.map((option) => option.optionId))]);
  const extraOptions = custom ? loose : [...loose, ...baseGroups.flatMap(({ group, options }) =>
    options.filter((option) => recipeIds.has(option.optionId) && !offered.has(option.optionId)).map((option) => ({ group, option })))];
  return {
    baseGroups,
    canAddExtras: extraOptions.length > 0,
    canChooseIngredients: choiceGroups.length > 0,
    canRemove: product.pizzaMode === "specialty",
    choiceGroups,
    extraOptions,
    freeGroupCounts,
    recipeChoices,
    recipeOptions: baseGroups.flatMap(({ options }) => options.filter((option) => recipeIds.has(option.optionId))),
  };
}

/** Ingredients chosen in one half against the product's N, for the visible counter. Never an amount. */
export interface PizzaIngredientCounter {
  readonly chosen: number;
  readonly free: number;
}

export function pizzaIngredientCounter(product: MenuProductV1, half: Pick<PizzaHalfDraft, "ingredientOptionIds">): PizzaIngredientCounter {
  const perGroup = product.freeModifierGroupCounts ?? [];
  return {
    chosen: half.ingredientOptionIds.length,
    free: perGroup.length > 0 ? perGroup.reduce((total, entry) => total + entry.freeQuantity, 0) : (product.freeIngredientCount ?? 0),
  };
}

/**
 * Charges the server reports for a line, taken from its quote only (`subtotalMinor` already includes them).
 * The client never prices the catalog; this just subtracts the quoted base to label the counter's `+$X`.
 */
export function pizzaServerChargesMinor(
  quote: Pick<CaptureLineQuoteResultV1, "subtotalMinor" | "unitPriceMinor">,
  quantity: number,
): number {
  const charged = quote.subtotalMinor - quote.unitPriceMinor * Math.max(1, quantity);
  return charged > 0 ? charged : 0;
}

/** Variant of `product` that matches a size name (the two halves must share the size), `null` when sold without sizes. */
export function matchingVariantId(product: MenuProductV1, sizeName: string | null): string | null | undefined {
  const variants: readonly MenuProductVariantV1[] = (product.variants ?? []).filter((variant) => variant.active);
  if (variants.length === 0) return sizeName === null ? null : undefined;
  if (sizeName === null) return undefined;
  const key = sizeName.trim().toLowerCase();
  return variants.find((variant) => variant.name.trim().toLowerCase() === key)?.variantId;
}

/** Visible reason a half cannot be sent, or `null`. The server still revalidates against the live catalog. */
export function pizzaHalfIssue(
  product: MenuProductV1, catalogGroups: readonly MenuModifierGroupV1[], half: PizzaHalfDraft,
  ignoreMinimumGroupIds: ReadonlySet<string> = new Set(),
): string | null {
  const setup = pizzaHalfSetup(product, catalogGroups);
  const name = product.name;
  if (product.pizzaMode === "custom" && setup.baseGroups.length === 0) return `${name} no tiene grupo de ingredientes configurado.`;
  const alternativeIds = choiceOptionIds(setup);
  const offeredIds = new Set([...alternativeIds, ...setup.choiceGroups.flatMap(({ options }) => options.map((option) => option.optionId))]);
  if (half.ingredientOptionIds.some((id) => !offeredIds.has(id))) {
    return setup.choiceGroups.length === 0 && setup.recipeChoices.length === 0
      ? `${name}: este producto no tiene opciones para elegir en la orden.`
      : `${name}: un ingrediente ya no está disponible.`;
  }
  for (const choice of setup.recipeChoices) {
    const chosen = choice.options.filter(({ option }) => half.ingredientOptionIds.includes(option.optionId)).length;
    if (choice.required && chosen < choice.pick) return `${name}: elige ${choice.pick} entre ${pizzaChoiceName(choice)}.`;
  }
  for (const { group, options } of setup.choiceGroups) {
    const chosen = half.ingredientOptionIds.filter((id) => options.some((option) => option.optionId === id)).length;
    if (chosen < group.minimumQuantity && !ignoreMinimumGroupIds.has(group.groupId)) {
      return `${name}: elige al menos ${group.minimumQuantity} de ${group.name || "Opciones"}.`;
    }
    if (group.maximumQuantity !== 0 && chosen > group.maximumQuantity) return `${group.name || name}: máximo ${group.maximumQuantity}.`;
  }
  const recipeIds = new Set(setup.recipeOptions.map((option) => option.optionId));
  if (half.removedIngredientOptionIds.some((id) => !recipeIds.has(id))) return `${name}: sólo se pueden quitar ingredientes de la receta.`;
  if (half.removedIngredientOptionIds.length > 0 && !setup.canRemove) return `${name}: no se pueden quitar ingredientes.`;
  if (half.removedIngredientOptionIds.some((id) => half.ingredientOptionIds.includes(id) || half.extraOptionIds.includes(id))) {
    return `${name}: un ingrediente quitado no puede agregarse a la vez.`;
  }
  const extraIds = new Set(setup.extraOptions.map(({ option }) => option.optionId));
  if (half.extraOptionIds.some((id) => !extraIds.has(id))) return `${name}: un extra ya no está disponible.`;
  if (half.extraOptionIds.some((id) => half.ingredientOptionIds.includes(id))) return `${name}: un ingrediente no puede ser extra a la vez.`;
  if (half.extraOptionIds.length > 0 && !setup.canAddExtras) return `${name}: no admite extras.`;
  const extraGroups = new Map<string, MenuModifierGroupV1>();
  for (const { group } of setup.extraOptions) extraGroups.set(group.groupId, group);
  for (const group of extraGroups.values()) {
    const offered = setup.extraOptions.filter(({ group: owner }) => owner.groupId === group.groupId).map(({ option }) => option.optionId);
    const chosen = half.extraOptionIds.filter((id) => offered.includes(id)).length;
    if (group.maximumQuantity !== 0 && chosen > group.maximumQuantity) return `${group.name || "Extras"}: máximo ${group.maximumQuantity}.`;
    // A group that only offers one more portion of the recipe asks for no minimum.
    if ((product.pizzaMode === "custom" || product.customizeAtOrder) && offered.some((id) => !recipeIds.has(id)) && chosen < group.minimumQuantity
      && !ignoreMinimumGroupIds.has(group.groupId)) {
      return `${group.name || "Extras"}: elige al menos ${group.minimumQuantity}.`;
    }
  }
  return null;
}

/** What half B needs to inherit from half A. */
export type PizzaInheritContext = Omit<PizzaBuildContext, "variantIdA">;

export interface PizzaBuildContext {
  /** Name of the size picked on half A (`null` when the product has no sizes). */
  readonly sizeName: string | null;
  readonly variantIdA: string | null;
  readonly productsById: ReadonlyMap<string, MenuProductV1>;
  readonly catalogGroups: readonly MenuModifierGroupV1[];
}

export type PizzaBuildResult =
  | { readonly ok: true; readonly pizza: PizzaLineV2 }
  | { readonly ok: false; readonly message: string };

/** Validates the draft and builds the wire `pizza`. A whole pizza sends half A's picks on both halves. */
export function buildPizzaLine(draft: PizzaDraft, context: PizzaBuildContext): PizzaBuildResult {
  const productA = context.productsById.get(draft.a.productId);
  if (productA === undefined) return { message: "La pizza ya no está en el menú.", ok: false };
  const halfB = draft.split ? draft.b : draft.a;
  if (halfB === null) return { message: "Elige la pizza de la otra mitad.", ok: false };
  const productB = context.productsById.get(halfB.productId);
  if (productB === undefined) return { message: "La otra mitad ya no está en el menú.", ok: false };
  const variantIdB = draft.split ? matchingVariantId(productB, context.sizeName) : context.variantIdA;
  if (variantIdB === undefined) return { message: `${productB.name} no se vende en este tamaño.`, ok: false };
  const issue = pizzaHalfIssue(productA, context.catalogGroups, draft.a) ?? (draft.split ? pizzaHalfIssue(productB, context.catalogGroups, halfB) : null);
  if (issue !== null) return { message: issue, ok: false };
  const wire = (fraction: PizzaHalfFraction, half: PizzaHalfDraft, variantId: string | null): PizzaHalfV2 => ({
    extraOptionIds: half.extraOptionIds, fraction, ingredientOptionIds: half.ingredientOptionIds,
    productId: half.productId, removedIngredientOptionIds: half.removedIngredientOptionIds, variantId,
  });
  return { ok: true, pizza: { halves: [wire("half-a", draft.a, context.variantIdA), wire("half-b", halfB, variantIdB)], ruleVersion: PIZZA_RULE_V2 } };
}

/**
 * Why the ingredients step cannot be left yet, or `null`. Same rules as `buildPizzaLine`, except that the minimums of
 * `ignoreMinimumGroupIds` (whole-pizza groups such as the crust) are left for the step where they are chosen.
 */
export function pizzaStepOneIssue(
  draft: PizzaDraft, context: PizzaBuildContext, ignoreMinimumGroupIds: ReadonlySet<string>,
): string | null {
  const built = buildPizzaLine(draft, context);
  if (built.ok) return null;
  for (const [index, half] of (draft.split ? [draft.a, draft.b] : [draft.a]).entries()) {
    const product = half === null ? undefined : context.productsById.get(half.productId);
    if (half === null || product === undefined) return built.message;
    if (index === 1 && matchingVariantId(product, context.sizeName) === undefined) return built.message;
    const issue = pizzaHalfIssue(product, context.catalogGroups, half, ignoreMinimumGroupIds);
    if (issue !== null) return issue;
  }
  return null;
}

/**
 * Splits an already known line total into the configured pizza and its additionals, in minor units. Display only:
 * `null` when the total is unknown or does not divide exactly into non-negative amounts.
 */
export function pizzaPriceBreakdown({ totalMinor, quantity, additionals }: {
  readonly totalMinor: number | null;
  readonly quantity: number;
  readonly additionals: readonly { readonly chargeMinor: number }[];
}): { readonly pizzaMinor: number; readonly unitMinor: number } | null {
  if (totalMinor === null || !Number.isSafeInteger(quantity) || quantity < 1) return null;
  const unitMinor = totalMinor / quantity;
  if (!Number.isSafeInteger(unitMinor) || unitMinor < 0) return null;
  const pizzaMinor = unitMinor - additionals.reduce((total, { chargeMinor }) => total + chargeMinor, 0);
  return pizzaMinor < 0 ? null : { pizzaMinor, unitMinor };
}

/**
 * Which amount the price breakdown splits. The additionals carry no tax, so a tax-excluded product with a server
 * quote is split over its pre-tax subtotal and the tax of the whole line is shown apart.
 */
export function pizzaBreakdownBasis({ totalMinor, taxExcluded, quote }: {
  readonly totalMinor: number | null;
  readonly taxExcluded: boolean;
  /** The server quote of exactly this selection, `null` while there is none. */
  readonly quote: { readonly subtotalMinor: number; readonly taxMinor: number } | null;
}): { readonly basisMinor: number | null; readonly lineTaxMinor: number | null } {
  return taxExcluded && quote !== null
    ? { basisMinor: quote.subtotalMinor, lineTaxMinor: quote.taxMinor }
    : { basisMinor: totalMinor, lineTaxMinor: null };
}

/** Canonical comparison used to merge identical lines (the order of ids inside a role is irrelevant). */
export function samePizzaLine(left: PizzaLineV2 | undefined, right: PizzaLineV2 | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.halves.every((half, index) => {
    const other = right.halves[index];
    return other !== undefined && half.productId === other.productId && half.variantId === other.variantId && sameHalfPicks(half, other);
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function uuidList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length > 60) return undefined;
  return value.every((entry) => typeof entry === "string" && UUID.test(entry)) ? (value as string[]) : undefined;
}

/** Structural check of a `pizza` object before it is forwarded; the API remains the authority. */
export function parsePizzaLineV2(value: unknown): PizzaLineV2 | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { halves, ruleVersion } = value as { halves?: unknown; ruleVersion?: unknown };
  if (ruleVersion !== PIZZA_RULE_V2 || !Array.isArray(halves) || halves.length !== 2) return undefined;
  const parsed: PizzaHalfV2[] = [];
  for (const [index, raw] of halves.entries()) {
    if (typeof raw !== "object" || raw === null) return undefined;
    const half = raw as Record<string, unknown>;
    const ingredientOptionIds = uuidList(half.ingredientOptionIds);
    const extraOptionIds = uuidList(half.extraOptionIds);
    const removedIngredientOptionIds = uuidList(half.removedIngredientOptionIds);
    const variantId = half.variantId;
    const fraction: PizzaHalfFraction = index === 0 ? "half-a" : "half-b";
    if (half.fraction !== fraction || typeof half.productId !== "string" || !UUID.test(half.productId)
      || (variantId !== null && (typeof variantId !== "string" || !UUID.test(variantId)))
      || ingredientOptionIds === undefined || extraOptionIds === undefined || removedIngredientOptionIds === undefined) return undefined;
    parsed.push({ extraOptionIds, fraction,ingredientOptionIds, productId: half.productId, removedIngredientOptionIds, variantId });
  }
  const [first, second] = parsed;
  return first === undefined || second === undefined ? undefined : { halves: [first, second], ruleVersion: PIZZA_RULE_V2 };
}

export interface PizzaSplitInput {
  /** The input without any `pizza`, ready for the shared V1 parser. */
  readonly rest: unknown;
  readonly pizza: PizzaLineV2 | null;
}

/** Separates an optional `pizza` from a quote request; `undefined` when `pizza` is present but malformed. */
export function splitQuotePizza(input: unknown): PizzaSplitInput | undefined {
  if (typeof input !== "object" || input === null || Array.isArray(input) || !Object.hasOwn(input, "pizza")) return { pizza: null, rest: input };
  const { pizza: raw, ...rest } = input as Record<string, unknown>;
  const pizza = parsePizzaLineV2(raw);
  return pizza === undefined ? undefined : { pizza, rest };
}

export interface PizzaSplitPlan {
  /** The command as a schemaVersion 1 command without `pizza`, ready for the shared V1 parser. */
  readonly v1Input: unknown;
  readonly pizzaByLineId: ReadonlyMap<string, PizzaLineV2>;
  readonly schemaVersion: 1 | 2;
}

/**
 * Separates the `pizza` of every line of a schemaVersion 2 replace-plan command. Version 1 passes through
 * untouched; any other version, or a malformed pizza, returns `undefined` (fail closed).
 */
export function splitPlanPizza(input: unknown): PizzaSplitPlan | undefined {
  const plan = typeof input === "object" && input !== null ? (input as { plan?: unknown }).plan : undefined;
  const version = typeof plan === "object" && plan !== null ? (plan as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (version !== 2) return { pizzaByLineId: new Map(), schemaVersion: 1, v1Input: input };
  const lines = (plan as { lines?: unknown }).lines;
  if (!Array.isArray(lines)) return undefined;
  const pizzaByLineId = new Map<string, PizzaLineV2>();
  const stripped: unknown[] = [];
  for (const line of lines) {
    if (typeof line !== "object" || line === null || Array.isArray(line)) return undefined;
    const { pizza, ...rest } = line as Record<string, unknown>;
    if (Object.hasOwn(line, "pizza")) {
      const parsed = parsePizzaLineV2(pizza);
      if (parsed === undefined || typeof rest.lineId !== "string" || Object.hasOwn(rest, "fraction")) return undefined;
      pizzaByLineId.set(rest.lineId, parsed);
    }
    stripped.push(rest);
  }
  return { pizzaByLineId, schemaVersion: 2, v1Input: { ...(input as Record<string, unknown>), plan: { ...(plan as Record<string, unknown>), lines: stripped, schemaVersion: 1 } } };
}

/** Rebuilds the schemaVersion 2 body from a validated V1 command and the separated pizza lines. */
export function withPlanPizza<T extends { readonly plan: { readonly lines: readonly { readonly lineId: string }[] } }>(
  command: T, pizzaByLineId: ReadonlyMap<string, PizzaLineV2>,
): unknown {
  return { ...command, plan: { ...command.plan, lines: command.plan.lines.map((line) => pizzaByLineId.has(line.lineId) ? { ...line, pizza: pizzaByLineId.get(line.lineId) } : line), schemaVersion: 2 } };
}

/** Toggles an option respecting its group's maximum (0 is unlimited); a maximum of 1 swaps the previous pick. */
export function togglePizzaOptionWithin(
  half: PizzaHalfDraft, role: PizzaOptionRole, optionId: string, groupOptionIds: readonly string[], maximumQuantity: number,
): PizzaHalfDraft {
  const current = half[role];
  if (current.includes(optionId) || maximumQuantity === 0) return togglePizzaOption(half, role, optionId);
  if (maximumQuantity === 1) return { ...half, [role]: [...current.filter((id) => !groupOptionIds.includes(id)), optionId] };
  return current.filter((id) => groupOptionIds.includes(id)).length >= maximumQuantity ? half : togglePizzaOption(half, role, optionId);
}

/** One half as the sheet displays it. */
export interface PizzaViewHalf {
  readonly product: MenuProductV1;
  readonly setup: PizzaHalfSetup;
  readonly picks: PizzaHalfDraft;
  /** Price of the half's product in the chosen size. */
  readonly basePriceMinor: number;
  /** Options of whole-pizza groups (crust, dressing…), left out of the half's summary. */
  readonly sharedOptionIds?: ReadonlySet<string>;
}

type PizzaChargeRole = "ingredient" | "extra";

function roleList(role: PizzaChargeRole): PizzaOptionRole {
  return role === "ingredient" ? "ingredientOptionIds" : "extraOptionIds";
}

/** Same as the domain: only a specialty brings ingredients by recipe, without what was removed. */
function keptRecipeIds({ product, setup, picks }: PizzaViewHalf): ReadonlySet<string> {
  return new Set(product.pizzaMode !== "specialty" ? []
    : setup.recipeOptions.map((option) => option.optionId).filter((id) => !picks.removedIngredientOptionIds.includes(id)));
}

/** What a half brings without charge of its own: kept recipe plus the included alternatives. */
function broughtByRecipe(half: PizzaViewHalf, included: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([...keptRecipeIds(half), ...included]);
}

/** Two identical halves are one whole pizza: neither recipe discounts anything. */
function isWholePizza(halves: readonly PizzaViewHalf[]): boolean {
  const [first, second] = halves;
  return first !== undefined && second !== undefined && first.product.productId === second.product.productId
    && sameHalfPicks(first.picks, second.picks);
}

/** Which chosen options pay, which are free and which are swaps. A label hint only: the server prices the line. */
export interface PizzaQuotaView {
  readonly perGroup: boolean;
  /** Global N; unused when `perGroup`. */
  readonly quota: number;
  readonly groupQuotas: ReadonlyMap<string, number>;
  readonly used: number;
  readonly usedByGroup: ReadonlyMap<string, number>;
  readonly freeIds: ReadonlySet<string>;
  /** Index of the half whose flavor sets the base price. */
  readonly baseIndex: number;
  /** Whether the option's line in that role pays its price. An option is paid once, on one half or both. */
  readonly pays: (role: PizzaChargeRole, optionId: string) => boolean;
  /** `half:option` keys with portions swapped for a removed recipe ingredient, with what they pay instead. */
  readonly replaced: ReadonlyMap<string, number>;
  /** `half:option` → what the pick adds to the total, on the one half that carries it. */
  readonly pickCharges: ReadonlyMap<string, number>;
  /** `half:option` → a recipe ingredient the base flavor does not bring. */
  readonly recipeCharges: ReadonlyMap<string, number>;
  /** Per half, what each still unused replacement would pay. */
  readonly replacementsLeft: readonly (readonly number[])[];
}

/** Prices the halves with a given base half, following the domain rule (`pizza-halves-v2`) with no half portions. */
function priceFromBase(chosen: readonly PizzaViewHalf[], baseIndex: number): PizzaQuotaView & { readonly chargesMinor: number } {
  const whole = isWholePizza(chosen);
  // Included alternatives behave like recipe (never quota, never swapped); additional ones pay like an extra.
  const halves = chosen.map((half): PizzaViewHalf => {
    const { additional, included } = pizzaChoicePicks(half.setup, half.picks);
    return included.size === 0 && additional.size === 0 ? half : { ...half, picks: { ...half.picks,
      extraOptionIds: [...half.picks.extraOptionIds, ...additional],
      ingredientOptionIds: half.picks.ingredientOptionIds.filter((id) => !included.has(id) && !additional.has(id)) } };
  });
  const base = halves[baseIndex]!;
  const includedByHalf = chosen.map((half) => pizzaChoicePicks(half.setup, half.picks).included);
  const baseRecipe = broughtByRecipe(base, includedByHalf[baseIndex]!);
  const baseBrings = new Set([...baseRecipe, ...base.picks.ingredientOptionIds, ...base.picks.extraOptionIds]);
  /**
   * Numbers of the portions a half asks for in a role, as the domain numbers them: the portion its own kept recipe
   * brings is the first one, so asking for that ingredient again is an additional portion.
   */
  const portionsOf = (index: number, role: PizzaChargeRole, optionId: string): readonly number[] => {
    const offset = keptRecipeIds(halves[index]!).has(optionId) ? 1 : 0;
    return Array.from({ length: countOf(halves[index]!.picks[roleList(role)], optionId) }, (_, position) => offset + position + 1);
  };
  /** The base recipe brings the first portion to the other half. */
  const covered = (index: number, optionId: string, portion: number): boolean =>
    !whole && index !== baseIndex && portion === 1 && baseRecipe.has(optionId);

  // An always charged option uses no free slot, so it does not decide the quota either.
  const alwaysCharged = new Set(halves.flatMap(({ setup }) => [...setup.choiceGroups.flatMap(({ options: list }) => list),
    ...setup.recipeOptions, ...setup.extraOptions.map(({ option }) => option)])
    .filter((option) => option.alwaysCharged === true).map((option) => option.optionId));
  const freeRule = halves.filter(({ product, picks }) => product.pizzaMode === "custom"
    || picks.ingredientOptionIds.some((id) => !alwaysCharged.has(id)));
  // With nothing chosen on a specialty yet, the labels already follow the quota it would open.
  const source = [...(freeRule.length > 0 ? freeRule : halves.filter(({ setup }) => setup.canChooseIngredients))]
    .sort((left, right) => right.basePriceMinor - left.basePriceMinor
      || (left.product.productId < right.product.productId ? -1 : left.product.productId > right.product.productId ? 1 : 0))[0];
  const groupQuotas: ReadonlyMap<string, number> = source?.setup.freeGroupCounts ?? new Map();
  const perGroup = groupQuotas.size > 0;
  const quota = perGroup ? 0 : source?.product.freeIngredientCount ?? 0;

  const options = new Map(halves.flatMap(({ setup }) => [
    ...setup.choiceGroups.flatMap(({ group, options: list }) => list.map((option) => ({ group, option }))),
    ...setup.recipeChoices.flatMap((choice) => choice.options),
    ...setup.extraOptions,
  ]).map(({ group, option }) => [option.optionId, { groupId: group.groupId, price: option.unitPriceMinor }] as const));
  const priceOf = (optionId: string): number => options.get(optionId)?.price ?? 0;

  // Every removed recipe ingredient lets the dearest other portion of that half pay what the removed one did.
  const replaced = new Map<string, number>();
  const swaps = new Map<string, number>();
  const replacementsLeft = halves.map((half, index) => {
    if (half.product.pizzaMode !== "specialty") return [];
    const removed = new Set(half.picks.removedIngredientOptionIds);
    const caps = half.setup.recipeOptions.filter((option) => removed.has(option.optionId))
      .map((option) => whole || index === baseIndex || baseBrings.has(option.optionId) ? 0 : option.unitPriceMinor)
      .sort((left, right) => left - right);
    const ingredientGroups = new Set(baseGroupIds(half.product));
    const choiceIds = choiceOptionIds(half.setup);
    // A portion the other half pays anyway is not worth a swap, unless that half may swap it too.
    const other = halves[1 - index];
    const otherSwaps = other?.product.pizzaMode === "specialty"
      && other.setup.recipeOptions.some((option) => other.picks.removedIngredientOptionIds.includes(option.optionId));
    const paidByOther = (id: string, portion: number): boolean => other !== undefined
      && (!otherSwaps || choiceOptionIds(other.setup).has(id)) && !covered(1 - index, id, portion)
      && (portionsOf(1 - index, "ingredient", id).includes(portion) || portionsOf(1 - index, "extra", id).includes(portion));
    const candidates = [...new Set([...half.picks.ingredientOptionIds, ...half.picks.extraOptionIds])]
      .filter((id) => ingredientGroups.has(options.get(id)?.groupId ?? "") && !removed.has(id) && !choiceIds.has(id) && !alwaysCharged.has(id))
      .flatMap((id) => [...portionsOf(index, "ingredient", id), ...portionsOf(index, "extra", id)]
        .filter((portion) => !covered(index, id, portion) && !paidByOther(id, portion)).map((portion) => ({ id, portion })))
      .sort((left, right) => priceOf(right.id) - priceOf(left.id) || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
        || left.portion - right.portion);
    caps.slice(0, candidates.length).forEach((cap, position) => {
      const { id, portion } = candidates[position]!;
      if (cap >= priceOf(id)) return;
      swaps.set(`${index}:${id}:${portion}`, cap);
      replaced.set(`${index}:${id}`, (replaced.get(`${index}:${id}`) ?? 0) + cap);
    });
    return caps.slice(candidates.length);
  });

  /** Portions paying their own price, each with the first half that asks for it (which shows the amount). */
  const paidPortions = (role: PizzaChargeRole, optionId: string): ReadonlyMap<number, number> => {
    const paid = new Map<number, number>();
    halves.forEach((_, index) => {
      for (const portion of portionsOf(index, role, optionId)) {
        if (!paid.has(portion) && !covered(index, optionId, portion) && !swaps.has(`${index}:${optionId}:${portion}`)) paid.set(portion, index);
      }
    });
    return paid;
  };
  // The k-th portion of both halves is the same one; between an ingredient and the same extra, the extra pays.
  const charged = (role: PizzaChargeRole, optionId: string): readonly (readonly [number, number])[] => {
    const extras = paidPortions("extra", optionId);
    return [...role === "extra" ? extras : paidPortions("ingredient", optionId)]
      .filter(([portion]) => role === "extra" || !extras.has(portion)).sort(([left], [right]) => left - right);
  };
  const pays = (role: PizzaChargeRole, optionId: string): boolean => charged(role, optionId).length > 0;

  const chosenIds = (role: PizzaChargeRole): readonly string[] => [...new Set(halves.flatMap((half) => half.picks[roleList(role)]))];
  const ordered = chosenIds("ingredient").filter((id) => !alwaysCharged.has(id))
    .map((id) => ({ groupId: options.get(id)?.groupId ?? "", id, price: priceOf(id) }))
    .sort((left, right) => left.price - right.price
      || (left.groupId < right.groupId ? -1 : left.groupId > right.groupId ? 1 : 0) || (left.id < right.id ? -1 : 1));
  // Every portion takes its own free slot, the cheapest first.
  const freePortions = new Set<string>();
  const usedByGroup = new Map<string, number>();
  for (const entry of ordered) {
    for (const [portion] of charged("ingredient", entry.id)) {
      const groupUsed = usedByGroup.get(entry.groupId) ?? 0;
      if (perGroup ? groupUsed >= (groupQuotas.get(entry.groupId) ?? 0) : freePortions.size >= quota) break;
      usedByGroup.set(entry.groupId, groupUsed + 1);
      freePortions.add(`${entry.id}:${portion}`);
    }
  }
  const freeIds = new Set(ordered.filter(({ id }) => pays("ingredient", id)
    && charged("ingredient", id).every(([portion]) => freePortions.has(`${id}:${portion}`))).map(({ id }) => id));

  let chargesMinor = 0;
  const pickCharges = new Map<string, number>();
  const recipeCharges = new Map<string, number>();
  const charge = (into: Map<string, number>, key: string, minor: number): void => {
    if (minor === 0) return;
    into.set(key, (into.get(key) ?? 0) + minor);
    chargesMinor += minor;
  };
  for (const id of new Set([...chosenIds("ingredient"), ...chosenIds("extra")])) {
    for (const [, index] of charged("extra", id)) charge(pickCharges, `${index}:${id}`, priceOf(id));
    for (const [portion, index] of charged("ingredient", id)) {
      if (!freePortions.has(`${id}:${portion}`)) charge(pickCharges, `${index}:${id}`, priceOf(id));
    }
    // Unless a portion pays its own price (or took a free slot), each half that swapped it pays its swap.
    const own = new Set([...paidPortions("ingredient", id).keys(), ...paidPortions("extra", id).keys()]);
    for (const [key, cap] of swaps) {
      const [index, optionId, portion] = key.split(":");
      if (optionId === id && !own.has(Number(portion))) charge(pickCharges, `${index}:${id}`, cap);
    }
  }
  const other = halves[1 - baseIndex];
  if (!whole && other !== undefined) {
    const recipePrices = new Map([...other.setup.recipeOptions, ...other.setup.recipeChoices.flatMap((choice) => choice.options.map(({ option }) => option))]
      .map((option) => [option.optionId, option.unitPriceMinor] as const));
    for (const id of broughtByRecipe(other, includedByHalf[1 - baseIndex]!)) {
      if (!baseBrings.has(id)) charge(recipeCharges, `${1 - baseIndex}:${id}`, recipePrices.get(id) ?? 0);
    }
  }
  return { baseIndex, chargesMinor, freeIds, groupQuotas, pays, perGroup, pickCharges, quota, recipeCharges, replaced,
    replacementsLeft, used: freePortions.size, usedByGroup };
}

/** The dearest flavor sets the base; on equal prices, the one giving the smaller total, then half-a. */
function bestPrice(halves: readonly PizzaViewHalf[]): ReturnType<typeof priceFromBase> {
  const top = Math.max(...halves.map((half) => half.basePriceMinor));
  return halves.flatMap((half, index) => half.basePriceMinor === top ? [priceFromBase(halves, index)] : [])
    .reduce((best, candidate) => candidate.chargesMinor < best.chargesMinor ? candidate : best);
}

export function pizzaQuotaView(halves: readonly PizzaViewHalf[]): PizzaQuotaView {
  return bestPrice(halves);
}

/** Price of one pizza with these halves (a whole pizza is two equal halves), by the same rule as the domain. */
export function pizzaHalvesUnitMinor(halves: readonly PizzaViewHalf[]): number {
  const best = bestPrice(halves);
  return halves[best.baseIndex]!.basePriceMinor + best.chargesMinor;
}

/**
 * Live estimate of one pizza (without the product's ordinary groups), or `null` when it cannot be known: no size,
 * no second half yet, or a pick the catalog no longer offers. Display only: the server prices the line.
 */
export function pizzaDraftUnitMinor(draft: PizzaDraft, context: Omit<PizzaBuildContext, "variantIdA">): number | null {
  const view = (picks: PizzaHalfDraft): PizzaViewHalf | null => {
    const product = context.productsById.get(picks.productId);
    if (product === undefined) return null;
    const variantId = matchingVariantId(product, context.sizeName);
    if (variantId === undefined) return null;
    const setup = pizzaHalfSetup(product, context.catalogGroups);
    const known = (ids: readonly string[], options: readonly MenuModifierOptionV1[]): boolean =>
      ids.every((id) => options.some((option) => option.optionId === id));
    if (!known(picks.ingredientOptionIds, [...setup.choiceGroups.flatMap(({ options }) => options),
      ...setup.recipeChoices.flatMap((choice) => choice.options.map(({ option }) => option))])
      || !known(picks.extraOptionIds, setup.extraOptions.map(({ option }) => option))
      || !known(picks.removedIngredientOptionIds, setup.recipeOptions)) return null;
    const basePriceMinor = product.variants?.find((variant) => variant.variantId === variantId)?.unitPriceMinor ?? product.unitPriceMinor;
    return { basePriceMinor, picks, product, setup };
  };
  const halfB = draft.split ? draft.b : draft.a;
  const first = view(draft.a);
  const second = halfB === null ? null : view(halfB);
  if (first === null || second === null) return null;
  const total = pizzaHalvesUnitMinor([first, second]);
  return Number.isSafeInteger(total) ? total : null;
}

/** What one option card says it costs on its half. */
export type PizzaOptionCharge =
  /** It replaces a removed recipe ingredient and pays what that one did. */
  | { readonly kind: "replacement"; readonly payMinor: number }
  /** The other half's recipe already brings it. */
  | { readonly kind: "other-half" }
  /** It is an extra on the other half, which pays it. */
  | { readonly kind: "as-extra" }
  | { readonly kind: "free" }
  | { readonly kind: "paid" };

/** The charge of an option on `own` half; an unchosen option is priced as if it were added. */
export function pizzaOptionCharge(input: {
  readonly own: PizzaViewHalf;
  /** The other half of a split pizza, when already chosen. */
  readonly other: PizzaViewHalf | null;
  readonly ownIsSecond: boolean;
  readonly split: boolean;
  readonly role: PizzaChargeRole;
  readonly optionId: string;
}): PizzaOptionCharge {
  const { own, other, ownIsSecond, split, role, optionId } = input;
  const list = roleList(role);
  const selected = own.picks[list].includes(optionId);
  const next = selected ? own : { ...own, picks: togglePizzaOption(own.picks, list, optionId) };
  // A whole pizza is priced as two equal halves.
  const halves = !split ? [next, next] : other === null ? [next] : ownIsSecond ? [other, next] : [next, other];
  const view = pizzaQuotaView(halves);
  const index = split && ownIsSecond && other !== null ? 1 : 0;
  const payMinor = view.replaced.get(`${index}:${optionId}`);
  if (payMinor !== undefined) {
    if (selected) return { kind: "replacement", payMinor };
    // With none left, adding it would only move a replacement from another pick: do not advertise it.
    const current = !split ? [own, own] : other === null ? [own] : ownIsSecond ? [other, own] : [own, other];
    return (pizzaQuotaView(current).replacementsLeft[index]?.length ?? 0) > 0
      ? { kind: "replacement", payMinor } : { kind: "paid" };
  }
  if (!view.pays(role, optionId)) {
    if (role === "ingredient" && view.pays("extra", optionId)) return selected ? { kind: "as-extra" } : { kind: "paid" };
    return { kind: "other-half" };
  }
  return role === "ingredient" && view.freeIds.has(optionId) ? { kind: "free" } : { kind: "paid" };
}

/** What a kept recipe ingredient of a split pizza costs: the base flavor includes its own. */
export function pizzaRecipeCharge(input: {
  readonly own: PizzaViewHalf;
  readonly other: PizzaViewHalf | null;
  readonly ownIsSecond: boolean;
  readonly optionId: string;
}): "included" | "brought-by-base" | "paid" {
  const { own, other, ownIsSecond, optionId } = input;
  if (other === null) return "included";
  const halves = ownIsSecond ? [other, own] : [own, other];
  const base = halves[pizzaQuotaView(halves).baseIndex]!;
  if (isWholePizza(halves) || base === own) return "included";
  // The base brings what its recipe keeps and what was chosen on it.
  return keptRecipeIds(base).has(optionId) || base.picks.ingredientOptionIds.includes(optionId)
    || base.picks.extraOptionIds.includes(optionId) ? "brought-by-base" : "paid";
}

/**
 * Groups that hold ingredients: the ones any specialty recipe takes options from. Without specialties, the groups
 * with a configured free quota; without those, the base group with the most options. Every other group of a pizza
 * (crust, dressing…) applies to the whole pizza. Being a base group says nothing: a custom pizza has all of them.
 */
export function pizzaIngredientGroupIds(
  products: readonly MenuProductV1[], catalogGroups: readonly MenuModifierGroupV1[],
): ReadonlySet<string> {
  const pizzas = products.filter(isPizzaProduct);
  const recipe = new Set(pizzas.filter((product) => product.pizzaMode === "specialty")
    .flatMap((product) => [...product.defaultIngredientOptionIds ?? [],
      ...recipeChoicesOf(product).flatMap((choice) => choice.optionIds)]));
  const fromRecipes = catalogGroups.filter((group) => group.options.some((option) => recipe.has(option.optionId)));
  if (fromRecipes.length > 0) return new Set(fromRecipes.map((group) => group.groupId));
  const withQuota = pizzas.flatMap((product) => (product.freeModifierGroupCounts ?? [])
    .filter((entry) => entry.freeQuantity > 0).map((entry) => entry.groupId));
  if (withQuota.length > 0) return new Set(withQuota);
  const base = new Set(pizzas.flatMap(baseGroupIds));
  const size = (group: MenuModifierGroupV1): number => group.options.filter((option) => option.active).length;
  const largest = catalogGroups.filter((group) => base.has(group.groupId)).sort((left, right) => size(right) - size(left))[0];
  return new Set(largest === undefined ? [] : [largest.groupId]);
}

/** Whole-pizza groups still below their minimum on some half, under the same rule as `pizzaHalfIssue`. */
export function pizzaSharedMissingGroupIds(
  halves: readonly PizzaViewHalf[], ingredientGroupIds: ReadonlySet<string>,
): ReadonlySet<string> {
  return new Set(halves.flatMap(({ product, setup, picks }) => {
    const chosen = [...picks.ingredientOptionIds, ...picks.extraOptionIds];
    const required = product.pizzaMode === "custom" || product.customizeAtOrder === true;
    return pizzaSharedOptions(setup, ingredientGroupIds).filter(({ group, role }, _, offer) =>
      (role === "ingredientOptionIds" || required)
      && offer.filter((entry) => entry.role === role && entry.group.groupId === group.groupId)
        .reduce((total, entry) => total + countOf(chosen, entry.option.optionId), 0) < group.minimumQuantity)
      .map(({ group }) => group.groupId);
  }));
}

/** An option of a whole-pizza group (crust, dressing…) as one product offers it. */
export interface PizzaSharedOption {
  readonly group: MenuModifierGroupV1;
  readonly option: MenuModifierOptionV1;
  readonly role: PizzaOptionRole;
}

/** Everything the product offers from groups that are not ingredient groups, chosen at order time or as extra. */
export function pizzaSharedOptions(setup: PizzaHalfSetup, ingredientGroupIds: ReadonlySet<string>): readonly PizzaSharedOption[] {
  return [
    ...setup.choiceGroups.flatMap(({ group, options }) => options.map((option) => ({ group, option, role: "ingredientOptionIds" as const }))),
    ...setup.extraOptions.map(({ group, option }) => ({ group, option, role: "extraOptionIds" as const })),
  ].filter(({ group }) => !ingredientGroupIds.has(group.groupId));
}

/** Writes the chosen portions of whole-pizza options into a half, under the role its product offers each with. */
function withShared(
  half: PizzaHalfDraft, offer: readonly PizzaSharedOption[], known: ReadonlySet<string>, chosen: ReadonlyMap<string, number>,
): PizzaHalfDraft {
  const lists = { extraOptionIds: [] as string[], ingredientOptionIds: [] as string[] };
  const placed = new Map<string, number>();
  for (const role of ["ingredientOptionIds", "extraOptionIds"] as const) {
    for (const id of half[role]) {
      const count = placed.get(id) ?? 0;
      if (known.has(id) && count >= (chosen.get(id) ?? 0)) continue;
      placed.set(id, count + 1);
      lists[role].push(id);
    }
  }
  for (const [id, quantity] of chosen) {
    const role = half.ingredientOptionIds.includes(id) ? "ingredientOptionIds" : half.extraOptionIds.includes(id) ? "extraOptionIds"
      : offer.find((entry) => entry.option.optionId === id)?.role;
    if (role === undefined || role === "removedIngredientOptionIds" || !offer.some((entry) => entry.option.optionId === id)) continue;
    for (let count = placed.get(id) ?? 0; count < quantity; count += 1) lists[role].push(id);
  }
  return { ...half, ...lists };
}

/** Portions of each whole-pizza option: the most either half carries. */
function chosenShared(draft: PizzaDraft, known: ReadonlySet<string>): Map<string, number> {
  const chosen = new Map<string, number>();
  for (const half of [draft.a, ...(draft.b === null ? [] : [draft.b])]) {
    const ids = [...half.ingredientOptionIds, ...half.extraOptionIds];
    for (const id of ids) if (known.has(id)) chosen.set(id, Math.max(chosen.get(id) ?? 0, countOf(ids, id)));
  }
  return chosen;
}

/** Whole-pizza options are picked once: both halves of a split pizza carry them (when their product offers them). */
export function mirrorPizzaShared(
  draft: PizzaDraft, offerA: readonly PizzaSharedOption[], offerB: readonly PizzaSharedOption[],
): PizzaDraft {
  if (!draft.split || draft.b === null) return draft;
  const known = new Set([...offerA, ...offerB].map(({ option }) => option.optionId));
  const chosen = chosenShared(draft, known);
  return { ...draft, a: withShared(draft.a, offerA, known, chosen), b: withShared(draft.b, offerB, known, chosen) };
}

/**
 * One portion more or less of a whole-pizza option on every half, within the group and option maximums (both count
 * portions); a group maximum of 1 swaps the previous pick.
 */
export function stepPizzaShared(
  draft: PizzaDraft, offerA: readonly PizzaSharedOption[], offerB: readonly PizzaSharedOption[], optionId: string, delta: -1 | 1,
): PizzaDraft {
  const offer = [...offerA, ...offerB];
  const found = offer.find((entry) => entry.option.optionId === optionId);
  if (found === undefined) return draft;
  const { group, option } = found;
  const known = new Set(offer.map((entry) => entry.option.optionId));
  const groupIds = new Set(offer.filter((entry) => entry.group.groupId === group.groupId).map((entry) => entry.option.optionId));
  const chosen = chosenShared(draft, known);
  const count = chosen.get(optionId) ?? 0;
  if (delta === -1) {
    if (count === 0) return draft;
    if (count === 1) chosen.delete(optionId);
    else chosen.set(optionId, count - 1);
  } else if (group.maximumQuantity === 1) {
    for (const id of groupIds) chosen.delete(id);
    chosen.set(optionId, 1);
  } else {
    const inGroup = [...chosen].reduce((total, [id, quantity]) => total + (groupIds.has(id) ? quantity : 0), 0);
    if (group.maximumQuantity > 1 && inGroup >= group.maximumQuantity) return draft;
    if (option.maximumQuantity !== null && count >= option.maximumQuantity) return draft;
    chosen.set(optionId, count + 1);
  }
  const without = (half: PizzaHalfDraft): PizzaHalfDraft => withShared(half, [], known, chosen);
  return { ...draft, a: withShared(without(draft.a), offerA, known, chosen),
    b: draft.b === null ? null : withShared(without(draft.b), offerB, known, chosen) };
}

/** Takes every portion of a whole-pizza option off, or adds one. */
export function togglePizzaShared(
  draft: PizzaDraft, offerA: readonly PizzaSharedOption[], offerB: readonly PizzaSharedOption[], optionId: string,
): PizzaDraft {
  const known = new Set([...offerA, ...offerB].map(({ option }) => option.optionId));
  let next = draft;
  const count = chosenShared(draft, known).get(optionId) ?? 0;
  if (count === 0) return stepPizzaShared(draft, offerA, offerB, optionId, 1);
  for (let portion = 0; portion < count; portion += 1) next = stepPizzaShared(next, offerA, offerB, optionId, -1);
  return next;
}

/** One thing the pizza carries (or had removed), as the «Tu pizza» summary lists it. */
export interface PizzaSummaryItem {
  readonly optionId: string;
  readonly name: string;
  readonly kind: "recipe" | "removed" | "choice" | "ingredient" | "extra";
  /** Portions. */
  readonly quantity: number;
  /** What it adds to the pizza total; the chips of a pizza add up to it. */
  readonly chargeMinor: number;
  /** Its price is already counted on the other half. */
  readonly chargedElsewhere: boolean;
  /** Pick list to toggle to take it off; `null` for the recipe itself. */
  readonly role: PizzaOptionRole | null;
}

/** What one half carries, without the whole-pizza options (`sharedOptionIds` of either half). */
export function pizzaHalfSummary(input: {
  readonly own: PizzaViewHalf;
  readonly other: PizzaViewHalf | null;
  readonly ownIsSecond: boolean;
  readonly split: boolean;
}): readonly PizzaSummaryItem[] {
  const { own, other, ownIsSecond, split } = input;
  const { picks, product, setup } = own;
  const shared = new Set([...own.sharedOptionIds ?? [], ...other?.sharedOptionIds ?? []]);
  const view = pizzaQuotaView(!split ? [own, own] : other === null ? [own] : ownIsSecond ? [other, own] : [own, other]);
  const index = split && ownIsSecond && other !== null ? 1 : 0;
  const recipeAmount = (optionId: string) => ({ chargedElsewhere: false,
    chargeMinor: view.recipeCharges.get(`${index}:${optionId}`) ?? 0 });
  // The total pays an addition once: the half that does not carry the amount says so.
  const pickAmount = (optionId: string) => {
    const chargeMinor = view.pickCharges.get(`${index}:${optionId}`) ?? 0;
    return { chargedElsewhere: chargeMinor === 0 && (view.pickCharges.get(`${1 - index}:${optionId}`) ?? 0) > 0, chargeMinor };
  };
  const recipe = (product.pizzaMode !== "specialty" ? [] : setup.recipeOptions).map((option): PizzaSummaryItem => {
    const removed = picks.removedIngredientOptionIds.includes(option.optionId);
    return { ...recipeAmount(option.optionId), kind: removed ? "removed" : "recipe", name: option.name,
      optionId: option.optionId, quantity: 1, role: null };
  });
  const { additional, included } = pizzaChoicePicks(setup, picks);
  const choices = setup.recipeChoices.flatMap((choice) => choice.options)
    .filter(({ option }) => included.has(option.optionId) || additional.has(option.optionId))
    .map(({ option }): PizzaSummaryItem => ({
      ...(included.has(option.optionId) ? recipeAmount(option.optionId) : pickAmount(option.optionId)),
      kind: "choice", name: option.name, optionId: option.optionId, quantity: 1, role: "ingredientOptionIds" }));
  const added = (role: PizzaChargeRole, offered: readonly MenuModifierOptionV1[]): readonly PizzaSummaryItem[] =>
    [...new Set(picks[roleList(role)])].flatMap((optionId) => {
      const option = offered.find((entry) => entry.optionId === optionId);
      if (option === undefined || shared.has(optionId) || included.has(optionId) || additional.has(optionId)) return [];
      return [{ ...pickAmount(optionId), kind: role, name: option.name, optionId,
        quantity: countOf(picks[roleList(role)], optionId), role: roleList(role) }];
    });
  return [...recipe, ...choices, ...added("ingredient", setup.choiceGroups.flatMap(({ options }) => options)),
    ...added("extra", setup.extraOptions.map(({ option }) => option))];
}

/** Whole-pizza options (crust, dressing…) listed once, priced as their cards are. */
export function pizzaSharedSummary(
  sideA: PizzaViewHalf, sideB: PizzaViewHalf | null, ingredientGroupIds: ReadonlySet<string>,
): readonly PizzaSummaryItem[] {
  const halves = sideB === null ? [sideA] : [sideA, sideB];
  const chosen = new Set(halves.flatMap(({ picks }) => [...picks.ingredientOptionIds, ...picks.extraOptionIds]));
  const view = pizzaQuotaView(sideB === null ? [sideA, sideA] : halves);
  const offer = new Map(halves.flatMap(({ setup }) => pizzaSharedOptions(setup, ingredientGroupIds))
    .map((entry) => [entry.option.optionId, entry] as const));
  return [...offer.values()].filter(({ option }) => chosen.has(option.optionId)).map(({ option, role }) => ({
    chargedElsewhere: false,
    chargeMinor: [0, 1].reduce((total, index) => total + (view.pickCharges.get(`${index}:${option.optionId}`) ?? 0), 0),
    kind: role === "extraOptionIds" ? "extra" : "ingredient", name: option.name, optionId: option.optionId, role,
    quantity: Math.max(...halves.map(({ picks }) => countOf([...picks.ingredientOptionIds, ...picks.extraOptionIds], option.optionId))),
  }));
}

/** A unit (or units) of an ordinary, non pizza group of the product. */
export interface PizzaOrdinaryItem {
  readonly group: MenuModifierGroupV1;
  readonly optionId: string;
  readonly name: string;
  readonly quantity: number;
  readonly chargeMinor: number;
}

/** Full price per unit: the server ignores free quotas on the ordinary groups of a pizza. */
export function pizzaOrdinarySummary(
  groups: readonly MenuModifierGroupV1[], selections: Readonly<Record<string, readonly string[]>>,
): readonly PizzaOrdinaryItem[] {
  return groups.flatMap((group) => {
    const chosen = selections[group.groupId] ?? [];
    return group.options.flatMap((option) => {
      const quantity = chosen.filter((id) => id === option.optionId).length;
      if (quantity === 0) return [];
      return [{ chargeMinor: quantity * option.unitPriceMinor, group, name: option.name, optionId: option.optionId, quantity }];
    });
  });
}
