import {
  addHalfAndHalfPizza, beforeJourney, expect, goToCaptureStep, newTrayIds, openCapture, registerDraftSweep,
  requirePizzaCatalog, test, waitForNewDraft,
} from "../fixtures/journey-test.ts";

/**
 * D1 Â«DÃ­a operableÂ»: el menÃº de captura renderiza la foto publicada del catÃ¡logo y el operador
 * convierte la captura en orden desde la UI (las demÃ¡s piezas â€”cliente, direcciÃ³n, entrega, cobroâ€”
 * ya las cubren J2â€“J5 y el flujo HTTP de entrega).
 */
test("journey 19: captura con foto de menÃº y confirmaciÃ³n desde la UI", async ({ page, api, cleanup, runId }, testInfo) => {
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

  // La foto del producto es la del catÃ¡logo sembrado (`imagePath` real, servido por el stub local).
  const section = page.getByTestId("capture-menu-section");
  await expect(section.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible({ timeout: 20_000 });

  // Mitad y mitad: la línea lleva su desglose de fracciones y el servidor la vuelve a cotizar.
  await addHalfAndHalfPizza(page, { note: `Foto ${runId}` });
  await expect(section.locator('img[src*="/storage/v1/object/public/catalog-images/"]').first()).toBeVisible();

  // El plan de selecciÃ³n debe estar persistido antes de confirmar; si no, la confirmaciÃ³n choca
  // con la versiÃ³n que sigue escribiendo la pantalla de pedido.
  await expect.poll(async () => {
    const workspace = await api.readWorkspaceV4(draft.captureDraftId);
    return workspace.selectionPlan?.lineCount ?? 0;
  }, { message: "El servidor debe tener la lÃ­nea del pedido antes de confirmar", timeout: 20_000 }).toBeGreaterThan(0);

  // En mÃ³vil la secciÃ³n Â«ConfirmarÂ» vive en el Ãºltimo paso; en escritorio se ve completa.
  await goToCaptureStep(page, "delivery");

  // ConfirmaciÃ³n desde la UI: el servidor vuelve a cotizar y crea la orden.
  const convert = page.getByRole("button", { name: "Convertir captura en orden", exact: true });
  await expect(convert).toBeEnabled({ timeout: 20_000 });
  const sent: string[] = [];
  const record = (request: import("@playwright/test").Request): void => {
    if (!request.url().includes("/app/capture") || request.method() !== "POST") return;
    const body = request.postData();
    if (body !== null && body.includes("expectedVersion")) sent.push(body.slice(0, 1500));
  };
  page.on("request", record);
  await convert.click();
  const heading = page.getByRole("heading", { name: "Captura convertida en orden" });
  await expect.poll(async () => (await heading.isVisible()) || (await nonEmptyAlerts(page)).length > 0, {
    message: "La captura debe convertirse en orden o mostrar el rechazo del servidor",
    timeout: 30_000,
  }).toBe(true);
  if (!(await heading.isVisible())) {
    page.off("request", record);
    const state = await api.readWorkspaceV4(draft.captureDraftId).catch(() => undefined);
    throw new Error(`Confirmación rechazada: ${(await nonEmptyAlerts(page)).join(" / ")} :: ${sent.slice(-1).join(" | ")} :: servidor=${JSON.stringify(state)}`);
  }
  page.off("request", record);

  const orderLink = page.getByRole("link", { name: "Ver orden", exact: true });
  await expect(orderLink).toBeVisible();
  const href = await orderLink.getAttribute("href");
  const orderId = href === null ? undefined : new URL(href, "http://localhost").searchParams.get("orderId");
  expect(orderId, "La orden confirmada debe exponer su id").not.toBeNull();
  if (orderId === null || orderId === undefined) throw new Error("Sin orderId en Ver orden");
  cleanup.add("cancelar la orden del journey 19 si quedÃ³ sin cobrar", () => api.cancelIfUnpaid(orderId));

  const order = await api.readOrder(orderId);
  expect(order.status).toBe("open");
  expect(order.items ?? []).toHaveLength(1);
});

/** Mensajes de alerta visibles de la captura; vacÃ­o cuando no hubo rechazo. */
async function nonEmptyAlerts(page: import("@playwright/test").Page): Promise<readonly string[]> {
  const texts = await page.getByRole("alert").allInnerTexts().catch(() => []);
  return texts.map((text) => text.trim()).filter((text) => text.length > 0);
}

