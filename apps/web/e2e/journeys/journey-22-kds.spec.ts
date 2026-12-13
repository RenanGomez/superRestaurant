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

    await page.getByRole("button", { name: /^Empezar todo/ }).click();
    await expect(board.getByText("En preparación", { exact: true }).first()).toBeVisible({ timeout: 25_000 });

    await page.getByRole("button", { name: /^Listo todo/ }).click();
    await expect(board.getByText("Lista", { exact: true }).first()).toBeVisible({ timeout: 25_000 });

    // El servidor es la autoridad: la línea quedó `ready` en la orden sembrada.
    await expect.poll(async () => {
      const detail = await api.readOrder(seeded.orderId);
      return detail.items?.[0]?.status;
    }, { message: "La línea del KDS debe quedar lista en el servidor", timeout: 25_000 }).toBe("ready");
  } finally {
    await api.cancelIfUnpaid(seeded.orderId);
  }
});
