import {
  CUSTOMER_SEGMENTS_LIMIT_DEFAULT,
  parseCustomerDirectorySegmentPageV1,
  parseCustomerSegmentsV1,
  type BranchScope,
  type CustomerDirectorySegmentCodeV1,
  type CustomerDirectorySegmentPageSizeV1,
  type CustomerDirectorySegmentPageV1,
  type CustomerSegmentCodeV1,
  type CustomerSegmentsV1,
} from "@super-restaurant/shared-types";

import { channelLabel, formatMinorUnits } from "./branch-order-work-tray";
import { todayInZone } from "./day-summary";

const DAY_MS = 86_400_000;

export interface CustomerSegmentsDateRange {
  readonly from: string;
  readonly to: string;
}

export const SEGMENT_LABELS: Readonly<Record<CustomerSegmentCodeV1, string>> = Object.freeze({
  inactive: "Inactivo",
  new: "Nuevo",
  recurring: "Recurrente",
});

const SEGMENT_TOTAL_LABELS: Readonly<Record<CustomerSegmentCodeV1, string>> = Object.freeze({
  inactive: "Inactivos",
  new: "Nuevos",
  recurring: "Recurrentes",
});

export interface CustomerSegmentTotalView {
  readonly segment: CustomerSegmentCodeV1;
  readonly label: string;
  readonly customers: number;
}

export interface CustomerSegmentRowView {
  readonly customerId: string;
  readonly name: string;
  readonly segment: string;
  readonly orders: number;
  readonly spent: string;
  readonly average: string;
  readonly lastPurchase: string;
  readonly channel: string;
}

export interface CustomerSegmentsView {
  readonly empty: boolean;
  readonly totals: readonly CustomerSegmentTotalView[];
  readonly rows: readonly CustomerSegmentRowView[];
}

export type CustomerSegmentsApiFailure = "invalid" | "denied" | "unavailable";

export type CustomerSegmentsRequestResult =
  | Readonly<{ readonly ok: true; readonly value: CustomerSegmentsV1 }>
  | Readonly<{ readonly ok: false; readonly error: CustomerSegmentsApiFailure }>;

function addUtcDays(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** Inclusive calendar range `[from, to]` in the branch time zone, ending on `today`. */
export function lastDaysRange(now: Date, timeZone: string, days: number): CustomerSegmentsDateRange {
  const safeDays = Number.isFinite(days) && days >= 1 ? Math.trunc(days) : 1;
  const to = todayInZone(now, timeZone);
  const from = addUtcDays(to, -(safeDays - 1));
  return Object.freeze({ from, to });
}

export function segmentsQuery(
  scope: BranchScope,
  range: CustomerSegmentsDateRange,
  segment: CustomerSegmentCodeV1 | null,
  cursor: string | null,
  limit: number = CUSTOMER_SEGMENTS_LIMIT_DEFAULT,
): URLSearchParams {
  const params = new URLSearchParams();
  params.set("restaurantId", scope.restaurantId);
  params.set("branchId", scope.branchId);
  params.set("from", range.from);
  params.set("to", range.to);
  params.set("limit", String(limit));
  if (segment !== null) params.set("segment", segment);
  if (cursor !== null && cursor.length > 0) params.set("cursor", cursor);
  return params;
}

function formatSegmentDateTime(iso: string, timeZone: string, locale = "es-MX"): string {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    timeZone,
    year: "numeric",
  }).format(new Date(iso));
}

/** Pure formatting: every total, amount, and order comes from the server; never sums or reorders. */
export function buildSegmentsView(page: CustomerSegmentsV1): CustomerSegmentsView {
  const totals = page.totalsBySegment.map((entry) => Object.freeze({
    customers: entry.customers,
    label: SEGMENT_TOTAL_LABELS[entry.segment],
    segment: entry.segment,
  }));

  const rows = page.items.map((item) => Object.freeze({
    average: item.averageMinor === null ? "—" : formatMinorUnits(item.averageMinor, page.currency),
    channel: item.dominantChannel === null ? "—" : channelLabel(item.dominantChannel),
    customerId: item.customerId,
    lastPurchase: item.lastPurchaseAt === null ? "—" : formatSegmentDateTime(item.lastPurchaseAt, page.timeZone),
    name: item.displayName,
    orders: item.ordersCount,
    segment: SEGMENT_LABELS[item.segment],
    spent: item.spentMinor === null ? "—" : formatMinorUnits(item.spentMinor, page.currency),
  }));

  return Object.freeze({
    empty: rows.length === 0,
    rows: Object.freeze(rows),
    totals: Object.freeze(totals),
  });
}

export interface CustomerSegmentSummaryView {
  readonly moneyVisible: boolean;
  readonly segment: string;
  readonly orders: number;
  readonly spent: string;
  readonly lastPurchase: string;
}

/** Pure lookup+formatting for one customer row; never sums or recomputes money. */
export function findCustomerSegmentSummary(
  page: CustomerSegmentsV1,
  customerId: string,
): CustomerSegmentSummaryView | undefined {
  const item = page.items.find((entry) => entry.customerId === customerId);
  if (item === undefined) return undefined;
  const moneyVisible = page.moneyVisible !== false;
  return Object.freeze({
    lastPurchase: item.lastPurchaseAt === null ? "—" : formatSegmentDateTime(item.lastPurchaseAt, page.timeZone),
    moneyVisible,
    orders: item.ordersCount,
    segment: SEGMENT_LABELS[item.segment],
    spent: moneyVisible && item.spentMinor !== null ? formatMinorUnits(item.spentMinor, page.currency) : "—",
  });
}

export type CustomerSegmentSummaryLookup =
  | Readonly<{ readonly status: "found"; readonly summary: CustomerSegmentSummaryView }>
  | Readonly<{ readonly status: "empty" }>
  | Readonly<{ readonly status: "undetermined" }>
  | Readonly<{ readonly status: "error" }>;

export const CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES = 5;

/** Sequential cursor walk looking only for one customer's row; never sums or reorders. */
export async function loadCustomerSegmentSummary(
  customerId: string,
  fetchPage: (cursor: string | null) => Promise<CustomerSegmentsRequestResult>,
  options?: { readonly maxPages?: number },
): Promise<CustomerSegmentSummaryLookup> {
  const requestedPages = options?.maxPages ?? CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES;
  const maxPages = Number.isFinite(requestedPages) && requestedPages >= 1
    ? Math.trunc(requestedPages)
    : CUSTOMER_SEGMENT_SUMMARY_MAX_PAGES;

  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    let result: CustomerSegmentsRequestResult;
    try {
      result = await fetchPage(cursor);
    } catch {
      return Object.freeze({ status: "error" });
    }
    if (!result.ok) return Object.freeze({ status: "error" });

    const summary = findCustomerSegmentSummary(result.value, customerId);
    if (summary !== undefined) return Object.freeze({ status: "found", summary });
    if (result.value.nextCursor === null) return Object.freeze({ status: "empty" });
    cursor = result.value.nextCursor;
  }
  return Object.freeze({ status: "undetermined" });
}

function stripPhoneFromRawSegments(raw: unknown): unknown {
  if (
    raw === null
    || typeof raw !== "object"
    || Array.isArray(raw)
    || Object.getPrototypeOf(raw) !== Object.prototype
  ) {
    return raw;
  }
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.items)) return raw;
  const cleanedItems = record.items.map((entry) => {
    if (
      entry === null
      || typeof entry !== "object"
      || Array.isArray(entry)
      || Object.getPrototypeOf(entry) !== Object.prototype
      || !Object.hasOwn(entry, "phone")
    ) {
      return entry;
    }
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(entry)) {
      if (key !== "phone") copy[key] = (entry as Record<string, unknown>)[key];
    }
    return copy;
  });
  return { ...record, items: cleanedItems };
}

// --- Paginated all-history directory segmentation -------------------------------------------

export const DIRECTORY_SEGMENT_LABELS: Readonly<Record<CustomerDirectorySegmentCodeV1, string>> = Object.freeze({
  inactive: "Inactivo",
  new: "Nuevo",
  none: "Sin segmento",
  recurring: "Recurrente",
});

export interface CustomerDirectoryRowView {
  readonly customerId: string;
  readonly name: string;
  readonly segment: string;
  readonly orders: number;
  readonly spent: string;
  readonly lastPurchase: string;
  readonly channel: string;
}

export interface CustomerDirectoryPageView {
  readonly empty: boolean;
  readonly rows: readonly CustomerDirectoryRowView[];
  readonly totals: readonly CustomerSegmentTotalView[];
}

export function buildDirectoryPageView(page: CustomerDirectorySegmentPageV1): CustomerDirectoryPageView {
  const totals = page.totalsBySegment.map((entry) => Object.freeze({
    customers: entry.customers,
    label: SEGMENT_TOTAL_LABELS[entry.segment],
    segment: entry.segment,
  }));
  const rows = page.items.map((item) => Object.freeze({
    channel: item.dominantChannel === null ? "—" : channelLabel(item.dominantChannel),
    customerId: item.customerId,
    lastPurchase: item.lastPurchaseAt === null ? "—" : formatSegmentDateTime(item.lastPurchaseAt, page.timeZone),
    name: item.displayName,
    orders: item.ordersCount,
    segment: DIRECTORY_SEGMENT_LABELS[item.segment],
    spent: item.spentMinor === null ? "—" : formatMinorUnits(item.spentMinor, page.currency),
  }));
  return Object.freeze({ empty: rows.length === 0, rows: Object.freeze(rows), totals: Object.freeze(totals) });
}

export function directorySegmentsQuery(
  scope: BranchScope,
  segment: CustomerSegmentCodeV1 | null,
  page: number,
  pageSize: CustomerDirectorySegmentPageSizeV1,
): URLSearchParams {
  const params = new URLSearchParams();
  params.set("restaurantId", scope.restaurantId);
  params.set("branchId", scope.branchId);
  params.set("page", String(page));
  params.set("pageSize", String(pageSize));
  if (segment !== null) params.set("segment", segment);
  return params;
}

export type CustomerDirectoryPageFailure = "invalid" | "denied" | "unavailable";
export type CustomerDirectoryPageResult =
  | Readonly<{ readonly ok: true; readonly value: CustomerDirectorySegmentPageV1 }>
  | Readonly<{ readonly ok: false; readonly error: CustomerDirectoryPageFailure }>;

/** Server-only read of `GET /api/v1/customers/segments-page`. Never exposes tokens. */
export async function readCustomerDirectoryPage(
  token: string,
  baseUrl: string,
  scope: BranchScope,
  query: URLSearchParams,
): Promise<CustomerDirectoryPageResult> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/customers/segments-page?${query.toString()}`, {
      cache: "no-store",
      headers: { authorization: `Bearer ${token}` },
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
  if (!response.ok) {
    const error: CustomerDirectoryPageFailure = response.status === 400
      ? "invalid" : response.status === 401 || response.status === 403 ? "denied" : "unavailable";
    return Object.freeze({ error, ok: false });
  }
  try {
    const raw: unknown = await response.json();
    const value = parseCustomerDirectorySegmentPageV1(raw);
    if (value === undefined || value.restaurantId !== scope.restaurantId || value.branchId !== scope.branchId) {
      return Object.freeze({ error: "unavailable", ok: false });
    }
    return Object.freeze({ ok: true, value });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
}

/** Server-only read of `GET /api/v1/customers/segments`. Never exposes `phone` or tokens. */
export async function readCustomerSegments(
  token: string,
  baseUrl: string,
  scope: BranchScope,
  query: URLSearchParams,
): Promise<CustomerSegmentsRequestResult> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/customers/segments?${query.toString()}`, {
      cache: "no-store",
      headers: { authorization: `Bearer ${token}` },
      method: "GET",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }

  if (!response.ok) {
    const error: CustomerSegmentsApiFailure = response.status === 400
      ? "invalid"
      : response.status === 401 || response.status === 403
        ? "denied"
        : "unavailable";
    return Object.freeze({ error, ok: false });
  }

  try {
    const raw: unknown = await response.json();
    const isCursorPage = query.has("cursor") && (query.get("cursor")?.length ?? 0) > 0;
    const value = parseCustomerSegmentsV1(stripPhoneFromRawSegments(raw), {
      allowPhone: false,
      isCursorPage,
    });
    const expectedFrom = query.get("from");
    const expectedTo = query.get("to");
    if (
      value === undefined
      || value.restaurantId !== scope.restaurantId
      || value.branchId !== scope.branchId
      || (expectedFrom !== null && value.from !== expectedFrom)
      || (expectedTo !== null && value.to !== expectedTo)
    ) {
      return Object.freeze({ error: "unavailable", ok: false });
    }
    return Object.freeze({ ok: true, value });
  } catch {
    return Object.freeze({ error: "unavailable", ok: false });
  }
}
