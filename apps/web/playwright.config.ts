import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const AUTH_FILE = "playwright/.auth/user.json";
const storageState = existsSync(AUTH_FILE) ? AUTH_FILE : undefined;
// El KDS sirve su propia build de Vite; CI lo levanta antes de la spec @kds.
const KDS_BASE_URL = process.env.E2E_KDS_URL ?? "http://127.0.0.1:4174";
// Local sessions use the installed Google Chrome. CI has Playwright's bundled chromium only, so it
// sets PLAYWRIGHT_CHANNEL=chromium and the projects drop the `channel` option entirely.
const requestedChannel = process.env.PLAYWRIGHT_CHANNEL ?? "chrome";
const browserChannel = requestedChannel === "chromium" ? undefined : requestedChannel;
const channelUse = browserChannel === undefined ? {} : { channel: browserChannel };

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  timeout: 90_000,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8082",
    ...channelUse,
    locale: "es-MX",
    timezoneId: "America/Mexico_City",
    // Las fotos del menú se sirven desde el Supabase hospedado; el stack local usa un stub con
    // certificado autofirmado y CI opta por confiar en él para poder ver el `img` renderizado.
    ...(process.env.E2E_IGNORE_HTTPS_ERRORS === "1" ? { ignoreHTTPSErrors: true } : {}),
    // Sobre el paquete instalado el certificado es la CA propia del gateway: ignoreHTTPSErrors
    // cubre las peticiones de la página, pero Chromium valida aparte el script del service worker
    // y deja "An SSL certificate error occurred when fetching the script" en consola. La jornada
    // OL-81 no prueba la PWA offline, así que el job bloquea el registro del worker.
    ...(process.env.E2E_BLOCK_SERVICE_WORKERS === "1" ? { serviceWorkers: "block" as const } : {}),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    ...(storageState === undefined ? {} : { storageState }),
  },
  projects: [
    { name: "desktop", grepInvert: /@offline|@kds/, use: { ...devices["Desktop Chrome"], ...channelUse, viewport: { width: 1366, height: 800 } } },
    { name: "mobile", grepInvert: /@offline|@desktop-only|@kds/, use: { ...devices["Pixel 7"], ...channelUse, viewport: { width: 390, height: 844 } } },
    { name: "offline", grep: /@offline/, use: { ...devices["Desktop Chrome"], ...channelUse, viewport: { width: 1366, height: 800 } } },
    {
      name: "kds",
      grep: /@kds/,
      use: {
        ...devices["Desktop Chrome"], ...channelUse,
        baseURL: KDS_BASE_URL,
        // El Auth stub del stack usa un certificado autofirmado en https://127.0.0.1.
        ignoreHTTPSErrors: true,
        viewport: { width: 1366, height: 800 },
      },
    },
  ],
});
