#!/usr/bin/env node
// Publica un catálogo compatible con la app móvil para la prueba física de M-42:
// un producto simple con grupo obligatorio de modificadores. El catálogo de
// seed-journeys.mjs exige variante/mitades que la app móvil actual no ofrece.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const state = JSON.parse(readFileSync(".harness/state/tmp/local-stack/stack.json", "utf8"));
const base = `${state.apiBaseUrl ?? "http://127.0.0.1:3000"}/api/v1`;
const scope = { restaurantId: state.fixtures.restaurantId, branchId: state.fixtures.branchId };
const deviceId = randomUUID();
const audit = () => ({ deviceId, eventId: randomUUID(), idempotencyKey: randomUUID(), occurredAt: new Date().toISOString() });

async function send(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${state.tokens.manager}` },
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
const crustGroupId = randomUUID();
const ingredientsGroupId = randomUUID();
const payPizza = randomUUID();
const quesoCrust = randomUUID();
const salchicha = randomUUID();
const tocino = randomUUID();
const catalogVersion = randomUUID();
const photoName = `${"0".repeat(32)}.png`;
const categoryImagePath = `${scope.restaurantId}/categories/${categoryId}/${photoName}`;
const productImagePath = `${scope.restaurantId}/products/${productId}/${photoName}`;

const query = new URLSearchParams(scope);
const existing = await send("GET", `/catalog/menu?${query}`);
const catalog = {
  ...audit(),
  schemaVersion: 1,
  scope,
  expectedVersion: existing.catalog?.version ?? 0,
  catalogVersion,
  currency: "MXN",
  categories: [{ categoryId, name: "Pizzas", active: true, displayOrder: 0, imagePath: categoryImagePath, color: null }],
  products: [{
    productId, categoryId, name: "Pizza Personalizada", sku: "PIZ-E2E", active: true, displayOrder: 0,
    stationId: "kitchen", unit: "piece", unitPriceMinor: 15_000, tax: null, imagePath: productImagePath,
    modifierGroupIds: [crustGroupId, ingredientsGroupId],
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
const saved = await send("PUT", "/catalog/menu", catalog);
console.log(`catálogo móvil guardado: version=${saved.catalog?.version} producto=${productId}`);
