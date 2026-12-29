import {
  addHalfAndHalfPizza, beforeJourney, expect, goToCaptureStep, newTrayIds, openCapture, registerDraftSweep,
  requirePizzaCatalog, test, waitForNewDraft,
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
  const draft = await waitForNewDraft(api, before, () => true);

  // La foto del producto es la del catálogo sembrado (`imagePath` real, servido por el stub local).
  const section = page.getByTestId("capture-menu-section");
  await expect(section.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible({ timeout: 20_000 });

  // Mitad y mitad: la línea lleva su desglose de fracciones y el servidor la vuelve a cotizar.
  await addHalfAndHalfPizza(page, { note: `Foto ${runId}` });
  await expect(section.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible();

  // El plan de selección debe estar persistido antes de confirmar; si no, la confirmación choca
  // con la versión que sigue escribiendo la pantalla de pedido.
  await expect.poll(async () => {
    const workspace = await api.readWorkspaceV4(draft.captureDraftId);
    return workspace.selectionPlan?.lineCount ?? 0;
  }, { message: "El servidor debe tener la línea del pedido antes de confirmar", timeout: 20_000 }).toBeGreaterThan(0);

  // En móvil la sección «Confirmar» vive en el último paso; en escritorio se ve completa.
  await goToCaptureStep(page, "delivery");

  // Confirmación desde la UI: Confirmar inicia colapsado; se expande para convertir.
  await page.getByTestId("capture-confirmation").locator("summary").click();
  const convert = page.getByRole("button", { name: "Convertir captura en orden", exact: true });
  await expect(convert).toBeEnabled({ timeout: 20_000 });
  await convert.click();
  const heading = page.getByRole("heading", { name: "Captura convertida en orden" });
  await expect.poll(async () => (await heading.isVisible()) || (await nonEmptyAlerts(page)).length > 0, {
    message: "La captura debe convertirse en orden o mostrar el rechazo del servidor",
    timeout: 30_000,
  }).toBe(true);
  if (!(await heading.isVisible())) {
    const state = await api.readWorkspaceV4(draft.captureDraftId).catch(() => undefined);
    throw new Error(`Confirmación rechazada: ${(await nonEmptyAlerts(page)).join(" / ")} :: servidor=${JSON.stringify(state?.detail)}`);
  }

  const orderLink = page.getByRole("link", { name: "Ver orden", exact: true });
  await expect(orderLink).toBeVisible();
  const href = await orderLink.getAttribute("href");
  const orderId = href === null ? undefined : new URL(href, "http://localhost").searchParams.get("orderId");
  expect(orderId, "La orden confirmada debe exponer su id").not.toBeNull();
  if (orderId === null || orderId === undefined) throw new Error("Sin orderId en Ver orden");
  cleanup.add("cancelar la orden del journey 19 si quedó sin cobrar", () => api.cancelIfUnpaid(orderId));

  const order = await api.readOrder(orderId);
  // La captura crea la orden en borrador; enviarla a cocina (J6) la abre.
  expect(order.status).toBe("draft");
  expect(order.items ?? []).toHaveLength(1);
});

/** Mensajes de alerta visibles de la captura; vacío cuando no hubo rechazo. */
async function nonEmptyAlerts(page: import("@playwright/test").Page): Promise<readonly string[]> {
  const texts = await page.getByRole("alert").allInnerTexts().catch(() => []);
  return texts.map((text) => text.trim()).filter((text) => text.length > 0);
}
