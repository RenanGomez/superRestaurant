import { expect, test } from "@playwright/test";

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

    await page.getByRole("button", { name: /^Empezar todo/ }).click();
    await moveUntil(status, "preparing");
    await expect(board.getByText("En preparación", { exact: true }).first()).toBeVisible({ timeout: 25_000 });

    await page.getByRole("button", { name: /^Listo todo/ }).click();
    await moveUntil(status, "ready");
    await expect(board.getByText("Lista", { exact: true }).first()).toBeVisible({ timeout: 25_000 });
  } finally {
    await api.cancelIfUnpaid(seeded.orderId);
  }
});

/** El servidor es la autoridad; si el primer clic se encoló offline, la app reintenta sola. */
async function moveUntil(status: () => Promise<string | undefined>, expected: string): Promise<void> {
  await expect.poll(status, { message: `La línea debe quedar ${expected} en el servidor`, timeout: 45_000 })
    .toBe(expected);
}
