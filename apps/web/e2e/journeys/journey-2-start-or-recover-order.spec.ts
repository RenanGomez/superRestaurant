import {
  beforeJourney, expect, goToCaptureStep, newTrayIds, openCapture, recoverDraftRow, registerDraftSweep,
  requireCatalog, startDeliveryCapture, test, waitForNewDraft,
} from "../fixtures/journey-test.ts";
import { digitsFrom } from "../fixtures/journey-env.ts";

test("journey 2: iniciar y recuperar una orden de teléfono a domicilio", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requireCatalog(api);

  const postalCode = `8${digitsFrom(runId, 4)}`;
  const customer = await api.seedCustomer(runId, postalCode);
  const matches = (item: { readonly customer?: { readonly displayName: string } | null }): boolean =>
    item.customer?.displayName === customer.name;
  const before = await newTrayIds(api);
  // Registered before the UI creates anything: the sweep only closes this run's customer drafts.
  registerDraftSweep(cleanup, api, before, matches, "journey 2");

  await openCapture(page);
  await startDeliveryCapture(page, customer.name);
  await waitForNewDraft(api, before, matches);
  await goToCaptureStep(page, "customer");

  await expect(page.getByRole("heading", { level: 1 })).toContainText(customer.name);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(customer.phone);
  await expect(page.getByTestId("capture-customer-card")).toContainText("Direcciones");
  await expect(page.getByLabel("Cumplimiento", { exact: true })).toHaveCount(0);

  // Recover the same draft after a full page reload: it must come back from the server tray,
  // not from local component state.
  await openCapture(page);
  await recoverDraftRow(page, new RegExp(customer.name));
  await goToCaptureStep(page, "customer");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(customer.name);
  await expect(page.getByText("Borrador abierto.", { exact: true })).toBeVisible();
});
