import { expect, test, type Page } from "@playwright/test";

import { createJourneyApi } from "../fixtures/journey-api.ts";
import { readStackState } from "../fixtures/stack-state.ts";

/**
 * T4 «Día operable»: la pantalla `apps/kds` (Vite) se abre contra el stack local, muestra la
 * comanda de la estación `kitchen` y la mueve a preparación y lista con los botones por lote.
 * Suite aparte (`--project=kds`) porque el tablero no se sirve desde la web de Next.
 */
test("journey 22: KDS muestra la comanda y la mueve a preparación y lista @kds", async ({ page }) => {
  const stack = readStackState();
  const manager = stack?.credentials.find((credential) => credential.name === "manager");
  test.skip(stack === undefined || manager === undefined, "Falta el estado del stack local (stack.json)");
  if (stack === undefined || manager === undefined) throw new Error("Sin stack local");

  const api = createJourneyApi("kds");
  if (api === undefined) {
    test.skip(true, "Sin sesión guardada del operador para sembrar la comanda");
    throw new Error("Sin sesión");
  }

  const seeded = await api.seedOrder();
  await api.sendToKitchen(seeded.orderId);
  const status = async () => (await api.readOrder(seeded.orderId)).items?.[0]?.status;
  try {
    await page.goto("/");
    await page.getByLabel("Correo").fill(manager.email);
    await page.getByLabel("Contraseña").fill(manager.password);
    await page.getByRole("button", { name: "Ingresar" }).click();

    // La estación por defecto es `kitchen`, la misma del producto sembrado.
    const board = page.locator('section[aria-label="Comandas activas"]');
    await expect(board).toBeVisible({ timeout: 30_000 });
    await expect(board).toContainText(seeded.productName, { timeout: 30_000 });
    await expect(page.getByLabel("Estación")).toHaveValue("kitchen");

    // El tablero encola los cambios si aún no tiene el socket en vivo; se espera la conexión
    // antes de mover la comanda para que el cambio viaje por HTTP al servidor.
    await expect(page.getByText(/En vivo/u).first()).toBeVisible({ timeout: 30_000 });

    await advanceBoard(page, /^Empezar todo/u, status, "preparing");
    await expect(board.getByText("En preparación", { exact: true }).first()).toBeVisible({ timeout: 25_000 });

    await advanceBoard(page, /^Listo todo/u, status, "ready");
    await expect(board.getByText("Lista", { exact: true }).first()).toBeVisible({ timeout: 25_000 });
  } finally {
    await api.cancelIfUnpaid(seeded.orderId);
  }
});

/**
 * El servidor es la autoridad. El tablero puede rechazar el primer lote si el socket de tiempo
 * real aún no estaba en vivo (la app lo encola o muestra «actualiza y reintenta»); un operador
 * vuelve a pulsar, así que la spec reintenta tras refrescar hasta que el servidor avance.
 */
async function advanceBoard(
  page: Page,
  button: RegExp,
  status: () => Promise<string | undefined>,
  expected: string,
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.getByRole("button", { name: button }).click();
    try {
      await expect.poll(status, { message: `La línea debe quedar ${expected} en el servidor`, timeout: 15_000 })
        .toBe(expected);
      return;
    } catch (error) {
      lastError = error;
      await page.getByRole("button", { name: "Actualizar" }).click();
      await expect(page.getByText(/En vivo/u).first()).toBeVisible({ timeout: 15_000 });
    }
  }
  throw lastError;
}
