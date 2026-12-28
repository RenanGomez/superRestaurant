import type {
  CustomerOpenCaptureAddressV1,
  CustomerRecentOrderV1,
} from "@super-restaurant/shared-types";

import { lastDaysRange, type CustomerSegmentsDateRange } from "./customer-segments";
import { captureFulfillmentChannelLabel, countOrderArticles } from "./customer-order-history";
import { formatPhoneForDisplay } from "./phone-format";

export const ACTIVITY_PAGE_SIZES = Object.freeze([5, 10, 20] as const);
export type ActivityPageSize = (typeof ACTIVITY_PAGE_SIZES)[number];
export const ACTIVITY_PERIODS = Object.freeze(["7d", "30d", "90d", "365d", "all"] as const);
export type ActivityPeriod = (typeof ACTIVITY_PERIODS)[number];
export const ACTIVITY_PERIOD_LABELS: Readonly<Record<ActivityPeriod, string>> = Object.freeze({
  "7d": "Últimos 7 días",
  "30d": "Últimos 30 días",
  "90d": "Últimos 90 días",
  "365d": "Últimos 365 días",
  all: "Ver todo el historial",
});
export const ACTIVITY_PERIOD_DAYS: Readonly<Record<Exclude<ActivityPeriod, "all">, number>> = Object.freeze({
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "365d": 365,
});
export type ActivityTab = "captures" | "history";

export interface CustomerActivityPersistedState {
  readonly page: number;
  readonly pageSize: ActivityPageSize;
  readonly period: ActivityPeriod;
  readonly tab: ActivityTab;
}

export function isActivityPageSize(value: unknown): value is ActivityPageSize {
  return typeof value === "number" && (ACTIVITY_PAGE_SIZES as readonly number[]).includes(value);
}

export function isActivityPeriod(value: unknown): value is ActivityPeriod {
  return typeof value === "string" && (ACTIVITY_PERIODS as readonly string[]).includes(value);
}

export function activityStorageKey(customerId: string): string {
  return `sr:customer-activity:v1:${customerId}`;
}

export function defaultActivityState(): CustomerActivityPersistedState {
  return Object.freeze({ page: 1, pageSize: 5, period: "30d", tab: "captures" });
}

export function parseActivityPersistedState(raw: string | null): CustomerActivityPersistedState | undefined {
  if (raw === null || raw === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const record = parsed as Record<string, unknown>;
    const tab = record.tab === "captures" || record.tab === "history" ? record.tab : undefined;
    const page = typeof record.page === "number" && Number.isSafeInteger(record.page) && record.page >= 1
      ? record.page : undefined;
    const pageSize = isActivityPageSize(record.pageSize) ? record.pageSize : undefined;
    const period = isActivityPeriod(record.period) ? record.period : undefined;
    if (tab === undefined || page === undefined || pageSize === undefined || period === undefined) return undefined;
    return Object.freeze({ page, pageSize, period, tab });
  } catch {
    return undefined;
  }
}

export function readActivityState(customerId: string): CustomerActivityPersistedState {
  const fallback = defaultActivityState();
  if (typeof window === "undefined") return fallback;
  try {
    return parseActivityPersistedState(window.sessionStorage.getItem(activityStorageKey(customerId))) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveActivityState(customerId: string, state: CustomerActivityPersistedState): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(activityStorageKey(customerId), JSON.stringify(state));
  } catch {
    // Storage can be unavailable in private mode; the panel still works for the current mount.
  }
}

export function activityPeriodRange(
  period: ActivityPeriod,
  now: Date,
  timeZone: string | undefined,
): CustomerSegmentsDateRange | undefined {
  if (period === "all") return undefined;
  const days = ACTIVITY_PERIOD_DAYS[period];
  if (timeZone === undefined || timeZone === "") {
    const to = now.toISOString().slice(0, 10);
    const fromDate = new Date(Date.parse(`${to}T00:00:00.000Z`) - (days - 1) * 86_400_000);
    return Object.freeze({ from: fromDate.toISOString().slice(0, 10), to });
  }
  return lastDaysRange(now, timeZone, days);
}

function safeDateTimeFormatter(timeZone: string | undefined): Intl.DateTimeFormat {
  const options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "short",
    year: "numeric",
    ...(timeZone === undefined || timeZone === "" ? {} : { timeZone }),
  };
  try {
    return new Intl.DateTimeFormat("es-MX", options);
  } catch {
    return new Intl.DateTimeFormat("es-MX", {
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      month: "short",
      year: "numeric",
    });
  }
}

export function formatActivityDateTime(iso: string, timeZone: string | undefined): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "Fecha no disponible";
  return safeDateTimeFormatter(timeZone).format(date);
}

function calendarDateInZone(iso: string, timeZone: string | undefined): string | undefined {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return undefined;
  const options: Intl.DateTimeFormatOptions = {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    ...(timeZone === undefined || timeZone === "" ? {} : { timeZone }),
  };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", options);
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", { day: "2-digit", month: "2-digit", year: "numeric" });
  }
  const parts = formatter.formatToParts(date);
  const pick = (type: string): string => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

export function filterOrdersByPeriod(
  orders: readonly CustomerRecentOrderV1[],
  range: CustomerSegmentsDateRange | undefined,
  timeZone: string | undefined,
): readonly CustomerRecentOrderV1[] {
  if (range === undefined) return Object.freeze([...orders]);
  return Object.freeze(orders.filter((order) => {
    const day = calendarDateInZone(order.confirmedAt, timeZone);
    return day !== undefined && day >= range.from && day <= range.to;
  }));
}

export interface CustomerActivityOrderRow {
  readonly articles: number;
  readonly channel: string;
  readonly dateTime: string;
  readonly itemsSummary: string;
  readonly orderId: string;
}

export function buildActivityOrderRows(
  orders: readonly CustomerRecentOrderV1[],
  timeZone: string | undefined,
): readonly CustomerActivityOrderRow[] {
  return Object.freeze(orders.map((order) => Object.freeze({
    articles: countOrderArticles(order.items),
    channel: captureFulfillmentChannelLabel(order.fulfillmentChannel),
    dateTime: formatActivityDateTime(order.confirmedAt, timeZone),
    itemsSummary: order.items.map((item) => `${item.quantity}× ${item.productName}`).join(" · ") || "Sin artículos",
    orderId: order.orderId,
  })));
}

export function formatOpenCapturePhone(phoneDisplayValue: string | null): string {
  const value = phoneDisplayValue?.trim() ?? "";
  return value === "" ? "Sin teléfono capturado" : formatPhoneForDisplay(value);
}

export function formatOpenCaptureAddress(address: CustomerOpenCaptureAddressV1 | null): string {
  if (address === null) return "Sin dirección capturada";
  const street = [address.streetLine, address.unit].filter((part) => part !== null && part.trim() !== "").join(" ");
  const location = [address.neighborhood, address.locality].filter((part) => part !== null && part.trim() !== "").join(", ");
  const formatted = [street, location].filter((part) => part !== "").join(", ");
  return formatted === "" ? "Sin dirección capturada" : formatted;
}

export interface OpenCapturesPageView<T extends { readonly createdAt: string; readonly captureDraftId: string }> {
  readonly end: number;
  readonly hasNext: boolean;
  readonly hasPrevious: boolean;
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: ActivityPageSize;
  readonly start: number;
  readonly total: number;
  readonly totalPages: number;
}

export function paginateOpenCaptures<T extends { readonly createdAt: string; readonly captureDraftId: string }>(
  items: readonly T[],
  page: number,
  pageSize: ActivityPageSize,
): OpenCapturesPageView<T> {
  const sorted = [...items].sort((left, right) => {
    const dateDifference = Date.parse(right.createdAt) - Date.parse(left.createdAt);
    if (Number.isFinite(dateDifference) && dateDifference !== 0) return dateDifference;
    return right.captureDraftId.localeCompare(left.captureDraftId);
  });
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Number.isSafeInteger(page) && page >= 1 ? Math.min(page, totalPages) : 1;
  const startIndex = (safePage - 1) * pageSize;
  const pageItems = sorted.slice(startIndex, startIndex + pageSize);
  const start = total === 0 ? 0 : startIndex + 1;
  const end = total === 0 ? 0 : startIndex + pageItems.length;
  return Object.freeze({
    end,
    hasNext: safePage < totalPages,
    hasPrevious: safePage > 1,
    items: Object.freeze(pageItems),
    page: safePage,
    pageSize,
    start,
    total,
    totalPages,
  });
}

export function formatOpenCapturesRange(view: Pick<OpenCapturesPageView<never>, "end" | "start" | "total">): string {
  if (view.total === 0) return "0 de 0";
  return `${view.start}–${view.end} de ${view.total}`;
}
