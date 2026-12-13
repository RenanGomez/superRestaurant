import type { Page } from "@playwright/test";

import {
  beforeJourney, expect, goToCaptureStep, newTrayIds, openCapture, registerDraftSweep, requireCatalog,
  startDeliveryCapture, test, waitForNewDraft,
} from "../fixtures/journey-test.ts";
import { assertBranchState, expectAuthenticated, expectFinalRoute } from "../helpers.ts";
import { digitsFrom } from "../fixtures/journey-env.ts";

const CUSTOMERS_ROUTE = "/app/customers";
const OPEN_CAPTURES = "Capturas abiertas";
const EMPTY_OPEN_CAPTURES = "Sin capturas abiertas de este cliente en esta sucursal.";
const RETOMAR = "Retomar";

async function openCustomerProfile(page: Page, customerId: string): Promise<void> {
  await page.goto(`${CUSTOMERS_ROUTE}?customerId=${customerId}`);
  expectAuthenticated(page, CUSTOMERS_ROUTE);
  expectFinalRoute(page, CUSTOMERS_ROUTE);
  await assertBranchState(page, CUSTOMERS_ROUTE);
}

// K3 «Capturas abiertas»: la ficha del cliente lista sus borradores en la sucursal y el enlace
// «Retomar» devuelve al operador a la captura exacta, sin reclamar el borrador automáticamente.
test("K3: la ficha del cliente lista sus capturas abiertas y retoma el borrador", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requireCatalog(api);

  const postalCode = `7${digitsFrom(runId, 4)}`;
  const customer = await api.seedCustomer(runId, postalCode);
  const matches = (item: { readonly customer?: { readonly displayName: string } | null }): boolean =>
    item.customer?.displayName === customer.name;
  const before = await newTrayIds(api);
  registerDraftSweep(cleanup, api, before, matches, "K3");

  await openCapture(page);
  await startDeliveryCapture(page, customer.name);
  const draft = await waitForNewDraft(api, before, matches);

  await openCustomerProfile(page, customer.customerId);
  const section = page.getByRole("region", { name: OPEN_CAPTURES, exact: true });
  await expect(section).toBeVisible({ timeout: 20_000 });
  await expect(section).not.toContainText(EMPTY_OPEN_CAPTURES);

  const retomar = section.getByRole("link", { name: RETOMAR, exact: true });
  await expect(retomar).toBeVisible({ timeout: 30_000 });
  await expect(retomar).toHaveAttribute("href", `/app/capture?draftId=${draft.captureDraftId}`);
  await expect(retomar).toHaveClass(/\bmin-h-11\b/u);

  // La fila muestra el folio completo, el canal de origen y el cumplimiento; el API no devuelve
  // totales ni identidad del cliente para esta vista.
  await expect(section.getByText(/^C-[0-9a-f-]{36}$/u)).toBeVisible();
  await expect(section).toContainText("Teléfono");
  await expect(section).toContainText("Domicilio");

  await retomar.click();
  await expect(page).toHaveURL(new RegExp(`/app/capture\\?draftId=${draft.captureDraftId}$`, "u"), { timeout: 20_000 });
  await expect(page.getByText("Borrador cargado; pulsa Retomar para continuar.", { exact: true }))
    .toBeVisible({ timeout: 30_000 });

  const linked = page.getByTestId("linked-capture-draft");
  await expect(linked).toBeVisible();
  await expect(linked).toContainText(customer.name);
  await expect(linked).toContainText(customer.phone);
  await linked.getByRole("button", { name: RETOMAR, exact: true }).click();
  await expect(page.getByText("Borrador abierto.", { exact: true })).toBeVisible({ timeout: 30_000 });
  await goToCaptureStep(page, "customer");
  await expect(page.getByTestId("capture-customer-card")).toContainText(customer.name);
});

test("K3: un cliente sin borradores muestra el estado vacío", async ({ page, api, runId }, testInfo) => {
  beforeJourney(testInfo);

  const postalCode = `6${digitsFrom(runId, 4)}`;
  const customer = await api.seedCustomer(`${runId}-vacio`, postalCode);

  await openCustomerProfile(page, customer.customerId);
  const section = page.getByRole("region", { name: OPEN_CAPTURES, exact: true });
  await expect(section).toBeVisible({ timeout: 20_000 });
  await expect(section.getByText(EMPTY_OPEN_CAPTURES, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(section.getByRole("link", { name: RETOMAR, exact: true })).toHaveCount(0);
  await expect(section.getByRole("alert")).toHaveCount(0);
});
