import assert from "node:assert/strict";
import test from "node:test";
import type { MenuModifierGroupV1, MenuProductV1 } from "@super-restaurant/shared-types";
import {
  buildPizzaLine,
  defaultSecondHalfProduct,
  splitPizzaDraft,
  switchPizzaHalfA,
  changePizzaHalfA,
  pickSecondHalf,
  emptyPizzaHalf,
  matchingVariantId,
  parsePizzaLineV2,
  pizzaDraftFromLine,
  pizzaBreakdownBasis,
  pizzaHalfIssue,
  pizzaPriceBreakdown,
  pizzaStepOneIssue,
  pizzaHalfSetup,
  pizzaIngredientCounter,
  pizzaServerChargesMinor,
  samePizzaLine,
  splitPlanPizza,
  splitQuotePizza,
  togglePizzaOption,
  togglePizzaOptionWithin,
  mirrorPizzaShared,
  pizzaIngredientGroupIds,
  pizzaOptionCharge,
  pizzaRecipeCharge,
  normalizePizzaChoices,
  pizzaChoiceName,
  pizzaChoicePicks,
  pizzaHalvesUnitMinor,
  pizzaHalfSummary,
  pizzaSharedSummary,
  pizzaOrdinarySummary,
  pizzaSharedMissingGroupIds,
  pizzaSharedOptions,
  togglePizzaShared,
  pizzaDraftUnitMinor,
  pizzaQuotaView,
  stepPizzaOption,
  stepPizzaShared,
  togglePizzaRemoved,
  withPlanPizza,
  type PizzaLineV2,
} from "./pizza-capture.js";
import { estimateSelectionWithQuotaMap } from "./capture-selection.js";

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [P1, P2, V_M, V_L, V2_M, G_BASE, G_EXTRA, O1, O2, O3, X1, G_VEG, O4] = [id(1), id(2), id(3), id(4), id(5), id(6), id(7), id(8), id(9), id(10), id(11), id(12), id(13)];

const option = (optionId: string, name: string, unitPriceMinor = 0) => ({ active: true, displayOrder: 0, imagePath: null, maximumQuantity: 1, name, optionId, unitPriceMinor });
const baseGroup = { active: true, displayOrder: 0, groupId: G_BASE, maximumQuantity: 2, minimumQuantity: 1, name: "Ingredientes", options: [option(O1, "Jamon"), option(O2, "Queso"), option(O3, "Piña")] } as unknown as MenuModifierGroupV1;
const veggieGroup = { active: true, displayOrder: 1, groupId: G_VEG, maximumQuantity: 2, minimumQuantity: 0, name: "Vegetales", options: [option(O4, "Champiñón", 500)] } as unknown as MenuModifierGroupV1;
const extraGroup = { active: true, displayOrder: 2, groupId: G_EXTRA, maximumQuantity: 1, minimumQuantity: 0, name: "Extras", options: [option(X1, "Orilla", 1500)] } as unknown as MenuModifierGroupV1;
const groups = [baseGroup, veggieGroup, extraGroup];

const custom = { active: true, baseGroupIds: [G_BASE, G_VEG], customizeAtOrder: false, defaultIngredientOptionIds: [], extraOptionIds: [X1], freeIngredientCount: 1, name: "Armable", pizzaMode: "custom", productId: P1, unitPriceMinor: 10_000, variants: [{ active: true, name: "Mediana", variantId: V_M }, { active: true, name: "Grande", variantId: V_L }] } as unknown as MenuProductV1;
const specialty = { active: true, baseGroupIds: [G_BASE, G_VEG], customizeAtOrder: true, defaultIngredientOptionIds: [O1, O4], extraOptionIds: [X1], freeIngredientCount: 0, name: "Hawaiana", pizzaMode: "specialty", productId: P2, unitPriceMinor: 10_000, variants: [{ active: true, name: "mediana", variantId: V2_M }] } as unknown as MenuProductV1;
const productsById = new Map([[P1, custom], [P2, specialty]]);
const inheritSizes = { catalogGroups: groups, productsById, sizeName: "Mediana" };

test("matchingVariantId matches the size by name, case-insensitively", () => {
  assert.equal(matchingVariantId(specialty, "Mediana"), V2_M);
  assert.equal(matchingVariantId(specialty, "Grande"), undefined);
  assert.equal(matchingVariantId({ ...custom, variants: [] } as MenuProductV1, null), null);
  assert.equal(matchingVariantId(custom, null), undefined);
});

test("pizzaHalfIssue enforces ingredient bounds per base group, removals and extras", () => {
  assert.match(pizzaHalfIssue(custom, groups, emptyPizzaHalf(P1)) ?? "", /al menos 1 de Ingredientes/u);
  assert.match(pizzaHalfIssue(custom, groups, { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1, O2, O3] }) ?? "", /máximo 2/u);
  assert.equal(pizzaHalfIssue(custom, groups, { ...emptyPizzaHalf(P1), extraOptionIds: [X1], ingredientOptionIds: [O1] }), null);
  // An ingredient of the second base group is valid and counts against the shared N, not its group alone.
  assert.equal(pizzaHalfIssue(custom, groups, { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1, O4] }), null);
  assert.match(pizzaHalfIssue(specialty, groups, { ...emptyPizzaHalf(P2), ingredientOptionIds: [O1] }) ?? "", /no tiene opciones/u);
  assert.equal(pizzaHalfIssue(specialty, groups, { ...emptyPizzaHalf(P2), removedIngredientOptionIds: [O4] }), null);
  assert.match(pizzaHalfIssue(specialty, groups, { ...emptyPizzaHalf(P2), removedIngredientOptionIds: [O2] }) ?? "", /receta/u);
  assert.equal(pizzaHalfIssue({ ...specialty, customizeAtOrder: false } as MenuProductV1, groups, { ...emptyPizzaHalf(P2), removedIngredientOptionIds: [O1] })?.includes("quitar") ?? false, false);
  assert.match(pizzaHalfIssue({ ...custom, baseGroupIds: [] } as unknown as MenuProductV1, groups, emptyPizzaHalf(P1)) ?? "", /grupo de ingredientes/u);
});

test("a specialty's order-choice group requires its minimum and allows free ingredients per group", () => {
  const chosenSpecialty = {
    ...specialty,
    baseGroupIds: [G_BASE],
    orderChoiceGroupIds: [G_BASE],
    defaultIngredientOptionIds: [],
    extraOptionIds: [X1],
    freeModifierGroupCounts: [{ freeQuantity: 2, groupId: G_BASE }],
  } as unknown as MenuProductV1;
  const setup = pizzaHalfSetup(chosenSpecialty, groups);
  assert.deepEqual(setup.choiceGroups.map(({ group }) => group.groupId), [G_BASE]);
  assert.equal(setup.freeGroupCounts.get(G_BASE), 2);
  assert.equal(pizzaHalfIssue(chosenSpecialty, groups, emptyPizzaHalf(P2))?.includes("al menos 1"), true);
  assert.equal(pizzaHalfIssue(chosenSpecialty, groups, { ...emptyPizzaHalf(P2), ingredientOptionIds: [O1, O2] }), null);
  assert.match(pizzaHalfIssue(chosenSpecialty, groups, { ...emptyPizzaHalf(P2), ingredientOptionIds: [O1, O2, O3] }) ?? "", /máximo 2/u);
  assert.deepEqual(pizzaIngredientCounter(chosenSpecialty, { ingredientOptionIds: [O1] }), { chosen: 1, free: 2 });
  const built = buildPizzaLine({ a: { ...emptyPizzaHalf(P2), ingredientOptionIds: [O1, O2] }, b: null, split: false },
    { catalogGroups: groups, productsById: new Map([[P2, chosenSpecialty]]), sizeName: "Mediana", variantIdA: V2_M });
  assert.equal(built.ok, true);
  if (built.ok) assert.deepEqual(built.pizza.halves[0]?.ingredientOptionIds, [O1, O2]);
});

test("pizzaHalfSetup reads the r2 lists and normalizes the legacy singular fields", () => {
  const setup = pizzaHalfSetup(custom, groups);
  assert.deepEqual(setup.baseGroups.map(({ group }) => group.groupId), [G_BASE, G_VEG]);
  assert.deepEqual(setup.extraOptions.map(({ option }) => option.optionId), [X1]);
  assert.equal(setup.canChooseIngredients, true);
  assert.deepEqual(pizzaHalfSetup(specialty, groups).recipeOptions.map((option) => option.optionId), [O1, O4]);
  const legacy = { ...custom, baseGroupIds: undefined, baseGroupId: G_BASE, extraOptionIds: undefined, extraGroupIds: [G_EXTRA] } as unknown as MenuProductV1;
  assert.deepEqual(pizzaHalfSetup(legacy, groups).baseGroups.map(({ group }) => group.groupId), [G_BASE]);
  assert.deepEqual(pizzaHalfSetup(legacy, groups).extraOptions.map(({ option }) => option.optionId), [X1]);
});

test("pizzaIngredientCounter counts selections and pizzaServerChargesMinor reads only the quote", () => {
  assert.deepEqual(pizzaIngredientCounter(custom, { ingredientOptionIds: [O1, O2, O4] }), { chosen: 3, free: 1 });
  const quote = { subtotalMinor: 17_500, unitPriceMinor: 15_000 };
  assert.equal(pizzaServerChargesMinor(quote, 1), 2_500);
  assert.equal(pizzaServerChargesMinor({ subtotalMinor: 20_000, unitPriceMinor: 10_000 }, 2), 0);
});

test("buildPizzaLine mirrors half A for a whole pizza", () => {
  const draft = { a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] }, b: null, split: false };
  const built = buildPizzaLine(draft, { catalogGroups: groups, productsById, sizeName: "Mediana", variantIdA: V_M });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.pizza.ruleVersion, "pizza-halves-v2");
  assert.deepEqual(built.pizza.halves.map((half) => half.fraction), ["half-a", "half-b"]);
  assert.deepEqual(built.pizza.halves[1], { ...built.pizza.halves[0], fraction: "half-b" });
});

test("buildPizzaLine resolves the other half's variant by size and refuses incomplete drafts", () => {
  const draft = { a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] }, b: emptyPizzaHalf(P2), split: true };
  const built = buildPizzaLine(draft, { catalogGroups: groups, productsById, sizeName: "Mediana", variantIdA: V_M });
  assert.equal(built.ok && built.pizza.halves[1].variantId, V2_M);
  const wrongSize = buildPizzaLine(draft, { catalogGroups: groups, productsById, sizeName: "Grande", variantIdA: V_L });
  assert.equal(wrongSize.ok, false);
  const noB = buildPizzaLine({ ...draft, b: null }, { catalogGroups: groups, productsById, sizeName: "Mediana", variantIdA: V_M });
  assert.equal(noB.ok, false);
  const invalidA = buildPizzaLine({ ...draft, a: emptyPizzaHalf(P1) }, { catalogGroups: groups, productsById, sizeName: "Mediana", variantIdA: V_M });
  assert.equal(invalidA.ok, false);
});

test("buildPizzaLine allows the same product on both halves with different picks", () => {
  const draft = { a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] }, b: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O2, O3] }, split: true };
  const built = buildPizzaLine(draft, { catalogGroups: groups, productsById, sizeName: "Mediana", variantIdA: V_M });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.deepEqual(built.pizza.halves[0].ingredientOptionIds, [O1]);
  assert.deepEqual(built.pizza.halves[1].ingredientOptionIds, [O2, O3]);
  assert.equal(built.pizza.halves[1].variantId, V_M);
  assert.equal(pizzaDraftFromLine(built.pizza, P1).split, true);
});

test("togglePizzaOption adds and removes without duplicates", () => {
  const once = togglePizzaOption(emptyPizzaHalf(P1), "ingredientOptionIds", O1);
  assert.deepEqual(once.ingredientOptionIds, [O1]);
  assert.deepEqual(togglePizzaOption(once, "ingredientOptionIds", O1).ingredientOptionIds, []);
});

function sampleLine(): PizzaLineV2 {
  const built = buildPizzaLine({ a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1, O2] }, b: null, split: false }, { catalogGroups: groups, productsById, sizeName: "Mediana", variantIdA: V_M });
  if (!built.ok) throw new Error(built.message);
  return built.pizza;
}

test("samePizzaLine ignores id order and detects differences", () => {
  const line = sampleLine();
  const reordered: PizzaLineV2 = { ...line, halves: [{ ...line.halves[0], ingredientOptionIds: [O2, O1] }, line.halves[1]] };
  assert.equal(samePizzaLine(line, reordered), true);
  assert.equal(samePizzaLine(line, { ...line, halves: [{ ...line.halves[0], ingredientOptionIds: [O1] }, line.halves[1]] }), false);
  assert.equal(samePizzaLine(undefined, undefined), true);
  assert.equal(samePizzaLine(line, undefined), false);
});

test("pizzaDraftFromLine round-trips whole and split lines", () => {
  assert.equal(pizzaDraftFromLine(sampleLine(), P1).split, false);
  assert.deepEqual(pizzaDraftFromLine(undefined, P1), { a: emptyPizzaHalf(P1), b: null, split: false });
  const line = sampleLine();
  const split: PizzaLineV2 = { ...line, halves: [line.halves[0], { ...line.halves[1], productId: P2, variantId: V2_M }] };
  const draft = pizzaDraftFromLine(split, P1);
  assert.equal(draft.split, true);
  assert.equal(draft.b?.productId, P2);
});

test("parsePizzaLineV2 accepts a valid line and rejects malformed ones", () => {
  const line = sampleLine();
  assert.deepEqual(parsePizzaLineV2(JSON.parse(JSON.stringify(line))), line);
  assert.equal(parsePizzaLineV2({ ...line, ruleVersion: "x" }), undefined);
  assert.equal(parsePizzaLineV2({ ...line, halves: [line.halves[0]] }), undefined);
  assert.equal(parsePizzaLineV2({ ...line, halves: [line.halves[1], line.halves[0]] }), undefined);
  assert.equal(parsePizzaLineV2({ ...line, halves: [{ ...line.halves[0], productId: "nope" }, line.halves[1]] }), undefined);
  assert.equal(parsePizzaLineV2(null), undefined);
});

test("splitQuotePizza separates a valid pizza and fails closed on a malformed one", () => {
  const line = sampleLine();
  assert.deepEqual(splitQuotePizza({ a: 1 }), { pizza: null, rest: { a: 1 } });
  const split = splitQuotePizza({ a: 1, pizza: line });
  assert.deepEqual(split, { pizza: line, rest: { a: 1 } });
  assert.equal(splitQuotePizza({ a: 1, pizza: { nope: true } }), undefined);
});

test("splitPlanPizza and withPlanPizza round-trip a schemaVersion 2 plan", () => {
  const line = sampleLine();
  const command = { plan: { catalogVersion: "v", lines: [{ lineId: "l1", pizza: line, productId: P1 }, { lineId: "l2", productId: P2 }], schemaVersion: 2 } };
  const split = splitPlanPizza(command);
  assert.ok(split !== undefined);
  assert.equal(split.schemaVersion, 2);
  const v1 = split.v1Input as typeof command;
  assert.equal(v1.plan.schemaVersion as number, 1);
  assert.ok(v1.plan.lines.every((entry) => !("pizza" in entry)));
  assert.deepEqual(split.pizzaByLineId.get("l1"), line);
  assert.deepEqual(withPlanPizza(v1 as never, split.pizzaByLineId), command);
});

test("splitPlanPizza passes version 1 through and rejects fraction mixed with pizza or bad pizza", () => {
  const v1 = { plan: { lines: [], schemaVersion: 1 } };
  assert.deepEqual(splitPlanPizza(v1), { pizzaByLineId: new Map(), schemaVersion: 1, v1Input: v1 });
  const line = sampleLine();
  assert.equal(splitPlanPizza({ plan: { lines: [{ fraction: {}, lineId: "a", pizza: line }], schemaVersion: 2 } }), undefined);
  assert.equal(splitPlanPizza({ plan: { lines: [{ lineId: "a", pizza: { bad: 1 } }], schemaVersion: 2 } }), undefined);
  assert.equal(splitPlanPizza({ plan: { lines: "x", schemaVersion: 2 } }), undefined);
});

const viewHalf = (mode: "custom" | "specialty", picks: Partial<ReturnType<typeof emptyPizzaHalf>>, extra: Record<string, unknown> = {}) => {
  const product = { active: true, baseGroupIds: [G_BASE], freeIngredientCount: 2, modifierGroupIds: [G_BASE], pizzaMode: mode,
    productId: mode === "custom" ? P1 : P2, unitPriceMinor: 10_000, name: mode, ...extra } as unknown as MenuProductV1;
  return { basePriceMinor: product.unitPriceMinor, picks: { ...emptyPizzaHalf(product.productId), ...picks }, product,
    setup: pizzaHalfSetup(product, groups) };
};

test("togglePizzaOptionWithin swaps on a maximum of one and stops at the maximum", () => {
  const half = { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] };
  assert.deepEqual(togglePizzaOptionWithin(half, "ingredientOptionIds", O2, [O1, O2, O3], 1).ingredientOptionIds, [O2]);
  const full = { ...half, ingredientOptionIds: [O1, O2] };
  assert.equal(togglePizzaOptionWithin(full, "ingredientOptionIds", O3, [O1, O2, O3], 2), full);
  assert.deepEqual(togglePizzaOptionWithin(full, "ingredientOptionIds", O3, [O1, O2, O3], 0).ingredientOptionIds, [O1, O2, O3]);
});

const charge = (own: ReturnType<typeof viewHalf>, other: ReturnType<typeof viewHalf>, role: "ingredient" | "extra", optionId: string, ownIsSecond: boolean) =>
  pizzaOptionCharge({ optionId, other, own, ownIsSecond, role, split: true });
const PAID = { kind: "paid" } as const;

test("only the other half's specialty recipe, not removed, covers an option", () => {
  const specialty = viewHalf("specialty", {}, { defaultIngredientOptionIds: [O1] });
  const custom = viewHalf("custom", { ingredientOptionIds: [O1, O2] });
  assert.deepEqual(charge(custom, specialty, "ingredient", O1, true), { kind: "other-half" });
  assert.deepEqual(charge(custom, specialty, "extra", O1, true), { kind: "other-half" });
  const removed = { ...specialty, picks: { ...specialty.picks, removedIngredientOptionIds: [O1] } };
  assert.deepEqual(charge(custom, removed, "ingredient", O1, true), { kind: "free" });
});

test("an ingredient picked on both halves shows its full price on each", () => {
  const extraChoice = { freeIngredientCount: 0 };
  const first = viewHalf("custom", { ingredientOptionIds: [O2] }, extraChoice);
  const second = viewHalf("custom", { ingredientOptionIds: [O2] }, { ...extraChoice, productId: P2 });
  assert.deepEqual(charge(first, second, "ingredient", O2, false), PAID);
  assert.deepEqual(charge(second, first, "ingredient", O2, true), PAID);
});

test("an ingredient on one half and an extra on the other is paid once by the extra, in either order", () => {
  const ingredient = viewHalf("custom", { ingredientOptionIds: [O1] });
  const extra = viewHalf("custom", { extraOptionIds: [O1] }, { productId: P2 });
  for (const extraIsSecond of [true, false]) {
    assert.deepEqual(charge(ingredient, extra, "ingredient", O1, !extraIsSecond), { kind: "as-extra" });
    assert.deepEqual(charge(extra, ingredient, "extra", O1, extraIsSecond), PAID);
  }
});

test("an ingredient paid by the other half's extra does not use the quota", () => {
  const first = viewHalf("custom", { ingredientOptionIds: [O1, O2, O3] });
  const second = viewHalf("custom", { extraOptionIds: [O1] }, { productId: P2 });
  const view = pizzaQuotaView([first, second]);
  assert.deepEqual([...view.freeIds].sort(), [O2, O3].sort());
  assert.equal(view.used, 2);
});

test("a removed recipe ingredient lets one other ingredient go free without using the quota", () => {
  const specialty = viewHalf("specialty", { ingredientOptionIds: [O2, O3], removedIngredientOptionIds: [O1] }, { defaultIngredientOptionIds: [O1] });
  const priced = { ...specialty, setup: { ...specialty.setup, choiceGroups: [{ group: baseGroup, options: [option(O2, "Queso", 500), option(O3, "Piña", 500)] }] } };
  const view = pizzaQuotaView([priced, priced]);
  assert.deepEqual([...view.replaced.keys()].sort(), [`0:${O2}`, `1:${O2}`]);
  assert.equal(view.pays("ingredient", O2), false);
  assert.deepEqual(view.replacementsLeft, [[], []]);
  assert.deepEqual(pizzaOptionCharge({ optionId: O2, other: null, own: priced, ownIsSecond: false, role: "ingredient", split: false }), { kind: "replacement", payMinor: 0 });
  // Once used, another ingredient is not advertised as free even if it would sort first.
  const spent = { ...priced, picks: { ...priced.picks, ingredientOptionIds: [O3] } };
  assert.deepEqual(pizzaOptionCharge({ optionId: O2, other: null, own: spent, ownIsSecond: false, role: "ingredient", split: false }), { kind: "paid" });
});

test("the cheaper half pays in full each recipe ingredient the base does not bring", () => {
  const base = viewHalf("specialty", {}, { defaultIngredientOptionIds: [O1], unitPriceMinor: 15_000 });
  const cheaper = viewHalf("specialty", {}, { defaultIngredientOptionIds: [O1, O2], productId: P1 });
  assert.equal(pizzaRecipeCharge({ optionId: O2, other: base, own: cheaper, ownIsSecond: true }), "paid");
  assert.equal(pizzaRecipeCharge({ optionId: O1, other: base, own: cheaper, ownIsSecond: true }), "brought-by-base");
  assert.equal(pizzaRecipeCharge({ optionId: O1, other: cheaper, own: base, ownIsSecond: false }), "included");
});

test("whole-pizza options are picked once and travel on both halves", () => {
  const specialty = viewHalf("specialty", {}, { defaultIngredientOptionIds: [O1], extraOptionIds: [X1] });
  const shared = pizzaSharedOptions(specialty.setup, pizzaIngredientGroupIds([specialty.product], groups));
  assert.deepEqual(shared.map((entry) => entry.option.optionId), [X1]);
  const draft = { a: emptyPizzaHalf(P1), b: emptyPizzaHalf(P2), split: true };
  const added = togglePizzaShared(draft, shared, shared, X1);
  assert.deepEqual([added.a.extraOptionIds, added.b?.extraOptionIds], [[X1], [X1]]);
  const removed = togglePizzaShared(added, shared, shared, X1);
  assert.deepEqual([removed.a.extraOptionIds, removed.b?.extraOptionIds], [[], []]);
  const mirrored = mirrorPizzaShared({ ...draft, a: added.a }, shared, shared);
  assert.deepEqual(mirrored.b?.extraOptionIds, [X1]);
});

const PEP = O1;
const MUSHROOM = O2;
const PINE = O3;
const toppings = { ...baseGroup, maximumQuantity: 0, minimumQuantity: 0,
  options: [option(PEP, "Peperoni", 1500), option(MUSHROOM, "Champiñón", 1500), option(PINE, "Piña", 1500)] } as unknown as MenuModifierGroupV1;
const flavor = (productId: string, basePriceMinor: number, recipe: readonly string[], removed: readonly string[] = []) => {
  const product = { active: true, baseGroupIds: [G_BASE], defaultIngredientOptionIds: recipe, name: productId, pizzaMode: "specialty",
    productId, unitPriceMinor: basePriceMinor } as unknown as MenuProductV1;
  return { basePriceMinor, picks: { ...emptyPizzaHalf(productId), removedIngredientOptionIds: removed }, product,
    setup: pizzaHalfSetup(product, [toppings]) };
};
/** Total of a split pizza as the labels add it up: base price plus the other recipe's charged ingredients. */
const recipeTotal = (a: ReturnType<typeof flavor>, b: ReturnType<typeof flavor>): number => {
  const halves = [a, b];
  const base = halves[pizzaQuotaView(halves).baseIndex]!;
  const [other, otherIsSecond] = base === a ? [b, true] : [a, false];
  return base.basePriceMinor + other.setup.recipeOptions
    .filter(({ optionId }) => !other.picks.removedIngredientOptionIds.includes(optionId)
      && pizzaRecipeCharge({ optionId, other: base, own: other, ownIsSecond: otherIsSecond }) === "paid")
    .reduce((sum, { unitPriceMinor }) => sum + unitPriceMinor, 0);
};

test("Conse with Hawaiana: the labels add up to the domain examples", () => {
  const hawaiana = flavor(P2, 14_000, [PEP, PINE]);
  assert.equal(recipeTotal(flavor(P1, 15_000, [PEP, MUSHROOM]), hawaiana), 16_500);
  assert.equal(recipeTotal(flavor(P1, 15_000, [PEP, MUSHROOM], [PEP]), hawaiana), 18_000);
});

test("on equal prices the base is the half that gives the smaller total", () => {
  const plain = flavor(P1, 15_000, [PEP]);
  const loaded = flavor(P2, 15_000, [PEP, PINE]);
  assert.equal(pizzaQuotaView([plain, loaded]).baseIndex, 1);
  assert.equal(recipeTotal(plain, loaded), 15_000);
});

test("replacements go to the dearest ingredients and pay at most what the removed one did", () => {
  const extras = { ...toppings, options: [option(PEP, "Peperoni", 1500), option(MUSHROOM, "Champiñón", 2000), option(PINE, "Piña", 3000)] } as unknown as MenuModifierGroupV1;
  const own = flavor(P2, 14_000, [PEP], [PEP]);
  const withChoices = { ...own, picks: { ...own.picks, ingredientOptionIds: [MUSHROOM, PINE] },
    setup: { ...own.setup, choiceGroups: [{ group: extras, options: extras.options }] } };
  const view = pizzaQuotaView([flavor(P1, 15_000, [MUSHROOM]), withChoices]);
  assert.deepEqual([...view.replaced], [[`1:${PINE}`, 1500]]);
});

const G_CRUST = id(20);
const G_DRESSING = id(21);
const [C1, D1] = [id(22), id(23)];
const crust = { ...extraGroup, groupId: G_CRUST, minimumQuantity: 1, name: "Orillas", options: [option(C1, "Orilla queso", 3000)] } as unknown as MenuModifierGroupV1;
const dressing = { ...extraGroup, groupId: G_DRESSING, maximumQuantity: 2, name: "Aderezos", options: [option(D1, "Ranch", 1000)] } as unknown as MenuModifierGroupV1;
const fullGroups = [baseGroup, crust, dressing];
// A custom pizza has every assigned group as base group.
const builtPizza = { ...custom, baseGroupIds: [G_BASE, G_CRUST, G_DRESSING], extraOptionIds: [] } as unknown as MenuProductV1;
const hawaiian = { ...specialty, baseGroupIds: [G_BASE], defaultIngredientOptionIds: [O1, O3], extraOptionIds: [], variants: [{ active: true, name: "Mediana", variantId: V2_M }] } as unknown as MenuProductV1;

test("only the groups specialty recipes use are ingredient groups; crusts and dressings are whole-pizza", () => {
  assert.deepEqual([...pizzaIngredientGroupIds([builtPizza, hawaiian], fullGroups)], [G_BASE]);
  const shared = pizzaSharedOptions(pizzaHalfSetup(builtPizza, fullGroups), new Set([G_BASE]));
  assert.deepEqual(shared.map(({ option: entry, role }) => [entry.optionId, role]), [[C1, "ingredientOptionIds"], [D1, "ingredientOptionIds"]]);
  // Without specialties: the free-quota groups, otherwise the base group with the most options.
  const quota = { ...builtPizza, freeModifierGroupCounts: [{ freeQuantity: 1, groupId: G_DRESSING }] } as unknown as MenuProductV1;
  assert.deepEqual([...pizzaIngredientGroupIds([quota], fullGroups)], [G_DRESSING]);
  assert.deepEqual([...pizzaIngredientGroupIds([builtPizza], fullGroups)], [G_BASE]);
});

test("a custom pizza with a specialty sends crust and dressing once, on both halves, and flags a missing crust", () => {
  const ingredientIds = pizzaIngredientGroupIds([builtPizza, hawaiian], fullGroups);
  const offerA = pizzaSharedOptions(pizzaHalfSetup(builtPizza, fullGroups), ingredientIds);
  const offerB = pizzaSharedOptions(pizzaHalfSetup(hawaiian, fullGroups), ingredientIds);
  const view = (product: MenuProductV1, picks: ReturnType<typeof emptyPizzaHalf>) =>
    ({ basePriceMinor: 10_000, picks, product, setup: pizzaHalfSetup(product, fullGroups) });
  let draft = { a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O2] } as ReturnType<typeof emptyPizzaHalf>, b: emptyPizzaHalf(P2), split: true };
  assert.deepEqual([...pizzaSharedMissingGroupIds([view(builtPizza, draft.a), view(hawaiian, draft.b)], ingredientIds)], [G_CRUST]);
  for (const optionId of [C1, D1]) {
    const next = togglePizzaShared(draft, offerA, offerB, optionId);
    draft = { ...next, b: next.b!, split: true };
  }
  assert.equal(pizzaSharedMissingGroupIds([view(builtPizza, draft.a), view(hawaiian, draft.b)], ingredientIds).size, 0);
  const built = buildPizzaLine(draft, { catalogGroups: fullGroups, productsById: new Map([[P1, builtPizza], [P2, hawaiian]]), sizeName: "Mediana", variantIdA: V_M });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.deepEqual(built.pizza.halves[0].ingredientOptionIds, [O2, C1, D1]);
  assert.deepEqual(built.pizza.halves[1].ingredientOptionIds, []);
});

test("the live pizza estimate frees the two cheapest ingredients per pizza and charges the rest", () => {
  const [tomate, pepperoni, tocino, pollo] = [id(20), id(21), id(22), id(23)];
  const group = { ...baseGroup, maximumQuantity: 0, minimumQuantity: 0,
    options: [option(tomate, "Tomate", 1000), option(pepperoni, "Pepperoni", 1000), option(tocino, "Tocino", 1500), option(pollo, "Pollo", 2000)] } as unknown as MenuModifierGroupV1;
  const pizza = { ...custom, baseGroupIds: [G_BASE], extraOptionIds: [], freeIngredientCount: 2, unitPriceMinor: 10000, variants: [] } as unknown as MenuProductV1;
  const context = { catalogGroups: [group], productsById: new Map([[P1, pizza]]), sizeName: null };
  const whole = (ingredientOptionIds: readonly string[]) => pizzaDraftUnitMinor(
    { a: { ...emptyPizzaHalf(P1), ingredientOptionIds }, b: null, split: false }, context);
  assert.equal(whole([]), 10000);
  assert.equal(whole([tomate]), 10000);
  assert.equal(whole([tomate, pepperoni]), 10000);
  assert.equal(whole([tomate, pepperoni, tocino]), 11500);
  assert.equal(whole([tomate, pepperoni, tocino, pollo]), 13500);
  // Removing a free one frees the next cheapest.
  assert.equal(whole([pepperoni, tocino, pollo]), 12000);
  // The two free picks are per pizza, shared by both halves.
  const half = (ingredientOptionIds: readonly string[]) => ({ ...emptyPizzaHalf(P1), ingredientOptionIds });
  assert.equal(pizzaDraftUnitMinor({ a: half([tomate, pepperoni]), b: half([tocino, pollo]), split: true }, context), 13500);
  assert.equal(pizzaDraftUnitMinor({ a: half([]), b: null, split: true }, context), null);
  assert.equal(whole([id(99)]), null);
});

const choiceGroup = { active: true, displayOrder: 0, groupId: G_BASE, maximumQuantity: 0, minimumQuantity: 0, name: "Ingredientes",
  options: [option(O1, "Jamon", 1000), option(O2, "Pimiento verde", 1500), option(O3, "Jalapeño", 1500)] } as unknown as MenuModifierGroupV1;
const conse = { active: true, baseGroupIds: [G_BASE], defaultIngredientOptionIds: [O1], extraOptionIds: [], name: "Conse", pizzaMode: "specialty",
  productId: P2, unitPriceMinor: 10000, recipeChoices: [{ optionIds: [O2, O3], pick: 1, required: true }] } as unknown as MenuProductV1;
const plain = { ...conse, name: "Sencilla", productId: P1, recipeChoices: undefined, unitPriceMinor: 12000 } as unknown as MenuProductV1;
const conseHalf = (product: MenuProductV1, ingredientOptionIds: readonly string[]) => ({ product, setup: pizzaHalfSetup(product, [choiceGroup]),
  basePriceMinor: product.unitPriceMinor, picks: { ...emptyPizzaHalf(product.productId), ingredientOptionIds } });

test("recipe choices: required blocks, the first pick is included and the rest pays in full", () => {
  const setup = pizzaHalfSetup(conse, [choiceGroup]);
  // Alternatives are never extras; only the kept recipe is sold again as one more portion.
  assert.deepEqual(setup.extraOptions.map(({ option }) => option.optionId), setup.recipeOptions.map((option) => option.optionId));
  assert.equal(pizzaChoiceName(setup.recipeChoices[0]!), "Pimiento verde o Jalapeño");
  assert.match(pizzaHalfIssue(conse, [choiceGroup], emptyPizzaHalf(P2)) ?? "", /elige 1 entre Pimiento verde o Jalapeño/u);
  assert.equal(pizzaHalfIssue(conse, [choiceGroup], { ...emptyPizzaHalf(P2), ingredientOptionIds: [O3, O2] }), null);
  const whole = (ids: readonly string[]) => pizzaHalvesUnitMinor([conseHalf(conse, ids), conseHalf(conse, ids)]);
  assert.equal(whole([O2]), 10000);
  assert.equal(whole([O2, O3]), 11500);
});

test("a required choice only demands as many alternatives as are still active", () => {
  const two = { ...conse, recipeChoices: [{ optionIds: [O1, O2, O3], pick: 2, required: true }], defaultIngredientOptionIds: [] } as unknown as MenuProductV1;
  const soldOut = { ...choiceGroup, options: choiceGroup.options.map((entry) => entry.optionId === O2 ? entry : { ...entry, active: false }) } as MenuModifierGroupV1;
  assert.equal(pizzaHalfSetup(two, [soldOut]).recipeChoices[0]?.pick, 1);
  assert.equal(pizzaHalfIssue(two, [soldOut], { ...emptyPizzaHalf(P2), ingredientOptionIds: [O2] }), null);
});

test("recipe choices include the dearest chosen, whatever the order, and ties go by option id", () => {
  const priced = { ...choiceGroup, options: [option(O2, "Pimiento verde", 1500), option(O3, "Jalapeño", 2000)] } as MenuModifierGroupV1;
  const setup = pizzaHalfSetup(conse, [priced]);
  assert.deepEqual([...pizzaChoicePicks(setup, { ingredientOptionIds: [O2, O3] }).included], [O3]);
  const view = { product: conse, setup, basePriceMinor: 10000, picks: { ...emptyPizzaHalf(P2), ingredientOptionIds: [O2, O3] } };
  assert.equal(pizzaHalvesUnitMinor([view, view]), 11500);
  const tied = pizzaHalfSetup(conse, [choiceGroup]);
  assert.deepEqual([...pizzaChoicePicks(tied, { ingredientOptionIds: [O3, O2] }).included], [O2]);
});

test("recipe choices count as recipe in a split pizza and old extras move to the choice", () => {
  // The dearer half is the base and does not bring the pepper: the other half pays it, like any recipe ingredient.
  assert.equal(pizzaHalvesUnitMinor([conseHalf(conse, [O2]), conseHalf(plain, [])]), 13500);
  assert.equal(pizzaHalvesUnitMinor([conseHalf(conse, [O2]), conseHalf(plain, [O2])]), 13500);
  const moved = normalizePizzaChoices({ a: { ...emptyPizzaHalf(P2), extraOptionIds: [O2], removedIngredientOptionIds: [O3] }, b: null, split: false },
    new Map([[P2, conse]]), [choiceGroup]);
  assert.deepEqual(moved.a, { ...emptyPizzaHalf(P2), ingredientOptionIds: [O2] });
});

test("half B starts as the custom pizza of half A, otherwise the dearest custom one sold in the size", () => {
  const priced = (productId: string, unitPriceMinor: number, sizes: readonly string[]): MenuProductV1 => ({ ...custom, productId,
    variants: sizes.map((name, index) => ({ active: true, name, unitPriceMinor, variantId: id(50 + index) })) }) as unknown as MenuProductV1;
  const cheap = priced(id(30), 1000, ["Mediana"]);
  const dear = priced(id(31), 3000, ["Mediana"]);
  const otherSize = priced(id(32), 9000, ["Grande"]);
  const candidates = [specialty, cheap, dear, otherSize];
  assert.equal(defaultSecondHalfProduct(cheap, candidates, "Mediana"), cheap);
  assert.equal(defaultSecondHalfProduct(specialty, candidates, "Mediana"), dear);
  assert.equal(defaultSecondHalfProduct(specialty, [specialty, otherSize], "Mediana"), undefined);
});

test("splitting preselects half B once, keeps what was chosen and still enforces group minimums", () => {
  const whole = { ...pizzaDraftFromLine(undefined, P1), a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] } };
  const split = splitPizzaDraft(whole, true, custom, inheritSizes);
  assert.deepEqual(split, { a: whole.a, b: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] }, split: true });
  const armable = { ...custom, variants: [{ active: true, name: "Mediana", unitPriceMinor: 10000, variantId: V_M }] } as unknown as MenuProductV1;
  const context = { catalogGroups: groups, productsById: new Map([[P1, armable]]), sizeName: "Mediana", variantIdA: V_M };
  const missing = buildPizzaLine({ ...split, b: emptyPizzaHalf(P1) }, context);
  assert.equal(missing.ok, false);
  assert.match(missing.ok ? "" : missing.message, /al menos 1 de Ingredientes/u);
  assert.equal(pizzaDraftUnitMinor(split, context), 10000);
  const picked = { ...split, b: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O2] } };
  assert.equal(buildPizzaLine(picked, context).ok, true);
  assert.deepEqual(splitPizzaDraft(splitPizzaDraft(picked, false, undefined, inheritSizes), true, specialty, inheritSizes), picked);
  assert.equal(splitPizzaDraft(whole, true, undefined, inheritSizes).b, null);
});

test("pizzaHalfSummary lists what each half carries with what it charges", () => {
  const own = viewHalf("custom", { extraOptionIds: [X1], ingredientOptionIds: [O1, O4] }, { baseGroupIds: [G_BASE, G_VEG], extraOptionIds: [X1], freeIngredientCount: 1 });
  const items = pizzaHalfSummary({ other: null, own, ownIsSecond: false, split: false });
  assert.deepEqual(items.map(({ chargeMinor, kind, name }) => [name, kind, chargeMinor]),
    [["Jamon", "ingredient", 0], ["Champiñón", "ingredient", 500], ["Orilla", "extra", 1500]]);
  // Whole-pizza options are listed once, apart from the halves.
  const sharedOwn = { ...own, sharedOptionIds: new Set([X1]) };
  assert.equal(pizzaHalfSummary({ other: null, own: sharedOwn, ownIsSecond: false, split: false }).some((item) => item.optionId === X1), false);
});

test("pizzaHalfSummary marks a specialty's removed recipe and pizzaSharedSummary prices whole-pizza picks", () => {
  const half = viewHalf("specialty", { extraOptionIds: [X1], removedIngredientOptionIds: [O4] },
    { baseGroupIds: [G_BASE, G_VEG], defaultIngredientOptionIds: [O1, O4], extraOptionIds: [X1] });
  const items = pizzaHalfSummary({ other: null, own: { ...half, sharedOptionIds: new Set([X1]) }, ownIsSecond: false, split: false });
  assert.deepEqual(items.map(({ kind, name, role }) => [name, kind, role]), [["Jamon", "recipe", null], ["Champiñón", "removed", null]]);
  const shared = pizzaSharedSummary(half, null, new Set([G_BASE, G_VEG]));
  assert.deepEqual(shared.map(({ chargeMinor, name }) => [name, chargeMinor]), [["Orilla", 1500]]);
});

test("pizzaOrdinarySummary charges every unit, as the total does", () => {
  const selections = { [G_VEG]: [O4, O4] };
  const items = pizzaOrdinarySummary([veggieGroup], selections);
  assert.deepEqual(items.map(({ chargeMinor, name, quantity }) => [name, quantity, chargeMinor]), [["Champiñón", 2, 1000]]);
  const priced = { ...custom, unitPriceMinor: 10_000, variants: [] } as unknown as MenuProductV1;
  assert.equal(estimateSelectionWithQuotaMap(priced, [veggieGroup], new Map(), selections, 1), 10_000 + 1000);
});

test("an addition paid once shows its amount on one half only", () => {
  const paid = { baseGroupIds: [G_BASE, G_VEG], freeIngredientCount: 0 };
  const a = viewHalf("custom", { ingredientOptionIds: [O4] }, paid);
  const b = viewHalf("custom", { ingredientOptionIds: [O4] }, { ...paid, productId: P2 });
  const first = pizzaHalfSummary({ other: b, own: a, ownIsSecond: false, split: true });
  const second = pizzaHalfSummary({ other: a, own: b, ownIsSecond: true, split: true });
  assert.deepEqual([first[0]?.chargeMinor, first[0]?.chargedElsewhere], [500, false]);
  assert.deepEqual([second[0]?.chargeMinor, second[0]?.chargedElsewhere], [0, true]);
});

test("the summary chips of any pizza add up to what its total charges", () => {
  const sized = [G_BASE, G_VEG];
  const dear = [option(O1, "Jamon", 300), option(O2, "Queso", 200), option(O3, "Piña", 100)];
  const catalog = [{ ...baseGroup, maximumQuantity: 0, minimumQuantity: 0, options: dear }, veggieGroup, extraGroup] as MenuModifierGroupV1[];
  const make = (mode: "custom" | "specialty", productId: string, price: number, picks: Partial<ReturnType<typeof emptyPizzaHalf>>, free: number) => {
    const product = { active: true, baseGroupIds: sized, customizeAtOrder: true, defaultIngredientOptionIds: mode === "specialty" ? [O1, O4] : [],
      extraOptionIds: [X1, O2, O4], freeIngredientCount: free,
      recipeChoices: mode === "specialty" ? [{ optionIds: [O2, O3], pick: 1, required: false }] : [], name: mode, pizzaMode: mode, productId, unitPriceMinor: price } as unknown as MenuProductV1;
    return { basePriceMinor: price, picks: { ...emptyPizzaHalf(productId), ...picks }, product,
      setup: pizzaHalfSetup(product, catalog), sharedOptionIds: new Set([X1]) };
  };
  // Alternatives of a choice only travel as ingredients (`normalizePizzaChoices`), so a specialty never has them as extra.
  const custom0 = [{}, { ingredientOptionIds: [O1, O2] }, { ingredientOptionIds: [O4], extraOptionIds: [O2, X1] },
    { ingredientOptionIds: [O2, O3, O4] }, { extraOptionIds: [O4, X1] }];
  const specialties = [{}, { removedIngredientOptionIds: [O4] }, { removedIngredientOptionIds: [O1, O4], extraOptionIds: [O4, X1] },
    { extraOptionIds: [O4] }, { removedIngredientOptionIds: [O1], extraOptionIds: [O4] },
    { ingredientOptionIds: [O2] }, { ingredientOptionIds: [O2, O3], removedIngredientOptionIds: [O4] }];
  const halves = [
    ...custom0.flatMap((picks) => [0, 1].map((free) => make("custom", P1, 10_000, picks, free))),
    ...specialties.flatMap((picks) => [10_000, 12_000].map((price) => make("specialty", P2, price, picks, 0))),
  ];
  const sum = (items: readonly { readonly chargeMinor: number }[]) => items.reduce((total, item) => total + item.chargeMinor, 0);
  for (const a of halves) {
    for (const b of [null, ...halves]) {
      const split = b !== null;
      const total = pizzaHalvesUnitMinor(b === null ? [a, a] : [a, b]) - Math.max(a.basePriceMinor, b?.basePriceMinor ?? 0);
      const chips = sum(pizzaHalfSummary({ other: b, own: a, ownIsSecond: false, split }))
        + (b === null ? 0 : sum(pizzaHalfSummary({ other: a, own: b, ownIsSecond: true, split })))
        + sum(pizzaSharedSummary(a, b, new Set(sized)));
      assert.equal(chips, total, JSON.stringify([a.product.pizzaMode, a.picks, b?.product.pizzaMode, b?.picks]));
    }
  }
});

const portionGroup = { ...baseGroup, maximumQuantity: 6, minimumQuantity: 0,
  options: [option(O1, "Jamon", 200), { ...option(O2, "Queso", 300), alwaysCharged: true }] } as unknown as MenuModifierGroupV1;
const portionHalf = (mode: "custom" | "specialty", productId: string, picks: Partial<ReturnType<typeof emptyPizzaHalf>>, free = 2, recipe: readonly string[] = []) => {
  const product = { active: true, baseGroupIds: [G_BASE], customizeAtOrder: true, defaultIngredientOptionIds: recipe, extraOptionIds: [],
    freeIngredientCount: free, name: mode, orderChoiceGroupIds: mode === "specialty" ? [G_BASE] : [], pizzaMode: mode, productId,
    unitPriceMinor: 10_000 } as unknown as MenuProductV1;
  return { basePriceMinor: 10_000, picks: { ...emptyPizzaHalf(productId), ...picks }, product, setup: pizzaHalfSetup(product, [portionGroup]) };
};

test("every portion takes a free slot and the group maximum counts portions", () => {
  let half = emptyPizzaHalf(P1);
  for (let tap = 0; tap < 4; tap += 1) half = stepPizzaOption(half, "ingredientOptionIds", O1, 1, [O1, O2], 3);
  assert.deepEqual(half.ingredientOptionIds, [O1, O1, O1]);
  assert.deepEqual(stepPizzaOption(half, "ingredientOptionIds", O1, -1, [O1, O2], 3).ingredientOptionIds, [O1, O1]);
  assert.equal(stepPizzaOption(half, "extraOptionIds", X1, 1, [X1], 0, 0), half);
  const own = portionHalf("custom", P1, half);
  assert.equal(pizzaHalvesUnitMinor([own, own]), 10_200);
  assert.equal(pizzaQuotaView([own, own]).used, 2);
  const items = pizzaHalfSummary({ other: null, own, ownIsSecond: false, split: false });
  assert.deepEqual(items.map(({ chargeMinor, quantity }) => [quantity, chargeMinor]), [[3, 200]]);
});

test("halves charge the most portions either one carries", () => {
  const a = portionHalf("custom", P1, { ingredientOptionIds: [O1] }, 0);
  const b = portionHalf("custom", P2, { ingredientOptionIds: [O1, O1, O1] }, 0);
  assert.equal(pizzaHalvesUnitMinor([a, b]), 10_600);
  const first = pizzaHalfSummary({ other: b, own: a, ownIsSecond: false, split: true });
  const second = pizzaHalfSummary({ other: a, own: b, ownIsSecond: true, split: true });
  assert.deepEqual([first[0]?.chargeMinor, second[0]?.chargeMinor, second[0]?.quantity], [200, 400, 3]);
});

test("an always charged option is never free nor a free replacement", () => {
  const own = portionHalf("custom", P1, { ingredientOptionIds: [O2, O2, O1] });
  assert.equal(pizzaHalvesUnitMinor([own, own]), 10_600);
  assert.equal(pizzaOptionCharge({ own, other: null, ownIsSecond: false, split: false, role: "ingredient", optionId: O2 }).kind, "paid");
  const swapped = portionHalf("specialty", P2, { ingredientOptionIds: [O2], removedIngredientOptionIds: [O1] }, 0, [O1]);
  assert.equal(pizzaHalvesUnitMinor([swapped, swapped]), 10_300);
});

test("adding a recipe ingredient is an additional portion", () => {
  const own = portionHalf("specialty", P2, { ingredientOptionIds: [O1] }, 0, [O1]);
  assert.deepEqual(own.setup.choiceGroups[0]?.options.map((entry) => entry.optionId), [O1, O2]);
  assert.equal(pizzaHalvesUnitMinor([own, own]), 10_200);
  const removed = togglePizzaRemoved(own.picks, O1);
  assert.deepEqual([removed.removedIngredientOptionIds, removed.ingredientOptionIds], [[O1], []]);
});

test("whole-pizza options step on both halves within the option maximum", () => {
  const offer = [{ group: { ...extraGroup, maximumQuantity: 0 } as MenuModifierGroupV1,
    option: { ...option(X1, "Orilla", 1500), maximumQuantity: 2 }, role: "extraOptionIds" as const }];
  let draft = { a: emptyPizzaHalf(P1), b: emptyPizzaHalf(P2), split: true } as Parameters<typeof stepPizzaShared>[0];
  for (let tap = 0; tap < 3; tap += 1) draft = stepPizzaShared(draft, offer, offer, X1, 1);
  assert.deepEqual([draft.a.extraOptionIds, draft.b?.extraOptionIds], [[X1, X1], [X1, X1]]);
  assert.deepEqual(stepPizzaShared(draft, offer, offer, X1, -1).b?.extraOptionIds, [X1]);
  assert.deepEqual(togglePizzaShared(draft, offer, offer, X1).a.extraOptionIds, []);
});

test("portions are numbered after the recipe, as the domain numbers them", () => {
  const withRecipe = portionHalf("specialty", P2, { ingredientOptionIds: [O1] }, 0, [O1]);
  const plain = portionHalf("custom", P1, { ingredientOptionIds: [O1] }, 0);
  const dearRecipe = { ...plain, basePriceMinor: 9_000 };
  // Base is the specialty: its recipe brings the first portion to the other half; its own extra portion is paid.
  assert.equal(pizzaHalvesUnitMinor([withRecipe, dearRecipe]), 10_200);
  // Base is the custom half: both the second portion of the specialty and the first of the custom one are paid.
  assert.equal(pizzaHalvesUnitMinor([{ ...withRecipe, basePriceMinor: 9_000 }, plain]), 10_400);
});

test("a specialty without open groups sells one more recipe portion as an extra", () => {
  const product = { active: true, baseGroupIds: [G_BASE], customizeAtOrder: true, defaultIngredientOptionIds: [O1], extraOptionIds: [],
    freeIngredientCount: 0, name: "Jamón", pizzaMode: "specialty", productId: P2, unitPriceMinor: 10_000 } as unknown as MenuProductV1;
  const required = [{ ...portionGroup, minimumQuantity: 1 }] as MenuModifierGroupV1[];
  const setup = pizzaHalfSetup(product, required);
  assert.deepEqual(setup.extraOptions.map(({ option }) => option.optionId), [O1]);
  assert.equal(pizzaHalfIssue(product, required, emptyPizzaHalf(P2)), null);
  const own = { basePriceMinor: 10_000, picks: { ...emptyPizzaHalf(P2), extraOptionIds: [O1, O1] }, product, setup };
  assert.equal(pizzaHalvesUnitMinor([own, own]), 10_400);
});

const inheritGroup = { ...baseGroup, maximumQuantity: 3, options: [option(O1, "Jamon", 100), option(O2, "Piña", 200), option(O3, "Tocino", 300)]
  .map((entry) => ({ ...entry, maximumQuantity: 2 })) } as unknown as MenuModifierGroupV1;
const pizza = (productId: string, mode: "custom" | "specialty", recipe: readonly string[] = [], extra: Partial<MenuProductV1> = {}) => ({
  active: true, baseGroupIds: [G_BASE], customizeAtOrder: true, defaultIngredientOptionIds: recipe, extraOptionIds: [], freeIngredientCount: 0,
  name: mode, orderChoiceGroupIds: mode === "custom" ? [] : [G_BASE], pizzaMode: mode, productId, unitPriceMinor: 10_000, ...extra,
} as unknown as MenuProductV1);
const [IC1, IC2, IS1, IS2] = [id(31), id(32), id(33), id(34)];

function inheriting(products: readonly MenuProductV1[], group: MenuModifierGroupV1 = inheritGroup) {
  return { catalogGroups: [group], productsById: new Map(products.map((entry) => [entry.productId, entry] as const)), sizeName: null };
}
const halfA = (productId: string, ...ids: readonly string[]) => ({ ...emptyPizzaHalf(productId), ingredientOptionIds: ids });

/** Adds to A one pick at a time on a split pizza, and checks that inheriting never moves the price. */
function addedToA(context: ReturnType<typeof inheriting>, a: string, b: string, ...ids: readonly string[]) {
  let draft = splitPizzaDraft({ a: emptyPizzaHalf(a), b: null, split: false }, true, context.productsById.get(b), context);
  for (const optionId of ids) {
    const before = draft.b!;
    draft = changePizzaHalfA(draft, { ...draft.a, ingredientOptionIds: [...draft.a.ingredientOptionIds, optionId] }, context);
    assert.equal(pizzaDraftUnitMinor(draft, context), pizzaDraftUnitMinor({ ...draft, b: before }, context));
  }
  return draft;
}

test("what is added to half A is selected on half B, and taken off while B has not changed it", () => {
  const context = inheriting([pizza(IC1, "custom"), pizza(IC2, "custom")]);
  const added = addedToA(context, IC1, IC2, O1, O1, O2);
  assert.deepEqual(added.b?.ingredientOptionIds, [O1, O1, O2]);
  const less = changePizzaHalfA(added, halfA(IC1, O1, O2), context);
  assert.deepEqual(less.b?.ingredientOptionIds, [O1, O2]);
  // The operator changes B: A no longer takes that ingredient off it, and B never changes A.
  const touched = { ...added, b: halfA(IC2, O1, O2) };
  const kept = changePizzaHalfA(touched, halfA(IC1, O1, O2), context);
  assert.deepEqual([kept.a.ingredientOptionIds, kept.b?.ingredientOptionIds], [[O1, O2], [O1, O2]]);
  assert.deepEqual(changePizzaHalfA(touched, halfA(IC1, O2), context).b?.ingredientOptionIds, [O1, O2]);
});

test("half B is born, and born again on a new flavor, with what half A added", () => {
  const context = inheriting([pizza(IC1, "custom"), pizza(IC2, "custom")]);
  const whole = { a: halfA(IC1, O1, O2), b: null, split: false };
  const split = splitPizzaDraft(whole, true, context.productsById.get(IC2), context);
  assert.deepEqual(split.b, halfA(IC2, O1, O2));
  assert.equal(pizzaDraftUnitMinor(split, context), pizzaDraftUnitMinor({ ...split, b: halfA(IC2) }, context));
  assert.deepEqual(pickSecondHalf({ ...split, b: halfA(IC2, O3) }, IC1, context).b, halfA(IC1, O1, O2));
});

test("a whole pizza leaves the half B it kept as it was", () => {
  const context = inheriting([pizza(IC1, "custom"), pizza(IC2, "custom")]);
  const whole = splitPizzaDraft({ a: halfA(IC1, O1), b: halfA(IC2, O1, O2), split: true }, false, undefined, context);
  const changed = changePizzaHalfA(changePizzaHalfA(whole, halfA(IC1), context), halfA(IC1, O3), context);
  assert.deepEqual(changed.b, halfA(IC2, O1, O2));
  assert.deepEqual(splitPizzaDraft(changed, true, context.productsById.get(IC2), context).b, halfA(IC2, O1, O2));
});

test("half B does not inherit past its maximums, what it does not offer or recipe removals", () => {
  const single = { ...inheritGroup, maximumQuantity: 1 } as MenuModifierGroupV1;
  const one = inheriting([pizza(IC1, "custom"), pizza(IC2, "custom")], single);
  const first = addedToA(one, IC1, IC2, O1);
  assert.deepEqual(changePizzaHalfA(first, halfA(IC1, O2), one).b, halfA(IC2, O2));
  assert.deepEqual(changePizzaHalfA({ ...first, b: halfA(IC2, O3) }, halfA(IC1, O2), one).b, halfA(IC2, O3));
  const closed = inheriting([pizza(IC1, "custom"), pizza(IS1, "specialty", [O1], { orderChoiceGroupIds: [] })]);
  assert.deepEqual(addedToA(closed, IC1, IS1, O2).b, emptyPizzaHalf(IS1));
  const removal = inheriting([pizza(IS1, "specialty", [O1]), pizza(IS2, "specialty", [O1])]);
  const split = splitPizzaDraft({ a: emptyPizzaHalf(IS1), b: null, split: false }, true, removal.productsById.get(IS2), removal);
  assert.deepEqual(changePizzaHalfA(split, togglePizzaRemoved(split.a, O1), removal).b, emptyPizzaHalf(IS2));
});

test("inheriting never changes the price: specialty on B, free quota, always charged and replacements", () => {
  // B's recipe already brings it: no extra portion there; the next one is added.
  const brought = inheriting([pizza(IC1, "custom"), pizza(IS1, "specialty", [O1])]);
  assert.deepEqual(addedToA(brought, IC1, IS1, O1).b, emptyPizzaHalf(IS1));
  assert.deepEqual(addedToA(brought, IC1, IS1, O1, O1, O2).b?.ingredientOptionIds, [O1, O2]);
  // A specialty without open groups takes it as the extra it offers.
  const asExtra = inheriting([pizza(IC1, "custom"), pizza(IS1, "specialty", [O1], { extraOptionIds: [O2], orderChoiceGroupIds: [] })]);
  assert.deepEqual(addedToA(asExtra, IC1, IS1, O2).b?.extraOptionIds, [O2]);
  const quota = inheriting([pizza(IC1, "custom", [], { freeIngredientCount: 2 }), pizza(IC2, "custom", [], { freeIngredientCount: 2, unitPriceMinor: 12_000 })]);
  assert.deepEqual(addedToA(quota, IC1, IC2, O1, O2, O3).b?.ingredientOptionIds, [O1, O2, O3]);
  const charged = { ...inheritGroup, options: inheritGroup.options.map((entry) => entry.optionId === O2 ? { ...entry, alwaysCharged: true } : entry) } as MenuModifierGroupV1;
  const always = inheriting([pizza(IC1, "custom", [], { freeIngredientCount: 1 }), pizza(IC2, "custom", [], { freeIngredientCount: 1 })], charged);
  assert.deepEqual(addedToA(always, IC1, IC2, O2, O1).b?.ingredientOptionIds, [O2, O1]);
  // With a replacement pending on B, an ingredient that would move the total stays off.
  const swap = inheriting([pizza(IC1, "custom"), pizza(IS1, "specialty", [O1])]);
  let draft = splitPizzaDraft({ a: emptyPizzaHalf(IC1), b: null, split: false }, true, swap.productsById.get(IS1), swap);
  draft = { ...draft, b: togglePizzaRemoved(draft.b!, O1) };
  const before = draft.b!;
  draft = changePizzaHalfA(draft, halfA(IC1, O2), swap);
  assert.equal(pizzaDraftUnitMinor(draft, swap), pizzaDraftUnitMinor({ ...draft, b: before }, swap));
});

test("a new flavor on half A drops its picks, keeps what B chose and the whole-pizza options it offers", () => {
  const context = inheriting([pizza(IC1, "custom"), pizza(IC2, "custom")]);
  const added = addedToA(context, IC1, IC1, O1, O2);
  // Inherited picks leave B with A's; a B the operator changed stays.
  assert.deepEqual(switchPizzaHalfA(added, IC2, context), { a: emptyPizzaHalf(IC2), b: emptyPizzaHalf(IC1), split: true });
  const chosen = { ...added, b: halfA(IC1, O3) };
  assert.deepEqual(switchPizzaHalfA(chosen, IC2, context).b, halfA(IC1, O3));
  assert.equal(switchPizzaHalfA(chosen, IC1, context), chosen);
  const whole = splitPizzaDraft(switchPizzaHalfA(chosen, IC2, context), false, undefined, context);
  const built = buildPizzaLine({ ...whole, a: halfA(IC2, O1) }, { ...context, variantIdA: null });
  assert.ok(built.ok);
  assert.deepEqual(built.pizza.halves.map((half) => half.productId), [IC2, IC2]);

  const shared = { a: { ...emptyPizzaHalf(P1), extraOptionIds: [X1], ingredientOptionIds: [O1] }, b: null, split: true };
  assert.deepEqual(switchPizzaHalfA(shared, P2, inheritSizes).a, { ...emptyPizzaHalf(P2), extraOptionIds: [X1] });
  const without = { ...inheritSizes, productsById: new Map([[P1, custom], [P2, { ...specialty, extraOptionIds: [] } as MenuProductV1]]) };
  assert.deepEqual(switchPizzaHalfA(shared, P2, without).a, emptyPizzaHalf(P2));
});

test("pizzaHalfIssue can ignore the minimum of some groups without hiding other problems", () => {
  const crust = { ...extraGroup, minimumQuantity: 1 } as MenuModifierGroupV1;
  const withCrust = [baseGroup, veggieGroup, crust];
  const half = { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] };
  assert.match(pizzaHalfIssue(custom, withCrust, half) ?? "", /al menos 1/u);
  assert.equal(pizzaHalfIssue(custom, withCrust, half, new Set([G_EXTRA])), null);
  assert.match(pizzaHalfIssue(custom, withCrust, emptyPizzaHalf(P1), new Set([G_EXTRA])) ?? "", /al menos 1 de Ingredientes/u);
});

test("pizzaStepOneIssue lets a missing crust pass and keeps every other block", () => {
  const withCrust = [baseGroup, veggieGroup, { ...extraGroup, minimumQuantity: 1 } as MenuModifierGroupV1];
  const context = { catalogGroups: withCrust, productsById, sizeName: "Mediana", variantIdA: V_M };
  const ignored = new Set([G_EXTRA]);
  const whole = { a: { ...emptyPizzaHalf(P1), ingredientOptionIds: [O1] }, b: null, split: false };
  assert.equal(buildPizzaLine(whole, context).ok, false);
  assert.equal(pizzaStepOneIssue(whole, context, ignored), null);
  assert.match(pizzaStepOneIssue(whole, context, new Set()) ?? "", /al menos 1/u);
  assert.match(pizzaStepOneIssue({ ...whole, split: true }, context, ignored) ?? "", /otra mitad/u);
  // Half A only lacks the crust; the ingredient problem of half B is still reported.
  assert.match(pizzaStepOneIssue({ ...whole, b: emptyPizzaHalf(P1), split: true }, context, ignored) ?? "", /al menos 1 de Ingredientes/u);
  assert.match(pizzaStepOneIssue({ ...whole, b: emptyPizzaHalf(P2), split: true }, { ...context, sizeName: "Grande", variantIdA: V_L }, ignored) ?? "", /tamaño/u);
});

test("pizzaPriceBreakdown splits the known total in minor units", () => {
  const additionals = [{ chargeMinor: 1500 }, { chargeMinor: 0 }, { chargeMinor: 500 }];
  assert.deepEqual(pizzaPriceBreakdown({ totalMinor: 36_000, quantity: 3, additionals }), { pizzaMinor: 10_000, unitMinor: 12_000 });
  assert.deepEqual(pizzaPriceBreakdown({ totalMinor: 2000, quantity: 1, additionals }), { pizzaMinor: 0, unitMinor: 2000 });
  assert.equal(pizzaPriceBreakdown({ totalMinor: null, quantity: 1, additionals }), null);
  assert.equal(pizzaPriceBreakdown({ totalMinor: 10_001, quantity: 2, additionals: [] }), null);
  assert.equal(pizzaPriceBreakdown({ totalMinor: 1000, quantity: 1, additionals }), null);
  assert.equal(pizzaPriceBreakdown({ totalMinor: -100, quantity: 1, additionals: [] }), null);
  assert.equal(pizzaPriceBreakdown({ totalMinor: 100, quantity: 0, additionals: [] }), null);
});

test("pizzaBreakdownBasis splits a tax-excluded quote over its subtotal and keeps the line tax apart", () => {
  const quote = { subtotalMinor: 23_000, taxMinor: 3680 };
  const basis = pizzaBreakdownBasis({ totalMinor: 26_680, taxExcluded: true, quote });
  assert.deepEqual(basis, { basisMinor: 23_000, lineTaxMinor: 3680 });
  // Two pizzas with a 1500 additional: the pizza does not absorb the tax of the additional.
  assert.deepEqual(pizzaPriceBreakdown({ totalMinor: basis.basisMinor, quantity: 2, additionals: [{ chargeMinor: 1500 }] }),
    { pizzaMinor: 10_000, unitMinor: 11_500 });
  assert.deepEqual(pizzaBreakdownBasis({ totalMinor: 23_000, taxExcluded: true, quote: null }), { basisMinor: 23_000, lineTaxMinor: null });
  assert.deepEqual(pizzaBreakdownBasis({ totalMinor: 26_680, taxExcluded: false, quote }), { basisMinor: 26_680, lineTaxMinor: null });
});
