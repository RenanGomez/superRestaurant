import {
  assertAppPage, beforeJourney, expect, openOrderDetail, requireActiveShift, requirePizzaCatalog, test,
} from "../fixtures/journey-test.ts";
import { escapeRegExp } from "../fixtures/journey-env.ts";

/** D2 "Día operable": plano, abrir cuenta, agregar una línea y cambiar el mesero desde /app/tables. */
test("journey 14: mesa, cuenta abierta, primera línea y mesero", async ({ page, api, cleanup, runId }, testInfo) => {
  beforeJourney(testInfo);
  await requirePizzaCatalog(api);
  await requireActiveShift(api);

  // The zone and table are run-scoped so the journey never depends on the branch's own layout.
  const zone = await api.createDiningZone(`E2E ${runId}`);
  const tableName = `Mesa ${runId.slice(-8)}`;
  await api.createDiningTable({
    zoneId: zone.zoneId, name: tableName, capacity: 4, shape: "square",
    layout: { height: 4, width: 4, x: 1, y: 1 },
  });

  await page.goto("/app/tables");
  await assertAppPage(page, "/app/tables");
  const name = escapeRegExp(tableName);

  // 1. The floor plan shows the free table with its capacity; opening it offers "Abrir cuenta".
  const freeTable = page.getByRole("button", { name: new RegExp(`^${name}, 4 personas, Libre$`, "u") });
  await expect(freeTable).toBeVisible({ timeout: 25_000 });
  await freeTable.click();
  const dialog = page.getByRole("dialog", { name: `${tableName}: cuentas` });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByText("Mesa libre.", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Abrir cuenta", exact: true }).click();
  await expect(dialog.getByText("Cuenta abierta.", { exact: true })).toBeVisible({ timeout: 25_000 });

  // 2. "Ver cuenta" opens the real order; the first line is added through the order detail menu.
  await dialog.getByRole("link", { name: "Ver cuenta", exact: true }).click();
  await page.waitForURL(/\/app\/orders\?orderId=/u, { timeout: 25_000 });
  const orderId = new URL(page.url()).searchParams.get("orderId");
  if (orderId === null) throw new Error("La cuenta de la mesa no abrió con orderId");
  cleanup.add("cancelar la cuenta de la mesa si quedó sin cobrar", () => api.cancelIfUnpaid(orderId));

  const panel = await openOrderDetail(page, orderId);
  await panel.getByRole("button", { name: "Agregar producto", exact: true }).click();
  const menu = page.getByTestId("capture-menu");
  await expect(menu).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Buscar producto", { exact: true }).fill("Pizza Personalizada");
  const tile = menu.getByRole("button", { name: /Pizza Personalizada/u }).first();
  await expect(tile).toBeVisible({ timeout: 20_000 });
  await tile.click();

  const sheet = page.getByRole("dialog").last();
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  // A single size is selected by itself and shows no picker.
  const size = sheet.getByRole("button", { name: /^Grande/u });
  if (await size.count() > 0) await size.click();
  await sheet.getByRole("button", { name: /Pay Pizza/u }).click();
  await sheet.locator("footer").getByRole("button", { name: /^Agregar/u }).click();
  await expect(page.getByText("Producto agregado a la cuenta. Puedes seguir agregando.", { exact: false })).toBeVisible({ timeout: 25_000 });
  // On mobile adding a line hides the detail panel; close the menu to read the account again.
  const back = page.getByRole("button", { name: "Volver a la cuenta" });
  if (await back.isVisible().catch(() => false)) await back.click();
  await expect(panel).toContainText("Pizza Personalizada");

  // 3. Back on the floor plan the table is occupied; the waiter picker assigns the operator.
  await page.goto("/app/tables");
  await assertAppPage(page, "/app/tables");
  const occupiedTable = page.getByRole("button", { name: new RegExp(`^${name}, 4 personas, Ocupada`, "u") });
  await expect(occupiedTable).toBeVisible({ timeout: 25_000 });
  await occupiedTable.click();
  const occupiedDialog = page.getByRole("dialog", { name: `${tableName}: cuentas` });
  await expect(occupiedDialog).toBeVisible({ timeout: 15_000 });
  await expect(occupiedDialog.getByText("Mesero: Sin mesero", { exact: false })).toBeVisible();
  await occupiedDialog.getByRole("button", { name: "Cambiar mesero", exact: true }).click();
  const picker = occupiedDialog.getByRole("group", { name: "Elegir mesero" });
  await expect(picker).toBeVisible();
  await picker.getByRole("button", { name: "Yo", exact: true }).click();
  await expect(occupiedDialog.getByText("Mesero actualizado.", { exact: true })).toBeVisible({ timeout: 25_000 });
  await expect(occupiedDialog.getByText("Mesero: Yo", { exact: false })).toBeVisible();
});
