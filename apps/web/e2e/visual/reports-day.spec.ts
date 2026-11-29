import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { assertBranchState, expectAuthenticated, expectFinalRoute } from "../helpers.ts";
import { assertVisualUi, trackVisualUi } from "./assert-ui.ts";

// Reportes por periodo y detalle del día en escritorio y móvil, incluidas las descargas CSV, Excel y PDF.
// Gated por E2E_VISUAL=1 porque necesita el stack local y la sesión guardada con `pnpm e2e:auth`.
test.skip(!process.env.E2E_VISUAL, "requiere E2E_VISUAL=1 y entorno local");

const ROUTE = "/app/reports/day";
const CAPTURE_DIR = "docs/agentic/visual-2026-11-28";
const REPO_ROOT = fileURLToPath(new URL("../../../../", import.meta.url));

interface ProjectViewport {
  readonly width: number;
  readonly height: number;
}

const VIEWPORTS: Readonly<Record<string, ProjectViewport>> = {
  desktop: { width: 1366, height: 800 },
  mobile: { width: 390, height: 844 },
};

const RANGE_EXPORTS: ReadonlyArray<{ readonly label: string; readonly filename: RegExp }> = [
  { label: "CSV", filename: /^range-summary_.+\.csv$/u },
  { label: "Excel", filename: /^range-summary_.+\.xlsx$/u },
  { label: "PDF", filename: /^range-summary_.+\.pdf$/u },
];

test("reportes: periodo, tabla por día, detalle y descargas CSV limpias", async ({ page }) => {
  const project = test.info().project.name;
  const viewport = VIEWPORTS[project];
  test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
  if (viewport === undefined) return;
  await page.setViewportSize(viewport);
  trackVisualUi(page);

  await page.goto(ROUTE);
  expectAuthenticated(page, ROUTE);
  // Un redirect a /app (sin sucursal o sin permiso) también renderiza `main`: la ruta final lo delata.
  expectFinalRoute(page, ROUTE);
  await assertBranchState(page, ROUTE);

  await expect(page.getByRole("heading", { level: 1, name: /^Reportes · /u })).toBeVisible();

  const selector = page.getByRole("region", { name: "Selector de periodo", exact: true });
  await expect(selector).toBeVisible();
  for (const preset of ["Hoy", "Ayer", "Últimos 7 días", "Mes en curso"]) {
    await expect(selector.getByRole("link", { name: preset, exact: true })).toBeVisible();
  }
  await expect(selector.getByText("Rango explícito", { exact: true })).toBeVisible();

  const totals = page.getByRole("region", { name: "Totales", exact: true });
  await expect(totals).toBeVisible();
  for (const card of ["Ventas", "Propinas", "Envíos", "Canceladas", "Ticket promedio"]) {
    await expect(totals.getByText(card, { exact: true })).toBeVisible();
  }

  const byDay = page.getByRole("region", { name: "Resumen por día", exact: true });
  await expect(byDay).toBeVisible();

  const rangeExportGroup = page.getByRole("group", { name: "Exportar periodo", exact: true });
  await expect(rangeExportGroup).toBeVisible();
  for (const { label } of RANGE_EXPORTS) {
    const formatButton = rangeExportGroup.getByRole("button", { name: label, exact: true });
    await expect(formatButton).toBeVisible();
    await expect(formatButton).toBeEnabled();
    await expect(formatButton).toHaveClass(/\bmin-h-11\b/u);
  }

  // Antes de hacer clic: el auditor enfoca con Tab desde el cuerpo, así no cae en el overlay de devtools.
  const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
  mkdirSync(captureDir, { recursive: true });
  await page.screenshot({ path: resolve(captureDir, `reports-day-${project}.png`), fullPage: true, caret: "initial" });
  await assertVisualUi(page, `reports-day-${project}`, { captureDir: CAPTURE_DIR });

  for (const { label, filename } of RANGE_EXPORTS) {
    const [rangeDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      rangeExportGroup.getByRole("button", { name: label, exact: true }).click(),
    ]);
    expect(rangeDownload.suggestedFilename()).toMatch(filename);
    // No se escribe el archivo en el repo: cancel() descarta la descarga temporal del navegador.
    await rangeDownload.cancel();
  }
  // Repite el auditor tras las tres descargas: así una respuesta 4xx de cualquier formato rompe la prueba.
  await assertVisualUi(page, `reports-day-${project}-descargas`, { captureDir: CAPTURE_DIR });

  // Si la tabla por día tiene filas, navegamos al detalle de ese día y verificamos el CSV diario;
  // si está vacía, la prueba sigue verde sin este paso.
  const firstDayLink = byDay.locator("tbody a").first();
  if (await firstDayLink.count() > 0) {
    const dayHref = await firstDayLink.getAttribute("href");
    expect(dayHref).toMatch(/^\/app\/reports\/day\?date=\d{4}-\d{2}-\d{2}$/u);
    await firstDayLink.click();
    await page.waitForURL(/\/app\/reports\/day\?date=\d{4}-\d{2}-\d{2}/u);
    expectAuthenticated(page, dayHref ?? ROUTE);
    expectFinalRoute(page, ROUTE);
    await assertBranchState(page, dayHref ?? ROUTE);

    await expect(page.getByRole("link", { name: "Volver al periodo", exact: true })).toBeVisible();
    const dayExportButton = page.getByRole("button", { name: "Descargar CSV", exact: true });
    await expect(dayExportButton).toBeVisible();
    await expect(dayExportButton).toBeEnabled();

    const [dayDownload] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      dayExportButton.click(),
    ]);
    expect(dayDownload.suggestedFilename()).toMatch(/^day-summary_.+\.csv$/u);
    await dayDownload.cancel();
  }
});
