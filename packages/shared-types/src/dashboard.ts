import type { BranchScope } from "./index.js";
import { INVENTORY_UNITS, type InventoryUnitV1 } from "./inventory.js";

/**
 * Single-call operational dashboard contract for one Branch ("Hoy" cards + 7-day kitchen times).
 * Money is integer minor units plus ISO currency, or `null` when `moneyVisible` is false
 * (viewer/auditor). Parsers fail closed on any internal inconsistency.
 */
export const BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION = 1 as const;
export const DASHBOARD_OPEN_ORDER_STATUSES = Object.freeze(["draft", "open", "partially_paid"] as const);
export const DASHBOARD_STOCK_ALERTS_LIMIT = 10 as const;
export const DASHBOARD_KITCHEN_WINDOW_DAYS = 7 as const;

const MAX_KITCHEN_STATIONS = 200;
const MAX_CASH_REGISTERS = 50;
const DAY_MS = 86_400_000;

export type DashboardOpenOrderStatusV1 = (typeof DASHBOARD_OPEN_ORDER_STATUSES)[number];

export interface BranchOperationalDashboardRequestV1 {
  readonly schemaVersion: typeof BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION;
  readonly scope: BranchScope;
  /** Calendar day `YYYY-MM-DD` in the Restaurant's zone. */
  readonly date: string;
}

export interface DashboardStockAlertV1 {
  readonly itemId: string;
  readonly itemName: string;
  readonly unitCode: InventoryUnitV1;
  readonly warehouseId: string;
  readonly warehouseName: string;
  readonly quantity: number;
  readonly minQuantity: number;
  readonly deficit: number;
}

export interface DashboardKitchenStationV1 {
  readonly stationId: string;
  readonly count: number;
  readonly avgSeconds: number | null;
  readonly p90Seconds: number | null;
}

export interface DashboardKitchenTimesV1 {
  readonly windowDays: typeof DASHBOARD_KITCHEN_WINDOW_DAYS;
  readonly from: string;
  readonly to: string;
  readonly stations: readonly DashboardKitchenStationV1[];
}

export interface DashboardTodaySummaryV1 {
  readonly salesMinor: number | null;
  readonly tipsMinor: number | null;
  readonly paymentCount: number;
  readonly ordersPaid: {
    readonly count: number;
    readonly amountMinor: number | null;
    readonly averageMinor: number | null;
  };
  readonly cancellations: {
    readonly orders: number;
    readonly captures: number;
    readonly refundPendingMinor: number | null;
  };
}

export interface DashboardOpenOrderStatusCountV1 {
  readonly status: DashboardOpenOrderStatusV1;
  readonly count: number;
}

export interface DashboardOpenOrdersV1 {
  readonly byStatus: readonly DashboardOpenOrderStatusCountV1[];
  readonly total: number;
}

export interface DashboardStockAlertsSummaryV1 {
  readonly count: number;
  readonly items: readonly DashboardStockAlertV1[];
  readonly hasMore: boolean;
}

export interface DashboardCashRegisterV1 {
  readonly registerId: string;
  readonly expectedCashBalanceMinor: number;
}

export interface DashboardCashSummaryV1 {
  readonly openShifts: number;
  readonly registers: readonly DashboardCashRegisterV1[];
}

export interface BranchOperationalDashboardV1 {
  readonly schemaVersion: typeof BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION;
  readonly restaurantId: string;
  readonly branchId: string;
  readonly date: string;
  readonly generatedAt: string;
  readonly timeZone: string;
  readonly currency: string;
  readonly moneyVisible: boolean;
  readonly today: DashboardTodaySummaryV1;
  readonly openOrders: DashboardOpenOrdersV1;
  readonly stockAlerts: DashboardStockAlertsSummaryV1 | null;
  readonly cash: DashboardCashSummaryV1 | null;
  readonly kitchen: DashboardKitchenTimesV1;
}

export function parseBranchOperationalDashboardRequestV1(
  value: unknown,
): BranchOperationalDashboardRequestV1 | undefined {
  const record = exactRecord(value, ["schemaVersion", "scope", "date"]);
  if (record === undefined || own(record, "schemaVersion") !== BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION) {
    return undefined;
  }
  const scope = parseScope(own(record, "scope"));
  const date = calendarDate(own(record, "date"), "2000-01-01", "2100-01-01");
  return scope === undefined || date === undefined
    ? undefined
    : Object.freeze({ date, schemaVersion: BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION, scope });
}

export function parseDashboardKitchenTimesV1(value: unknown): DashboardKitchenTimesV1 | undefined {
  const record = exactRecord(value, ["windowDays", "from", "to", "stations"]);
  if (record === undefined || own(record, "windowDays") !== DASHBOARD_KITCHEN_WINDOW_DAYS) return undefined;
  const from = calendarDate(own(record, "from"), "1999-12-26", "2100-01-01");
  const to = calendarDate(own(record, "to"), "2000-01-01", "2100-01-01");
  const rawStations = denseArray(own(record, "stations"), MAX_KITCHEN_STATIONS);
  if (from === undefined || to === undefined || rawStations === undefined) return undefined;
  const diffDays = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS;
  if (diffDays !== DASHBOARD_KITCHEN_WINDOW_DAYS - 1) return undefined;

  const stations: DashboardKitchenStationV1[] = [];
  const seen = new Set<string>();
  for (const item of rawStations) {
    const station = parseKitchenStation(item);
    if (station === undefined || seen.has(station.stationId)) return undefined;
    seen.add(station.stationId);
    stations.push(station);
  }
  return Object.freeze({
    from,
    stations: Object.freeze(stations),
    to,
    windowDays: DASHBOARD_KITCHEN_WINDOW_DAYS,
  });
}

export function parseBranchOperationalDashboardV1(value: unknown): BranchOperationalDashboardV1 | undefined {
  const record = exactRecord(value, [
    "schemaVersion",
    "restaurantId",
    "branchId",
    "date",
    "generatedAt",
    "timeZone",
    "currency",
    "moneyVisible",
    "today",
    "openOrders",
    "stockAlerts",
    "cash",
    "kitchen",
  ]);
  if (record === undefined || own(record, "schemaVersion") !== BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION) {
    return undefined;
  }
  const restaurantId = uuid(own(record, "restaurantId"));
  const branchId = uuid(own(record, "branchId"));
  const date = calendarDate(own(record, "date"), "2000-01-01", "2100-01-01");
  const generatedAt = timestamp(own(record, "generatedAt"));
  const timeZone = timeZoneId(own(record, "timeZone"));
  const rawCurrency = own(record, "currency");
  const currency = typeof rawCurrency === "string" && /^[A-Z]{3}$/u.test(rawCurrency) ? rawCurrency : undefined;
  const moneyVisible = own(record, "moneyVisible");
  if (
    restaurantId === undefined
    || branchId === undefined
    || date === undefined
    || generatedAt === undefined
    || timeZone === undefined
    || currency === undefined
    || typeof moneyVisible !== "boolean"
  ) {
    return undefined;
  }

  const today = parseToday(own(record, "today"), moneyVisible);
  const openOrders = parseOpenOrders(own(record, "openOrders"));
  const stockAlerts = parseStockAlerts(own(record, "stockAlerts"));
  const cash = parseCash(own(record, "cash"), moneyVisible);
  const kitchen = parseDashboardKitchenTimesV1(own(record, "kitchen"));

  if (
    today === undefined
    || openOrders === undefined
    || stockAlerts === undefined
    || cash === undefined
    || kitchen === undefined
    || kitchen.to !== date
  ) {
    return undefined;
  }

  return Object.freeze({
    branchId,
    cash,
    currency,
    date,
    generatedAt,
    kitchen,
    moneyVisible,
    openOrders,
    restaurantId,
    schemaVersion: BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION,
    stockAlerts,
    timeZone,
    today,
  });
}

function parseToday(value: unknown, moneyVisible: boolean): DashboardTodaySummaryV1 | undefined {
  const record = exactRecord(value, ["salesMinor", "tipsMinor", "paymentCount", "ordersPaid", "cancellations"]);
  if (record === undefined) return undefined;
  const salesMinor = nullableNonNegInt(own(record, "salesMinor"));
  const tipsMinor = nullableNonNegInt(own(record, "tipsMinor"));
  const paymentCount = nonNegInt(own(record, "paymentCount"));
  const ordersPaid = parseOrdersPaid(own(record, "ordersPaid"), moneyVisible);
  const cancellations = parseCancellations(own(record, "cancellations"), moneyVisible);
  if (
    salesMinor === undefined
    || tipsMinor === undefined
    || paymentCount === undefined
    || ordersPaid === undefined
    || cancellations === undefined
  ) {
    return undefined;
  }

  if (!moneyVisible) {
    if (salesMinor !== null || tipsMinor !== null) return undefined;
  } else {
    if (salesMinor === null || tipsMinor === null) return undefined;
    if (!Number.isSafeInteger(salesMinor + tipsMinor)) return undefined;
    if (paymentCount === 0 && (salesMinor !== 0 || tipsMinor !== 0)) return undefined;
    if (paymentCount > 0 && salesMinor < 1) return undefined;
  }

  return Object.freeze({
    cancellations,
    ordersPaid,
    paymentCount,
    salesMinor,
    tipsMinor,
  });
}

function parseOrdersPaid(
  value: unknown,
  moneyVisible: boolean,
): DashboardTodaySummaryV1["ordersPaid"] | undefined {
  const record = exactRecord(value, ["count", "amountMinor", "averageMinor"]);
  if (record === undefined) return undefined;
  const count = nonNegInt(own(record, "count"));
  const amountMinor = nullableNonNegInt(own(record, "amountMinor"));
  const averageMinor = nullableNonNegInt(own(record, "averageMinor"));
  if (count === undefined || amountMinor === undefined || averageMinor === undefined) return undefined;

  if (!moneyVisible) {
    if (amountMinor !== null || averageMinor !== null) return undefined;
  } else {
    if (amountMinor === null) return undefined;
    if (count > 0 && amountMinor < 1) return undefined;
  }

  if (count === 0 || amountMinor === null) {
    if (averageMinor !== null) return undefined;
  } else if (averageMinor === null) {
    return undefined;
  }

  return Object.freeze({ amountMinor, averageMinor, count });
}

function parseCancellations(
  value: unknown,
  moneyVisible: boolean,
): DashboardTodaySummaryV1["cancellations"] | undefined {
  const record = exactRecord(value, ["orders", "captures", "refundPendingMinor"]);
  if (record === undefined) return undefined;
  const orders = nonNegInt(own(record, "orders"));
  const captures = nonNegInt(own(record, "captures"));
  const refundPendingMinor = nullableNonNegInt(own(record, "refundPendingMinor"));
  if (orders === undefined || captures === undefined || refundPendingMinor === undefined) return undefined;

  if (!moneyVisible) {
    if (refundPendingMinor !== null) return undefined;
  } else {
    if (refundPendingMinor === null) return undefined;
    if (refundPendingMinor > 0 && orders < 1) return undefined;
  }

  return Object.freeze({ captures, orders, refundPendingMinor });
}

function parseOpenOrders(value: unknown): DashboardOpenOrdersV1 | undefined {
  const record = exactRecord(value, ["byStatus", "total"]);
  if (record === undefined) return undefined;
  const rawByStatus = denseArray(own(record, "byStatus"), DASHBOARD_OPEN_ORDER_STATUSES.length);
  const total = nonNegInt(own(record, "total"));
  if (rawByStatus === undefined || rawByStatus.length !== DASHBOARD_OPEN_ORDER_STATUSES.length || total === undefined) {
    return undefined;
  }
  const byStatus: DashboardOpenOrderStatusCountV1[] = [];
  let sum = 0;
  for (let index = 0; index < DASHBOARD_OPEN_ORDER_STATUSES.length; index += 1) {
    const item = exactRecord(rawByStatus[index], ["status", "count"]);
    if (item === undefined) return undefined;
    const expectedStatus = DASHBOARD_OPEN_ORDER_STATUSES[index] as DashboardOpenOrderStatusV1;
    const count = nonNegInt(own(item, "count"));
    if (own(item, "status") !== expectedStatus || count === undefined) return undefined;
    sum += count;
    if (!Number.isSafeInteger(sum)) return undefined;
    byStatus.push(Object.freeze({ count, status: expectedStatus }));
  }
  if (sum !== total) return undefined;
  return Object.freeze({ byStatus: Object.freeze(byStatus), total });
}

function parseStockAlerts(value: unknown): DashboardStockAlertsSummaryV1 | null | undefined {
  if (value === null) return null;
  const record = exactRecord(value, ["count", "items", "hasMore"]);
  if (record === undefined) return undefined;
  const count = nonNegInt(own(record, "count"));
  const rawItems = denseArray(own(record, "items"), DASHBOARD_STOCK_ALERTS_LIMIT);
  const hasMore = own(record, "hasMore");
  if (count === undefined || rawItems === undefined || typeof hasMore !== "boolean") return undefined;

  if (count <= DASHBOARD_STOCK_ALERTS_LIMIT) {
    if (rawItems.length !== count || hasMore !== false) return undefined;
  } else if (rawItems.length !== DASHBOARD_STOCK_ALERTS_LIMIT || hasMore !== true) {
    return undefined;
  }

  const items: DashboardStockAlertV1[] = [];
  for (const rawItem of rawItems) {
    const item = parseStockAlertItem(rawItem);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return Object.freeze({ count, hasMore, items: Object.freeze(items) });
}

function parseStockAlertItem(value: unknown): DashboardStockAlertV1 | undefined {
  const record = exactRecord(value, [
    "itemId", "itemName", "unitCode", "warehouseId", "warehouseName", "quantity", "minQuantity", "deficit",
  ]);
  if (record === undefined) return undefined;
  const itemId = uuid(own(record, "itemId"));
  const itemName = text(own(record, "itemName"), 1, 160);
  const unitCode = member(own(record, "unitCode"), INVENTORY_UNITS);
  const warehouseId = uuid(own(record, "warehouseId"));
  const warehouseName = text(own(record, "warehouseName"), 1, 160);
  const quantity = signedInt(own(record, "quantity"));
  const minQuantity = nonNegInt(own(record, "minQuantity"));
  const deficit = nonNegInt(own(record, "deficit"));
  if (
    itemId === undefined
    || itemName === undefined
    || unitCode === undefined
    || warehouseId === undefined
    || warehouseName === undefined
    || quantity === undefined
    || minQuantity === undefined
    || minQuantity < 1
    || deficit === undefined
    || deficit < 1
    || deficit !== minQuantity - quantity
  ) {
    return undefined;
  }
  return Object.freeze({
    deficit,
    itemId,
    itemName,
    minQuantity,
    quantity,
    unitCode,
    warehouseId,
    warehouseName,
  });
}

function parseCash(value: unknown, moneyVisible: boolean): DashboardCashSummaryV1 | null | undefined {
  if (!moneyVisible) return value === null ? null : undefined;
  if (value === null) return undefined;
  const record = exactRecord(value, ["openShifts", "registers"]);
  if (record === undefined) return undefined;
  const openShifts = nonNegInt(own(record, "openShifts"));
  const rawRegisters = denseArray(own(record, "registers"), MAX_CASH_REGISTERS);
  if (openShifts === undefined || rawRegisters === undefined) return undefined;
  if (openShifts === 0 && rawRegisters.length > 0) return undefined;

  const registers: DashboardCashRegisterV1[] = [];
  const seen = new Set<string>();
  for (const rawRegister of rawRegisters) {
    const reg = exactRecord(rawRegister, ["registerId", "expectedCashBalanceMinor"]);
    if (reg === undefined) return undefined;
    const registerId = uuid(own(reg, "registerId"));
    const expectedCashBalanceMinor = signedInt(own(reg, "expectedCashBalanceMinor"));
    if (registerId === undefined || expectedCashBalanceMinor === undefined || seen.has(registerId)) {
      return undefined;
    }
    seen.add(registerId);
    registers.push(Object.freeze({ expectedCashBalanceMinor, registerId }));
  }
  return Object.freeze({ openShifts, registers: Object.freeze(registers) });
}

function parseKitchenStation(value: unknown): DashboardKitchenStationV1 | undefined {
  const record = exactRecord(value, ["stationId", "count", "avgSeconds", "p90Seconds"]);
  if (record === undefined) return undefined;
  const stationId = stationText(own(record, "stationId"));
  const count = nonNegInt(own(record, "count"));
  const avgSeconds = nullableNonNegInt(own(record, "avgSeconds"));
  const p90Seconds = nullableNonNegInt(own(record, "p90Seconds"));
  if (stationId === undefined || count === undefined || avgSeconds === undefined || p90Seconds === undefined) {
    return undefined;
  }
  if (count === 0) {
    if (avgSeconds !== null || p90Seconds !== null) return undefined;
  } else if (avgSeconds === null || p90Seconds === null) {
    return undefined;
  }
  return Object.freeze({ avgSeconds, count, p90Seconds, stationId });
}

function parseScope(value: unknown): BranchScope | undefined {
  const record = exactRecord(value, ["restaurantId", "branchId"]);
  const restaurantId = record === undefined ? undefined : uuid(own(record, "restaurantId"));
  const branchId = record === undefined ? undefined : uuid(own(record, "branchId"));
  return restaurantId === undefined || branchId === undefined
    ? undefined
    : Object.freeze({ branchId, restaurantId }) as BranchScope;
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

function nullableNonNegInt(value: unknown): number | null | undefined {
  return value === null ? null : nonNegInt(value);
}

function signedInt(value: unknown): number | undefined {
  return Number.isSafeInteger(value) ? value as number : undefined;
}

function text(value: unknown, min: number, max: number): string | undefined {
  return typeof value === "string" && value === value.trim() && value.length >= min && value.length <= max
    ? value
    : undefined;
}

function stationText(value: unknown): string | undefined {
  return typeof value === "string"
    && value === value.trim()
    && value.length >= 1
    && value.length <= 64
    && !/[\p{Cc}]/u.test(value)
    ? value
    : undefined;
}

function calendarDate(value: unknown, min: string, max: string): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return undefined;
  const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(milliseconds)
    && new Date(milliseconds).toISOString().startsWith(value)
    && value >= min
    && value <= max
    ? value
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
