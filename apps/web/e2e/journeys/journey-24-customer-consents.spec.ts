import { randomUUID } from "node:crypto";

import { CUSTOMER_CONSENT_TEXTS } from "@super-restaurant/shared-types";
import type { Page } from "@playwright/test";

import type { JourneyApi } from "../fixtures/journey-api.ts";
import { beforeJourney, expect, test } from "../fixtures/journey-test.ts";
import { readStackState } from "../fixtures/stack-state.ts";
import { assertBranchState, expectAuthenticated, expectFinalRoute } from "../helpers.ts";
import { digitsFrom } from "../fixtures/journey-env.ts";

const CUSTOMERS_ROUTE = "/app/customers";
const PANEL = "Consentimiento de marketing";
const EMAIL = "Correo electrónico";
const WHATSAPP = "WhatsApp";
const NO_CONSENT = "Sin consentimiento";

async function openCustomerProfile(page: Page, customerId: string): Promise<void> {
  await page.goto(`${CUSTOMERS_ROUTE}?customerId=${customerId}`);
  expectAuthenticated(page, CUSTOMERS_ROUTE);
  expectFinalRoute(page, CUSTOMERS_ROUTE);
  await assertBranchState(page, CUSTOMERS_ROUTE);
}

function consentCommand(input: {
  readonly restaurantId: string;
  readonly customerId: string;
  readonly channel: "marketing_email" | "marketing_whatsapp";
  readonly state: "granted" | "revoked";
  readonly idempotencyKey: string;
  readonly reason: string | null;
}): Record<string, unknown> {
  const text = CUSTOMER_CONSENT_TEXTS[input.channel];
  return {
    channel: input.channel,
    customerId: input.customerId,
    deviceId: randomUUID(),
    idempotencyKey: input.idempotencyKey,
    occurredAt: new Date().toISOString(),
    reason: input.reason,
    restaurantId: input.restaurantId,
    schemaVersion: 1,
    state: input.state,
    textHash: text.sha256,
    textVersion: text.version,
  };
}

// `fetch` propio: el teardown puede correr después de cerrarse el fixture `request`.
async function consentSettingRequest(api: JourneyApi, operation: "read" | "set", body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(`${api.apiUrl}/customers/consent-setting/${operation}`, {
    method: "POST",
    headers: { authorization: `Bearer ${api.token}`, "content-type": "application/json" },
    body: JSON.stringify({ schemaVersion: 1, scope: { restaurantId: api.scope.restaurantId, branchId: api.scope.branchId }, ...body }),
  });
  expect(response.status, `interruptor de consentimiento (${operation})`).toBe(200);
  return await response.json() as Record<string, unknown>;
}

async function readConsentSetting(api: JourneyApi): Promise<boolean> {
  return (await consentSettingRequest(api, "read", {})).enabled === true;
}

async function setConsentSetting(api: JourneyApi, enabled: boolean): Promise<void> {
  await consentSettingRequest(api, "set", {
    enabled, eventId: randomUUID(), idempotencyKey: randomUUID(), deviceId: randomUUID(), occurredAt: new Date().toISOString(),
  });
}

// M-23: el endpoint HTTP de consentimiento (registro, replay idempotente, validación del motivo y
// denegación por rol) y su panel en la ficha del cliente, sobre el stack real.
test("M-23: consentimiento por HTTP y en la ficha del cliente", async ({ page, api, cleanup, request, runId }, testInfo) => {
  beforeJourney(testInfo);
  const stack = readStackState();
  test.skip(stack === undefined, "requiere el stack local con stack.json");
  if (stack === undefined) return;

  const postalCode = `5${digitsFrom(runId, 4)}`;
  const customer = await api.seedCustomer(runId, postalCode);
  const url = `${api.apiUrl}/customers/${customer.customerId}/consents`;
  const auth = { authorization: `Bearer ${api.token}` };
  const read = async (): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> => {
    const response = await request.get(`${url}?restaurantId=${api.scope.restaurantId}&limit=20`, { headers: auth });
    return { status: response.status(), body: await response.json() as Record<string, unknown> };
  };
  const record = async (body: Record<string, unknown>): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> => {
    const response = await request.post(url, { data: body, headers: auth });
    return { status: response.status(), body: await response.json() as Record<string, unknown> };
  };

  // El interruptor vale para todo el restaurante y nace apagado: se enciende para el journey y se
  // restaura en el teardown, también si la prueba falla.
  const previousSetting = await readConsentSetting(api);
  cleanup.add("restaurar el interruptor de consentimiento", () => setConsentSetting(api, previousSetting));
  await setConsentSetting(api, true);

  const initial = await read();
  expect(initial.status).toBe(200);
  expect(initial.body.status).toBe("ok");
  const initialChannels = initial.body.channels as readonly { readonly channel: string; readonly allowed: boolean }[];
  expect(initialChannels).toHaveLength(3);
  expect(initialChannels.every((channel) => channel.allowed === false)).toBe(true);
  expect(initial.body.events).toEqual([]);

  const grantKey = randomUUID();
  const grant = consentCommand({
    restaurantId: api.scope.restaurantId, customerId: customer.customerId,
    channel: "marketing_email", state: "granted", idempotencyKey: grantKey, reason: null,
  });
  const granted = await record(grant);
  expect(granted.status).toBe(200);
  expect(granted.body).toMatchObject({ status: "ok", channel: "marketing_email", state: "granted", allowed: true });

  // Un reintento con la misma clave es un éxito idempotente, no un 5xx: el contrato público no
  // distingue el replay y la UI debe poder confirmar que el consentimiento quedó guardado.
  const replay = await record(grant);
  expect(replay.status).toBe(200);
  expect(replay.body).toMatchObject({ status: "ok", eventId: granted.body.eventId, allowed: true });

  const revokeKey = randomUUID();
  const revokeWithoutReason = await record(consentCommand({
    restaurantId: api.scope.restaurantId, customerId: customer.customerId,
    channel: "marketing_email", state: "revoked", idempotencyKey: revokeKey, reason: null,
  }));
  expect(revokeWithoutReason.status).toBe(400);
  expect(revokeWithoutReason.body.code).toBe("CUSTOMER_CONSENT_REQUEST_REJECTED");

  const revoked = await record(consentCommand({
    restaurantId: api.scope.restaurantId, customerId: customer.customerId,
    channel: "marketing_email", state: "revoked", idempotencyKey: revokeKey, reason: "Solicitud del cliente",
  }));
  expect(revoked.status).toBe(200);
  expect(revoked.body).toMatchObject({ status: "ok", channel: "marketing_email", state: "revoked", allowed: false });

  const after = await read();
  expect(after.status).toBe(200);
  expect((after.body.events as readonly unknown[]).length).toBe(2);

  // Un rol de lectura recibe 403 del servidor, nunca datos del consentimiento.
  const viewer = stack.tokens.viewer;
  if (viewer !== undefined) {
    const denied = await request.get(`${url}?restaurantId=${api.scope.restaurantId}&limit=20`, {
      headers: { authorization: `Bearer ${viewer}` },
    });
    expect(denied.status()).toBe(403);
  }

  // UI: el panel muestra el estado vigente del servidor y permite otorgar y revocar con motivo.
  await openCustomerProfile(page, customer.customerId);
  const panel = page.getByRole("region", { name: PANEL, exact: true });
  await expect(panel).toBeVisible({ timeout: 20_000 });
  const channels = panel.locator("table").first();
  const emailCard = channels.locator("tbody tr").filter({ hasText: EMAIL });
  const whatsappCard = channels.locator("tbody tr").filter({ hasText: WHATSAPP });
  await expect(emailCard).toContainText("Revocado", { timeout: 20_000 });
  await expect(whatsappCard).toContainText(NO_CONSENT);
  const historyToggle = panel.getByRole("button", { name: /^Historial de consentimiento \(/u });
  await expect(historyToggle).toHaveAttribute("aria-expanded", "false");
  await historyToggle.click();
  await expect(historyToggle).toHaveAttribute("aria-expanded", "true");
  await expect(panel).toContainText("Texto v1");

  await whatsappCard.getByRole("button", { name: "Otorgar", exact: true }).click();
  await expect(whatsappCard.getByText("Autorizado", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(whatsappCard.getByRole("button", { name: "Revocar", exact: true })).toBeVisible();

  await whatsappCard.getByRole("button", { name: "Revocar", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: `Revocar consentimiento de ${WHATSAPP}`, exact: true });
  await expect(dialog).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Revocar y guardar", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Motivo de la revocación", { exact: true }).fill("El cliente pidió no recibir mensajes");
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(whatsappCard).toContainText("Revocado", { timeout: 20_000 });
  await expect(whatsappCard.getByRole("button", { name: "Otorgar", exact: true })).toBeVisible();
  await expect(panel).toContainText("Motivo: El cliente pidió no recibir mensajes");
  await expect(panel.getByRole("alert")).toHaveCount(0);
  test.info().annotations.push({ type: "consent-events", description: "grant+replay+revoke" });
});
