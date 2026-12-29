import {
  beforeJourney, expect, goToCaptureStep, newTrayIds, openCapture, registerDraftSweep, requireCatalog,
  startDeliveryCapture, test, waitForNewDraft,
} from "../fixtures/journey-test.ts";
import { digitsFrom } from "../fixtures/journey-env.ts";

test("journey 3: cliente, teléfono, dirección y verificación de cobertura", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requireCatalog(api);

  // Unique postal code per run, so the branch has no configured zone for it and the coverage
  // answer is deterministic (the run never depends on zones created by other people).
  const postalCode = `9${digitsFrom(runId, 4)}`;
  const customer = await api.seedCustomer(runId, postalCode);
  const matches = (item: { readonly customer?: { readonly displayName: string } | null }): boolean =>
    item.customer?.displayName === customer.name;
  const before = await newTrayIds(api);
  registerDraftSweep(cleanup, api, before, matches, "journey 3");

  await openCapture(page);
  await startDeliveryCapture(page, customer.name);
  await waitForNewDraft(api, before, matches);
  await goToCaptureStep(page, "customer");

  await expect(page.getByRole("heading", { level: 1 })).toContainText(customer.name);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(customer.phone);
  const card = page.getByTestId("capture-customer-card");
  await expect(card).toContainText("Casa");
  await expect(card).toContainText("Validada para esta sucursal");

  await card.getByRole("button", { name: "Usar esta dirección" }).click();
  const coverage = card.getByRole("alert");
  await expect(coverage).toContainText("no está en ninguna zona de la sucursal", { timeout: 20_000 });
  await expect(coverage).toContainText("cuota manual");
  await goToCaptureStep(page, "delivery");
  // «Confirmar» stays collapsed until the capture is ready, so the operator opens it to see why not.
  await page.getByTestId("capture-confirmation").locator("summary").click();
  await expect(page.getByText(/Falta guardar una dirección validada/u)).toBeVisible();
});
