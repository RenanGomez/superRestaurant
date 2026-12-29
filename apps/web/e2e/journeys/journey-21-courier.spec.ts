import { existsSync } from "node:fs";

import {
  assertAppPage, beforeJourney, expect, openOrderDetail, openRegisterForRun, requireActiveShift, requireOrderSeed, test,
} from "../fixtures/journey-test.ts";
import { journeyBaseUrl } from "../fixtures/journey-env.ts";
import { readStackState } from "../fixtures/stack-state.ts";

const COURIER_AUTH_FILE = process.env.E2E_COURIER_AUTH ?? "playwright/.auth/courier.json";

/**
 * D6 «Día operable»: un repartidor ve su entrega («Ver pedido») y la marca entregada; el encargado
 * la liquida en efectivo desde `/app/deliveries` y la orden queda pagada.
 */
test("journey 21: repartidor ve el pedido, entrega y se liquida la entrega @desktop-only", async ({ page, api, cleanup, browser }, testInfo) => {
  beforeJourney(testInfo);
  await requireOrderSeed(api);
  await requireActiveShift(api);
  const stack = readStackState();
  const courierId = stack?.actorIds?.courier;
  if (courierId === undefined || !existsSync(COURIER_AUTH_FILE)) {
    test.skip(true, "Falta la sesión de repartidor (playwright/.auth/courier.json) o su actor en el stack local");
    throw new Error("Sin repartidor sembrado");
  }

  const seeded = await api.seedOrder({ channel: "delivery" });
  cleanup.add("liberar la entrega del journey 21", async () => {
    await api.failActiveDelivery(seeded.orderId);
    await api.cancelIfUnpaid(seeded.orderId);
  });

  // 1. Cocina: enviar, preparar y marcar lista la línea desde el detalle de la orden.
  const panel = await openOrderDetail(page, seeded.orderId);
  await expect(panel).toContainText(seeded.productName);
  await panel.getByRole("button", { name: "Enviar a cocina", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "Enviadas" })).toBeVisible({ timeout: 25_000 });
  await panel.getByRole("button", { name: "Marcar en preparación", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "En preparación" })).toBeVisible({ timeout: 25_000 });
  await panel.getByRole("button", { name: "Marcar lista", exact: true }).click();
  await expect(panel.getByRole("heading", { name: "Listas" })).toBeVisible({ timeout: 25_000 });

  // 2. Encargado: asignar al repartidor sembrado y registrar la salida.
  await page.goto("/app/deliveries");
  await assertAppPage(page, "/app/deliveries");
  const card = page.locator("article", { has: page.locator(`input[name="orderId"][value="${seeded.orderId}"]`) }).first();
  await expect(card).toBeVisible({ timeout: 25_000 });
  await card.getByText("Asignar repartidor", { exact: true }).click();
  const assignForm = card.locator("form", { has: page.locator(`input[name="courierUserId"][value="${courierId}"]`) }).first();
  await expect(assignForm, "El encargado debe poder asignar al repartidor sembrado").toBeVisible();
  await assignForm.locator("label", { has: page.locator(`input[value="${courierId}"]`) }).click();
  await assignForm.getByRole("button").click();
  await expect(page.getByText("Repartidor asignado.", { exact: false })).toBeVisible({ timeout: 25_000 });

  const assigned = page.locator("article", { has: page.locator(`input[name="orderId"][value="${seeded.orderId}"]`) }).first();
  await expect(assigned).toBeVisible({ timeout: 25_000 });
  await assigned.getByRole("button", { name: "En ruta", exact: true }).click();
  await expect(page.getByText("Entrega movida.", { exact: false })).toBeVisible({ timeout: 25_000 });

  // 3. Repartidor: su propio tablero, «Ver pedido» y marcar entregada.
  const courierContext = await browser.newContext({
    baseURL: journeyBaseUrl(), locale: "es-MX", storageState: COURIER_AUTH_FILE, timezoneId: "America/Mexico_City",
  });
  try {
    const courierPage = await courierContext.newPage();
    await courierPage.goto("/app/deliveries");
    await assertAppPage(courierPage, "/app/deliveries");
    await expect(courierPage.getByText("Tus entregas asignadas.", { exact: false })).toBeVisible({ timeout: 20_000 });

    const courierCard = courierPage.locator("article", { has: courierPage.locator(`input[name="orderId"][value="${seeded.orderId}"]`) }).first();
    try {
      await expect(courierCard).toBeVisible({ timeout: 25_000 });
    } catch (cause) {
      const url = courierPage.url();
      const text = (await courierPage.locator("main").innerText().catch(() => "sin main")).slice(0, 1500);
      throw new Error(`Tablero del repartidor sin la entrega ${seeded.orderId}. URL: ${url} Texto: ${text}`, { cause });
    }
    await courierCard.getByRole("button", { name: "Ver pedido", exact: true }).click();
    const detail = courierPage.getByRole("dialog", { name: "Detalle del pedido" });
    await expect(detail).toBeVisible({ timeout: 20_000 });
    await expect(detail).toContainText(seeded.productName);
    await expect(detail.getByRole("heading", { name: "Productos" })).toBeVisible();
    await expect(detail.getByRole("region", { name: "Importes" })).toContainText("Total");
    await detail.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(detail).toBeHidden();

    await courierCard.getByRole("button", { name: "Entregada", exact: true }).click();
    await expect(courierPage.getByText("Entrega registrada.", { exact: false })).toBeVisible({ timeout: 25_000 });
  } finally {
    await courierContext.close();
  }

  // 4. Liquidación en efectivo desde el tablero del encargado, con la caja abierta.
  const shiftId = await requireActiveShift(api);
  const register = await openRegisterForRun(page, api, cleanup, shiftId, 0, "journey 21");
  await page.goto(`/app/deliveries?settle=${encodeURIComponent(seeded.orderId)}`);
  await assertAppPage(page, "/app/deliveries");
  await expect(page.getByRole("heading", { name: /^Liquidar/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Liquidar", exact: true }).click();
  await expect(page.getByText("Entrega liquidada.", { exact: false })).toBeVisible({ timeout: 25_000 });

  const order = await api.readOrder(seeded.orderId);
  expect(order.status).toBe("paid");
  const payments = order.payments ?? [];
  expect(payments).toHaveLength(1);
  expect(payments[0]?.method).toBe("cash");
  const report = await api.readRegister(register);
  expect(report.cashCapturedMinor).toBe(seeded.totalMinor);
});
