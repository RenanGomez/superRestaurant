// Seeds the disposable E2E stack (catalog + open shift) for the M-10 journeys.
// Reads tokens from .harness/state/tmp/local-stack/stack.json (0600, local only).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const state = JSON.parse(readFileSync(".harness/state/tmp/local-stack/stack.json", "utf8"));
const base = `${state.apiBaseUrl ?? "http://127.0.0.1:3000"}/api/v1`;
const scope = { restaurantId: state.fixtures.restaurantId, branchId: state.fixtures.branchId };
const deviceId = randomUUID();
const audit = () => ({ deviceId, eventId: randomUUID(), idempotencyKey: randomUUID(), occurredAt: new Date().toISOString() });

async function send(token, method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = text === "" ? null : JSON.parse(text); } catch { parsed = text; }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${method} ${path}: HTTP ${response.status} ${JSON.stringify(parsed)}`);
  }
  return parsed;
}

const categoryId = randomUUID();
const productId = randomUUID();
const variantId = randomUUID();
const ingredientsGroupId = randomUUID();
const crustGroupId = randomUUID();
const salchicha = randomUUID();
const tocino = randomUUID();
const payPizza = randomUUID();
const quesoCrust = randomUUID();
const catalogVersion = randomUUID();

// "Ingredientes" is the flavor group of the halves selector; "Orillas" is the mandatory crust
// group, so seedOrder picks a crust option and never a flavor modifier.
const photoName = `${"0".repeat(32)}.png`;
const categoryImagePath = `${scope.restaurantId}/categories/${categoryId}/${photoName}`;
const productImagePath = `${scope.restaurantId}/products/${productId}/${photoName}`;
const catalog = {
  ...audit(),
  schemaVersion: 1,
  scope,
  expectedVersion: 0,
  catalogVersion,
  currency: "MXN",
  categories: [{ categoryId, name: "Pizzas", active: true, displayOrder: 0, imagePath: categoryImagePath, color: null }],
  products: [{
    productId, categoryId, name: "Pizza Personalizada", sku: "PIZ-E2E", active: true, displayOrder: 0,
    stationId: "kitchen", unit: "piece", unitPriceMinor: 15_000, tax: null, imagePath: productImagePath,
    modifierGroupIds: [crustGroupId, ingredientsGroupId],
    variants: [{
      variantId, name: "Grande", sku: null, active: true, displayOrder: 0, unitPriceMinor: 18_000,
      fraction: { enabled: true, flavorGroupId: ingredientsGroupId, extraGroupId: null, excludableIngredientIds: [], lockedIngredientOptionIds: [] },
    }],
  }],
  modifierGroups: [
    { groupId: crustGroupId, productId, name: "Orillas", active: true, displayOrder: 0, minimumQuantity: 1, maximumQuantity: 1,
      options: [
        { optionId: payPizza, name: "Pay Pizza", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
        { optionId: quesoCrust, name: "Orilla de Queso", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
      ] },
    { groupId: ingredientsGroupId, productId, name: "Ingredientes", active: true, displayOrder: 1, minimumQuantity: 0, maximumQuantity: 2,
      options: [
        { optionId: salchicha, name: "Salchicha", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
        { optionId: tocino, name: "Tocino", unitPriceMinor: 0, active: true, imagePath: null, maximumQuantity: null },
      ] },
  ],
};

const query = new URLSearchParams(scope);
const existing = await send(state.tokens.manager, "GET", `/catalog/menu?${query}`);
catalog.expectedVersion = existing.catalog?.version ?? 0;
const saved = await send(state.tokens.manager, "PUT", "/catalog/menu", catalog);
console.log(`catalog saved: version=${saved.catalog?.version} products=${saved.catalog?.products?.length}`);

const active = await send(state.tokens.cashier, "GET", `/shifts/active?${query}`);
const openShift = (active.shifts ?? []).find((candidate) => candidate.status === "open");
if (openShift !== undefined) {
  console.log(`shift reused: ${openShift.shiftId}`);
} else {
  const shiftId = randomUUID();
  const shift = await send(state.tokens.cashier, "POST", "/shifts/open", {
    ...audit(), schemaVersion: 1, scope, shiftId, name: "Turno E2E M-10",
  });
  console.log(`shift opened: ${shift.shiftId} replayed=${shift.replayed}`);
}
