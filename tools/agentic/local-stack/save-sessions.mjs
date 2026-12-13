import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(resolve('apps/web/package.json'));
const { chromium } = require('@playwright/test');
const state = JSON.parse(readFileSync(resolve('.harness/state/tmp/local-stack/stack.json'), 'utf8'));
const dir = resolve('apps/web/playwright/.auth'); mkdirSync(dir, { recursive: true });
// Local runs use the installed Google Chrome; CI installs Playwright's bundled chromium.
const channel = process.env.PLAYWRIGHT_CHANNEL ?? 'chrome';
const browser = await chromium.launch(channel === 'chromium' ? { headless: true } : { channel, headless: true });
try {
  for (const [name, file] of [['manager', 'user.json'], ['auditor', 'readonly.json'], ['courier', 'courier.json']]) {
    const credential = state.credentials.find(c => c.name === name);
    if (!credential) throw new Error(`Missing ${name} fixture`);
    const context = await browser.newContext({ baseURL: state.webUrl, locale: 'es-MX', timezoneId: 'America/Mexico_City' });
    try {
      const page = await context.newPage();
      await page.goto('/login');
      await page.locator('input[name=email]').fill(credential.email);
      await page.locator('input[name=password]').fill(credential.password);
      await page.locator('form button[type=submit], form button:not([type])').first().click();
      await page.waitForURL(/\/app(?:\/|\?|$)/, { timeout: 30000 });
      const branchHeading = page.getByRole('heading', { name: 'Elige tu sucursal' });
      await branchHeading.waitFor({ state: 'visible', timeout: 10000 }).catch(() => undefined);
      if (await branchHeading.isVisible()) {
        await page.getByLabel(/http-flow branch A/).check();
        await page.getByRole('button', { name: 'Confirmar sucursal' }).click();
        await page.getByRole('heading', { name: 'Elige tu sucursal' }).waitFor({ state: 'hidden', timeout: 30000 });
      }
      await context.storageState({ path: join(dir, file) });
    } finally { await context.close(); }
  }
  console.log(`sessions ok user=${join(dir, 'user.json')} readonly=${join(dir, 'readonly.json')}`);
} finally { await browser.close(); }
