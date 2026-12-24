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

/** Toggles one option id of a role in a half. Duplicates never accumulate. */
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

/** Whole or two halves. A half B already chosen is kept; otherwise it starts as `second`, without picks. */
export function splitPizzaDraft(draft: PizzaDraft, split: boolean, second: MenuProductV1 | undefined): PizzaDraft {
  return { ...draft, split, b: draft.b ?? (split && second !== undefined ? emptyPizzaHalf(second.productId) : null) };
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
      ingredientOptionIds: [...new Set([...picks.ingredientOptionIds, ...picks.extraOptionIds.filter((id) => ids.has(id))])],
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
    const options = group.options.filter((option) => option.active
      && (custom || (!recipeIds.has(option.optionId) && !alternativeIds.has(option.optionId))));
    return [{ group, options }];
  });
  const freeGroupCounts = new Map((product.freeModifierGroupCounts ?? []).map((entry) => [entry.groupId, entry.freeQuantity] as const));
  // Alternatives are offered only by their choice (also as additional), never twice.
  const extraOptions = looseExtras(product, catalogGroups, orderChoiceSet).filter(({ option }) => !alternativeIds.has(option.optionId));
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
export function pizzaHalfIssue(product: MenuProductV1, catalogGroups: readonly MenuModifierGroupV1[], half: PizzaHalfDraft): string | null {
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
    if (chosen < group.minimumQuantity) {
      return `${name}: elige al menos ${group.minimumQuantity} de ${group.name || "Opciones"}.`;
    }
    if (group.maximumQuantity !== 0 && chosen > group.maximumQuantity) return `${group.name || name}: máximo ${group.maximumQuantity}.`;
  }
  const recipeIds = new Set(setup.recipeOptions.map((option) => option.optionId));
  if (half.removedIngredientOptionIds.some((id) => !recipeIds.has(id))) return `${name}: sólo se pueden quitar ingredientes de la receta.`;
  if (half.removedIngredientOptionIds.length > 0 && !setup.canRemove) return `${name}: no se pueden quitar ingredientes.`;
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
    if ((product.pizzaMode === "custom" || product.customizeAtOrder) && chosen < group.minimumQuantity) {
      return `${group.name || "Extras"}: elige al menos ${group.minimumQuantity}.`;
    }
  }
  return null;
}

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
  /** `half:option` keys swapped for a removed recipe ingredient, with what each pays instead. */
  readonly replaced: ReadonlyMap<string, number>;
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
  const covered = (index: number, optionId: string): boolean => !whole && index !== baseIndex && baseRecipe.has(optionId);

  const freeRule = halves.filter(({ product, picks }) => product.pizzaMode === "custom" || picks.ingredientOptionIds.length > 0);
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

  // Every removed recipe ingredient lets the dearest other ingredient of that half pay what the removed one did.
  const replaced = new Map<string, number>();
  const replacementsLeft = halves.map((half, index) => {
    if (half.product.pizzaMode !== "specialty") return [];
    const removed = new Set(half.picks.removedIngredientOptionIds);
    const caps = half.setup.recipeOptions.filter((option) => removed.has(option.optionId))
      .map((option) => whole || index === baseIndex || baseBrings.has(option.optionId) ? 0 : option.unitPriceMinor)
      .sort((left, right) => left - right);
    const ingredientGroups = new Set(baseGroupIds(half.product));
    // An option the other half pays anyway is not worth a swap, unless that half may swap it too.
    const other = halves[1 - index];
    const otherSwaps = other?.product.pizzaMode === "specialty"
      && other.setup.recipeOptions.some((option) => other.picks.removedIngredientOptionIds.includes(option.optionId));
    const paidByOther = (id: string): boolean => other !== undefined && !otherSwaps && !covered(1 - index, id)
      && (other.picks.ingredientOptionIds.includes(id) || other.picks.extraOptionIds.includes(id));
    const candidates = [...half.picks.ingredientOptionIds, ...half.picks.extraOptionIds]
      .filter((id) => ingredientGroups.has(options.get(id)?.groupId ?? "") && !removed.has(id) && !covered(index, id) && !paidByOther(id))
      .sort((left, right) => priceOf(right) - priceOf(left) || (left < right ? -1 : 1));
    caps.slice(0, candidates.length).forEach((cap, position) => {
      const id = candidates[position]!;
      if (cap < priceOf(id)) replaced.set(`${index}:${id}`, cap);
    });
    return caps.slice(candidates.length);
  });

  const ownPays = (role: PizzaChargeRole, optionId: string): boolean => halves.some((half, index) =>
    half.picks[roleList(role)].includes(optionId) && !covered(index, optionId) && !replaced.has(`${index}:${optionId}`));
  // An ingredient on one half and an extra on the other is paid once, by the extra.
  const pays = (role: PizzaChargeRole, optionId: string): boolean =>
    ownPays(role, optionId) && (role === "extra" || !ownPays("extra", optionId));

  const chosenIds = (role: PizzaChargeRole): readonly string[] => [...new Set(halves.flatMap((half) => half.picks[roleList(role)]))];
  const ordered = chosenIds("ingredient").filter((id) => pays("ingredient", id))
    .map((id) => ({ groupId: options.get(id)?.groupId ?? "", id, price: priceOf(id) }))
    .sort((left, right) => left.price - right.price
      || (left.groupId < right.groupId ? -1 : left.groupId > right.groupId ? 1 : 0) || (left.id < right.id ? -1 : 1));
  const freeIds = new Set<string>();
  const usedByGroup = new Map<string, number>();
  for (const entry of ordered) {
    const groupUsed = usedByGroup.get(entry.groupId) ?? 0;
    if (perGroup ? groupUsed >= (groupQuotas.get(entry.groupId) ?? 0) : freeIds.size >= quota) continue;
    usedByGroup.set(entry.groupId, groupUsed + 1);
    freeIds.add(entry.id);
  }

  let chargesMinor = 0;
  for (const id of new Set([...chosenIds("ingredient"), ...chosenIds("extra")])) {
    // Unless its own price is paid (or took a free slot), each half that swapped it pays its swap.
    chargesMinor += pays("extra", id) || (pays("ingredient", id) && !freeIds.has(id)) ? priceOf(id)
      : ownPays("ingredient", id) || ownPays("extra", id) ? 0
        : halves.reduce((sum, _, index) => sum + (replaced.get(`${index}:${id}`) ?? 0), 0);
  }
  const other = halves[1 - baseIndex];
  if (!whole && other !== undefined) {
    const recipePrices = new Map([...other.setup.recipeOptions, ...other.setup.recipeChoices.flatMap((choice) => choice.options.map(({ option }) => option))]
      .map((option) => [option.optionId, option.unitPriceMinor] as const));
    for (const id of broughtByRecipe(other, includedByHalf[1 - baseIndex]!)) {
      if (!baseBrings.has(id)) chargesMinor += recipePrices.get(id) ?? 0;
    }
  }
  return { baseIndex, chargesMinor, freeIds, groupQuotas, pays, perGroup, quota, replaced, replacementsLeft,
    used: freeIds.size, usedByGroup };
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
    const chosen = new Set([...picks.ingredientOptionIds, ...picks.extraOptionIds]);
    const required = product.pizzaMode === "custom" || product.customizeAtOrder === true;
    return pizzaSharedOptions(setup, ingredientGroupIds).filter(({ group, role }, _, offer) =>
      (role === "ingredientOptionIds" || required)
      && offer.filter((entry) => entry.role === role && entry.group.groupId === group.groupId && chosen.has(entry.option.optionId))
        .length < group.minimumQuantity)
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

/** Writes `chosen` whole-pizza options into a half, each under the role its product offers it with. */
function withShared(
  half: PizzaHalfDraft, offer: readonly PizzaSharedOption[], known: ReadonlySet<string>, chosen: ReadonlySet<string>,
): PizzaHalfDraft {
  const next = (role: "ingredientOptionIds" | "extraOptionIds"): readonly string[] => [
    ...half[role].filter((id) => !known.has(id) || chosen.has(id)),
    ...offer.filter((entry) => entry.role === role && chosen.has(entry.option.optionId)
      && !half.ingredientOptionIds.includes(entry.option.optionId) && !half.extraOptionIds.includes(entry.option.optionId))
      .map((entry) => entry.option.optionId),
  ];
  return { ...half, extraOptionIds: next("extraOptionIds"), ingredientOptionIds: next("ingredientOptionIds") };
}

function chosenShared(draft: PizzaDraft, known: ReadonlySet<string>): ReadonlySet<string> {
  return new Set([draft.a, ...(draft.b === null ? [] : [draft.b])]
    .flatMap((half) => [...half.ingredientOptionIds, ...half.extraOptionIds]).filter((id) => known.has(id)));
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

/** Adds or removes a whole-pizza option on every half; a group maximum of 1 swaps the previous pick. */
export function togglePizzaShared(
  draft: PizzaDraft, offerA: readonly PizzaSharedOption[], offerB: readonly PizzaSharedOption[], optionId: string,
): PizzaDraft {
  const offer = [...offerA, ...offerB];
  const group = offer.find((entry) => entry.option.optionId === optionId)?.group;
  if (group === undefined) return draft;
  const known = new Set(offer.map(({ option }) => option.optionId));
  const groupIds = new Set(offer.filter((entry) => entry.group.groupId === group.groupId).map(({ option }) => option.optionId));
  const chosen = new Set(chosenShared(draft, known));
  if (chosen.has(optionId)) chosen.delete(optionId);
  else {
    const inGroup = [...chosen].filter((id) => groupIds.has(id));
    if (group.maximumQuantity === 1) for (const id of inGroup) chosen.delete(id);
    else if (group.maximumQuantity > 1 && inGroup.length >= group.maximumQuantity) return draft;
    chosen.add(optionId);
  }
  return { ...draft, a: withShared(draft.a, offerA, known, chosen),
    b: draft.b === null ? null : withShared(draft.b, offerB, known, chosen) };
}
