import {
  assertAppPage, beforeJourney, expect, openRegisterForRun, requireActiveShift,
  requireOrderSeed, test,
} from "../fixtures/journey-test.ts";

/** D4 "Día operable": cobrar con transferencia desde la caja, sin tocar el efectivo. */
test("journey 16: cobro por transferencia desde caja", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requireOrderSeed(api);
  const shiftId = await requireActiveShift(api);

  const seeded = await api.seedOrder();
  expect(seeded.totalMinor).toBeGreaterThan(1);
  cleanup.add("cancelar la orden del journey 16 si quedó sin cobrar", () => api.cancelIfUnpaid(seeded.orderId));
  expect((await api.sendToKitchen(seeded.orderId)).status).toBe("open");
  const register = await openRegisterForRun(page, api, cleanup, shiftId, 0, "journey 16");

  await page.goto(`/app/caja?orderId=${encodeURIComponent(seeded.orderId)}`);
  await assertAppPage(page, "/app/caja");
  await expect(page.getByRole("heading", { name: "Cobrar cuenta" })).toBeVisible();

  // The register panel seeds the full balance; the operator only picks the method.
  await page.getByRole("button", { name: "Transferencia", exact: true }).click();
  await expect(page.getByText(/no cuenta en el efectivo de la caja/u)).toBeVisible();
  await page.getByRole("textbox", { name: /Referencia \(opcional\)/u }).fill(`TRF-${runId.slice(-10)}`);
  await page.getByRole("button", { name: "Cobrar", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Cobro registrado|Recibo no disponible/u })).toBeVisible({ timeout: 25_000 });

  // The order is paid with exactly one transfer and the register reports it apart from cash.
  const order = await api.readOrder(seeded.orderId);
  expect(order.status).toBe("paid");
  const payments = order.payments ?? [];
  expect(payments).toHaveLength(1);
  expect(payments[0]?.method).toBe("transfer");
  expect(payments[0]?.amountMinor).toBe(seeded.totalMinor);
  const report = await api.readRegister(register);
  expect(report.transferCapturedMinor).toBe(seeded.totalMinor);
  expect(report.cashCapturedMinor).toBe(0);
});

