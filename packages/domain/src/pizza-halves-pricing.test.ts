import assert from "node:assert/strict";
import test from "node:test";

import {
  DomainError,
  PIZZA_HALVES_RULE_V1,
  PIZZA_HALVES_RULE_V2,
  PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION,
  readPizzaHalvesPriceSnapshot,
  resolveFractionPricing,
  resolvePizzaHalvesPricing,
} from "./index.js";
import type {
  PizzaHalfInputV2,
  PizzaHalfKind,
  PizzaHalfOptionPrice,
  PizzaHalvesPriceSnapshotV2,
  PizzaHalvesPricingIssue,
} from "./index.js";

const CURRENCY = "MXN";
const GROUP = "group-ingredients";
const UUID_LOW = "00000000-0000-4000-8000-000000000001";
const UUID_HIGH = "ffffffff-0000-4000-8000-000000000002";

const A = opt("A", 100);
const B = opt("B", 200);
const C = opt("C", 300);
const D = opt("D", 401);

function opt(optionId: string, priceMinor: number, groupId = GROUP): PizzaHalfOptionPrice {
  return { groupId, name: `Opcion ${optionId}`, optionId, priceMinor };
}

function half(fraction: "half-a" | "half-b", kind: PizzaHalfKind, overrides: Partial<PizzaHalfInputV2> = {}): PizzaHalfInputV2 {
  return {
    basePriceMinor: 1000,
    extras: [],
    fraction,
    freeIngredientCount: 0,
    ingredientGroupIds: [GROUP],
    ingredients: [],
    kind,
    productId: fraction === "half-a" ? UUID_LOW : UUID_HIGH,
    productName: `Pizza ${fraction}`,
    removedIngredientOptionIds: [],
    sizeId: "size-large",
    sizeName: "Grande",
    stationId: fraction === "half-a" ? "station-oven" : "station-cold",
    ...overrides,
  };
}

function snapshotOf(halves: readonly PizzaHalfInputV2[]): PizzaHalvesPriceSnapshotV2 {
  const result = price(halves);
  assert.equal(Array.isArray(result), false);
  return result as PizzaHalvesPriceSnapshotV2;
}

test("snapshot carries schemaVersion plus station and size per half, and reads back after a JSON round trip", () => {
  const snapshot = snapshotOf([
    half("half-a", "custom", { freeIngredientCount: 1, ingredients: [A, B] }),
    half("half-b", "specialty", { sizeId: "size-med", sizeName: "Mediana" }),
  ]);
  assert.equal(snapshot.schemaVersion, PIZZA_HALVES_SNAPSHOT_SCHEMA_VERSION);
  assert.deepEqual(snapshot.halves.map((entry) => [entry.stationId, entry.sizeId, entry.sizeName]), [
    ["station-oven", "size-large", "Grande"],
    ["station-cold", "size-med", "Mediana"],
  ]);
  const read = readPizzaHalvesPriceSnapshot(JSON.parse(JSON.stringify(snapshot)));
  assert.deepEqual(JSON.parse(JSON.stringify(read)), JSON.parse(JSON.stringify(snapshot)));
  assert.equal(read.total.amountMinor, snapshot.total.amountMinor);
});

test("snapshot reader fails closed on unknown schemaVersion, ruleVersion, missing station/size or tampered total", () => {
  const good = JSON.parse(JSON.stringify(snapshotOf([half("half-a", "specialty"), half("half-b", "specialty")])));
  type Mutable = { schemaVersion?: number; ruleVersion: string; total: { amountMinor: number }; halves: { stationId?: string; sizeId?: string; sizeName: string }[] };
  const mutate = (change: (copy: Mutable) => void) => {
    const copy = JSON.parse(JSON.stringify(good));
    change(copy);
    return copy;
  };
  const bad = [
    mutate((copy) => { copy.schemaVersion = 2; }),
    mutate((copy) => { delete copy.schemaVersion; }),
    mutate((copy) => { copy.ruleVersion = "pizza-halves-v1"; }),
    mutate((copy) => { delete copy.halves[0]!.stationId; }),
    mutate((copy) => { delete copy.halves[1]!.sizeId; }),
    mutate((copy) => { copy.halves[0]!.sizeName = ""; }),
    mutate((copy) => { copy.total.amountMinor += 1; }),
    null,
    "snapshot",
  ];
  for (const value of bad) {
    assert.throws(() => readPizzaHalvesPriceSnapshot(value), DomainError, JSON.stringify(value)?.slice(0, 60));
  }
});

function price(halves: readonly PizzaHalfInputV2[], ruleVersion: string = PIZZA_HALVES_RULE_V2) {
  return resolvePizzaHalvesPricing({ currency: CURRENCY, halves, ruleVersion });
}

function totalOf(halves: readonly PizzaHalfInputV2[]): number {
  const result = price(halves);
  assert.equal(Array.isArray(result), false, `expected a snapshot, got ${JSON.stringify(result)}`);
  return (result as PizzaHalvesPriceSnapshotV2).total.amountMinor;
}

function codesOf(halves: readonly PizzaHalfInputV2[], ruleVersion: string = PIZZA_HALVES_RULE_V2): readonly string[] {
  const result = price(halves, ruleVersion);
  assert.equal(Array.isArray(result), true, "expected issues");
  return (result as readonly PizzaHalvesPricingIssue[]).map((issue) => issue.code);
}

test("vector 1: specialties 1500/1800 are priced at the larger whole-pizza price", () => {
  const result = price([
    half("half-a", "specialty", { basePriceMinor: 1500 }),
    half("half-b", "specialty", { basePriceMinor: 1800 }),
  ]) as PizzaHalvesPriceSnapshotV2;
  assert.equal(result.total.amountMinor, 1800);
  assert.equal(result.baseFraction, "half-b");
  assert.equal(result.freeIngredientCountFraction, null);
});

test("vector 2: N=0, A:101 left and B:103 right cost their full price on one half (101 + 103)", () => {
  assert.equal(totalOf([
    half("half-a", "custom", { ingredients: [opt("A", 101)] }),
    half("half-b", "custom", { ingredients: [opt("B", 103)] }),
  ]), 1204);
});

test("vector 3: N=4 makes both unique ingredients free", () => {
  assert.equal(totalOf([
    half("half-a", "custom", { freeIngredientCount: 4, ingredients: [A] }),
    half("half-b", "custom", { freeIngredientCount: 4, ingredients: [B] }),
  ]), 1000);
});

test("vector 4: a repeated ingredient counts once before N (A,B free; C on one half costs 300)", () => {
  assert.equal(totalOf([
    half("half-a", "custom", { freeIngredientCount: 2, ingredients: [A, B] }),
    half("half-b", "custom", { freeIngredientCount: 2, ingredients: [A, C] }),
  ]), 1300);
});

test("vector 5: A and B in both halves are free, D in one half costs 401", () => {
  assert.equal(totalOf([
    half("half-a", "custom", { freeIngredientCount: 2, ingredients: [A, B, D] }),
    half("half-b", "custom", { freeIngredientCount: 2, ingredients: [A, B] }),
  ]), 1401);
});

test("vector 6: the N of the more expensive custom half applies; a charged ingredient in both halves is full price", () => {
  const result = price([
    half("half-a", "custom", { basePriceMinor: 1000, freeIngredientCount: 1, ingredients: [A, B, C] }),
    half("half-b", "custom", { basePriceMinor: 1200, freeIngredientCount: 2, ingredients: [A, B, C] }),
  ]) as PizzaHalvesPriceSnapshotV2;
  assert.equal(result.total.amountMinor, 1500);
  assert.equal(result.freeIngredientCount, 2);
  assert.equal(result.freeIngredientCountFraction, "half-b");
  assert.deepEqual(result.freeAssignmentOrder, ["A", "B"]);
});

test("vector 7: equal prices tie-break by the smaller productId (N=1 here)", () => {
  const halves = [
    half("half-a", "custom", { freeIngredientCount: 1, ingredients: [A, B], productId: UUID_LOW }),
    half("half-b", "custom", { freeIngredientCount: 2, ingredients: [A, B], productId: UUID_HIGH }),
  ];
  const result = price(halves) as PizzaHalvesPriceSnapshotV2;
  assert.equal(result.total.amountMinor, 1200);
  assert.equal(result.freeIngredientCount, 1);
  // The outcome does not depend on which side the smaller UUID sits.
  const swapped = price([
    half("half-a", "custom", { freeIngredientCount: 2, ingredients: [A, B], productId: UUID_HIGH }),
    half("half-b", "custom", { freeIngredientCount: 1, ingredients: [A, B], productId: UUID_LOW }),
  ]) as PizzaHalvesPriceSnapshotV2;
  assert.equal(swapped.total.amountMinor, 1200);
  assert.equal(swapped.freeIngredientCountFraction, "half-b");
});

test("vector 8: mixed selection takes the specialty price and applies the custom half's N only to its ingredients", () => {
  assert.equal(totalOf([
    half("half-a", "specialty", { basePriceMinor: 1500 }),
    half("half-b", "custom", { basePriceMinor: 1000, freeIngredientCount: 1, ingredients: [A, opt("B", 201)] }),
  ]), 1701);
});

test("vector 9: an ingredient and an extra in both halves are charged in full once; extras never consume N", () => {
  const result = price([
    half("half-a", "custom", { extras: [opt("E", 75, "group-extras")], ingredients: [opt("A", 101)] }),
    half("half-b", "custom", { extras: [opt("E", 75, "group-extras")], ingredients: [opt("A", 101)] }),
  ]) as PizzaHalvesPriceSnapshotV2;
  assert.equal(result.total.amountMinor, 1176);
  assert.equal(result.charges.length, 2);
  // With N=1 the extra is still charged: it does not take the free slot.
  assert.equal(totalOf([
    half("half-a", "custom", { extras: [opt("E", 75, "group-extras")], freeIngredientCount: 1, ingredients: [opt("A", 101)] }),
    half("half-b", "custom", { extras: [opt("E", 75, "group-extras")], freeIngredientCount: 1, ingredients: [opt("A", 101)] }),
  ]), 1075);
});

test("vector 10: the same optionId with different prices in both halves is a named error", () => {
  assert.deepEqual(codesOf([
    half("half-a", "custom", { freeIngredientCount: 1, ingredients: [opt("A", 100)] }),
    half("half-b", "custom", { freeIngredientCount: 1, ingredients: [opt("A", 101)] }),
  ]), ["pizza_ingredient_price_conflict"]);
  assert.deepEqual(codesOf([
    half("half-a", "custom", { extras: [opt("E", 75)] }),
    half("half-b", "custom", { extras: [opt("E", 76)] }),
  ]), ["pizza_extra_price_conflict"]);
});

/*
 * Vectors 11-58: what each half brings, charges and replaces. Mirrored one by one in
 * supabase/tests/pizza_model_v2_invariants.sql.
 */
const PEP = opt("pep", 1500);
const PINE = opt("pine", 1500);
const HAM = opt("ham", 1500);
const MUSHROOM = opt("mushroom", 1000);
const CHEESE = opt("cheese", 1000);
const SHRIMP = opt("shrimp", 4000);
const X = opt("X", 100);
const CRUST = opt("crust", 4001, "group-crust");
const GREEN = opt("green", 1500);
const JALAPENO = opt("jalapeno", 2000);
const PEPPER_CHOICE = [{ optionIds: ["green", "jalapeno"], pick: 1, required: true }];
const EXTRA_CHEESE: PizzaHalfOptionPrice = { ...opt("extra-cheese", 1000), alwaysCharged: true };
const TWO_FREE = [{ freeQuantity: 2, groupId: GROUP }];
const conse = (overrides: Partial<PizzaHalfInputV2> = {}) =>
  half("half-a", "specialty", { basePriceMinor: 15_000, recipeIngredients: [PEP, MUSHROOM], ...overrides });
const hawaiana = (overrides: Partial<PizzaHalfInputV2> = {}) =>
  half("half-b", "specialty", { basePriceMinor: 14_000, recipeIngredients: [PEP, PINE], ...overrides });
const coveredVectors: readonly {
  readonly name: string;
  readonly halves: readonly [PizzaHalfInputV2, PizzaHalfInputV2];
  readonly total: number;
  readonly charges: readonly (readonly [role: string, optionId: string, halves: number, free: boolean, amount: number])[];
  /** Portions per half of the charges that repeat an option, by `role:optionId`. */
  readonly quantities?: Readonly<Record<string, readonly number[]>>;
  readonly freeOrder: readonly string[];
}[] = [
  { name: "11: $150 specialty with pepperoni + pepperoni, pineapple and ham (2 free) is $150",
    halves: [conse(), half("half-b", "custom", { basePriceMinor: 14_000, freeModifierGroupCounts: TWO_FREE, ingredients: [PEP, PINE, HAM] })],
    charges: [["ingredient", "ham", 1, true, 0], ["ingredient", "pep", 1, true, 0], ["ingredient", "pine", 1, true, 0]], freeOrder: ["ham", "pine"], total: 15_000 },
  { name: "12: with no free slot only the pineapple is charged",
    halves: [conse(), half("half-b", "custom", { ingredients: [PEP, PINE] })],
    charges: [["ingredient", "pep", 1, true, 0], ["ingredient", "pine", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "13: an ingredient removed from the recipe is charged normally on the other half",
    halves: [conse({ removedIngredientOptionIds: ["pep"] }), half("half-b", "custom", { ingredients: [PEP, PINE] })],
    charges: [["ingredient", "pep", 1, false, 1_500], ["ingredient", "pine", 1, false, 1_500]], freeOrder: [], total: 18_000 },
  { name: "14: a whole custom pizza keeps full prices and one free slot",
    halves: [half("half-a", "custom", { freeIngredientCount: 1, ingredients: [A, B] }),
      half("half-b", "custom", { freeIngredientCount: 1, ingredients: [B, A], productId: UUID_LOW })],
    charges: [["ingredient", "A", 2, true, 0], ["ingredient", "B", 2, false, 200]], freeOrder: ["A"], total: 1_200 },
  { name: "15: a whole specialty with an extra of its own recipe keeps the full price",
    halves: [conse({ extras: [PEP] }), conse({ extras: [PEP], fraction: "half-b" })],
    charges: [["extra", "pep", 2, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "16: an ingredient that is an extra of the other half: the extra pays it once in full, and no slot is spent",
    halves: [half("half-a", "custom", { freeIngredientCount: 1, ingredients: [X, B] }), half("half-b", "custom", { extras: [X], freeIngredientCount: 1 })],
    charges: [["ingredient", "X", 1, true, 0], ["ingredient", "B", 1, true, 0], ["extra", "X", 1, false, 100]], freeOrder: ["B"], total: 1_100 },
  { name: "17: an extra the other specialty's recipe already brings is not charged",
    halves: [conse(), half("half-b", "specialty", { extras: [PEP, PINE], recipeIngredients: [CHEESE] })],
    charges: [["extra", "pep", 1, true, 0], ["extra", "pine", 1, false, 1_500], ["recipe", "cheese", 1, false, 1_000]], freeOrder: [], total: 17_500 },
  { name: "18: a crust for the whole pizza keeps its full price between different halves",
    halves: [conse({ extras: [CRUST] }), half("half-b", "custom", { extras: [CRUST], ingredients: [PEP] })],
    charges: [["ingredient", "pep", 1, true, 0], ["extra", "crust", 2, false, 4_001]], freeOrder: [], total: 19_001 },
  { name: "19: a specialty's own extra portion is still paid by that half",
    halves: [conse({ extras: [PEP] }), half("half-b", "custom", { ingredients: [PEP] })],
    charges: [["ingredient", "pep", 1, true, 0], ["extra", "pep", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "20: a custom product's stored recipe covers nothing",
    halves: [half("half-a", "custom", { recipeIngredients: [A] }), half("half-b", "custom", { ingredients: [A] })],
    charges: [["ingredient", "A", 1, false, 100]], freeOrder: [], total: 1_100 },
  { name: "21: an extra covered by the other half's recipe leaves that half paying only its own chosen portion",
    halves: [conse({ ingredients: [PEP] }), half("half-b", "custom", { extras: [PEP] })],
    charges: [["ingredient", "pep", 1, false, 1_500], ["extra", "pep", 1, true, 0]], freeOrder: [], total: 16_500 },
  { name: "22: the other flavor's recipe pays in full what the base does not bring ($150 + pineapple)",
    halves: [conse(), hawaiana()],
    charges: [["recipe", "pine", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "23: between equal prices the base is the one with the smaller total",
    halves: [conse({ recipeIngredients: [PEP] }), hawaiana({ basePriceMinor: 15_000 })],
    charges: [], freeOrder: [], total: 15_000 },
  { name: "24: an ingredient chosen on the base half that the other recipe brings is paid once",
    halves: [conse({ extras: [PINE] }), hawaiana()],
    charges: [["extra", "pine", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "25: a replacement of an included ingredient is free",
    halves: [conse({ extras: [PINE], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["extra", "pine", 1, true, 0]], freeOrder: [], total: 15_000 },
  { name: "26: a whole specialty swaps an ingredient for free and pays its crust once in full",
    halves: [conse({ extras: [PINE, CRUST], removedIngredientOptionIds: ["pep"] }),
      conse({ extras: [PINE, CRUST], fraction: "half-b", removedIngredientOptionIds: ["pep"] })],
    charges: [["extra", "crust", 2, false, 4_001], ["extra", "pine", 2, true, 0]], freeOrder: [], total: 19_001 },
  { name: "27: replacing an ingredient that was charged costs at most the same",
    halves: [conse(), hawaiana({ extras: [SHRIMP], removedIngredientOptionIds: ["pine"] })],
    charges: [["extra", "shrimp", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "28: one removal replaces the most expensive addition; the others are charged",
    halves: [conse({ extras: [PINE, SHRIMP], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["extra", "pine", 1, false, 1_500], ["extra", "shrimp", 1, true, 0]], freeOrder: [], total: 16_500 },
  { name: "29: asking again for the removed ingredient is not a replacement",
    halves: [conse({ extras: [PEP], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["extra", "pep", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "30: a replacement spends no free slot",
    halves: [conse({ freeIngredientCount: 1, ingredients: [PINE, HAM], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["ingredient", "ham", 1, true, 0], ["ingredient", "pine", 1, true, 0]], freeOrder: ["pine"], total: 15_000 },
  { name: "31: a crust never replaces an ingredient",
    halves: [conse({ extras: [CRUST], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom", { extras: [CRUST] })],
    charges: [["extra", "crust", 2, false, 4_001]], freeOrder: [], total: 19_001 },
  { name: "32: a more expensive custom half is the base: the specialty's recipe is charged and spends no free slot",
    halves: [half("half-a", "custom", { basePriceMinor: 16_000, freeIngredientCount: 2, ingredients: [PINE] }), hawaiana()],
    charges: [["ingredient", "pine", 1, true, 0], ["recipe", "pep", 1, false, 1_500]], freeOrder: ["pine"], total: 17_500 },
  { name: "33: replacing an ingredient the base also brings is free on the cheaper half",
    halves: [conse(), hawaiana({ extras: [HAM], removedIngredientOptionIds: ["pep"] })],
    charges: [["extra", "ham", 1, true, 0], ["recipe", "pine", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "34: an ingredient removed from the base but in the other recipe is charged there",
    halves: [conse({ removedIngredientOptionIds: ["pep"] }), hawaiana()],
    charges: [["recipe", "pep", 1, false, 1_500], ["recipe", "pine", 1, false, 1_500]], freeOrder: [], total: 18_000 },
  { name: "35: a swap goes to an option the other half does not pay anyway",
    halves: [conse({ extras: [PINE, CHEESE], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom", { ingredients: [PINE] })],
    charges: [["ingredient", "pine", 1, true, 0], ["extra", "cheese", 1, true, 0], ["extra", "pine", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "36: a whole specialty includes the chosen part of its recipe and still lists it",
    halves: [conse({ ingredients: [GREEN], recipeChoices: PEPPER_CHOICE }), conse({ fraction: "half-b", ingredients: [GREEN], recipeChoices: PEPPER_CHOICE })],
    charges: [["ingredient", "green", 2, true, 0]], freeOrder: [], total: 15_000 },
  { name: "37: choosing both includes the most expensive and charges the other in full",
    halves: [conse({ ingredients: [GREEN, JALAPENO], recipeChoices: PEPPER_CHOICE }),
      conse({ fraction: "half-b", ingredients: [JALAPENO, GREEN], recipeChoices: PEPPER_CHOICE })],
    charges: [["ingredient", "green", 2, false, 1_500], ["ingredient", "jalapeno", 2, true, 0]], freeOrder: [], total: 16_500 },
  { name: "38: the choice of the base covers the other half, and the custom half keeps deciding N",
    halves: [conse({ ingredients: [GREEN], recipeChoices: PEPPER_CHOICE }), half("half-b", "custom", { freeIngredientCount: 1, ingredients: [GREEN, HAM] })],
    charges: [["ingredient", "green", 2, true, 0], ["ingredient", "ham", 1, true, 0]], freeOrder: ["ham"], total: 15_000 },
  { name: "39: on the cheaper half the choice is charged like the rest of its recipe and spends no free slot",
    halves: [half("half-a", "custom", { basePriceMinor: 16_000, freeIngredientCount: 2, ingredients: [PINE] }),
      hawaiana({ ingredients: [JALAPENO], recipeChoices: PEPPER_CHOICE, recipeIngredients: [PEP] })],
    charges: [["ingredient", "pine", 1, true, 0], ["ingredient", "jalapeno", 1, false, 2_000], ["recipe", "pep", 1, false, 1_500]], freeOrder: ["pine"], total: 19_500 },
  { name: "40: a choice the base half also chose is paid once, by the base",
    halves: [half("half-a", "custom", { basePriceMinor: 16_000, ingredients: [GREEN] }),
      hawaiana({ ingredients: [GREEN], recipeChoices: PEPPER_CHOICE, recipeIngredients: [] })],
    charges: [["ingredient", "green", 2, false, 1_500]], freeOrder: [], total: 17_500 },
  { name: "41: beyond pick there is neither a free slot nor a replacement",
    halves: [conse({ freeIngredientCount: 1, ingredients: [GREEN, JALAPENO], recipeChoices: PEPPER_CHOICE, removedIngredientOptionIds: ["pep"] }),
      half("half-b", "custom", { freeIngredientCount: 1 })],
    charges: [["ingredient", "green", 1, false, 1_500], ["ingredient", "jalapeno", 1, true, 0]], freeOrder: [], total: 16_500 },
  { name: "42: an optional choice left empty gives no replacement",
    halves: [conse({ extras: [PINE], recipeChoices: [{ ...PEPPER_CHOICE[0]!, required: false }] }), half("half-b", "custom")],
    charges: [["extra", "pine", 1, false, 1_500]], freeOrder: [], total: 16_500 },
  { name: "43: an option beyond pick on one half keeps the free slot of the other half from paying it",
    halves: [conse({ ingredients: [GREEN, JALAPENO], recipeChoices: PEPPER_CHOICE }), half("half-b", "custom", { freeIngredientCount: 1, ingredients: [GREEN] })],
    charges: [["ingredient", "green", 2, false, 1_500], ["ingredient", "jalapeno", 1, true, 0]], freeOrder: [], total: 16_500 },
  { name: "44: a whole custom pizza with double pepperoni and 2 free slots costs its base",
    halves: [half("half-a", "custom", { freeIngredientCount: 2, ingredients: [PEP, PEP], productId: UUID_LOW }),
      half("half-b", "custom", { freeIngredientCount: 2, ingredients: [PEP, PEP], productId: UUID_LOW })],
    charges: [["ingredient", "pep", 2, true, 0]], freeOrder: ["pep", "pep"], quantities: { "ingredient:pep": [2, 2] }, total: 1_000 },
  { name: "45: the third portion costs its price",
    halves: [half("half-a", "custom", { freeModifierGroupCounts: TWO_FREE, ingredients: [PEP, PEP, PEP], productId: UUID_LOW }),
      half("half-b", "custom", { freeModifierGroupCounts: TWO_FREE, ingredients: [PEP, PEP, PEP], productId: UUID_LOW })],
    charges: [["ingredient", "pep", 2, false, 1_500]], freeOrder: ["pep", "pep"], quantities: { "ingredient:pep": [3, 3] }, total: 2_500 },
  { name: "46: one portion on each half is one; two on the same half are two",
    halves: [half("half-a", "custom", { ingredients: [PEP, PEP, PINE] }), half("half-b", "custom", { ingredients: [PEP, PINE] })],
    charges: [["ingredient", "pep", 2, false, 3_000], ["ingredient", "pine", 2, false, 1_500]], freeOrder: [],
    quantities: { "ingredient:pep": [2, 1] }, total: 5_500 },
  { name: "47: the base recipe covers the first portion of the other half only",
    halves: [conse(), half("half-b", "custom", { ingredients: [PEP, PEP] })],
    charges: [["ingredient", "pep", 1, false, 1_500]], freeOrder: [], quantities: { "ingredient:pep": [2] }, total: 16_500 },
  { name: "48: more of a recipe ingredient is charged, on both halves once",
    halves: [conse({ extras: [PEP] }), hawaiana({ extras: [PEP] })],
    charges: [["extra", "pep", 2, false, 1_500], ["recipe", "pine", 1, false, 1_500]], freeOrder: [], total: 18_000 },
  { name: "49: more of a recipe ingredient on the cheaper half is charged even when the base brings one",
    halves: [conse(), hawaiana({ extras: [PEP] })],
    charges: [["extra", "pep", 1, false, 1_500], ["recipe", "pine", 1, false, 1_500]], freeOrder: [], total: 18_000 },
  { name: "50: an always charged option takes no free slot and leaves them to the others",
    halves: [half("half-a", "custom", { freeIngredientCount: 2, ingredients: [EXTRA_CHEESE, PEP, PEP], productId: UUID_LOW }),
      half("half-b", "custom", { freeIngredientCount: 2, ingredients: [PEP, EXTRA_CHEESE, PEP], productId: UUID_LOW })],
    charges: [["ingredient", "extra-cheese", 2, false, 1_000], ["ingredient", "pep", 2, true, 0]], freeOrder: ["pep", "pep"],
    quantities: { "ingredient:pep": [2, 2] }, total: 2_000 },
  { name: "51: an always charged option never replaces a removed ingredient",
    halves: [conse({ extras: [EXTRA_CHEESE], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["extra", "extra-cheese", 1, false, 1_000]], freeOrder: [], total: 16_000 },
  { name: "52: the replacement goes to the next option",
    halves: [conse({ extras: [{ ...SHRIMP, alwaysCharged: true }, PINE], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["extra", "pine", 1, true, 0], ["extra", "shrimp", 1, false, 4_000]], freeOrder: [], total: 19_000 },
  { name: "53: an always charged option of the recipe stays included, also for the other half",
    halves: [conse({ recipeIngredients: [EXTRA_CHEESE] }), half("half-b", "custom", { ingredients: [EXTRA_CHEESE, EXTRA_CHEESE] })],
    charges: [["ingredient", "extra-cheese", 1, false, 1_000]], freeOrder: [], quantities: { "ingredient:extra-cheese": [2] }, total: 16_000 },
  { name: "54: a specialty with only an always charged pick does not decide N",
    halves: [conse({ ingredients: [EXTRA_CHEESE] }), half("half-b", "custom", { freeIngredientCount: 1, ingredients: [PINE] })],
    charges: [["ingredient", "extra-cheese", 1, false, 1_000], ["ingredient", "pine", 1, true, 0]], freeOrder: ["pine"], total: 16_000 },
  { name: "55: one removal replaces one portion",
    halves: [conse({ extras: [PINE, PINE], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom")],
    charges: [["extra", "pine", 1, false, 1_500]], freeOrder: [], quantities: { "extra:pine": [2] }, total: 16_500 },
  { name: "56: the replacement is the portion the other half does not pay",
    halves: [conse({ extras: [PINE, PINE], removedIngredientOptionIds: ["pep"] }), half("half-b", "custom", { ingredients: [PINE] })],
    charges: [["ingredient", "pine", 1, true, 0], ["extra", "pine", 1, false, 1_500]], freeOrder: [], quantities: { "extra:pine": [2] }, total: 16_500 },
  { name: "57: repeating the answer of a recipe choice charges the portions beyond pick",
    halves: [conse({ ingredients: [GREEN, GREEN], recipeChoices: PEPPER_CHOICE }),
      conse({ fraction: "half-b", ingredients: [GREEN, GREEN], recipeChoices: PEPPER_CHOICE })],
    charges: [["ingredient", "green", 2, false, 1_500]], freeOrder: [], quantities: { "ingredient:green": [2, 2] }, total: 16_500 },
  { name: "58: halves that only differ in portions are not a whole pizza",
    halves: [conse({ extras: [PINE] }), conse({ extras: [PINE, PINE], fraction: "half-b" })],
    charges: [["extra", "pine", 2, false, 3_000]], freeOrder: [], quantities: { "extra:pine": [1, 2] }, total: 18_000 },
];

test("a required recipe choice is demanded on every half that uses the specialty", () => {
  const answered = conse({ ingredients: [GREEN], recipeChoices: PEPPER_CHOICE });
  assert.deepEqual(codesOf([conse({ recipeChoices: PEPPER_CHOICE }), half("half-b", "custom")]), ["recipe_choice_missing"]);
  assert.deepEqual(codesOf([answered, { ...answered, fraction: "half-b", ingredients: [] }]), ["recipe_choice_missing"]);
  assert.deepEqual(codesOf([
    conse({ ingredients: [GREEN], recipeChoices: [{ optionIds: ["green", "jalapeno", "pine"], pick: 2, required: true }] }), half("half-b", "custom"),
  ]), ["recipe_choice_missing"]);
});

test("a required recipe choice asks for min(pick, available options), and for nothing when none is available", () => {
  const recipeChoices = [{ optionIds: ["green", "jalapeno", "pine"], pick: 2, required: true }];
  const whole = (available: readonly string[], ingredients: readonly PizzaHalfOptionPrice[]) => (["half-a", "half-b"] as const)
    .map((fraction) => conse({ availableChoiceOptionIds: available, fraction, ingredients, recipeChoices }));
  assert.equal(totalOf(whole([], [])), 15_000);
  assert.equal(totalOf(whole(["green"], [GREEN])), 15_000);
  assert.deepEqual(codesOf(whole(["green"], [])), ["recipe_choice_missing", "recipe_choice_missing"]);
  assert.deepEqual(codesOf(whole(["green", "pine"], [GREEN])), ["recipe_choice_missing", "recipe_choice_missing"]);
});

test("an empty list of recipe choices prices exactly like none, and malformed ones fail closed", () => {
  for (const { halves } of coveredVectors.slice(0, 25)) {
    assert.deepEqual(price(halves.map((entry) => ({ ...entry, recipeChoices: [] }))), price(halves));
  }
  for (const recipeChoices of [
    [{ optionIds: ["green"], pick: 1, required: true }], [{ ...PEPPER_CHOICE[0]!, pick: 2 }], [{ ...PEPPER_CHOICE[0]!, pick: 0 }],
    [...PEPPER_CHOICE, { optionIds: ["green", "pine"], pick: 1, required: false }],
  ]) assert.throws(() => price([conse({ ingredients: [GREEN], recipeChoices }), half("half-b", "custom")]), DomainError);
  assert.throws(() => price([half("half-a", "custom", { recipeChoices: PEPPER_CHOICE }), half("half-b", "custom")]), DomainError);
});

for (const vector of coveredVectors) {
  test(`vector ${vector.name}`, () => {
    const snapshot = snapshotOf(vector.halves);
    assert.deepEqual(snapshot.charges.map((entry) => [entry.role, entry.optionId, entry.fractions.length, entry.free, entry.amount.amountMinor]), vector.charges);
    assert.deepEqual(Object.fromEntries(snapshot.charges.flatMap((entry) =>
      entry.quantities === undefined ? [] : [[`${entry.role}:${entry.optionId}`, entry.quantities]])), vector.quantities ?? {});
    assert.deepEqual(snapshot.freeAssignmentOrder, vector.freeOrder);
    assert.equal(snapshot.total.amountMinor, vector.total);
    // The side of each pizza never changes the total, and the frozen shape still reads back.
    const [first, second] = vector.halves;
    assert.equal(totalOf([{ ...second, fraction: "half-a" }, { ...first, fraction: "half-b" }]), vector.total);
    const stored = JSON.parse(JSON.stringify(snapshot));
    assert.deepEqual(JSON.parse(JSON.stringify(readPizzaHalvesPriceSnapshot(stored))), stored);
  });
}

test("free ingredients are assigned by price ascending, then groupId, then optionId", () => {
  const result = price([
    half("half-a", "custom", { freeIngredientCount: 2, ingredients: [opt("Z", 100, "g-b"), opt("Y", 100, "g-a"), opt("X", 100, "g-a")] }),
    half("half-b", "custom", { freeIngredientCount: 2 }),
  ]) as PizzaHalvesPriceSnapshotV2;
  assert.deepEqual(result.freeAssignmentOrder, ["X", "Y"]);
  assert.equal(result.total.amountMinor, 1100);
});

test("a specialty's removed ingredients give no discount and are frozen in the snapshot", () => {
  const result = price([
    half("half-a", "specialty", { removedIngredientOptionIds: ["cheese"] }),
    half("half-b", "specialty"),
  ]) as PizzaHalvesPriceSnapshotV2;
  assert.equal(result.total.amountMinor, 1000);
  assert.deepEqual(result.halves[0]?.removedIngredientOptionIds, ["cheese"]);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.charges), true);
});

test("the snapshot reader rejects malformed portions", () => {
  const stored = JSON.parse(JSON.stringify(snapshotOf([half("half-a", "custom", { ingredients: [PEP, PEP] }), half("half-b", "custom")])));
  assert.deepEqual(stored.charges[0].quantities, [2]);
  for (const quantities of [[2, 1], [0], [1.5], ["2"], [], null]) {
    assert.throws(() => readPizzaHalvesPriceSnapshot({ ...stored, charges: [{ ...stored.charges[0], quantities }] }), DomainError);
  }
  assert.throws(() => price([half("half-a", "custom", { ingredients: [{ ...PEP, alwaysCharged: "yes" as unknown as boolean }] }), half("half-b", "custom")]), DomainError);
});

test("rule violations: roles, kinds and halves", () => {
  assert.deepEqual(codesOf([
    half("half-a", "custom", { extras: [opt("A", 100)], ingredients: [opt("A", 100)] }),
    half("half-b", "custom"),
  ]), ["option_role_conflict"]);
  // Across halves it is priced (vector 16) unless the two references disagree on the price.
  assert.deepEqual(codesOf([
    half("half-a", "custom", { ingredients: [opt("A", 100)] }),
    half("half-b", "custom", { extras: [opt("A", 101)] }),
  ]), ["option_role_conflict"]);
  assert.deepEqual(codesOf([
    half("half-a", "custom", { removedIngredientOptionIds: ["x"] }),
    half("half-b", "custom"),
  ]), ["removal_not_allowed"]);
  assert.deepEqual(codesOf([half("half-a", "custom"), half("half-a", "custom")]), ["halves_mismatch"]);
});

test("a specialty may choose ingredients at order time and per-group free quotas replace the global N", () => {
  const quotas = [{ freeQuantity: 1, groupId: "g1" }, { freeQuantity: 1, groupId: "g2" }];
  const result = price([
    half("half-a", "specialty", {
      freeIngredientCount: 9,
      freeModifierGroupCounts: quotas,
      ingredients: [opt("A", 100, "g1"), opt("B", 200, "g1"), opt("C", 300, "g2")],
    }),
    half("half-b", "specialty", {
      freeIngredientCount: 9,
      freeModifierGroupCounts: quotas,
      ingredients: [opt("A", 100, "g1"), opt("B", 200, "g1"), opt("C", 300, "g2")],
    }),
  ]) as PizzaHalvesPriceSnapshotV2;
  // One free per group: A (g1) and C (g2); B is charged in full because it is in both halves.
  assert.deepEqual(result.freeAssignmentOrder, ["A", "C"]);
  assert.equal(result.freeIngredientCount, 2);
  assert.equal(result.total.amountMinor, 1200);
});

test("a lagging client on the legacy version with two custom halves gets an explicit error, not a wrong charge", () => {
  const bothCustom = [half("half-a", "custom", { freeIngredientCount: 2, ingredients: [A] }), half("half-b", "custom", { freeIngredientCount: 2 })];
  assert.deepEqual(codesOf(bothCustom, PIZZA_HALVES_RULE_V1), ["fraction_both_custom"]);
  assert.deepEqual(codesOf([half("half-a", "specialty"), half("half-b", "custom")], PIZZA_HALVES_RULE_V1), ["rule_version_legacy"]);
});

test("unknown rule versions fail closed", () => {
  assert.deepEqual(codesOf([half("half-a", "custom"), half("half-b", "custom")], "pizza-halves-v3"), ["rule_version_unknown"]);
});

test("the legacy resolver still rejects two custom halves with fraction_both_custom", () => {
  const variant = {
    active: true, catalogVersion: "c1", comboSlots: [], currency: CURRENCY, customHalfPriceMinor: 1000, extras: [],
    flavors: [{ active: true, name: "Margherita", optionId: "f1", priceMinor: 1000 }], includedIngredients: [],
    name: "Pizza", productId: "p1", restaurantId: "r1", stationId: "s1", unit: "unit", variantId: "v1",
  };
  const result = resolveFractionPricing(variant, {
    catalogVersion: "c1", comboSubstitutions: [], geometry: "halves", restaurantId: "r1", variantId: "v1",
    slots: [
      { excludedIngredientIds: [], extraOptionIds: [], flavorOptionId: null, fraction: "half-a" },
      { excludedIngredientIds: [], extraOptionIds: [], flavorOptionId: null, fraction: "half-b" },
    ],
  }, { actorId: "a1", actorRole: "staff" });
  assert.equal(Array.isArray(result) && (result as readonly { code: string }[])[0]?.code, "fraction_both_custom");
});

test("malformed money fails at the boundary instead of rounding", () => {
  assert.throws(() => price([half("half-a", "custom", { basePriceMinor: 10.5 }), half("half-b", "custom")]), DomainError);
  assert.throws(() => price([half("half-a", "custom", { ingredients: [opt("A", -1)] }), half("half-b", "custom")]), DomainError);
  assert.throws(() => price([half("half-a", "custom", { freeIngredientCount: -1 }), half("half-b", "custom")]), DomainError);
});
