// OL-73: smoke del compose selfhost con Playwright (login -> orden -> cobre en efectivo).
// Se ejecuta desde la raíz del repo después de `pnpm install` y de instalar Chromium.
// Resuelve @playwright/test desde apps/web para no depender de un node_modules raíz.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const requireFromWeb = createRequire(path.resolve(process.env.COMPOSE_SMOKE_WEB_PACKAGE ?? "apps/web/package.json"));
const { chromium } = requireFromWeb("@playwright/test");

const baseURL = (process.env.COMPOSE_SMOKE_BASE_URL ?? "https://superrestaurant.localhost:8443").replace(/\/+$/u, "");
const email = process.env.COMPOSE_SMOKE_EMAIL;
const password = process.env.COMPOSE_SMOKE_PASSWORD;
const artifactsDir = process.env.COMPOSE_SMOKE_ARTIFACTS ?? "e2e/compose-smoke/test-results";

if (typeof email !== "string" || email.trim() === "") throw new Error("COMPOSE_SMOKE_EMAIL is required");
if (typeof password !== "string" || password === "") throw new Error("COMPOSE_SMOKE_PASSWORD is required");

function step(name) {
  console.log(`[compose-smoke] ${name}`);
}

// URL sin query ni fragmento, para poder registrar peticiones/fallos sin filtrar parámetros.
function withoutQuery(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return String(rawUrl).split(/[?#]/u)[0];
  }
}

async function gotoStable(page, url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      return;
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("ERR_ABORTED") || attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError;
}

async function ensureBranch(page) {
  const branchHeading = page.getByRole("heading", { name: "Elige tu sucursal", exact: true });
  const stateHandle = await page.waitForFunction(
    () => {
      const text = document.body.innerText;
      if (text.includes("Elige tu sucursal")) return "prompt";
      if (!text.includes("Sin sucursal") && text.includes("Sucursal activa")) return "active";
      return false;
    },
    undefined,
    { timeout: 90_000 },
  );
  const state = await stateHandle.jsonValue();
  if (state !== "prompt") return;

  await Promise.all([
    branchHeading.waitFor({ state: "hidden", timeout: 90_000 }),
    page.waitForFunction(() => !document.body.innerText.includes("Sin sucursal"), undefined, { timeout: 90_000 }),
    page.getByRole("button", { name: "Confirmar sucursal", exact: true }).click(),
  ]);
}

async function waitForEnabled(locator, timeout) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (await locator.isVisible() && await locator.isEnabled()) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const detail = lastError === undefined ? "" : `: ${lastError instanceof Error ? lastError.message : String(lastError)}`;
  throw new Error(`El control no quedó visible y habilitado en ${timeout} ms${detail}`);
}

async function main() {
  mkdirSync(artifactsDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    locale: "es-MX",
    timezoneId: "America/Hermosillo",
    viewport: { height: 800, width: 1366 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  // Diagnóstico de red: sólo método, status, URL sin query y, para 404/409/429 JSON, un extracto del cuerpo.
  const httpErrors = [];
  const pendingBodyReads = [];
  page.on("response", (response) => {
    const status = response.status();
    if (status < 400 || httpErrors.length >= 200) return;
    const request = response.request();
    const entry = {
      method: request.method(),
      status,
      ts: new Date().toISOString(),
      url: withoutQuery(response.url()),
    };
    httpErrors.push(entry);
    if (status === 404 || status === 409 || status === 429) {
      const contentType = response.headers()["content-type"] ?? "";
      if (contentType.includes("json")) {
        pendingBodyReads.push(
          response
            .text()
            .then((body) => {
              entry.body = body.slice(0, 200);
            })
            .catch(() => {
              entry.body = "";
            }),
        );
      }
    }
  });

  const requestFailures = [];
  page.on("requestfailed", (request) => {
    const failure = request.failure();
    requestFailures.push({
      method: request.method(),
      ts: new Date().toISOString(),
      url: withoutQuery(request.url()),
      error: failure === null ? "" : failure.errorText,
    });
  });
  try {
    step("iniciar sesión");
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.locator('input[name="email"]').waitFor({ state: "visible", timeout: 60_000 });
    await page.locator('input[name="email"]').fill(email);
    await page.locator('input[name="password"]').fill(password);
    await Promise.all([
      page.waitForURL(/\/app(?:\/|\?|$)/u, { timeout: 90_000 }),
      page.getByRole("button", { name: "Iniciar sesión", exact: true }).click(),
    ]);

    step("confirmar sucursal si la app la pide");
    await gotoStable(page, "/app");
    // La app monta dos nav con la misma etiqueta (barra lateral sm+ y barra inferior móvil);
    // sólo una es visible por viewport, así que se filtra por :visible para evitar strict mode.
    const mainNav = page.locator('nav[aria-label="Navegación principal"]:visible').first();
    await ensureBranch(page);
    await mainNav.waitFor({ state: "visible", timeout: 60_000 });

    step("abrir caja");
    await gotoStable(page, "/app/caja");
    await ensureBranch(page);
    // El panel de apertura y la vista de cobro llegan tras las lecturas del servidor: esperar el
    // encabezado evita que un `isVisible()` prematuro deje la caja cerrada y el cobro sin montar.
    const openPanel = page.getByRole("heading", { name: "Abre la caja para cobrar", exact: true });
    const openRegister = page.getByRole("button", { name: "Abrir caja", exact: true });
    const payableOrders = page.getByRole("heading", { name: "Órdenes por cobrar", exact: true });
    await openPanel.or(payableOrders).first().waitFor({ state: "visible", timeout: 60_000 });
    if (await openPanel.isVisible().catch(() => false)) {
      await Promise.all([
        page.waitForURL(/cashStatus=opened/u, { timeout: 90_000 }),
        openRegister.click(),
      ]);
      await payableOrders.waitFor({ state: "visible", timeout: 60_000 });
    }

    step("crear orden de mostrador");
    await gotoStable(page, "/app/capture");
    await ensureBranch(page);
    const originChooser = page.getByTestId("capture-origin-chooser");
    if (await originChooser.isVisible().catch(() => false)) await page.getByTestId("capture-origin-skip").click();
    await page.getByLabel("Cliente y canal de la captura").waitFor({ state: "visible", timeout: 60_000 });
    await page.getByLabel("Cumplimiento", { exact: true }).selectOption("counter");
    await page.getByRole("button", { name: "Nueva captura", exact: true }).click();
    await page.getByText("Borrador abierto.", { exact: true }).waitFor({ timeout: 60_000 });

    const search = page.getByLabel("Buscar producto", { exact: true });
    await search.fill("Pizza de prueba");
    const tile = page.getByTestId("capture-menu").getByRole("button", { name: /Pizza de prueba/u }).first();
    await tile.waitFor({ state: "visible", timeout: 30_000 });
    await tile.click();
    const sheet = page.getByRole("dialog");
    await sheet.waitFor({ state: "visible", timeout: 30_000 });
    await sheet.getByRole("button", { name: /^Grande/u }).click();
    await sheet.locator("footer").getByRole("button", { name: /^Agregar/u }).click();
    await sheet.waitFor({ state: "hidden", timeout: 30_000 });

    await page.getByRole("button", { name: "Convertir captura en orden", exact: true }).click();
    const confirmed = page.getByTestId("confirmed-capture");
    await confirmed.waitFor({ state: "visible", timeout: 90_000 });
    const orderLink = confirmed.locator('a[href*="orderId="]').first();
    await orderLink.waitFor({ state: "visible", timeout: 30_000 });
    const href = await orderLink.getAttribute("href");
    const orderId = href === null ? null : new URL(href, `${baseURL}/`).searchParams.get("orderId");
    if (orderId === null || orderId === "") throw new Error("La captura confirmada no expuso orderId");
    step(`orden creada: ${orderId}`);

    // La captura confirmada materializa una orden `draft`: sólo pasa a `open` (y por tanto a ser
    // cobrable) al enviarla a cocina. Sin este paso GET /payments/checkout responde 409 y la caja
    // muestra "No se pudo cargar esa cuenta".
    step("enviar la orden a cocina");
    const sendKitchen = page.getByRole("button", { name: "Enviar a cocina", exact: true });
    await sendKitchen.waitFor({ state: "visible", timeout: 60_000 });
    await sendKitchen.click();
    await page.getByText(/^Enviada a cocina/u).waitFor({ state: "visible", timeout: 60_000 });

    step("cobrar en efectivo");
    await page.goto(`/app/caja?orderId=${encodeURIComponent(orderId)}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Cobrar cuenta", exact: true }).waitFor({ timeout: 60_000 });
    // El panel arranca en efectivo, pero se asegura el método antes de pedir el monto exacto.
    await page.getByRole("button", { name: /^Efectivo/u }).click();
    const exactButton = page.getByRole("button", { name: "Exacto", exact: true });
    await waitForEnabled(exactButton, 30_000);
    await exactButton.click();
    await page.getByText(/Cambio después de propina/u).waitFor({ state: "visible", timeout: 30_000 });
    await page.getByRole("button", { name: "Cobrar", exact: true }).click();
    await page.getByText(/Cobro registrado|Recibo no disponible/u).first().waitFor({ state: "visible", timeout: 45_000 });

    if (pageErrors.length > 0) throw new Error(`pageerror en el navegador: ${pageErrors.join(" | ")}`);
    step("smoke completo: login, orden y cobro en efectivo");
  } catch (error) {
    const screenshot = path.join(artifactsDir, `failure-${Date.now()}.png`);
    await page.screenshot({ fullPage: true, path: screenshot }).catch(() => undefined);
    await Promise.all(pendingBodyReads).catch(() => undefined);

    const bodyText = await page
      .locator("body")
      .innerText()
      .catch((e) => "<innerText falló: " + e.message + ">");
    console.error(`[compose-smoke] falló; captura en ${screenshot}`);
    console.error(`[compose-smoke] texto visible:\n${bodyText.slice(0, 4000)}`);
    console.error(`[compose-smoke] URL actual: ${withoutQuery(page.url())}`);
    console.error(`[compose-smoke] respuestas >= 400 (${httpErrors.length}):`);
    for (const entry of httpErrors) console.error(JSON.stringify(entry));
    console.error(`[compose-smoke] peticiones fallidas (${requestFailures.length}):`);
    for (const entry of requestFailures) console.error(JSON.stringify(entry));
    throw error;
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

main().catch((error) => {
  console.error(`[compose-smoke] ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.stack !== undefined) console.error(error.stack.split("\n").slice(0, 8).join("\n"));
  process.exitCode = 1;
});
