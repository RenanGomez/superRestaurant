import {
  BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION,
  DASHBOARD_KITCHEN_WINDOW_DAYS,
  DASHBOARD_OPEN_ORDER_STATUSES,
  DASHBOARD_STOCK_ALERTS_LIMIT,
  parseBranchOperationalDashboardRequestV1,
  parseBranchOperationalDashboardV1,
  parseDashboardKitchenTimesV1,
} from "./index.js";

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const scope = {
  branchId: "23723e10-c0bf-49fd-9363-4f0e2c60e955",
  restaurantId: "1e37ae13-8507-484c-969f-2176f77b7000",
};
const id = (suffix: string): string => `2ee5f057-7971-468d-b197-f946911743${suffix}`;

expect(BRANCH_OPERATIONAL_DASHBOARD_SCHEMA_VERSION === 1, "schema version is 1");
expect(DASHBOARD_KITCHEN_WINDOW_DAYS === 7, "kitchen window is 7 days");
expect(DASHBOARD_STOCK_ALERTS_LIMIT === 10, "stock alerts limit is 10");
expect(DASHBOARD_OPEN_ORDER_STATUSES.join(",") === "draft,open,partially_paid", "open order statuses order");

// Request parser
const validRequest = { date: "2026-10-07", schemaVersion: 1, scope };
expect(parseBranchOperationalDashboardRequestV1(validRequest) !== undefined, "valid request parses");
for (const invalid of [
  { ...validRequest, date: "2026-02-30" },
  { ...validRequest, date: "1999-12-31" },
  { ...validRequest, date: "2100-01-02" },
  { ...validRequest, schemaVersion: 2 },
  { ...validRequest, extra: true },
  { schemaVersion: 1, scope },
  { ...validRequest, scope: { restaurantId: scope.restaurantId } },
  null,
  [],
]) {
  expect(parseBranchOperationalDashboardRequestV1(invalid) === undefined, `request rejects ${JSON.stringify(invalid)}`);
}

// Kitchen times parser
const validKitchen = {
  from: "2026-10-01",
  stations: [
    { avgSeconds: null, count: 0, p90Seconds: null, stationId: "bar" },
    { avgSeconds: 750, count: 2, p90Seconds: 1200, stationId: "grill" },
  ],
  to: "2026-10-07",
  windowDays: 7,
};
const parsedKitchen = parseDashboardKitchenTimesV1(validKitchen);
expect(parsedKitchen !== undefined && parsedKitchen.stations.length === 2, "valid kitchen times parse");
expect(Object.isFrozen(parsedKitchen) && Object.isFrozen(parsedKitchen?.stations), "kitchen times frozen");
for (const invalidKitchen of [
  { ...validKitchen, windowDays: 14 },
  { ...validKitchen, from: "2026-10-02" },
  { ...validKitchen, from: "2026-09-30" },
  { ...validKitchen, stations: [{ avgSeconds: 10, count: 0, p90Seconds: null, stationId: "bar" }] },
  { ...validKitchen, stations: [{ avgSeconds: null, count: 1, p90Seconds: 10, stationId: "bar" }] },
  { ...validKitchen, stations: [{ avgSeconds: 10, count: 1, p90Seconds: null, stationId: "bar" }] },
  {
    ...validKitchen,
    stations: [
      { avgSeconds: 10, count: 1, p90Seconds: 10, stationId: "grill" },
      { avgSeconds: 20, count: 1, p90Seconds: 20, stationId: "grill" },
    ],
  },
  { ...validKitchen, stations: [{ avgSeconds: -1, count: 1, p90Seconds: 10, stationId: "bar" }] },
  { ...validKitchen, stations: [{ avgSeconds: 10, count: 1, p90Seconds: 10, stationId: "" }] },
]) {
  expect(
    parseDashboardKitchenTimesV1(invalidKitchen) === undefined,
    `kitchen rejects ${JSON.stringify(invalidKitchen)}`,
  );
}

const alertItem = (suffix: string) => ({
  deficit: 7,
  itemId: id(suffix),
  itemName: `Insumo ${suffix}`,
  minQuantity: 10,
  quantity: 3,
  unitCode: "piece",
  warehouseId: id("99"),
  warehouseName: "Bodega Principal",
});

const baseDashboard = {
  branchId: scope.branchId,
  cash: {
    openShifts: 1,
    registers: [{ expectedCashBalanceMinor: 15000, registerId: id("01") }],
  },
  currency: "MXN",
  date: "2026-10-07",
  generatedAt: "2026-10-07T18:30:00.000Z",
  kitchen: validKitchen,
  moneyVisible: true,
  openOrders: {
    byStatus: [
      { count: 1, status: "draft" },
      { count: 3, status: "open" },
      { count: 2, status: "partially_paid" },
    ],
    total: 6,
  },
  restaurantId: scope.restaurantId,
  schemaVersion: 1,
  stockAlerts: {
    count: 2,
    hasMore: false,
    items: [alertItem("11"), alertItem("12")],
  },
  timeZone: "America/Hermosillo",
  today: {
    cancellations: { captures: 1, orders: 1, refundPendingMinor: 500 },
    ordersPaid: { amountMinor: 60000, averageMinor: 30000, count: 2 },
    paymentCount: 3,
    salesMinor: 65000,
    tipsMinor: 1200,
  },
};

const parsed = parseBranchOperationalDashboardV1(baseDashboard);
expect(parsed !== undefined, "valid full dashboard parses");
expect(Object.isFrozen(parsed) && Object.isFrozen(parsed?.openOrders.byStatus), "dashboard is frozen");

// Valid empty day (ordersPaid.count === 0 -> averageMinor === null, no open shifts)
const emptyDay = parseBranchOperationalDashboardV1({
  ...baseDashboard,
  cash: { openShifts: 0, registers: [] },
  openOrders: {
    byStatus: [
      { count: 0, status: "draft" },
      { count: 0, status: "open" },
      { count: 0, status: "partially_paid" },
    ],
    total: 0,
  },
  stockAlerts: { count: 0, hasMore: false, items: [] },
  today: {
    cancellations: { captures: 0, orders: 0, refundPendingMinor: 0 },
    ordersPaid: { amountMinor: 0, averageMinor: null, count: 0 },
    paymentCount: 0,
    salesMinor: 0,
    tipsMinor: 0,
  },
});
expect(emptyDay !== undefined, "empty day parses");

// Valid 12 stock alerts capped to 10 with hasMore: true
const tenItems = Array.from({ length: 10 }, (_, index) => alertItem(String(index + 20).padStart(2, "0")));
const cappedAlerts = parseBranchOperationalDashboardV1({
  ...baseDashboard,
  stockAlerts: { count: 12, hasMore: true, items: tenItems },
});
expect(cappedAlerts !== undefined && cappedAlerts.stockAlerts?.hasMore === true, "12 alerts with 10 items parses");

// Valid stockAlerts: null (actor without catalog.read)
const noCatalog = parseBranchOperationalDashboardV1({ ...baseDashboard, stockAlerts: null });
expect(noCatalog !== undefined && noCatalog.stockAlerts === null, "stockAlerts: null parses");

// Valid viewer/auditor (moneyVisible: false -> all money fields and cash null, counts preserved)
const viewerDashboard = {
  ...baseDashboard,
  cash: null,
  moneyVisible: false,
  today: {
    cancellations: { captures: 1, orders: 1, refundPendingMinor: null },
    ordersPaid: { amountMinor: null, averageMinor: null, count: 2 },
    paymentCount: 3,
    salesMinor: null,
    tipsMinor: null,
  },
};
const parsedViewer = parseBranchOperationalDashboardV1(viewerDashboard);
expect(
  parsedViewer !== undefined && parsedViewer.moneyVisible === false && parsedViewer.cash === null
    && parsedViewer.today.salesMinor === null && parsedViewer.today.paymentCount === 3,
  "viewer dashboard with null money and cash parses",
);

// Fail-closed checks:
// 1) openOrders.total mismatch or wrong status order
for (const badOpen of [
  { ...baseDashboard.openOrders, total: 5 },
  {
    byStatus: [
      { count: 3, status: "open" },
      { count: 1, status: "draft" },
      { count: 2, status: "partially_paid" },
    ],
    total: 6,
  },
  { byStatus: [{ count: 1, status: "draft" }], total: 1 },
]) {
  expect(
    parseBranchOperationalDashboardV1({ ...baseDashboard, openOrders: badOpen }) === undefined,
    `rejects bad openOrders ${JSON.stringify(badOpen)}`,
  );
}

// 2) stockAlerts hasMore / count / items.length coherence
for (const badAlerts of [
  { count: 12, hasMore: false, items: tenItems },
  { count: 10, hasMore: true, items: tenItems },
  { count: 2, hasMore: true, items: [alertItem("11"), alertItem("12")] },
  { count: 3, hasMore: false, items: [alertItem("11"), alertItem("12")] },
  { count: 12, hasMore: true, items: [alertItem("11")] },
  { count: 1, hasMore: false, items: [{ ...alertItem("11"), deficit: 6 }] },
]) {
  expect(
    parseBranchOperationalDashboardV1({ ...baseDashboard, stockAlerts: badAlerts }) === undefined,
    `rejects bad stockAlerts ${JSON.stringify(badAlerts)}`,
  );
}

// 3) ordersPaid.averageMinor coherence
for (const badOrdersPaid of [
  { amountMinor: 0, averageMinor: 0, count: 0 },
  { amountMinor: 60000, averageMinor: null, count: 2 },
  { amountMinor: null, averageMinor: 30000, count: 2 },
]) {
  expect(
    parseBranchOperationalDashboardV1({
      ...baseDashboard,
      today: { ...baseDashboard.today, ordersPaid: badOrdersPaid },
    }) === undefined,
    `rejects bad ordersPaid ${JSON.stringify(badOrdersPaid)}`,
  );
}

// 4) moneyVisible = false MUST NOT have any numeric money field or non-null cash
for (const leaked of [
  { ...viewerDashboard, cash: { openShifts: 0, registers: [] } },
  { ...viewerDashboard, today: { ...viewerDashboard.today, salesMinor: 0 } },
  { ...viewerDashboard, today: { ...viewerDashboard.today, tipsMinor: 0 } },
  {
    ...viewerDashboard,
    today: { ...viewerDashboard.today, ordersPaid: { amountMinor: 0, averageMinor: null, count: 2 } },
  },
  {
    ...viewerDashboard,
    today: { ...viewerDashboard.today, ordersPaid: { amountMinor: null, averageMinor: 100, count: 2 } },
  },
  {
    ...viewerDashboard,
    today: { ...viewerDashboard.today, cancellations: { captures: 1, orders: 1, refundPendingMinor: 0 } },
  },
]) {
  expect(
    parseBranchOperationalDashboardV1(leaked) === undefined,
    "rejects moneyVisible=false with leaked money or cash",
  );
}

// 5) moneyVisible = true MUST NOT have null cash or null money fields
for (const missingMoney of [
  { ...baseDashboard, cash: null },
  { ...baseDashboard, today: { ...baseDashboard.today, salesMinor: null } },
  { ...baseDashboard, today: { ...baseDashboard.today, tipsMinor: null } },
  {
    ...baseDashboard,
    today: { ...baseDashboard.today, cancellations: { captures: 1, orders: 1, refundPendingMinor: null } },
  },
]) {
  expect(
    parseBranchOperationalDashboardV1(missingMoney) === undefined,
    "rejects moneyVisible=true with null money or cash",
  );
}

// 6) timeZone, currency, and kitchen.to === date consistency
for (const inconsistent of [
  { ...baseDashboard, timeZone: "Not/A_Zone" },
  { ...baseDashboard, currency: "mxn" },
  { ...baseDashboard, currency: "MX" },
  { ...baseDashboard, generatedAt: "2026-10-07T18:30:00Z" },
  { ...baseDashboard, date: "2026-10-08" },
  { ...baseDashboard, cash: { openShifts: 0, registers: [{ expectedCashBalanceMinor: 100, registerId: id("01") }] } },
]) {
  expect(
    parseBranchOperationalDashboardV1(inconsistent) === undefined,
    "rejects inconsistent timeZone/currency/date/cash",
  );
}
