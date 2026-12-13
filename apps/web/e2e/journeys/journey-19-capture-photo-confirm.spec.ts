import {
  addWholePizza, beforeJourney, expect, newTrayIds, openCapture, registerDraftSweep, requirePizzaCatalog, test,
} from "../fixtures/journey-test.ts";

/**
 * D1 «Día operable»: el menú de captura renderiza la foto publicada del catálogo y el operador
 * convierte la captura en orden desde la UI (las demás piezas —cliente, dirección, entrega, cobro—
 * ya las cubren J2–J5 y el flujo HTTP de entrega).
 */
test("journey 19: captura con foto de menú y confirmación desde la UI", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requirePizzaCatalog(api);

  // Barrido de borradores creados en este run; una captura confirmada ya no es `draft` y no se toca.
  const before = await newTrayIds(api);
  registerDraftSweep(cleanup, api, before, () => true, "journey 19");

  await openCapture(page);
  await page.getByLabel("Cumplimiento", { exact: true }).selectOption("counter");
  await page.getByRole("button", { name: "Nueva captura", exact: true }).click();
  await expect(page.getByText("Borrador abierto.", { exact: true })).toBeVisible({ timeout: 30_000 });

  // La foto del producto es la del catálogo sembrado (`imagePath` real, servido por el stub local).
  const section = page.getByTestId("capture-menu-section");
  await expect(section.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible({ timeout: 20_000 });

  await addWholePizza(page, `Foto ${runId}`);
  await expect(section.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible();

  // Confirmación desde la UI: el servidor vuelve a cotizar y crea la orden.
  await page.getByRole("button", { name: "Convertir captura en orden", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Captura convertida en orden" })).toBeVisible({ timeout: 30_000 });

  const orderLink = page.getByRole("link", { name: "Ver orden", exact: true });
  await expect(orderLink).toBeVisible();
  const href = await orderLink.getAttribute("href");
  const orderId = href === null ? undefined : new URL(href, "http://localhost").searchParams.get("orderId");
  expect(orderId, "La orden confirmada debe exponer su id").not.toBeNull();
  if (orderId === null || orderId === undefined) throw new Error("Sin orderId en Ver orden");
  cleanup.add("cancelar la orden del journey 19 si quedó sin cobrar", () => api.cancelIfUnpaid(orderId));

  const order = await api.readOrder(orderId);
  expect(order.status).toBe("open");
  expect(order.items ?? []).toHaveLength(1);
});
