import {
  assertAppPage, beforeJourney, expect, openRegisterForRun, payExactCash, requireActiveShift,
  requireOrderSeed, test,
} from "../fixtures/journey-test.ts";

/** T3 "Día operable": el resumen del día refleja ventas, propinas, cancelaciones y cajas por turno. */
test("journey 18: resumen del día con venta y cancelación", async ({ page, api, cleanup }, testInfo) => {
  beforeJourney(testInfo);
  await requireOrderSeed(api);
  const shiftId = await requireActiveShift(api);

  // One paid sale through the register.
  const paid = await api.seedOrder();
  cleanup.add("cancelar la orden pagada del journey 18 si algo falló antes de cobrar", () => api.cancelIfUnpaid(paid.orderId));
  expect((await api.sendToKitchen(paid.orderId)).status).toBe("open");
  await openRegisterForRun(page, api, cleanup, shiftId, 0, "journey 18");
  await page.goto(`/app/caja?orderId=${encodeURIComponent(paid.orderId)}`);
  await assertAppPage(page, "/app/caja");
  await expect(page.getByRole("heading", { name: "Cobrar cuenta" })).toBeVisible();
  await payExactCash(page);
  expect((await api.readOrder(paid.orderId)).status).toBe("paid");

  // One cancelled order so the "Canceladas" card is not empty either.
  const cancelled = await api.seedOrder();
  cleanup.add("cancelar la orden del journey 18 si quedó abierta", () => api.cancelIfUnpaid(cancelled.orderId));
  expect((await api.sendToKitchen(cancelled.orderId)).status).toBe("open");
  await api.cancelIfUnpaid(cancelled.orderId);
  expect((await api.readOrder(cancelled.orderId)).status).toBe("cancelled");

  await page.goto("/app/reports/day");
  await assertAppPage(page, "/app/reports/day");
  await expect(page.getByRole("heading", { level: 1, name: /^Reportes /u })).toBeVisible();

  const totals = page.getByRole("region", { name: "Totales", exact: true });
  await expect(totals).toBeVisible({ timeout: 20_000 });
  for (const card of ["Ventas", "Propinas", "Envíos", "Canceladas", "Ticket promedio"]) {
    await expect(totals.getByText(card, { exact: true })).toBeVisible();
  }
  // A captured sale must be reflected: at least one payment and the cancelled card counts orders.
  const salesCard = totals.getByText("Ventas", { exact: true }).locator("..");
  await expect(salesCard).toContainText(/\d+ pag/u);
  const cancelledCard = totals.getByText("Canceladas", { exact: true }).locator("..");
  await expect(cancelledCard).toContainText(/\d+ órden/u);

  // The per-day row opens the day detail, where the shift/register appears with its cash figures.
  const byDay = page.getByRole("region", { name: "Resumen por día", exact: true });
  const firstDay = byDay.locator("tbody a").first();
  await expect(firstDay).toBeVisible({ timeout: 20_000 });
  await firstDay.click();
  await page.waitForURL(/\/app\/reports\/day\?date=\d{4}-\d{2}-\d{2}/u);
  await assertAppPage(page, "/app/reports/day");

  await expect(page.getByRole("region", { name: "Ventas por canal", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Ventas por método", exact: true })).toBeVisible();
  const shifts = page.getByRole("region", { name: "Turnos y cajas", exact: true });
  await expect(shifts).toBeVisible();
  await expect(shifts.locator("tbody tr").first()).toContainText(/Abierta|Cerrada/u);
});
