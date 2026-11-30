import assert from "node:assert/strict";
import test from "node:test";

import type { BranchOperationalDashboardV1 } from "@super-restaurant/shared-types";

import { buildTodayView, formatKitchenSeconds } from "./dashboard-today";

const RESTAURANT_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";
const REG_1 = "33333333-3333-4333-8333-333333333333";
const REG_2 = "44444444-4444-4444-8444-444444444444";
const ITEM_1 = "55555555-5555-4555-8555-555555555555";
const WAREHOUSE_1 = "66666666-6666-4666-8666-666666666666";

function makeDashboard(
  overrides?: Partial<BranchOperationalDashboardV1>,
): BranchOperationalDashboardV1 {
  return Object.freeze({
    branchId: BRANCH_ID,
    cash: Object.freeze({
      openShifts: 1,
      registers: Object.freeze([
        Object.freeze({ expectedCashBalanceMinor: 150050, registerId: REG_1 }),
      ]),
    }),
    currency: "MXN",
    date: "2026-10-06",
    generatedAt: "2026-10-06T18:30:00.000Z",
    kitchen: Object.freeze({
      from: "2026-09-30",
      stations: Object.freeze([
        Object.freeze({ avgSeconds: 185, count: 12, p90Seconds: 310, stationId: "Cocina caliente" }),
        Object.freeze({ avgSeconds: null, count: 0, p90Seconds: null, stationId: "Barra" }),
      ]),
      to: "2026-10-06",
      windowDays: 7,
    }),
    moneyVisible: true,
    openOrders: Object.freeze({
      byStatus: Object.freeze([
        Object.freeze({ count: 1, status: "draft" }),
        Object.freeze({ count: 3, status: "open" }),
        Object.freeze({ count: 2, status: "partially_paid" }),
      ]),
      total: 6,
    }),
    restaurantId: RESTAURANT_ID,
    schemaVersion: 1,
    stockAlerts: Object.freeze({
      count: 13,
      hasMore: true,
      items: Object.freeze([
        Object.freeze({
          deficit: 4,
          itemId: ITEM_1,
          itemName: "Queso mozzarella",
          minQuantity: 10,
          quantity: 6,
          unitCode: "g",
          warehouseId: WAREHOUSE_1,
          warehouseName: "Cocina",
        }),
      ]),
    }),
    timeZone: "America/Hermosillo",
    today: Object.freeze({
      cancellations: Object.freeze({ captures: 1, orders: 2, refundPendingMinor: 5500 }),
      ordersPaid: Object.freeze({ amountMinor: 120000, averageMinor: 60000, count: 2 }),
      paymentCount: 3,
      salesMinor: 125000,
      tipsMinor: 8500,
    }),
    ...overrides,
  });
}

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
  } else if (value !== null && typeof value === "object") {
    for (const entry of Object.values(value)) collectStrings(entry, out);
  }
  return out;
}

function assertCleanTexts(view: unknown): void {
  for (const text of collectStrings(view)) {
    assert.doesNotMatch(text, /\bnull\b/iu, `unexpected "null" in "${text}"`);
    assert.doesNotMatch(text, /\bundefined\b/iu, `unexpected "undefined" in "${text}"`);
    assert.doesNotMatch(text, /\brecurring\b/iu, `unexpected "recurring" in "${text}"`);
  }
}

test("buildTodayView formats server figures, order statuses, stock overflow, and kitchen times", () => {
  const view = buildTodayView(makeDashboard());
  assert.equal(Object.isFrozen(view), true);
  assert.equal(view.moneyVisible, true);
  assert.equal(view.empty, false);
  assert.deepEqual(
    view.metrics.map((card) => [card.key, card.value]),
    [
      ["sales", "$1,250.00"],
      ["tickets", "2"],
      ["average", "$600.00"],
      ["tips", "$85.00"],
      ["cancellations", "2 órdenes"],
      ["cash", "$1,500.50"],
    ],
  );
  assert.equal(
    view.metrics.find((card) => card.key === "cancellations")?.detail,
    "1 captura cerrada · Devoluciones pendientes: $55.00",
  );
  assert.deepEqual(
    view.openOrders.byStatus.map((row) => [row.status, row.label, row.count]),
    [
      ["draft", "Borrador", 1],
      ["open", "Abierta", 3],
      ["partially_paid", "Parcialmente pagada", 2],
    ],
  );
  assert.equal(view.openOrders.total, 6);

  // Stock alerts with hasMore and exact remaining count ("y N más" = 13 - 1 = 12)
  assert.ok(view.stock !== null);
  assert.equal(view.stock.count, 13);
  assert.equal(view.stock.hasMore, true);
  assert.equal(view.stock.more, 12);
  assert.equal(view.stock.rows[0]?.text, "Queso mozzarella · 4 gramos");

  // Kitchen times: formatted and null → "—"
  assert.deepEqual(
    view.kitchen.stations.map((station) => [station.station, station.average, station.p90]),
    [
      ["Cocina caliente", "3 min 5 s", "5 min 10 s"],
      ["Barra", "—", "—"],
    ],
  );
  assert.equal(formatKitchenSeconds(null), "—");
  assert.equal(formatKitchenSeconds(45), "45 s");
  assert.equal(formatKitchenSeconds(0), "0 s");
  assert.equal(formatKitchenSeconds(-1), "—");

  assertCleanTexts(view);
});

test("moneyVisible=false renders all monetary amounts as — and omits cash balances (never 0)", () => {
  const hidden = makeDashboard({
    cash: null,
    moneyVisible: false,
    stockAlerts: null,
    today: Object.freeze({
      cancellations: Object.freeze({ captures: 1, orders: 1, refundPendingMinor: null }),
      ordersPaid: Object.freeze({ amountMinor: null, averageMinor: null, count: 4 }),
      paymentCount: 4,
      salesMinor: null,
      tipsMinor: null,
    }),
  });

  const view = buildTodayView(hidden);
  assert.equal(view.moneyVisible, false);
  assert.equal(view.stock, null);

  for (const key of ["sales", "average", "tips", "cash"] as const) {
    const card = view.metrics.find((entry) => entry.key === key);
    assert.ok(card !== undefined);
    assert.equal(card.value, "—");
    assert.equal(card.detail, "Importe oculto para tu rol");
    assert.doesNotMatch(card.value, /0/u);
  }
  const cashCard = view.metrics.find((entry) => entry.key === "cash");
  assert.deepEqual(cashCard?.registers, []);
  assert.equal(
    view.metrics.find((entry) => entry.key === "cancellations")?.detail,
    "1 captura cerrada · Devoluciones pendientes: —",
  );
  assert.equal(view.metrics.find((entry) => entry.key === "tickets")?.value, "4");
  assertCleanTexts(view);
});

test("average ticket null with zero paid orders shows — and empty only when no payments and no paid orders", () => {
  const noActivity = makeDashboard({
    cash: Object.freeze({ openShifts: 0, registers: Object.freeze([]) }),
    stockAlerts: null,
    today: Object.freeze({
      cancellations: Object.freeze({ captures: 0, orders: 0, refundPendingMinor: 0 }),
      ordersPaid: Object.freeze({ amountMinor: 0, averageMinor: null, count: 0 }),
      paymentCount: 0,
      salesMinor: 0,
      tipsMinor: 0,
    }),
  });
  const emptyView = buildTodayView(noActivity);
  assert.equal(emptyView.empty, true);
  const avg = emptyView.metrics.find((card) => card.key === "average");
  assert.deepEqual([avg?.value, avg?.detail], ["—", "Sin órdenes pagadas"]);
  assert.equal(emptyView.stock, null);
  assertCleanTexts(emptyView);

  // Only payments > 0 (partial payments, no paid orders yet) → not empty
  const paymentsOnly = makeDashboard({
    today: Object.freeze({
      cancellations: Object.freeze({ captures: 0, orders: 0, refundPendingMinor: 0 }),
      ordersPaid: Object.freeze({ amountMinor: 0, averageMinor: null, count: 0 }),
      paymentCount: 1,
      salesMinor: 5000,
      tipsMinor: 0,
    }),
  });
  assert.equal(buildTodayView(paymentsOnly).empty, false);

  // Only ordersPaid > 0 → not empty
  const paidOrdersOnly = makeDashboard({
    cash: Object.freeze({
      openShifts: 2,
      registers: Object.freeze([
        Object.freeze({ expectedCashBalanceMinor: 10000, registerId: REG_1 }),
        Object.freeze({ expectedCashBalanceMinor: 20000, registerId: REG_2 }),
      ]),
    }),
    today: Object.freeze({
      cancellations: Object.freeze({ captures: 0, orders: 0, refundPendingMinor: 0 }),
      ordersPaid: Object.freeze({ amountMinor: 10000, averageMinor: 10000, count: 1 }),
      paymentCount: 0,
      salesMinor: 0,
      tipsMinor: 0,
    }),
  });
  const paidView = buildTodayView(paidOrdersOnly);
  assert.equal(paidView.empty, false);
  assert.equal(paidView.metrics.find((card) => card.key === "cash")?.value, "2 turnos abiertos");
  assertCleanTexts(paidView);
});

test("refundPendingMinor=0 renders Devoluciones pendientes: $0.00 without comparing amounts", () => {
  const zeroRefunds = makeDashboard({
    today: Object.freeze({
      cancellations: Object.freeze({ captures: 2, orders: 1, refundPendingMinor: 0 }),
      ordersPaid: Object.freeze({ amountMinor: 120000, averageMinor: 60000, count: 2 }),
      paymentCount: 3,
      salesMinor: 125000,
      tipsMinor: 8500,
    }),
  });
  const view = buildTodayView(zeroRefunds);
  assert.equal(
    view.metrics.find((card) => card.key === "cancellations")?.detail,
    "2 capturas cerradas · Devoluciones pendientes: $0.00",
  );
  assertCleanTexts(view);
});
