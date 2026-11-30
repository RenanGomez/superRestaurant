import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Page } from "@playwright/test";

import { assertBranchState, expectAuthenticated, expectFinalRoute } from "../helpers.ts";
import { assertVisualUi, trackVisualUi } from "./assert-ui.ts";

// Pase visual de `/app` (bloque «Hoy») y `/app/reports/dashboard` (comparativa semanal) en escritorio y móvil.
// Gated por E2E_VISUAL=1 porque necesita el stack local y la sesión guardada con `pnpm e2e:auth`.
// Nota sobre el estado de error de «Hoy»: `apps/web/src/app/app/page.tsx` es un Server Component que consulta
// `GET /api/v1/reports/branches/:branchId/dashboard` desde Node hacia el API, por lo que `page.route` en el
// navegador no puede interceptar esa llamada sin detener el API o alterar código fuente.
test.skip(!process.env.E2E_VISUAL, "requiere E2E_VISUAL=1 y entorno local");

const CAPTURE_DIR = "docs/agentic/visual-2026-11-30";
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

interface ProjectViewport {
  readonly width: number;
  readonly height: number;
}

const VIEWPORTS: Readonly<Record<string, ProjectViewport>> = {
  desktop: { width: 1366, height: 800 },
  mobile: { width: 390, height: 844 },
};

// `E2E_MONEY_VISIBLE` describe lo que la sesión guardada puede ver: `true` para manager/rol con importes,
// `false` para un rol de solo lectura (viewer/auditor). Cualquier otro valor es un error de configuración.
const MONEY_VISIBLE_ENV = process.env.E2E_MONEY_VISIBLE ?? "true";
const moneyVisible = MONEY_VISIBLE_ENV === "true" || MONEY_VISIBLE_ENV === "false"
  ? MONEY_VISIBLE_ENV === "true"
  : undefined;

const TODAY_METRICS = ["Ventas", "Tickets", "Ticket promedio", "Propinas", "Cancelaciones", "Caja esperada"] as const;
const READONLY_TODAY_METRICS = ["Ventas", "Tickets", "Ticket promedio", "Propinas", "Cancelaciones"] as const;
const RESTRICTED_MONEY_METRICS = ["Ventas", "Ticket promedio", "Propinas"] as const;
const OPEN_ORDER_STATUSES = ["Borrador", "Abierta", "Parcialmente pagada"] as const;
const WEEKLY_METRICS = ["Ventas", "Órdenes pagadas", "Ticket promedio", "Propinas"] as const;

const MONEY_TEXT = /\$\s?\d/u;

interface TodayBlockOptions {
  readonly moneyVisible: boolean;
}

// Bloque «Hoy» de `/app`, compartido por la pasada de manager y la de solo lectura. En modo restringido
// la lista de tarjetas pierde «Caja esperada» y cada tarjeta de importe muestra el aviso de rol.
async function assertTodayBlock(page: Page, options: TodayBlockOptions): Promise<void> {
  await page.goto("/app");
  expectAuthenticated(page, "/app");
  expectFinalRoute(page, "/app");
  await assertBranchState(page, "/app");

  await expect(page.getByRole("heading", { level: 1, name: / · /u })).toBeVisible();

  const boardLink = page.getByRole("link", { name: "Ver tablero", exact: true });
  await expect(boardLink).toBeVisible();
  await expect(boardLink).toHaveClass(/\bmin-h-11\b/u);

  const syncHealth = page.getByRole("region", { name: "Salud de sincronización", exact: true });
  await expect(syncHealth).toBeVisible();
  await expect(page.locator('main [role="alert"]')).toHaveCount(0);

  const metrics = page.getByRole("region", { name: "Métricas de hoy", exact: true });
  await expect(metrics).toBeVisible();
  const expectedMetrics = options.moneyVisible ? TODAY_METRICS : READONLY_TODAY_METRICS;
  for (const label of expectedMetrics) {
    await expect(metrics.getByText(label, { exact: true })).toBeVisible();
  }
  const metricLinks = metrics.getByRole("link");
  expect(await metricLinks.count()).toBe(expectedMetrics.length);
  for (let i = 0; i < expectedMetrics.length; i += 1) {
    await expect(metricLinks.nth(i)).toHaveClass(/\bmin-h-11\b/u);
  }
  if (!options.moneyVisible) {
    for (const label of RESTRICTED_MONEY_METRICS) {
      const card = metricLinks.filter({ hasText: label });
      // «Ticket promedio» sin órdenes pagadas cae en su estado vacío y no es una tarjeta de importe.
      if (await card.getByText("Sin órdenes pagadas", { exact: true }).count() > 0) continue;
      await expect(card.getByText("Importe oculto para tu rol", { exact: true })).toBeVisible();
    }
  }

  const openOrders = page.getByRole("region", { name: "Órdenes abiertas", exact: true });
  await expect(openOrders).toBeVisible();
  for (const status of OPEN_ORDER_STATUSES) {
    await expect(openOrders.getByText(status, { exact: true })).toBeVisible();
  }
  const openOrdersLink = openOrders.getByRole("link", { name: "Ver órdenes", exact: true });
  await expect(openOrdersLink).toBeVisible();
  await expect(openOrdersLink).toHaveClass(/\bmin-h-11\b/u);

  const stockAlerts = page.getByRole("region", { name: "Alertas de stock", exact: true });
  if (await stockAlerts.count() > 0) {
    await expect(stockAlerts).toBeVisible();
    const inventoryLink = stockAlerts.getByRole("link", { name: "Ver inventario", exact: true });
    await expect(inventoryLink).toBeVisible();
    await expect(inventoryLink).toHaveClass(/\bmin-h-11\b/u);
  }

  const kitchen = page.getByRole("region", { name: "Tiempos de cocina", exact: true });
  await expect(kitchen).toBeVisible();

  const hasEmptyNotice = await page.getByText("Aún no hay ventas hoy.", { exact: true }).isVisible().catch(() => false);
  const restrictedMoney = await metrics.getByText("Importe oculto para tu rol", { exact: true }).count() > 0;
  test.info().annotations.push(
    { type: "empty-today", description: String(hasEmptyNotice) },
    { type: "restricted-money", description: String(restrictedMoney) },
  );
}

async function assertNoMoneyText(page: Page, route: string): Promise<void> {
  const body = await page.locator("body").first().innerText({ timeout: 5_000 });
  expect(body, `importe visible en ${route}`).not.toMatch(MONEY_TEXT);
}

test("inicio /app: bloque Hoy, métricas, órdenes abiertas, cocina y salud de sincronización", async ({ page }) => {
  test.skip(moneyVisible === undefined, "E2E_MONEY_VISIBLE debe ser \"true\" o \"false\"");
  if (moneyVisible === undefined) return;
  const project = test.info().project.name;
  const viewport = VIEWPORTS[project];
  test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
  if (viewport === undefined) return;
  await page.setViewportSize(viewport);
  trackVisualUi(page);

  await assertTodayBlock(page, { moneyVisible });

  const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
  mkdirSync(captureDir, { recursive: true });
  await page.screenshot({ path: resolve(captureDir, `dashboard-today-${project}.png`), fullPage: true, caret: "initial" });
  await assertVisualUi(page, `dashboard-today-${project}`, { captureDir: CAPTURE_DIR });
});

test("tablero gerencial /app/reports/dashboard: comparativa semanal limpia", async ({ page }) => {
  const project = test.info().project.name;
  const viewport = VIEWPORTS[project];
  test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
  if (viewport === undefined) return;
  await page.setViewportSize(viewport);
  trackVisualUi(page);

  const route = "/app/reports/dashboard";
  await page.goto(route);
  expectAuthenticated(page, route);
  expectFinalRoute(page, route);
  await assertBranchState(page, route);

  await expect(page.getByRole("heading", { level: 1, name: /^Tablero · /u })).toBeVisible();

  const restrictedNotice = page.getByText("Importes restringidos", { exact: true });
  if (await restrictedNotice.isVisible().catch(() => false)) {
    test.info().annotations.push({ type: "restricted-money", description: "true" });
    await expect(page.getByRole("status")).toContainText("Tu rol no incluye los importes del tablero gerencial");
    const dayLink = page.getByRole("link", { name: "Ver resumen del día", exact: true });
    await expect(dayLink).toBeVisible();
    await expect(dayLink).toHaveClass(/\bmin-h-11\b/u);
  } else {
    test.info().annotations.push({ type: "restricted-money", description: "false" });
    const comparison = page.getByRole("region", { name: "Comparativa semanal", exact: true });
    await expect(comparison).toBeVisible();
    await expect(comparison.getByRole("heading", { level: 2, name: "Semana en curso", exact: true })).toBeVisible();
    await expect(comparison.getByRole("heading", { level: 2, name: "Semana anterior", exact: true })).toBeVisible();

    for (const metric of WEEKLY_METRICS) {
      await expect(comparison.getByText(metric, { exact: true })).toHaveCount(2);
    }

    const dayLinks = comparison.getByRole("link", { name: "Ver resumen del día", exact: true });
    await expect(dayLinks).toHaveCount(2);
    for (let i = 0; i < 2; i += 1) {
      await expect(dayLinks.nth(i)).toBeVisible();
      await expect(dayLinks.nth(i)).toHaveClass(/\bmin-h-11\b/u);
    }
  }

  const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
  mkdirSync(captureDir, { recursive: true });
  await page.screenshot({ path: resolve(captureDir, `dashboard-manager-${project}.png`), fullPage: true, caret: "initial" });
  await assertVisualUi(page, `dashboard-manager-${project}`, { captureDir: CAPTURE_DIR });
});

// Variante de solo lectura: usa un storageState de viewer/auditor guardado a mano (`node e2e/save-auth.ts`)
// y comprueba que ni `/app`, ni el tablero gerencial, ni inventario (Compras) filtran importes ni lanzan
// alertas de consola. Si `E2E_READONLY_AUTH` no existe, el bloque se salta con instrucciones.
test.describe("solo lectura (viewer/auditor): sin importes ni alertas", () => {
  const readonlyAuth = process.env.E2E_READONLY_AUTH;
  test.use({ storageState: readonlyAuth });
  test.skip(
    readonlyAuth === undefined || readonlyAuth === "",
    "define E2E_READONLY_AUTH con la ruta absoluta al storageState de un rol viewer/auditor; ver «Cuenta de solo lectura local» en docs/runbooks/guia-de-pruebas-operador.md",
  );

  test("recorre /app, /app/reports/dashboard y /app/inventario (Compras) sin importes", async ({ page }) => {
    const project = test.info().project.name;
    const viewport = VIEWPORTS[project];
    test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
    if (viewport === undefined) return;
    await page.setViewportSize(viewport);
    const tracker = trackVisualUi(page);

    await assertTodayBlock(page, { moneyVisible: false });
    await assertNoMoneyText(page, "/app");

    const dashboardRoute = "/app/reports/dashboard";
    await page.goto(dashboardRoute);
    expectAuthenticated(page, dashboardRoute);
    expectFinalRoute(page, dashboardRoute);
    await assertBranchState(page, dashboardRoute);
    await expect(page.getByText("Importes restringidos", { exact: true })).toBeVisible();
    await assertNoMoneyText(page, dashboardRoute);

    const inventoryRoute = "/app/inventario?tab=compras";
    await page.goto(inventoryRoute);
    expectAuthenticated(page, inventoryRoute);
    expectFinalRoute(page, "/app/inventario");
    await assertBranchState(page, "/app/inventario");
    await expect(page.getByRole("tab", { name: "Compras", exact: true })).toHaveAttribute("aria-selected", "true");
    await assertNoMoneyText(page, "/app/inventario");

    expect(tracker.consoleErrors, "alertas de consola").toEqual([]);
    expect(tracker.dialogCalls, "diálogos nativos").toEqual([]);
  });
});
