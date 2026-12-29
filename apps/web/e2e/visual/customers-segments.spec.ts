import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, type Locator } from "@playwright/test";

import { assertBranchState, expectAuthenticated, expectFinalRoute } from "../helpers.ts";
import { assertVisualUi, trackVisualUi } from "./assert-ui.ts";

// Pase visual de `/app/customers` (sección de segmentos) en escritorio y móvil.
// Gated por E2E_VISUAL=1 porque necesita el stack local y la sesión guardada con `pnpm e2e:auth`.
test.skip(!process.env.E2E_VISUAL, "requiere E2E_VISUAL=1 y entorno local");

const ROUTE = "/app/customers";
const CAPTURE_DIR = "docs/agentic/visual-2026-12-01";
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

// Siembra del stack local: `node tools/agentic/local-stack/seed-segments.mjs` tras `start.mjs`.
const SEED_PATH = resolve(REPO_ROOT, ".harness/state/tmp/local-stack/seed.json");

interface SeedCustomers {
  readonly named: Readonly<Record<"inactivo" | "nuevo" | "pagina2" | "recurrente" | "sinPedidos", string>>;
}

function readSeed(): SeedCustomers | undefined {
  try {
    return JSON.parse(readFileSync(SEED_PATH, "utf8")) as SeedCustomers;
  } catch {
    return undefined;
  }
}

const ACTIVITY_TITLE = "Actividad del cliente";
const UNDETERMINED = "No se pudo determinar el resumen del periodo.";
const EMPTY_SUMMARY = "Sin actividad segmentable en el periodo.";

test("clientes: resumen del periodo por segmento, cliente en la página 2 y estado no determinado", async ({ page }) => {
  test.setTimeout(240_000);
  const seed = readSeed();
  test.skip(seed === undefined, `siembra el stack local con node tools/agentic/local-stack/seed-segments.mjs (falta ${SEED_PATH})`);
  if (seed === undefined) return;
  const project = test.info().project.name;
  const viewport = VIEWPORTS[project];
  test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
  if (viewport === undefined) return;
  await page.setViewportSize(viewport);
  // El stack local no siembra `app.sync_devices`; el registro de dispositivo responde 403 y no es objeto de este pase.
  await page.route("**/api/sync/devices", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{\"status\":\"active\"}" }));
  trackVisualUi(page);
  const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
  mkdirSync(captureDir, { recursive: true });

  const waitForPanelState = async (customerId: string, expected: string): Promise<Locator> => {
    // El API limita `/access/branch` a 60 por minuto y token; este pase abre varias fichas seguidas y el
    // recorrido del resumen pide hasta 5 páginas. Reintentar con pausa evita falsos negativos del entorno.
    for (let attempt = 1; ; attempt += 1) {
      await page.goto(`${ROUTE}?customerId=${customerId}`);
      expectAuthenticated(page, ROUTE);
      expectFinalRoute(page, ROUTE);
      const panel = page.getByRole("region", { name: ACTIVITY_TITLE, exact: true });
      try {
        await expect(panel).toBeVisible({ timeout: 25_000 });
        await panel.getByRole("tab", { name: "Historial", exact: true }).click();
        await expect(panel.getByText(expected, { exact: true }).first()).toBeVisible({ timeout: 40_000 });
        return panel;
      } catch (error: unknown) {
        if (attempt >= 3) throw error;
        await page.waitForTimeout(20_000);
      }
    }
  };

  const found = async (name: "inactivo" | "nuevo" | "pagina2" | "recurrente", segment: string, orders: string, shot: string): Promise<void> => {
    const panel = await waitForPanelState(seed.named[name], segment);
    await expect(panel.locator("strong").first()).toHaveText(orders, { timeout: 10_000 });
    await expect(panel.getByText("$", { exact: false }).first()).toBeVisible();
    await page.screenshot({ path: resolve(captureDir, `customer-summary-${shot}-${project}.png`), fullPage: true, caret: "initial" });
    await assertVisualUi(page, `customer-summary-${shot}-${project}`, { captureDir: CAPTURE_DIR });
    await page.waitForTimeout(1500);
  };

  // Sin pedidos y con más de 1 000 clientes segmentables: el tope de 5 páginas se agota y no es «sin actividad».
  const empty = await waitForPanelState(seed.named.sinPedidos, UNDETERMINED);
  await expect(empty.getByRole("button", { name: "Reintentar", exact: true })).toBeVisible();
  await expect(page.getByText(EMPTY_SUMMARY, { exact: true })).toHaveCount(0);
  await page.screenshot({ path: resolve(captureDir, `customer-summary-undetermined-${project}.png`), fullPage: true, caret: "initial" });
  await assertVisualUi(page, `customer-summary-undetermined-${project}`, { captureDir: CAPTURE_DIR });

  // Un cliente por segmento; `pagina2` vive más allá de la primera página de 200 y aun así debe encontrarse.
  await found("nuevo", "Nuevo", "1", "nuevo");
  await found("recurrente", "Recurrente", "3", "recurrente");
  await found("inactivo", "Inactivo", "0", "inactivo");
  await found("pagina2", "Nuevo", "1", "pagina2");
});

test.describe("solo lectura (auditor) en clientes: sin importes", () => {
  const readonlyAuth = process.env.E2E_READONLY_AUTH;
  test.use({ storageState: readonlyAuth });
  test.skip(
    readonlyAuth === undefined || readonlyAuth === "",
    "define E2E_READONLY_AUTH con la ruta a playwright/.auth/readonly.json; ver tools/agentic/local-stack/README.md",
  );

  test("la tabla de segmentos y la ficha no muestran importes", async ({ page }) => {
    const seed = readSeed();
    test.skip(seed === undefined, "falta la siembra del stack local (seed.json)");
    if (seed === undefined) return;
    const project = test.info().project.name;
    const viewport = VIEWPORTS[project];
    test.skip(viewport === undefined, `el proyecto ${project} no mide esta pantalla`);
    if (viewport === undefined) return;
    await page.setViewportSize(viewport);
    await page.route("**/api/sync/devices", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{\"status\":\"active\"}" }));
    const tracker = trackVisualUi(page);
    const captureDir = resolve(REPO_ROOT, CAPTURE_DIR);
    mkdirSync(captureDir, { recursive: true });

    await page.goto(ROUTE);
    expectAuthenticated(page, ROUTE);
    expectFinalRoute(page, ROUTE);
    await assertBranchState(page, ROUTE);
    const section = page.getByRole("region", { name: "Segmentos de clientes", exact: true });
    await expect(section.getByText("Los importes no están disponibles para tu rol.", { exact: true })).toBeVisible();
    await expect(section.getByText("$", { exact: false })).toHaveCount(0);
    await page.screenshot({ path: resolve(captureDir, `customers-segments-readonly-${project}.png`), fullPage: true, caret: "initial" });
    await assertVisualUi(page, `customers-segments-readonly-${project}`, { captureDir: CAPTURE_DIR });

    // El auditor no puede abrir la ficha (sin customers.read): la privacidad es más fuerte que ocultar importes.
    await expect(page.getByText("Tu rol no permite consultar ni modificar clientes.", { exact: false })).toBeVisible();
    await expect(page.getByText("Ficha del cliente", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: resolve(captureDir, `customer-summary-readonly-${project}.png`), fullPage: true, caret: "initial" });
    await assertVisualUi(page, `customer-summary-readonly-${project}`, { captureDir: CAPTURE_DIR });

    expect(tracker.consoleErrors, "alertas de consola").toEqual([]);
    expect(tracker.dialogCalls, "diálogos nativos").toEqual([]);
  });
});

