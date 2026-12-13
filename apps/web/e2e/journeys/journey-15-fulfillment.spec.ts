import { beforeJourney, expect, openOrderDetail, requireOrderSeed, test } from "../fixtures/journey-test.ts";

/** D3 "Día operable": marcar entregada una línea y cancelar otra con motivo desde el detalle. */
test("journey 15: marcar entregada y cancelar línea", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requireOrderSeed(api);

  // 1. A seeded order walks the full kitchen path through the buttons the operator sees.
  const delivered = await api.seedOrder();
  cleanup.add("cancelar la orden entregada del journey 15 si quedó sin cobrar", () => api.cancelIfUnpaid(delivered.orderId));
  const deliveredPanel = await openOrderDetail(page, delivered.orderId);
  await expect(deliveredPanel).toContainText(delivered.productName);

  await deliveredPanel.getByRole("button", { name: "Enviar a cocina", exact: true }).click();
  await expect(deliveredPanel.getByRole("heading", { name: "Enviadas" })).toBeVisible({ timeout: 25_000 });
  await deliveredPanel.getByRole("button", { name: "Marcar en preparación", exact: true }).click();
  await expect(deliveredPanel.getByRole("heading", { name: "En preparación" })).toBeVisible({ timeout: 25_000 });
  await deliveredPanel.getByRole("button", { name: "Marcar lista", exact: true }).click();
  await expect(deliveredPanel.getByRole("heading", { name: "Listas" })).toBeVisible({ timeout: 25_000 });
  await deliveredPanel.getByRole("button", { name: "Marcar entregada", exact: true }).click();
  await expect(deliveredPanel.getByRole("heading", { name: "Entregadas" })).toBeVisible({ timeout: 25_000 });

  // 2. A pending line lives under "Pendientes"; cancelling it asks for a reason and moves it to
  //    "Canceladas" without touching the delivered order above.
  const cancelled = await api.seedOrder();
  cleanup.add("cancelar la orden con línea cancelada del journey 15 si quedó sin cobrar", () => api.cancelIfUnpaid(cancelled.orderId));
  const cancelledPanel = await openOrderDetail(page, cancelled.orderId);
  await expect(cancelledPanel.getByRole("heading", { name: "Pendientes" })).toBeVisible({ timeout: 20_000 });
  await cancelledPanel.getByRole("button", { name: "Cancelar línea", exact: true }).click();

  const reason = `Línea duplicada E2E ${runId}`;
  const dialog = page.getByRole("dialog", { name: /^Cancelar /u });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole("textbox", { name: /Motivo/u }).fill(reason);
  await dialog.getByRole("button", { name: "Confirmar cancelación", exact: true }).click();

  await expect(cancelledPanel.getByRole("heading", { name: "Canceladas" })).toBeVisible({ timeout: 25_000 });
  await expect(cancelledPanel).toContainText(cancelled.productName);
  const detail = await api.readOrder(cancelled.orderId);
  expect(detail.items?.every((item) => item.status === "cancelled")).toBe(true);
});
