import { assertAppPage, beforeJourney, expect, openOrderDetail, requireOrderSeed, test } from "../fixtures/journey-test.ts";

/** T2 "Día operable": cancelar la orden completa con motivo y encontrarla en "Canceladas". */
test("journey 17: cancelar orden y verla en Canceladas", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requireOrderSeed(api);

  const seeded = await api.seedOrder();
  cleanup.add("cancelar la orden del journey 17 si quedó abierta", () => api.cancelIfUnpaid(seeded.orderId));
  expect((await api.sendToKitchen(seeded.orderId)).status).toBe("open");

  const panel = await openOrderDetail(page, seeded.orderId);
  await panel.getByRole("button", { name: "Cancelar orden", exact: true }).click();

  const reason = `Cliente canceló E2E ${runId}`;
  const dialog = page.getByRole("dialog", { name: "Cancelar orden" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole("textbox", { name: /Motivo/u }).fill(reason);
  await dialog.getByRole("button", { name: "Cancelar orden", exact: true }).click();

  // The server's own result is shown verbatim; nothing is inferred on the client.
  await expect(panel.getByText("Orden cancelada.", { exact: false })).toBeVisible({ timeout: 25_000 });
  expect((await api.readOrder(seeded.orderId)).status).toBe("cancelled");

  // The "Canceladas" view shows the cancelled order with the recorded reason.
  await page.goto("/app/orders");
  await assertAppPage(page, "/app/orders");
  await page.getByRole("button", { name: "Canceladas", exact: true }).click();
  await expect(page.getByText(reason, { exact: false })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/^Orden /u).first()).toBeVisible();
});
