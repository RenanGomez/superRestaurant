/**
 * Read-only customer segments contract per ADR-017 §2.1.
 * Segments (`new`, `recurring`, `inactive`) are derived from paid orders linked via
 * `order_fulfillment_snapshots.customer_id` without persisting segment tables.
 * Parsers fail closed on any internal inconsistency.
 */
export const CUSTOMER_SEGMENTS_MONEY_ROLES = Object.freeze(["owner", "admin", "manager", "supervisor"] as const);

export function rolesSeeCustomerSegmentMoney(roles: unknown): boolean {
  try {
    return Array.isArray(roles) && roles.some((role: unknown) => typeof role === "string" && (CUSTOMER_SEGMENTS_MONEY_ROLES as readonly string[]).includes(role));
  } catch {
    return false;
  }
}

export const CUSTOMER_SEGMENTS_SCHEMA_VERSION = 1 as const;
export const CUSTOMER_SEGMENT_CODES = Object.freeze(["new", "recurring", "inactive"] as const);
export const CUSTOMER_SEGMENT_CHANNELS = Object.freeze(["table", "counter", "takeout", "delivery"] as const);
export const CUSTOMER_SEGMENTS_MAX_DAYS = 366 as const;
export const CUSTOMER_SEGMENTS_MIN_ORDERS_DEFAULT = 3 as const;
export const CUSTOMER_SEGMENTS_MIN_ORDERS_MIN = 2 as const;
export const CUSTOMER_SEGMENTS_MIN_ORDERS_MAX = 20 as const;
export const CUSTOMER_SEGMENTS_LIMIT_DEFAULT = 50 as const;
export const CUSTOMER_SEGMENTS_LIMIT_MAX = 200 as const;

const DAY_MS = 86_400_000;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,256}$/u;

export type CustomerSegmentCodeV1 = (typeof CUSTOMER_SEGMENT_CODES)[number];
export type CustomerSegmentChannelV1 = (typeof CUSTOMER_SEGMENT_CHANNELS)[number];

export interface CustomerSegmentsRequestV1 {
  readonly schemaVersion: typeof CUSTOMER_SEGMENTS_SCHEMA_VERSION;
  readonly restaurantId: string;
  readonly branchId: string | null;
  readonly from: string;
  readonly to: string;
  readonly minOrders?: number;
  readonly segment?: CustomerSegmentCodeV1 | null;
  readonly limit?: number;
  readonly cursor?: string | null;
}

export interface CustomerSegmentItemV1 {
  readonly customerId: string;
  readonly displayName: string;
  readonly segment: CustomerSegmentCodeV1;
  readonly ordersCount: number;
  readonly spentMinor: number | null;
  readonly averageMinor: number | null;
  readonly lastPurchaseAt: string | null;
  readonly dominantChannel: CustomerSegmentChannelV1 | null;
  readonly phone?: string;
}

export interface CustomerSegmentTotalV1 {
  readonly segment: CustomerSegmentCodeV1;
  readonly customers: number;
}

export interface CustomerSegmentsV1 {
  readonly moneyVisible?: boolean;
  readonly schemaVersion: 1;
  readonly restaurantId: string;
  readonly branchId: string | null;
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly items: readonly CustomerSegmentItemV1[];
  readonly totalsBySegment: readonly CustomerSegmentTotalV1[];
  readonly nextCursor: string | null;
}

export interface ParseCustomerSegmentsOptionsV1 {
  readonly moneyVisible?: boolean;
  /** Set to `false` when the caller lacks `customers.read`; any `phone` field fails closed. */
  readonly allowPhone?: boolean;
  /** Set to `true` when parsing a subsequent page fetched with a non-null request cursor. */
  readonly isCursorPage?: boolean;
}

const REQUEST_REQUIRED_KEYS = ["schemaVersion", "restaurantId", "from", "to"] as const;
const REQUEST_ALLOWED_KEYS = [
  "schemaVersion", "restaurantId", "branchId", "from", "to", "minOrders", "segment", "limit", "cursor",
] as const;

export function parseCustomerSegmentsRequestV1(value: unknown): CustomerSegmentsRequestV1 | undefined {
  const record = plainRecord(value, REQUEST_REQUIRED_KEYS, REQUEST_ALLOWED_KEYS);
  if (record === undefined || own(record, "schemaVersion") !== CUSTOMER_SEGMENTS_SCHEMA_VERSION) {
    return undefined;
  }
  const restaurantId = uuid(own(record, "restaurantId"));
  const rawBranch = own(record, "branchId");
  const branchId = rawBranch === undefined || rawBranch === null ? null : uuid(rawBranch);
  const from = calendarDate(own(record, "from"));
  const to = calendarDate(own(record, "to"));
  const days = from !== undefined && to !== undefined ? rangeDayCount(from, to) : undefined;
  if (restaurantId === undefined || branchId === undefined || from === undefined || to === undefined || days === undefined) {
    return undefined;
  }

  let minOrders: number | undefined;
  if (Object.hasOwn(record, "minOrders")) {
    const raw = own(record, "minOrders");
    if (raw !== undefined && raw !== null) {
      const parsed = boundedInt(raw, CUSTOMER_SEGMENTS_MIN_ORDERS_MIN, CUSTOMER_SEGMENTS_MIN_ORDERS_MAX);
      if (parsed === undefined) return undefined;
      minOrders = parsed;
    }
  }

  let segment: CustomerSegmentCodeV1 | null | undefined;
  if (Object.hasOwn(record, "segment")) {
    const raw = own(record, "segment");
    if (raw === null) {
      segment = null;
    } else if (raw !== undefined) {
      const parsed = member(raw, CUSTOMER_SEGMENT_CODES);
      if (parsed === undefined) return undefined;
      segment = parsed;
    }
  }

  let limit: number | undefined;
  if (Object.hasOwn(record, "limit")) {
    const raw = own(record, "limit");
    if (raw !== undefined && raw !== null) {
      const parsed = boundedInt(raw, 1, CUSTOMER_SEGMENTS_LIMIT_MAX);
      if (parsed === undefined) return undefined;
      limit = parsed;
    }
  }

  let cursor: string | null | undefined;
  if (Object.hasOwn(record, "cursor")) {
    const raw = own(record, "cursor");
    if (raw === null) {
      cursor = null;
    } else if (raw !== undefined) {
      const parsed = opaqueCursor(raw);
      if (parsed === undefined) return undefined;
      cursor = parsed;
    }
  }

  return Object.freeze({
    branchId,
    ...(cursor !== undefined ? { cursor } : {}),
    from,
    ...(limit !== undefined ? { limit } : {}),
    ...(minOrders !== undefined ? { minOrders } : {}),
    restaurantId,
    schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
    ...(segment !== undefined ? { segment } : {}),
    to,
  });
}

export function parseCustomerSegmentsV1(
  value: unknown,
  options?: ParseCustomerSegmentsOptionsV1,
): CustomerSegmentsV1 | undefined {
  const allowPhone = options?.allowPhone ?? true;
  const isCursorPage = options?.isCursorPage ?? false;

  const responseKeys = [
    "schemaVersion",
    "restaurantId",
    "branchId",
    "from",
    "to",
    "currency",
    "timeZone",
    "items",
    "totalsBySegment",
    "nextCursor",
  ] as const;
  const record = plainRecord(value, responseKeys, [...responseKeys, "moneyVisible"]);
  if (record === undefined || own(record, "schemaVersion") !== CUSTOMER_SEGMENTS_SCHEMA_VERSION) {
    return undefined;
  }

  const rawMoneyVisible = Object.hasOwn(record, "moneyVisible") ? own(record, "moneyVisible") : true;
  if (typeof rawMoneyVisible !== "boolean" || (options?.moneyVisible !== undefined && options.moneyVisible !== rawMoneyVisible)) return undefined;
  const moneyVisible = rawMoneyVisible;

  const restaurantId = uuid(own(record, "restaurantId"));
  const rawBranch = own(record, "branchId");
  const branchId = rawBranch === null ? null : uuid(rawBranch);
  const from = calendarDate(own(record, "from"));
  const to = calendarDate(own(record, "to"));
  const days = from !== undefined && to !== undefined ? rangeDayCount(from, to) : undefined;
  const rawCurrency = own(record, "currency");
  const currency = typeof rawCurrency === "string" && /^[A-Z]{3}$/u.test(rawCurrency) ? rawCurrency : undefined;
  const timeZone = timeZoneId(own(record, "timeZone"));
  const rawCursor = own(record, "nextCursor");
  const nextCursor = rawCursor === null ? null : opaqueCursor(rawCursor);

  if (
    restaurantId === undefined
    || branchId === undefined
    || from === undefined
    || to === undefined
    || days === undefined
    || currency === undefined
    || timeZone === undefined
    || nextCursor === undefined
  ) {
    return undefined;
  }

  const totalsBySegment = parseTotalsBySegment(own(record, "totalsBySegment"));
  if (totalsBySegment === undefined) return undefined;

  const rawItems = denseArray(own(record, "items"), CUSTOMER_SEGMENTS_LIMIT_MAX);
  if (rawItems === undefined) return undefined;

  const items: CustomerSegmentItemV1[] = [];
  const seenCustomers = new Set<string>();
  const pageCounts: Record<CustomerSegmentCodeV1, number> = { inactive: 0, new: 0, recurring: 0 };

  for (let index = 0; index < rawItems.length; index += 1) {
    const item = parseSegmentItem(rawItems[index], allowPhone, moneyVisible);
    if (item === undefined || seenCustomers.has(item.customerId)) return undefined;
    if (index > 0) {
      const prev = items[index - 1] as CustomerSegmentItemV1;
      if (!isStableOrder(prev, item)) return undefined;
    }
    seenCustomers.add(item.customerId);
    pageCounts[item.segment] += 1;
    items.push(item);
  }

  let totalCustomers = 0;
  const totalMap: Record<CustomerSegmentCodeV1, number> = { inactive: 0, new: 0, recurring: 0 };
  for (const row of totalsBySegment) {
    totalMap[row.segment] = row.customers;
    totalCustomers += row.customers;
    if (!Number.isSafeInteger(totalCustomers)) return undefined;
  }

  for (const seg of CUSTOMER_SEGMENT_CODES) {
    if (pageCounts[seg] > totalMap[seg]) return undefined;
  }

  if (nextCursor !== null) {
    // A non-null cursor requires at least one item on this page and strictly more rows remaining.
    if (items.length === 0 || items.length >= totalCustomers) return undefined;
  } else if (!isCursorPage) {
    // Unpaginated (complete) response: totals must match the listed items exactly.
    if (items.length !== totalCustomers) return undefined;
    for (const seg of CUSTOMER_SEGMENT_CODES) {
      if (pageCounts[seg] !== totalMap[seg]) return undefined;
    }
  }

  return Object.freeze({
    branchId,
    currency,
    from,
    items: Object.freeze(items),
    moneyVisible,
    nextCursor,
    restaurantId,
    schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
    timeZone,
    to,
    totalsBySegment,
  });
}

function parseTotalsBySegment(value: unknown): readonly CustomerSegmentTotalV1[] | undefined {
  const rows = denseArray(value, CUSTOMER_SEGMENT_CODES.length);
  if (rows === undefined || rows.length !== CUSTOMER_SEGMENT_CODES.length) return undefined;
  const parsed: CustomerSegmentTotalV1[] = [];
  for (let index = 0; index < CUSTOMER_SEGMENT_CODES.length; index += 1) {
    const record = exactRecord(rows[index], ["segment", "customers"]);
    if (record === undefined) return undefined;
    const expectedSegment = CUSTOMER_SEGMENT_CODES[index] as CustomerSegmentCodeV1;
    const customers = nonNegInt(own(record, "customers"));
    if (own(record, "segment") !== expectedSegment || customers === undefined) return undefined;
    parsed.push(Object.freeze({ customers, segment: expectedSegment }));
  }
  return Object.freeze(parsed);
}

const BASE_ITEM_KEYS = [
  "customerId",
  "displayName",
  "segment",
  "ordersCount",
  "spentMinor",
  "averageMinor",
  "lastPurchaseAt",
  "dominantChannel",
] as const;
const ITEM_KEYS_WITH_PHONE = [...BASE_ITEM_KEYS, "phone"] as const;

function parseSegmentItem(value: unknown, allowPhone: boolean, moneyVisible: boolean): CustomerSegmentItemV1 | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    return undefined;
  }
  const hasPhone = Object.hasOwn(value, "phone");
  if (hasPhone && !allowPhone) return undefined;

  const record = exactRecord(value, hasPhone ? ITEM_KEYS_WITH_PHONE : BASE_ITEM_KEYS);
  if (record === undefined) return undefined;

  const customerId = uuid(own(record, "customerId"));
  const displayName = text(own(record, "displayName"), 1, 120);
  const segment = member(own(record, "segment"), CUSTOMER_SEGMENT_CODES);
  const ordersCount = nonNegInt(own(record, "ordersCount"));
  const rawSpent = own(record, "spentMinor");
  const spentMinor = rawSpent === null ? null : nonNegInt(rawSpent);
  const rawAverage = own(record, "averageMinor");
  const averageMinor = rawAverage === null ? null : nonNegInt(rawAverage);
  const rawLastPurchase = own(record, "lastPurchaseAt");
  const lastPurchaseAt = rawLastPurchase === null ? null : timestamp(rawLastPurchase);
  const rawChannel = own(record, "dominantChannel");
  const dominantChannel = rawChannel === null ? null : member(rawChannel, CUSTOMER_SEGMENT_CHANNELS);
  const phone = hasPhone ? text(own(record, "phone"), 1, 80) : undefined;

  if (
    customerId === undefined
    || displayName === undefined
    || segment === undefined
    || ordersCount === undefined
    || spentMinor === undefined
    || averageMinor === undefined
    || lastPurchaseAt === undefined
    || dominantChannel === undefined
    || (hasPhone && phone === undefined)
  ) {
    return undefined;
  }

  // Segment-specific cardinality and channel invariants (ADR-017 §2.1).
  if (segment === "new" && (ordersCount !== 1 || dominantChannel === null)) return undefined;
  if (segment === "recurring" && (ordersCount < CUSTOMER_SEGMENTS_MIN_ORDERS_MIN || dominantChannel === null)) {
    return undefined;
  }
  if (segment === "inactive" && (ordersCount !== 0 || dominantChannel !== null)) {
    return undefined;
  }

  // Half-up integer average coherence check (same formula as branch day/range summary).
  if (!moneyVisible) {
    if (spentMinor !== null || averageMinor !== null) return undefined;
  } else if (spentMinor === null) {
    return undefined;
  } else if (ordersCount === 0) {
    if (spentMinor !== 0 || averageMinor !== null) return undefined;
  } else {
    if (spentMinor < 1 || averageMinor === null) return undefined;
    const expected = (2n * BigInt(spentMinor) + BigInt(ordersCount)) / (2n * BigInt(ordersCount));
    if (expected > MAX_SAFE_BIGINT || averageMinor !== Number(expected)) return undefined;
  }

  return Object.freeze({
    averageMinor,
    customerId,
    displayName,
    dominantChannel,
    lastPurchaseAt,
    ordersCount,
    ...(hasPhone ? { phone: phone as string } : {}),
    segment,
    spentMinor,
  });
}

function isStableOrder(prev: CustomerSegmentItemV1, next: CustomerSegmentItemV1): boolean {
  if (prev.lastPurchaseAt === null && next.lastPurchaseAt === null) {
    return prev.customerId < next.customerId;
  }
  if (prev.lastPurchaseAt === null) return false;
  if (next.lastPurchaseAt === null) return true;
  if (prev.lastPurchaseAt > next.lastPurchaseAt) return true;
  if (prev.lastPurchaseAt < next.lastPurchaseAt) return false;
  return prev.customerId < next.customerId;
}

// --- Paginated directory segmentation (no date window, pages of 10/20/50) ------------------

export const CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES = Object.freeze([10, 20, 50] as const);
export type CustomerDirectorySegmentPageSizeV1 = (typeof CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES)[number];
export const CUSTOMER_DIRECTORY_SEGMENT_CODES = Object.freeze(["new", "recurring", "inactive", "none"] as const);
export type CustomerDirectorySegmentCodeV1 = (typeof CUSTOMER_DIRECTORY_SEGMENT_CODES)[number];

export interface CustomerDirectorySegmentQueryV1 {
  readonly schemaVersion: typeof CUSTOMER_SEGMENTS_SCHEMA_VERSION;
  readonly restaurantId: string;
  readonly branchId: string;
  readonly segment?: CustomerSegmentCodeV1 | null;
  readonly page: number;
  readonly pageSize: CustomerDirectorySegmentPageSizeV1;
}

export interface CustomerDirectorySegmentItemV1 {
  readonly customerId: string;
  readonly displayName: string;
  readonly segment: CustomerDirectorySegmentCodeV1;
  readonly ordersCount: number;
  readonly spentMinor: number | null;
  readonly averageMinor: number | null;
  readonly lastPurchaseAt: string | null;
  readonly dominantChannel: CustomerSegmentChannelV1 | null;
}

export interface CustomerDirectorySegmentPageV1 {
  readonly moneyVisible: boolean;
  readonly schemaVersion: typeof CUSTOMER_SEGMENTS_SCHEMA_VERSION;
  readonly restaurantId: string;
  readonly branchId: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly page: number;
  readonly pageSize: CustomerDirectorySegmentPageSizeV1;
  readonly totalItems: number;
  readonly totalPages: number;
  readonly items: readonly CustomerDirectorySegmentItemV1[];
  readonly totalsBySegment: readonly CustomerSegmentTotalV1[];
}

export function parseCustomerDirectorySegmentQueryV1(value: unknown): CustomerDirectorySegmentQueryV1 | undefined {
  const record = plainRecord(
    value,
    ["schemaVersion", "restaurantId", "branchId"],
    ["schemaVersion", "restaurantId", "branchId", "segment", "page", "pageSize"],
  );
  if (record === undefined || own(record, "schemaVersion") !== CUSTOMER_SEGMENTS_SCHEMA_VERSION) return undefined;
  const restaurantId = uuid(own(record, "restaurantId"));
  const branchId = uuid(own(record, "branchId"));
  if (restaurantId === undefined || branchId === undefined) return undefined;

  let segment: CustomerSegmentCodeV1 | null = null;
  if (Object.hasOwn(record, "segment")) {
    const raw = own(record, "segment");
    if (raw !== null && raw !== undefined) {
      const parsed = member(raw, CUSTOMER_SEGMENT_CODES);
      if (parsed === undefined) return undefined;
      segment = parsed;
    }
  }
  let page = 1;
  if (Object.hasOwn(record, "page")) {
    const parsed = boundedInt(own(record, "page"), 1, 1_000_000);
    if (parsed === undefined) return undefined;
    page = parsed;
  }
  let pageSize: CustomerDirectorySegmentPageSizeV1 = 10;
  if (Object.hasOwn(record, "pageSize")) {
    const parsed = boundedInt(own(record, "pageSize"), 1, 50);
    if (parsed === undefined || !(CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES as readonly number[]).includes(parsed)) return undefined;
    pageSize = parsed as CustomerDirectorySegmentPageSizeV1;
  }
  return Object.freeze({ schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION, restaurantId, branchId, segment, page, pageSize });
}

export function parseCustomerDirectorySegmentPageV1(
  value: unknown,
  options?: { readonly moneyVisible?: boolean },
): CustomerDirectorySegmentPageV1 | undefined {
  const record = exactRecord(value, [
    "moneyVisible", "schemaVersion", "restaurantId", "branchId", "currency", "timeZone",
    "page", "pageSize", "totalItems", "totalPages", "items", "totalsBySegment",
  ]);
  if (record === undefined || own(record, "schemaVersion") !== CUSTOMER_SEGMENTS_SCHEMA_VERSION) return undefined;
  const moneyVisible = own(record, "moneyVisible");
  if (typeof moneyVisible !== "boolean" || (options?.moneyVisible !== undefined && options.moneyVisible !== moneyVisible)) return undefined;
  const restaurantId = uuid(own(record, "restaurantId"));
  const branchId = uuid(own(record, "branchId"));
  const rawCurrency = own(record, "currency");
  const currency = typeof rawCurrency === "string" && /^[A-Z]{3}$/u.test(rawCurrency) ? rawCurrency : undefined;
  const timeZone = timeZoneId(own(record, "timeZone"));
  const page = boundedInt(own(record, "page"), 1, 1_000_000);
  const pageSize = boundedInt(own(record, "pageSize"), 1, 50);
  const totalItems = nonNegInt(own(record, "totalItems"));
  const totalPages = boundedInt(own(record, "totalPages"), 1, 1_000_000);
  if (
    restaurantId === undefined || branchId === undefined || currency === undefined || timeZone === undefined
    || page === undefined || pageSize === undefined || !(CUSTOMER_DIRECTORY_SEGMENT_PAGE_SIZES as readonly number[]).includes(pageSize)
    || totalItems === undefined || totalPages === undefined
    || page > totalPages || totalPages !== Math.max(1, Math.ceil(totalItems / pageSize))
  ) return undefined;

  const totalsBySegment = parseTotalsBySegment(own(record, "totalsBySegment"));
  if (totalsBySegment === undefined) return undefined;
  const rawItems = denseArray(own(record, "items"), pageSize);
  if (rawItems === undefined) return undefined;
  const items: CustomerDirectorySegmentItemV1[] = [];
  const seen = new Set<string>();
  for (const rawItem of rawItems) {
    const item = parseDirectorySegmentItem(rawItem, moneyVisible);
    if (item === undefined || seen.has(item.customerId)) return undefined;
    if (items.length > 0) {
      const prev = items[items.length - 1] as CustomerDirectorySegmentItemV1;
      if (!isStableDirectoryOrder(prev, item)) return undefined;
    }
    seen.add(item.customerId);
    items.push(item);
  }
  if (items.length > pageSize || totalItems < items.length) return undefined;
  if (page < totalPages && items.length !== pageSize) return undefined;

  return Object.freeze({
    branchId,
    currency,
    items: Object.freeze(items),
    moneyVisible,
    page,
    pageSize: pageSize as CustomerDirectorySegmentPageSizeV1,
    restaurantId,
    schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
    timeZone,
    totalItems,
    totalPages,
    totalsBySegment,
  });
}

function parseDirectorySegmentItem(
  value: unknown,
  moneyVisible: boolean,
): CustomerDirectorySegmentItemV1 | undefined {
  const record = exactRecord(value, [
    "customerId", "displayName", "segment", "ordersCount", "spentMinor", "averageMinor", "lastPurchaseAt", "dominantChannel",
  ]);
  if (record === undefined) return undefined;
  const customerId = uuid(own(record, "customerId"));
  const displayName = text(own(record, "displayName"), 1, 120);
  const segment = member(own(record, "segment"), CUSTOMER_DIRECTORY_SEGMENT_CODES);
  const ordersCount = nonNegInt(own(record, "ordersCount"));
  const rawSpent = own(record, "spentMinor");
  const spentMinor = rawSpent === null ? null : nonNegInt(rawSpent);
  const rawAverage = own(record, "averageMinor");
  const averageMinor = rawAverage === null ? null : nonNegInt(rawAverage);
  const rawLastPurchase = own(record, "lastPurchaseAt");
  const lastPurchaseAt = rawLastPurchase === null ? null : timestamp(rawLastPurchase);
  const rawChannel = own(record, "dominantChannel");
  const dominantChannel = rawChannel === null ? null : member(rawChannel, CUSTOMER_SEGMENT_CHANNELS);
  if (
    customerId === undefined || displayName === undefined || segment === undefined || ordersCount === undefined
    || spentMinor === undefined || averageMinor === undefined || lastPurchaseAt === undefined || dominantChannel === undefined
  ) return undefined;

  if (ordersCount === 0 && lastPurchaseAt !== null) return undefined;
  if (ordersCount > 0 && (lastPurchaseAt === null || dominantChannel === null)) return undefined;
  if (segment === "new" && ordersCount !== 1) return undefined;
  if (segment === "recurring" && ordersCount < CUSTOMER_SEGMENTS_MIN_ORDERS_MIN) return undefined;
  if (segment === "inactive" && ordersCount < 1) return undefined;

  if (!moneyVisible) {
    if (spentMinor !== null || averageMinor !== null) return undefined;
  } else if (spentMinor === null) {
    return undefined;
  } else if (ordersCount === 0) {
    if (spentMinor !== 0 || averageMinor !== null) return undefined;
  } else {
    if (spentMinor < 1 || averageMinor === null) return undefined;
    const expected = (2n * BigInt(spentMinor) + BigInt(ordersCount)) / (2n * BigInt(ordersCount));
    if (expected > MAX_SAFE_BIGINT || averageMinor !== Number(expected)) return undefined;
  }

  return Object.freeze({
    averageMinor, customerId, displayName, dominantChannel, lastPurchaseAt, ordersCount, segment, spentMinor,
  });
}

function isStableDirectoryOrder(prev: CustomerDirectorySegmentItemV1, next: CustomerDirectorySegmentItemV1): boolean {
  if (prev.lastPurchaseAt === null && next.lastPurchaseAt === null) {
    if (prev.displayName !== next.displayName) return prev.displayName < next.displayName;
    return prev.customerId < next.customerId;
  }
  if (prev.lastPurchaseAt === null) return false;
  if (next.lastPurchaseAt === null) return true;
  if (prev.lastPurchaseAt !== next.lastPurchaseAt) return prev.lastPurchaseAt > next.lastPurchaseAt;
  if (prev.displayName !== next.displayName) return prev.displayName < next.displayName;
  return prev.customerId < next.customerId;
}

type PlainRecord = Record<string, unknown>;

function exactRecord(value: unknown, keys: readonly string[]): PlainRecord | undefined {
  if (
    value === null
    || typeof value !== "object"
    || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
  ) {
    return undefined;
  }
  const ownKeys = Reflect.ownKeys(value);
  return ownKeys.length === keys.length && ownKeys.every((key) => typeof key === "string" && keys.includes(key))
    ? value as PlainRecord
    : undefined;
}

function plainRecord(
  value: unknown,
  requiredKeys: readonly string[],
  allowedKeys: readonly string[],
): PlainRecord | undefined {
  if (
    value === null
    || typeof value !== "object"
    || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
  ) {
    return undefined;
  }
  const ownKeys = Reflect.ownKeys(value);
  if (!ownKeys.every((key) => typeof key === "string" && allowedKeys.includes(key))) return undefined;
  if (!requiredKeys.every((key) => ownKeys.includes(key))) return undefined;
  return value as PlainRecord;
}

function own(record: PlainRecord, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

function denseArray(value: unknown, max: number): readonly unknown[] | undefined {
  if (!Array.isArray(value) || value.length > max || Object.getPrototypeOf(value) !== Array.prototype) {
    return undefined;
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return undefined;
  }
  return value;
}

function member<const T extends readonly string[]>(value: unknown, allowed: T): T[number] | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? value as T[number]
    : undefined;
}

function uuid(value: unknown): string | undefined {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)
    ? value.toLowerCase()
    : undefined;
}

function nonNegInt(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && (value as number) >= 0 ? value as number : undefined;
}

function boundedInt(value: unknown, min: number, max: number): number | undefined {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max
    ? value as number
    : undefined;
}

function text(value: unknown, min: number, max: number): string | undefined {
  return typeof value === "string" && value === value.trim() && value.length >= min && value.length <= max
    ? value
    : undefined;
}

function opaqueCursor(value: unknown): string | undefined {
  return typeof value === "string" && CURSOR_PATTERN.test(value) ? value : undefined;
}

function calendarDate(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return undefined;
  const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(milliseconds)
    && new Date(milliseconds).toISOString().startsWith(value)
    && value >= "2000-01-01"
    && value <= "2100-01-01"
    ? value
    : undefined;
}

function rangeDayCount(from: string, to: string): number | undefined {
  const diffDays = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS;
  return Number.isSafeInteger(diffDays) && diffDays >= 0 && diffDays + 1 <= CUSTOMER_SEGMENTS_MAX_DAYS
    ? diffDays + 1
    : undefined;
}

function timestamp(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) {
    return undefined;
  }
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value ? value : undefined;
}

function timeZoneId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length < 1 || value.length > 100 || value !== value.trim()) {
    return undefined;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format();
    return value;
  } catch {
    return undefined;
  }
}
