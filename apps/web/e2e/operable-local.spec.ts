import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { attachDiagnostics } from "./helpers.ts";
import {
  addHalfAndHalfPizza, assertAppPage, goToCaptureStep, openCapture, payExactCash,
} from "./fixtures/journey-test.ts";

/**
 * OL-81 «Día completo sobre el paquete»: the spec drives the installed product
 * (M-30 first boot) through one operator day against its own PostgreSQL, GoTrue
 * and Next server: sign in, open the shift/register, take a phone-order capture,
 * convert it to an order, send it to the kitchen, collect the exact cash and
 * close the register reconciled. It only runs when the release job seeds the
 * install and points E2E_BASE_URL at it.
 */
interface OperableState {
  readonly email: string;
  readonly password: string;
  readonly restaurantId: string;
  readonly branchId: string;
}

const STATE_PATH = process.env.E2E_OPERABLE_STATE ?? "";

function readState(): OperableState | undefined {
  if (STATE_PATH === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(readFileSync(STATE_PATH, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    const fields = ["email", "password", "restaurantId", "branchId"] as const;
    for (const field of fields) {
      if (typeof record[field] !== "string" || record[field] === "") return undefined;
    }
    return parsed as OperableState;
  } catch {
    return undefined;
  }
}

const state = readState();

/** "$1,450.00" from Intl es-MX -> "1450.00" for the counted-cash field. */
function countedPesos(text: string): string {
  const digits = text.replace(/[^\d]/gu, "");
  if (digits === "") throw new Error(`No amount in "${text}"`);
  return (Number(digits) / 100).toFixed(2);
}

async function moneyValue(page: import("@playwright/test").Page, label: string): Promise<string> {
  return page.getByText(label, { exact: true }).locator("..").locator("p").nth(1).innerText();
}

test.describe("ol-81 día completo sobre el paquete", () => {
  test.skip(state === undefined, "Requiere E2E_OPERABLE_LOCAL=1 y E2E_OPERABLE_STATE");

  test("abre turno, captura, cobra y cierra la caja conciliada", async ({ page }, testInfo) => {
    test.skip(process.env.E2E_OPERABLE_LOCAL !== "1", "Solo corre en el job del paquete instalado");
    // The installed package renders the whole capture/checkout flow on one machine, slower than
    // the disposable CI stack; the day must finish before Playwright's default 90 s.
    test.setTimeout(240_000);
    const diag = attachDiagnostics(page, testInfo);
    const deadline = { timeout: 30_000 };

    // 1. Sign in through the real login form (no saved session exists on a fresh install).
    await page.goto("/login");
    await page.getByLabel("Correo electrónico").fill(state!.email);
    await page.getByLabel("Contraseña").fill(state!.password);
    await page.getByRole("button", { name: "Iniciar sesión" }).click();
    await page.waitForURL(/\/app(\/|\?|$)/u, { timeout: 60_000 });

    // 2. Open the operational shift and the register.
    await page.goto("/app/caja");
    await assertAppPage(page, "/app/caja");
    await expect(page.getByRole("heading", { name: "Abre la caja para cobrar" })).toBeVisible(deadline);
    await page.getByRole("textbox", { name: "Fondo inicial" }).fill("100.00");
    await page.getByRole("button", { name: "Abrir caja" }).click();
    await expect(page.getByText("Caja abierta y lista para cobrar.")).toBeVisible(deadline);

    // 3. Take one phone/counter capture and configure the seeded pizza.
    await openCapture(page);
    await page.getByLabel("Cumplimiento", { exact: true }).selectOption("counter");
    await page.getByRole("button", { name: "Nueva captura", exact: true }).click();
    await expect(page.getByText("Borrador abierto.", { exact: true })).toBeVisible(deadline);
    // The seeded pizza keeps the legacy halves rule (P2 debt: a whole line is rejected at
    // confirm), so the day uses the half-and-half geometry that confirms on the installed package.
    await addHalfAndHalfPizza(page, { note: `Dia completo OL-81 ${testInfo.project.name}` });

    // 4. Convert the capture into an order from the UI.
    await goToCaptureStep(page, "delivery");
    await page.getByTestId("capture-confirmation").locator("summary").click();
    const convert = page.getByRole("button", { name: "Convertir captura en orden", exact: true });
    await expect(convert).toBeEnabled({ timeout: 30_000 });
    await convert.click();
    await expect(page.getByRole("heading", { name: "Captura convertida en orden" })).toBeVisible(deadline);

    // 5. Open the order, send it to the kitchen and collect the exact cash.
    const orderLink = page.getByRole("link", { name: "Ver orden", exact: true });
    await expect(orderLink).toBeVisible(deadline);
    await orderLink.click();
    await assertAppPage(page, "/app/orders");
    const panel = page.getByRole("region", { name: "Detalle de la orden" });
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(panel).toContainText("Pizza Personalizada");
    await panel.getByRole("button", { name: "Enviar a cocina", exact: true }).click();
    await expect(panel.getByRole("heading", { name: "Enviadas" })).toBeVisible({ timeout: 25_000 });
    await panel.getByRole("link", { name: "Cobrar en caja", exact: true }).click();
    // The caja route is server-rendered with several API reads; let the client transition commit
    // before asserting the URL, otherwise the previous /app/orders URL is still current.
    await expect(page.getByRole("heading", { name: "Cobrar cuenta" })).toBeVisible({ timeout: 60_000 });
    await assertAppPage(page, "/app/caja");
    await expect(page.getByRole("heading", { name: "Cobrar cuenta" })).toBeVisible(deadline);
    await payExactCash(page);

    // 6. Close the day: the cut reconciles the cash sale and freezes the difference at zero.
    await page.goto("/app/caja/corte");
    await assertAppPage(page, "/app/caja/corte");
    await expect(page.getByRole("heading", { name: /Corte X/u })).toBeVisible(deadline);
    await expect(page.getByText("Ventas en efectivo").first()).toBeVisible();
    const expected = await moneyValue(page, "Efectivo esperado");
    await page.getByRole("textbox", { name: "Efectivo contado" }).fill(countedPesos(expected));
    await page.getByRole("checkbox", { name: /Este cierre es definitivo/u }).check();
    await page.getByRole("button", { name: "Cerrar caja", exact: true }).click();
    await expect(page.getByText("Caja cerrada. El corte operativo quedó congelado.")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByRole("heading", { name: /Corte Z/u })).toBeVisible(deadline);
    const difference = await page.locator("dt", { hasText: "Diferencia:" }).locator("xpath=..").locator("dd").innerText();
    expect(difference.replace(/\s/gu, "")).toContain("0.00");

    // 7. The day stays clean: no console, page or server errors from the product.
    expect.soft(diag.pageErrors, "pageerror").toEqual([]);
    expect.soft(diag.consoleErrors, "console.error").toEqual([]);
    expect.soft(diag.serverErrors, "respuestas 5xx").toEqual([]);
    expect.soft(diag.failedRequests, "requests fallidas").toEqual([]);
  });
});
