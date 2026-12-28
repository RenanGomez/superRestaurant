import {
  CUSTOMER_CONSENT_CHANNELS,
  CUSTOMER_CONSENT_TEXTS,
  parseCustomerConsentMutationResultV1,
  parseCustomerConsentStateV1,
  parseRecordCustomerConsentCommandV1,
  type BranchScope,
  type CustomerConsentChannelV1,
  type CustomerConsentEventV1,
  type CustomerConsentMutationResultV1,
  type CustomerConsentStateV1,
  type RecordCustomerConsentCommandV1,
} from "@super-restaurant/shared-types";

export const CONSENT_CHANNEL_LABELS: Readonly<Record<(typeof CUSTOMER_CONSENT_CHANNELS)[number], string>> = Object.freeze({
  marketing_email: "Correo electrónico",
  marketing_sms: "SMS",
  marketing_whatsapp: "WhatsApp",
});

export const CONSENT_STATE_LABELS = Object.freeze({ granted: "Autorizado", revoked: "Revocado" } as const);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CONTROL_PATTERN = /[\x00-\x1f\x7f]/u;

export type CustomerConsentFailure = "conflict" | "denied" | "disabled" | "invalid" | "unavailable";

export type CustomerConsentReadResult =
  | Readonly<{ readonly ok: true; readonly value: CustomerConsentStateV1 }>
  | Readonly<{ readonly ok: false; readonly error: CustomerConsentFailure }>;

export type CustomerConsentSaveResult =
  | Readonly<{ readonly ok: true; readonly value: CustomerConsentMutationResultV1 }>
  | Readonly<{ readonly ok: false; readonly error: CustomerConsentFailure }>;

export interface CustomerConsentChannelView {
  readonly channel: CustomerConsentChannelV1["channel"];
  readonly label: string;
  readonly statusLabel: string;
  readonly state: CustomerConsentEventV1["state"] | null;
  readonly contactable: boolean;
  readonly lastEventAt: string;
  readonly text: string;
}

export interface CustomerConsentEventView {
  readonly id: string;
  readonly channel: CustomerConsentChannelV1["channel"];
  readonly channelLabel: string;
  readonly state: CustomerConsentEventV1["state"];
  readonly stateLabel: string;
  readonly registeredAt: string;
  readonly textLabel: string;
  readonly reason: string | null;
}

export interface CustomerConsentView {
  readonly channels: readonly CustomerConsentChannelView[];
  readonly events: readonly CustomerConsentEventView[];
  readonly empty: boolean;
  readonly nextCursor: string | null;
}

/** Pure formatting of a server timestamp; the zone is optional and never changes the value. */
export function formatConsentDateTime(value: string | null, timeZone?: string): string {
  if (value === null) return "—";
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value));
}

/** Pure registry view: labels, current state and dates come from the server, never computed here. */
export function buildConsentView(page: CustomerConsentStateV1, timeZone?: string): CustomerConsentView {
  const byChannel = new Map(page.channels.map((entry) => [entry.channel, entry]));
  const channels = CUSTOMER_CONSENT_CHANNELS.map((channel) => {
    const entry = byChannel.get(channel);
    const state = entry?.state ?? null;
    return Object.freeze({
      channel,
      contactable: entry?.allowed === true,
      label: CONSENT_CHANNEL_LABELS[channel],
      lastEventAt: formatConsentDateTime(entry?.receivedAt ?? null, timeZone),
      state,
      statusLabel: state === null ? "Sin consentimiento" : CONSENT_STATE_LABELS[state],
      text: CUSTOMER_CONSENT_TEXTS[channel].text,
    });
  });
  const events = [...page.events]
    .sort((left, right) => Date.parse(right.receivedAt) - Date.parse(left.receivedAt))
    .map((entry: CustomerConsentEventV1) => Object.freeze({
      channel: entry.channel,
      channelLabel: CONSENT_CHANNEL_LABELS[entry.channel],
      id: entry.id,
      reason: entry.reason,
      registeredAt: formatConsentDateTime(entry.receivedAt, timeZone),
      state: entry.state,
      stateLabel: CONSENT_STATE_LABELS[entry.state],
      textLabel: `Texto v${entry.textVersion}`,
    }));
  return Object.freeze({
    channels: Object.freeze(channels),
    empty: events.length === 0,
    events: Object.freeze(events),
    nextCursor: page.nextCursor,
  });
}

/** Revocation reason: 1..200 visible characters after trimming, no control characters. */
export function normalizeConsentReason(value: unknown): Readonly<{ ok: true; reason: string }>
  | Readonly<{ ok: false; problem: string }> {
  if (typeof value !== "string") return Object.freeze({ ok: false, problem: "Escribe el motivo de la revocación." });
  const reason = value.trim();
  if (reason.length === 0) return Object.freeze({ ok: false, problem: "Escribe el motivo de la revocación." });
  if (reason.length > 200) return Object.freeze({ ok: false, problem: "El motivo no puede pasar de 200 caracteres." });
  if (CONTROL_PATTERN.test(reason)) return Object.freeze({ ok: false, problem: "El motivo no puede tener saltos de línea ni caracteres de control." });
  return Object.freeze({ ok: true, reason });
}

/** Command sent to the API: the versioned text and hash always come from the repository catalog. */
export function buildConsentCommand(input: {
  readonly scope: BranchScope;
  readonly customerId: string;
  readonly channel: CustomerConsentChannelV1["channel"];
  readonly state: CustomerConsentEventV1["state"];
  readonly deviceId: string;
  readonly occurredAt: string;
  readonly idempotencyKey: string;
  readonly reason?: string | null;
}): RecordCustomerConsentCommandV1 {
  const text = CUSTOMER_CONSENT_TEXTS[input.channel];
  const reason = input.state === "revoked" ? (input.reason ?? "").trim() : null;
  return Object.freeze({
    channel: input.channel,
    customerId: input.customerId,
    deviceId: input.deviceId,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.occurredAt,
    reason,
    restaurantId: input.scope.restaurantId,
    schemaVersion: 1,
    state: input.state,
    textHash: text.sha256,
    textVersion: text.version,
  });
}

/** A 409 with `CUSTOMER_CONSENT_DISABLED` means the restaurant switched consent off, not a conflict. */
export async function consentFailureFrom(response: Response): Promise<CustomerConsentFailure> {
  if (response.status !== 409) return failure(response.status);
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && "code" in body && body.code === "CUSTOMER_CONSENT_DISABLED"
      ? "disabled" : "conflict";
  } catch {
    return "conflict";
  }
}

function failure(status: number): CustomerConsentFailure {
  if (status === 400) return "invalid";
  if (status === 401 || status === 403) return "denied";
  if (status === 409) return "conflict";
  return "unavailable";
}

/** Server-only read of `GET /api/v1/customers/:customerId/consents`; never exposes tokens. */
export async function readCustomerConsents(
  token: string,
  baseUrl: string,
  restaurantId: string,
  customerId: string,
  cursor: string | null,
  limit: number = 20,
): Promise<CustomerConsentReadResult> {
  if (!UUID_PATTERN.test(restaurantId) || !UUID_PATTERN.test(customerId)) {
    return Object.freeze({ error: "invalid", ok: false });
  }
  const url = new URL(`/api/v1/customers/${encodeURIComponent(customerId)}/consents`, `${baseUrl}/`);
  url.searchParams.set("restaurantId", restaurantId);
  url.searchParams.set("limit", String(limit));
  if (cursor !== null) url.searchParams.set("cursor", cursor);

  let response: Response;
  try {
    response = await fetch(url, {
      cache: "no-store",
      headers: { authorization: `Bearer ${token}` },
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
  if (!response.ok) return Object.freeze({ error: failure(response.status), ok: false });

  try {
    const value = parseCustomerConsentStateV1(await response.json());
    if (value === undefined || value.restaurantId !== restaurantId || value.customerId !== customerId) {
      return Object.freeze({ error: "unavailable", ok: false });
    }
    return Object.freeze({ ok: true, value });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
}

/** Server-only write of `POST /api/v1/customers/:customerId/consents`; idempotent by command key. */
export async function recordCustomerConsent(
  token: string,
  baseUrl: string,
  command: unknown,
): Promise<CustomerConsentSaveResult> {
  const parsed = parseRecordCustomerConsentCommandV1(command);
  if (parsed === undefined) return Object.freeze({ error: "invalid", ok: false });
  const url = new URL(`/api/v1/customers/${encodeURIComponent(parsed.customerId)}/consents`, `${baseUrl}/`);

  let response: Response;
  try {
    response = await fetch(url, {
      body: JSON.stringify(parsed),
      cache: "no-store",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
  if (!response.ok) return Object.freeze({ error: await consentFailureFrom(response), ok: false });

  try {
    const value = parseCustomerConsentMutationResultV1(await response.json());
    if (value === undefined || value.restaurantId !== parsed.restaurantId
      || value.customerId !== parsed.customerId || value.channel !== parsed.channel
      || value.state !== parsed.state) {
      return Object.freeze({ error: "unavailable", ok: false });
    }
    return Object.freeze({ ok: true, value });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
}
