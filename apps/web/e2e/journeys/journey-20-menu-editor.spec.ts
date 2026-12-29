import { assertAppPage, beforeJourney, expect, requirePizzaCatalog, test } from "../fixtures/journey-test.ts";

/**
 * D7 «Día operable»: el editor de menú muestra la foto publicada y agrega un producto nuevo que,
 * al publicar, existe en el catálogo del servidor. No edita precios ni fotos del resto del catálogo.
 */
test("journey 20: editor de menú publica un producto nuevo con su foto @desktop-only", async ({ page, api, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requirePizzaCatalog(api);

  await page.goto("/app/menu?tab=productos");
  await assertAppPage(page, "/app/menu");

  // La foto que ya publica el catálogo se ve en la tarjeta del producto.
  const existing = page.locator("article[data-product-id]").filter({ has: page.getByLabel("Producto", { exact: true }).and(page.locator('input[value="Pizza Personalizada"]')) }).first();
  await expect(existing.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible({ timeout: 20_000 });

  // Agregar producto: el editor lo agrega al final del borrador con categoría, unidad y precio.
  await page.getByRole("button", { name: /Agregar producto/ }).click();
  const card = page.locator("article[data-product-id]").last();
  const name = `Producto E2E ${runId}`;
  await card.getByLabel("Producto", { exact: true }).fill(name);
  await card.getByLabel("Precio", { exact: true }).fill("99.00");
  await expect(card.getByLabel("Producto", { exact: true })).toHaveValue(name);

  await page.getByRole("button", { name: "Guardar cambios", exact: true }).click();
  await expect(page.getByText("Cambios guardados en el servidor.", { exact: false })).toBeVisible({ timeout: 40_000 });
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  // After the reload Next can briefly keep a second, hidden copy while it streams HTML: require one visible message.
  await expect(page.getByText("Menú publicado correctamente.", { exact: false }).filter({ visible: true })).toHaveCount(1, { timeout: 40_000 });

  // El servidor devuelve la versión publicada con el producto y su precio en unidades menores.
  const catalog = (await api.menuCatalog()).catalog;
  const created = catalog?.products.find((product) => product.name === name);
  expect(created, "El catálogo publicado debe incluir el producto nuevo").toBeDefined();
  expect(created?.unitPriceMinor).toBe(9_900);
  expect(created?.active).toBe(true);
});
