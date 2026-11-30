import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Locator } from "@playwright/test";

import { assertBranchState, expectAuthenticated, expectFinalRoute } from "../helpers.ts";
import { assertVisualUi, trackVisualUi } from "./assert-ui.ts";

// Pase visual de `/app/customers` (sección de segmentos) en escritorio y móvil.
// Gated por E2E_VISUAL=1 porque necesita el stack local y la sesión guardada con `pnpm e2e:auth`.
test.skip(!process.env.E2E_VISUAL, "requiere E2E_VISUAL=1 y entorno local");

const ROUTE = "/app/customers";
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

const SEGMENT_FILTERS = ["Todos", "Nuevos", "Recurrentes", "Inactivos"] as const;
const TABLE_HEADERS = ["Cliente", "Segmento", "Pedidos", "Gasto", "Última compra", "Canal"] as const;

async function readRowSignatures(section: Locator): Promise<readonly string[]> {
  const rows = section.locator("tbody tr");
  const count = await rows.count();
  const signatures: string[] = [];
  for (let i = 0; i < count; i += 1) {
    signatures.push((await rows.nth(i).innerText()).replace(/\s+/gu, " ").trim());
  }
  return signatures;
}

test("clientes /app/customers: segmentos, filtro en servidor y paginación sin duplicados", async ({ page }) => {
  const project = test.info().project.name;
  const viewport = VIEWPORTS[project];
  test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
  if (viewport === undefined) return;
  await page.setViewportSize(viewport);
  trackVisualUi(page);

  await page.goto(ROUTE);
  expectAuthenticated(page, ROUTE);
  expectFinalRoute(page, ROUTE);
  await assertBranchState(page, ROUTE);

  const heading = page.getByRole("heading", { level: 2, name: "Segmentos de clientes", exact: true });
  await expect(heading).toBeVisible();
  const section = page.getByRole("region", { name: "Segmentos de clientes", exact: true });
  await expect(section).toBeVisible();

  const restrictedNotice = section.getByText("Tu rol no permite consultar los importes de gasto por cliente.", { exact: true });
  if (await restrictedNotice.isVisible().catch(() => false)) {
    test.info().annotations.push({ type: "restricted-money", description: "true" });
    const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
    mkdirSync(captureDir, { recursive: true });
    await page.screenshot({ path: resolve(captureDir, `customers-segments-${project}.png`), fullPage: true, caret: "initial" });
    await assertVisualUi(page, `customers-segments-${project}`, { captureDir: CAPTURE_DIR });
    return;
  }

  test.info().annotations.push({ type: "restricted-money", description: "false" });
  const filterGroup = section.getByRole("group", { name: "Filtrar por segmento", exact: true });
  await expect(filterGroup).toBeVisible();
  for (const label of SEGMENT_FILTERS) {
    const button = filterGroup.getByRole("button", { name: label, exact: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();
    await expect(button).toHaveClass(/\bmin-h-11\b/u);
  }

  const table = section.getByRole("table");
  const emptyNotice = section.getByText("No hay clientes en este segmento para el periodo", { exact: true });
  if (await table.isVisible().catch(() => false)) {
    for (const header of TABLE_HEADERS) {
      await expect(table.getByRole("columnheader", { name: header, exact: true })).toBeVisible();
    }
  } else {
    await expect(emptyNotice).toBeVisible();
  }

  const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
  mkdirSync(captureDir, { recursive: true });
  await page.screenshot({ path: resolve(captureDir, `customers-segments-${project}.png`), fullPage: true, caret: "initial" });
  await assertVisualUi(page, `customers-segments-${project}`, { captureDir: CAPTURE_DIR });

  // Si hay cursor en «Todos», comprobamos «Cargar más» sin filas duplicadas.
  const loadMoreTodos = section.getByRole("button", { name: "Cargar más", exact: true });
  if (await loadMoreTodos.isVisible().catch(() => false)) {
    await expect(loadMoreTodos).toHaveClass(/\bmin-h-11\b/u);
    const before = await readRowSignatures(section);
    await loadMoreTodos.click();
    await expect(section).toHaveAttribute("aria-busy", "false");
    await expect(section.getByRole("alert")).toHaveCount(0);
    const after = await readRowSignatures(section);
    expect(after.length).toBeGreaterThan(before.length);
    expect(new Set(after).size).toBe(after.length);
    test.info().annotations.push({ type: "load-more-todos", description: `${before.length}->${after.length}` });
  } else {
    test.info().annotations.push({ type: "load-more-todos", description: "sin cursor" });
  }

  // Filtro en servidor: «Nuevos».
  const nuevosButton = filterGroup.getByRole("button", { name: "Nuevos", exact: true });
  await nuevosButton.click();
  await expect(nuevosButton).toHaveAttribute("aria-pressed", "true");
  await expect(section).toHaveAttribute("aria-busy", "false");
  await expect(section.getByRole("alert")).toHaveCount(0);

  if (await table.isVisible().catch(() => false)) {
    const loadMoreNuevos = section.getByRole("button", { name: "Cargar más", exact: true });
    if (await loadMoreNuevos.isVisible().catch(() => false)) {
      await expect(loadMoreNuevos).toHaveClass(/\bmin-h-11\b/u);
      const before = await readRowSignatures(section);
      await loadMoreNuevos.click();
      await expect(section).toHaveAttribute("aria-busy", "false");
      await expect(section.getByRole("alert")).toHaveCount(0);
      const after = await readRowSignatures(section);
      expect(after.length).toBeGreaterThan(before.length);
      expect(new Set(after).size).toBe(after.length);
    }
  } else {
    await expect(emptyNotice).toBeVisible();
  }

  await assertVisualUi(page, `customers-segments-${project}-nuevos`, { captureDir: CAPTURE_DIR });
});
