import assert from "node:assert/strict";
import test from "node:test";

import { CUSTOMER_CONSENT_TEXTS, type BranchScope, type CustomerConsentStateV1 } from "@super-restaurant/shared-types";

import {
  CONSENT_CHANNEL_LABELS,
  buildConsentCommand,
  buildConsentView,
  normalizeConsentReason,
  readCustomerConsents,
  recordCustomerConsent,
} from "./customer-consents";

const RESTAURANT_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";
const CUSTOMER_ID = "33333333-3333-4333-8333-333333333333";
const EVENT_ID = "44444444-4444-4444-8444-444444444444";
const SCOPE = Object.freeze({ branchId: BRANCH_ID, restaurantId: RESTAURANT_ID }) as unknown as BranchScope;
const CURSOR = `v1|2026-12-12T09:00:01.000000Z|${EVENT_ID}`;

function statePayload(): Record<string, unknown> {
  return {
    channels: [
      { channel: "marketing_email", state: "granted", allowed: true, textVersion: "1", occurredAt: "2026-12-12T10:00:00.000Z", receivedAt: "2026-12-12T10:00:01.000Z" },
      { channel: "marketing_sms", state: null, allowed: false, textVersion: null, occurredAt: null, receivedAt: null },
      { channel: "marketing_whatsapp", state: "revoked", allowed: false, textVersion: "1", occurredAt: "2026-12-12T09:00:00.000Z", receivedAt: "2026-12-12T09:00:01.000Z" },
    ],
    customerId: CUSTOMER_ID,
    events: [
      { id: EVENT_ID, channel: "marketing_email", state: "granted", allowed: true, textVersion: "1",
        textHash: CUSTOMER_CONSENT_TEXTS.marketing_email.sha256, actorId: EVENT_ID, deviceId: EVENT_ID,
        occurredAt: "2026-12-12T10:00:00.000Z", receivedAt: "2026-12-12T10:00:01.000Z",
        idempotencyKey: EVENT_ID, reason: null },
      { id: "55555555-5555-4555-8555-555555555555", channel: "marketing_whatsapp", state: "revoked", allowed: false,
        textVersion: "1", textHash: CUSTOMER_CONSENT_TEXTS.marketing_whatsapp.sha256, actorId: EVENT_ID, deviceId: EVENT_ID,
        occurredAt: "2026-12-12T09:00:00.000Z", receivedAt: "2026-12-12T09:00:01.000Z",
        idempotencyKey: "66666666-6666-4666-8666-666666666666", reason: "Pidió no recibir mensajes" },
    ],
    nextCursor: CURSOR,
    restaurantId: RESTAURANT_ID,
    schemaVersion: 1,
    status: "ok",
  };
}

function mutationPayload(state: "granted" | "revoked"): Record<string, unknown> {
  return {
    allowed: state === "granted", channel: "marketing_email", customerId: CUSTOMER_ID, eventId: EVENT_ID,
    occurredAt: "2026-12-12T10:00:00.000Z", reason: state === "revoked" ? "Pidió no recibir mensajes" : null,
    receivedAt: "2026-12-12T10:00:01.000Z", restaurantId: RESTAURANT_ID, schemaVersion: 1, state, status: "ok",
    textHash: CUSTOMER_CONSENT_TEXTS.marketing_email.sha256, textVersion: "1",
  };
}

function stubFetch(handler: (url: URL, init: RequestInit | undefined) => Response): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => handler(new URL(String(input)), init)) as typeof fetch;
  return () => { globalThis.fetch = original; };
}

test("buildConsentView keeps the three channels in catalog order with server state", () => {
  const page = statePayload() as unknown as CustomerConsentStateV1;
  const view = buildConsentView(page, "UTC");
  assert.deepEqual(view.channels.map((channel) => channel.label), [
    CONSENT_CHANNEL_LABELS.marketing_email,
    CONSENT_CHANNEL_LABELS.marketing_whatsapp,
    CONSENT_CHANNEL_LABELS.marketing_sms,
  ]);
  assert.deepEqual(view.channels.map((channel) => channel.contactable), [true, false, false]);
  assert.deepEqual(view.channels.map((channel) => channel.statusLabel), ["Autorizado", "Revocado", "Sin consentimiento"]);
  assert.match(view.channels[0]?.lastEventAt ?? "", /2026/u);
  assert.equal(view.channels[2]?.lastEventAt, "—");
  assert.equal(view.channels[0]?.text, CUSTOMER_CONSENT_TEXTS.marketing_email.text);
  assert.equal(view.empty, false);
  assert.equal(view.events.length, 2);
  assert.equal(view.events[1]?.reason, "Pidió no recibir mensajes");
  assert.equal(view.events[1]?.textLabel, "Texto v1");
  assert.equal(view.nextCursor, CURSOR);
});

test("buildConsentView marks empty history pages", () => {
  const page = { ...statePayload(), events: [] } as unknown as CustomerConsentStateV1;
  const view = buildConsentView(page);
  assert.equal(view.empty, true);
  assert.equal(view.events.length, 0);
});

test("normalizeConsentReason trims and rejects empty, long or control reasons", () => {
  assert.deepEqual(normalizeConsentReason("  Pidió no recibir mensajes  "), { ok: true, reason: "Pidió no recibir mensajes" });
  const empty = normalizeConsentReason("   ");
  assert.equal(empty.ok, false);
  assert.equal(normalizeConsentReason("x".repeat(200)).ok, true);
  assert.equal(normalizeConsentReason("x".repeat(201)).ok, false);
  assert.equal(normalizeConsentReason("dos\nlíneas").ok, false);
  assert.equal(normalizeConsentReason(42).ok, false);
});

test("buildConsentCommand binds the catalog text version and hash per channel", () => {
  const command = buildConsentCommand({
    channel: "marketing_whatsapp",
    customerId: CUSTOMER_ID,
    deviceId: EVENT_ID,
    idempotencyKey: EVENT_ID,
    occurredAt: "2026-12-12T10:00:00.000Z",
    scope: SCOPE,
    state: "granted",
  });
  assert.equal(command.textVersion, CUSTOMER_CONSENT_TEXTS.marketing_whatsapp.version);
  assert.equal(command.textHash, CUSTOMER_CONSENT_TEXTS.marketing_whatsapp.sha256);
  assert.equal(command.restaurantId, RESTAURANT_ID);
  assert.equal(command.reason, null);
  assert.equal(Object.isFrozen(command), true);

  const revoked = buildConsentCommand({
    channel: "marketing_sms",
    customerId: CUSTOMER_ID,
    deviceId: EVENT_ID,
    idempotencyKey: EVENT_ID,
    occurredAt: "2026-12-12T10:00:00.000Z",
    reason: "  Sin autorización  ",
    scope: SCOPE,
    state: "revoked",
  });
  assert.equal(revoked.reason, "Sin autorización");
});

test("readCustomerConsents sends scope, cursor and bearer token, then parses the page", async () => {
  let seenUrl: URL | undefined;
  let seenInit: RequestInit | undefined;
  const restore = stubFetch((url, init) => {
    seenUrl = url;
    seenInit = init;
    return new Response(JSON.stringify(statePayload()), { headers: { "content-type": "application/json" }, status: 200 });
  });
  try {
    const result = await readCustomerConsents("tok", "http://127.0.0.1:4000", RESTAURANT_ID, CUSTOMER_ID, CURSOR);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.value.customerId, CUSTOMER_ID);
      assert.equal(result.value.nextCursor, CURSOR);
    }
    assert.equal(seenUrl?.pathname, `/api/v1/customers/${CUSTOMER_ID}/consents`);
    assert.equal(seenUrl?.searchParams.get("restaurantId"), RESTAURANT_ID);
    assert.equal(seenUrl?.searchParams.get("cursor"), CURSOR);
    assert.equal(seenUrl?.searchParams.get("limit"), "20");
    assert.equal((seenInit?.headers as Record<string, string>).authorization, "Bearer tok");
  } finally {
    restore();
  }
});

test("readCustomerConsents fails closed on denial and on a foreign customer", async () => {
  const denied = stubFetch(() => new Response("{}", { status: 403 }));
  try {
    assert.deepEqual(await readCustomerConsents("tok", "http://127.0.0.1:4000", RESTAURANT_ID, CUSTOMER_ID, null), { error: "denied", ok: false });
  } finally { denied(); }

  const foreign = stubFetch(() => new Response(JSON.stringify({ ...statePayload(), customerId: EVENT_ID }), { status: 200 }));
  try {
    assert.deepEqual(await readCustomerConsents("tok", "http://127.0.0.1:4000", RESTAURANT_ID, CUSTOMER_ID, null), { error: "unavailable", ok: false });
  } finally { foreign(); }
});

test("recordCustomerConsent fails closed before calling the API with an invalid command", async () => {
  const restore = stubFetch(() => new Response("{}", { status: 200 }));
  try {
    const result = await recordCustomerConsent("tok", "http://127.0.0.1:4000", { state: "granted" });
    assert.deepEqual(result, { error: "invalid", ok: false });
  } finally { restore(); }
});

test("recordCustomerConsent posts the command and maps conflicts", async () => {
  const command = buildConsentCommand({
    channel: "marketing_email",
    customerId: CUSTOMER_ID,
    deviceId: EVENT_ID,
    idempotencyKey: EVENT_ID,
    occurredAt: "2026-12-12T10:00:00.000Z",
    scope: SCOPE,
    state: "granted",
  });

  let body: unknown;
  const ok = stubFetch((_url, init) => {
    body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
    return new Response(JSON.stringify(mutationPayload("granted")), { status: 200 });
  });
  try {
    const result = await recordCustomerConsent("tok", "http://127.0.0.1:4000", command);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.value.state, "granted");
    assert.equal((body as Record<string, unknown>).idempotencyKey, EVENT_ID);
  } finally { ok(); }

  const conflict = stubFetch(() => new Response("{}", { status: 409 }));
  try {
    assert.deepEqual(await recordCustomerConsent("tok", "http://127.0.0.1:4000", command), { error: "conflict", ok: false });
  } finally { conflict(); }
});

test("recordCustomerConsent tells a switched-off restaurant apart from a conflict", async () => {
  const command = buildConsentCommand({
    channel: "marketing_email", customerId: CUSTOMER_ID, deviceId: EVENT_ID, idempotencyKey: EVENT_ID,
    occurredAt: "2026-12-12T10:00:00.000Z", scope: SCOPE, state: "granted",
  });
  for (const [code, error] of [["CUSTOMER_CONSENT_DISABLED", "disabled"], ["CUSTOMER_CONSENT_CONFLICT", "conflict"]] as const) {
    const restore = stubFetch(() => new Response(JSON.stringify({ code }), { status: 409 }));
    try {
      assert.deepEqual(await recordCustomerConsent("tok", "http://127.0.0.1:4000", command), { error, ok: false });
    } finally { restore(); }
  }
});
