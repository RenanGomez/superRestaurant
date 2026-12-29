export const CUSTOMER_CONSENT_CHANNELS = Object.freeze(["marketing_email", "marketing_whatsapp", "marketing_sms"] as const);
export const CUSTOMER_CONSENT_STATES = Object.freeze(["granted", "revoked"] as const);
export const CUSTOMER_CONSENTS_SCHEMA_VERSION = 1 as const;
export const CUSTOMER_CONSENT_TEXTS = Object.freeze({
  marketing_email: Object.freeze({ version: "1", text: "Acepto recibir comunicaciones de marketing por correo electrónico.", sha256: "afb1bb801484371c4e8d976753dbf7b6d397cf730a1a3ec26d7e7ca9cfef43c0" }),
  marketing_whatsapp: Object.freeze({ version: "1", text: "Acepto recibir comunicaciones de marketing por WhatsApp.", sha256: "2b756afb313c7e6c4087dcaaae5909bd516e95064849c26da948c76c0528b169" }),
  marketing_sms: Object.freeze({ version: "1", text: "Acepto recibir comunicaciones de marketing por SMS.", sha256: "4662318c6ada49b609a9a5e110b115c93da0997c265a8d410c7fa851001d29e1" }),
} as const);

type Channel = (typeof CUSTOMER_CONSENT_CHANNELS)[number];
type State = (typeof CUSTOMER_CONSENT_STATES)[number];
export interface RecordCustomerConsentCommandV1 {
  readonly schemaVersion: 1; readonly restaurantId: string; readonly customerId: string;
  readonly channel: Channel; readonly state: State; readonly deviceId: string;
  readonly occurredAt: string; readonly idempotencyKey: string; readonly reason?: string | null;
  readonly textVersion: string; readonly textHash: string;
}
export interface CustomerConsentChannelV1 {
  readonly channel: Channel; readonly state: State | null; readonly allowed: boolean;
  readonly textVersion: string | null; readonly occurredAt: string | null; readonly receivedAt: string | null;
}
export interface CustomerConsentEventV1 extends Omit<CustomerConsentChannelV1, "state" | "textVersion" | "occurredAt" | "receivedAt"> {
  readonly state: State; readonly textVersion: string; readonly occurredAt: string; readonly receivedAt: string;
  readonly id: string; readonly textHash: string; readonly actorId: string; readonly deviceId: string;
  readonly idempotencyKey: string; readonly reason: string | null;
}
export interface CustomerConsentStateV1 {
  readonly status: "ok"; readonly schemaVersion: 1; readonly restaurantId: string; readonly customerId: string;
  readonly channels: readonly CustomerConsentChannelV1[]; readonly events: readonly CustomerConsentEventV1[];
  readonly nextCursor: string | null;
}
export interface CustomerConsentsQueryV1 {
  readonly schemaVersion: 1; readonly restaurantId: string; readonly customerId: string;
  readonly limit?: number; readonly cursor?: string | null;
}
export interface CustomerConsentMutationResultV1 {
  readonly status: "ok"; readonly schemaVersion: 1; readonly restaurantId: string; readonly customerId: string;
  readonly eventId: string; readonly channel: Channel; readonly state: State; readonly allowed: boolean;
  readonly textVersion: string; readonly textHash: string; readonly occurredAt: string; readonly receivedAt: string;
  readonly reason: string | null;
}
/** The switch belongs to the restaurant; the branch only proves the caller's active membership. */
export interface MarketingConsentSettingScopeV1 { readonly restaurantId: string; readonly branchId: string; }
export interface ReadMarketingConsentSettingQueryV1 { readonly schemaVersion: 1; readonly scope: MarketingConsentSettingScopeV1; }
export interface MarketingConsentSettingV1 extends ReadMarketingConsentSettingQueryV1 { readonly enabled: boolean; }
export interface SetMarketingConsentSettingCommandV1 extends MarketingConsentSettingV1 {
  readonly eventId: string; readonly idempotencyKey: string; readonly deviceId: string; readonly occurredAt: string;
}
export interface SetMarketingConsentSettingResultV1 extends MarketingConsentSettingV1 { readonly replayed: boolean; }
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;
const hashPattern = /^[0-9a-f]{64}$/u;
function record(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
  const keys = Reflect.ownKeys(value);
  if (!keys.every((key) => typeof key === "string" && [...required, ...optional].includes(key)) || !required.every((key) => keys.includes(key))) return undefined;
  if (!keys.every((key) => { const d = Object.getOwnPropertyDescriptor(value, key); return d !== undefined && "value" in d; })) return undefined;
  return value as Record<string, unknown>;
}
function uuid(value: unknown): value is string { return typeof value === "string" && uuidPattern.test(value); }
function timestamp(value: unknown): value is string {
  if (typeof value !== "string" || !timestampPattern.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/u.exec(value);
  if (m === null) return false;
  const y = Number(m[1]); const month = Number(m[2]); const day = Number(m[3]);
  const date = new Date(0); date.setUTCFullYear(y, month - 1, day);
  return date.getUTCFullYear() === y && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    && Number(m[4]) < 24 && Number(m[5]) < 60 && Number(m[6]) < 60;
}
function responseTimestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(Date.parse(value)).toISOString() === value;
}
function channel(value: unknown): value is Channel { return typeof value === "string" && (CUSTOMER_CONSENT_CHANNELS as readonly string[]).includes(value); }
function state(value: unknown): value is State { return typeof value === "string" && (CUSTOMER_CONSENT_STATES as readonly string[]).includes(value); }
function version(value: unknown): value is string { return typeof value === "string" && value.length >= 1 && value.length <= 64 && value === value.trim() && !/[\x00-\x1f\x7f]/u.test(value); }
function reason(value: unknown): value is string | null { return value === null || (typeof value === "string" && value.length >= 1 && value.length <= 200 && value === value.trim() && !/[\x00-\x1f\x7f]/u.test(value)); }
function hash(value: unknown): value is string { return typeof value === "string" && hashPattern.test(value); }
function dense(value: unknown, max: number): value is unknown[] { return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && value.length <= max && Array.from({ length: value.length }, (_, i) => Object.hasOwn(value, i)).every(Boolean); }

export function parseRecordCustomerConsentCommandV1(value: unknown): RecordCustomerConsentCommandV1 | undefined {
  try {
    const r = record(value, ["schemaVersion","restaurantId","customerId","channel","state","deviceId","occurredAt","idempotencyKey","textVersion","textHash"], ["reason"]);
    if (!r || r.schemaVersion !== 1 || !uuid(r.restaurantId) || !uuid(r.customerId) || !channel(r.channel) || !state(r.state) || !uuid(r.deviceId) || !timestamp(r.occurredAt) || !uuid(r.idempotencyKey) || !version(r.textVersion) || !hash(r.textHash) || r.textVersion !== CUSTOMER_CONSENT_TEXTS[r.channel].version || r.textHash !== CUSTOMER_CONSENT_TEXTS[r.channel].sha256 || (Object.hasOwn(r,"reason") && !reason(r.reason)) || (r.state === "revoked" && (r.reason === null || r.reason === undefined))) return undefined;
    return Object.freeze({ ...r }) as unknown as RecordCustomerConsentCommandV1;
  } catch { return undefined; }
}
export function parseCustomerConsentsQueryV1(value: unknown): CustomerConsentsQueryV1 | undefined {
  try {
    const r = record(value, ["schemaVersion", "restaurantId", "customerId"], ["limit", "cursor"]);
    if (!r || r.schemaVersion !== 1 || !uuid(r.restaurantId) || !uuid(r.customerId)) return undefined;
    if (Object.hasOwn(r, "limit") && r.limit !== null
      && (typeof r.limit !== "number" || !Number.isInteger(r.limit) || r.limit < 1 || r.limit > 50)) return undefined;
    if (Object.hasOwn(r, "cursor") && r.cursor !== null) {
      if (typeof r.cursor !== "string" || r.cursor.length < 1 || r.cursor.length > 128) return undefined;
      const parts = r.cursor.split("|");
      const [version, stamp, cursorId] = parts;
      if (parts.length !== 3 || version !== "v1" || stamp === undefined || cursorId === undefined
        || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(stamp) || !timestamp(stamp)
        || !uuid(cursorId) || cursorId !== cursorId.toLowerCase()) return undefined;
    }
    return Object.freeze({ ...r }) as unknown as CustomerConsentsQueryV1;
  } catch { return undefined; }
}
export function parseCustomerConsentMutationResultV1(value: unknown): CustomerConsentMutationResultV1 | undefined {
  try {
    const r = record(value, ["status", "schemaVersion", "restaurantId", "customerId", "eventId", "channel", "state", "allowed", "textVersion", "textHash", "occurredAt", "receivedAt", "reason"]);
    if (!r || r.status !== "ok" || r.schemaVersion !== 1 || !uuid(r.restaurantId) || !uuid(r.customerId)
      || !uuid(r.eventId) || !channel(r.channel) || !state(r.state) || r.allowed !== (r.state === "granted")
      || !version(r.textVersion) || !hash(r.textHash) || !responseTimestamp(r.occurredAt) || !responseTimestamp(r.receivedAt)
      || !reason(r.reason) || (r.state === "revoked" && r.reason === null)) return undefined;
    return Object.freeze({ ...r }) as unknown as CustomerConsentMutationResultV1;
  } catch { return undefined; }
}
export function parseCustomerConsentStateV1(value: unknown): CustomerConsentStateV1 | undefined {
  try {
    const r = record(value,["status","schemaVersion","restaurantId","customerId","channels","events","nextCursor"]);
    if (!r || r.status !== "ok" || r.schemaVersion !== 1 || !uuid(r.restaurantId) || !uuid(r.customerId) || !dense(r.channels,3) || r.channels.length !== 3 || !dense(r.events,50)) return undefined;
    const channels: CustomerConsentChannelV1[] = [];
    for (const item of r.channels) {
      const c = record(item,["channel","state","allowed","textVersion","occurredAt","receivedAt"]);
      if (!c || !channel(c.channel) || channels.some((entry) => entry.channel === c.channel) || (c.state !== null && !state(c.state)) || c.allowed !== (c.state === "granted")) return undefined;
      if (c.state === null ? c.textVersion !== null || c.occurredAt !== null || c.receivedAt !== null : !version(c.textVersion) || !responseTimestamp(c.occurredAt) || !responseTimestamp(c.receivedAt)) return undefined;
      channels.push(Object.freeze({ ...c }) as unknown as CustomerConsentChannelV1);
    }
    const events: CustomerConsentEventV1[] = [];
    for (const item of r.events) {
      const e = record(item,["id","channel","state","allowed","textVersion","textHash","actorId","deviceId","occurredAt","receivedAt","idempotencyKey","reason"]);
      if (!e || !uuid(e.id) || !channel(e.channel) || !state(e.state) || e.allowed !== (e.state === "granted") || !version(e.textVersion) || !hash(e.textHash) || !uuid(e.actorId) || !uuid(e.deviceId) || !responseTimestamp(e.occurredAt) || !responseTimestamp(e.receivedAt) || !uuid(e.idempotencyKey) || !reason(e.reason) || (e.state === "revoked" && e.reason === null)) return undefined;
      const prev = events.at(-1);
      if (prev && (prev.receivedAt < e.receivedAt || (prev.receivedAt === e.receivedAt && prev.id.toLowerCase() <= e.id.toLowerCase()))) return undefined;
      events.push(Object.freeze({ ...e }) as unknown as CustomerConsentEventV1);
    }
    if (r.nextCursor !== null) {
      if (typeof r.nextCursor !== "string") return undefined;
      const parts = r.nextCursor.split("|");
      if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(parts[1]) || !timestamp(parts[1]) || !uuid(parts[2]) || parts[2] !== parts[2].toLowerCase()) return undefined;
    }
    return Object.freeze({ ...r, channels: Object.freeze(channels), events: Object.freeze(events) }) as unknown as CustomerConsentStateV1;
  } catch { return undefined; }
}
function settingScope(value: unknown): MarketingConsentSettingScopeV1 | undefined {
  const r = record(value, ["restaurantId", "branchId"]);
  return r && uuid(r.restaurantId) && uuid(r.branchId)
    ? Object.freeze({ restaurantId: r.restaurantId.toLowerCase(), branchId: r.branchId.toLowerCase() }) : undefined;
}
export function parseReadMarketingConsentSettingQueryV1(value: unknown): ReadMarketingConsentSettingQueryV1 | undefined {
  try {
    const r = record(value, ["schemaVersion", "scope"]);
    const scope = settingScope(r?.scope);
    return r?.schemaVersion === 1 && scope ? Object.freeze({ schemaVersion: 1, scope }) : undefined;
  } catch { return undefined; }
}
export function parseMarketingConsentSettingV1(value: unknown): MarketingConsentSettingV1 | undefined {
  try {
    const r = record(value, ["schemaVersion", "scope", "enabled"]);
    const scope = settingScope(r?.scope);
    return r?.schemaVersion === 1 && scope && typeof r.enabled === "boolean"
      ? Object.freeze({ schemaVersion: 1, scope, enabled: r.enabled }) : undefined;
  } catch { return undefined; }
}
export function parseSetMarketingConsentSettingCommandV1(value: unknown): SetMarketingConsentSettingCommandV1 | undefined {
  try {
    const r = record(value, ["schemaVersion", "scope", "enabled", "eventId", "idempotencyKey", "deviceId", "occurredAt"]);
    const scope = settingScope(r?.scope);
    if (!r || r.schemaVersion !== 1 || !scope || typeof r.enabled !== "boolean" || !uuid(r.eventId)
      || !uuid(r.idempotencyKey) || !uuid(r.deviceId) || !responseTimestamp(r.occurredAt)) return undefined;
    return Object.freeze({
      schemaVersion: 1, scope, enabled: r.enabled, eventId: r.eventId.toLowerCase(),
      idempotencyKey: r.idempotencyKey.toLowerCase(), deviceId: r.deviceId.toLowerCase(), occurredAt: r.occurredAt,
    });
  } catch { return undefined; }
}
export function parseSetMarketingConsentSettingResultV1(value: unknown): SetMarketingConsentSettingResultV1 | undefined {
  try {
    const r = record(value, ["schemaVersion", "scope", "enabled", "replayed"]);
    const scope = settingScope(r?.scope);
    return r?.schemaVersion === 1 && scope && typeof r.enabled === "boolean" && typeof r.replayed === "boolean"
      ? Object.freeze({ schemaVersion: 1, scope, enabled: r.enabled, replayed: r.replayed }) : undefined;
  } catch { return undefined; }
}
