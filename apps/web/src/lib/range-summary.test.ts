import assert from "node:assert/strict";
import test from "node:test";

import type { BranchDaySummaryV1, BranchRangeSummaryV1, BranchScope } from "@super-restaurant/shared-types";

import { buildRangeView, detectRangePreset, presetRange, rangeHref, rangeQuery } from "./range-summary";

const id = "11111111-1111-4111-8111-111111111111";
const scope = { branchId: id, restaurantId: id } as unknown as BranchScope;

function makeDay(date: string, overrides?: Partial<BranchDaySummaryV1>): BranchDaySummaryV1 {
  return {
    cancellations: { captures: 0, orders: 0, refundPendingMinor: 0 },
    currency: "MXN",
    date,
    deliveriesSettled: { cashCollectedMinor: 0, count: 0 },
    deliveryFees: { amountMinor: 0, orderCount: 0 },
    ordersPaid: { amountMinor: 0, averageMinor: null, count: 0 },
    salesByChannel: [
      { amountMinor: 0, channel: "table", paymentCount: 0, tipMinor: 0 },
      { amountMinor: 0, channel: "counter", paymentCount: 0, tipMinor: 0 },
      { amountMinor: 0, channel: "takeout", paymentCount: 0, tipMinor: 0 },
      { amountMinor: 0, channel: "delivery", paymentCount: 0, tipMinor: 0 },
    ],
    salesByMethod: [
      { amountMinor: 0, method: "cash", paymentCount: 0, tipMinor: 0 },
      { amountMinor: 0, method: "card_manual", paymentCount: 0, tipMinor: 0 },
      { amountMinor: 0, method: "transfer", paymentCount: 0, tipMinor: 0 },
    ],
    schemaVersion: 1,
    scope,
    shifts: [],
    timeZone: "America/Hermosillo",
    totals: { cashTipsMinor: 0, paymentCount: 0, salesMinor: 0, tipsMinor: 0 },
    ...overrides,
  } as unknown as BranchDaySummaryV1;
}

const DAY_MS = 86_400_000;
function inclusiveDays(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS + 1;
}

test("presets resolve calendar dates across month, leap-day, and year boundaries", () => {
  assert.deepEqual(presetRange("today", "2026-03-01"), { from: "2026-03-01", to: "2026-03-01" });
  assert.deepEqual(presetRange("yesterday", "2026-03-01"), { from: "2026-02-28", to: "2026-02-28" });
  assert.deepEqual(presetRange("yesterday", "2024-03-01"), { from: "2024-02-29", to: "2024-02-29" });
  assert.deepEqual(presetRange("last7", "2026-03-01"), { from: "2026-02-23", to: "2026-03-01" });
  assert.deepEqual(presetRange("month", "2026-03-15"), { from: "2026-03-01", to: "2026-03-15" });

  // Year boundary
  assert.deepEqual(presetRange("yesterday", "2026-01-01"), { from: "2025-12-31", to: "2025-12-31" });
  assert.deepEqual(presetRange("last7", "2026-01-03"), { from: "2025-12-28", to: "2026-01-03" });
  assert.deepEqual(presetRange("month", "2026-01-01"), { from: "2026-01-01", to: "2026-01-01" });

  // Never exceeds 31 inclusive days
  const last7 = presetRange("last7", "2026-10-31");
  assert.equal(inclusiveDays(last7.from, last7.to), 7);
  assert.ok(inclusiveDays(last7.from, last7.to) <= 31);
  const month = presetRange("month", "2026-10-31");
  assert.equal(inclusiveDays(month.from, month.to), 31);

  assert.equal(detectRangePreset("2026-03-01", "2026-03-01", "2026-03-01"), "today");
  assert.equal(detectRangePreset("2026-02-28", "2026-02-28", "2026-03-01"), "yesterday");
  assert.equal(detectRangePreset("2026-02-23", "2026-03-01", "2026-03-01"), "last7");
  assert.equal(detectRangePreset("2026-03-01", "2026-03-15", "2026-03-15"), "month");
  assert.equal(detectRangePreset("2026-03-02", "2026-03-10", "2026-03-15"), "custom");

  assert.equal(rangeQuery({ from: "2026-03-01", to: "2026-03-07" }), "/app/reports/day?from=2026-03-01&to=2026-03-07");
  assert.equal(rangeQuery({ date: "2026-03-05" }), "/app/reports/day?date=2026-03-05");
  assert.equal(rangeHref("last7", "2026-03-07"), "/app/reports/day?from=2026-03-01&to=2026-03-07");
});

test("buildRangeView formats server totals directly without summing days[]", () => {
  const day1 = makeDay("2026-10-05", {
    totals: { cashTipsMinor: 1000, paymentCount: 1, salesMinor: 50000, tipsMinor: 1500 },
  });
  const day2 = makeDay("2026-10-06", {
    cancellations: { captures: 1, orders: 1, refundPendingMinor: 2000 },
    deliveryFees: { amountMinor: 3500, orderCount: 1 },
    totals: { cashTipsMinor: 2500, paymentCount: 2, salesMinor: 100000, tipsMinor: 3500 },
  });
  // Intentionally distinct server totals to prove the view formats summary.totals and never sums days[].
  const summary: BranchRangeSummaryV1 = {
    currency: "MXN",
    days: [day1, day2],
    from: "2026-10-05",
    schemaVersion: 1,
    scope,
    timeZone: "America/Hermosillo",
    to: "2026-10-06",
    totals: {
      averageMinor: 33334,
      cashTipsMinor: 9900,
      ordersPaid: 3,
      ordersPaidAmountMinor: 100001,
      paymentCount: 7,
      salesMinor: 250000,
      tipsMinor: 12000,
    },
  };

  const view = buildRangeView(summary);
  assert.equal(view.empty, false);
  assert.deepEqual(
    view.cards.map((card) => [card.key, card.value]),
    [
      ["sales", "$2,500.00"],
      ["tips", "$120.00"],
      ["delivery", "—"],
      ["cancelled", "—"],
      ["average", "$333.34"],
    ],
  );
  assert.equal(view.cards[0]?.detail, "7 pagos · 3 órdenes pagadas");
  assert.equal(view.cards[1]?.detail, "En efectivo: $99.00");
  assert.equal(view.cards[4]?.detail, "Promedio por orden pagada");

  // Ascending per-day table formatted from each day's server figures.
  assert.deepEqual(view.days, [
    { cashTips: "$10.00", date: "2026-10-05", href: "/app/reports/day?date=2026-10-05", payments: 1, sales: "$500.00" },
    { cashTips: "$25.00", date: "2026-10-06", href: "/app/reports/day?date=2026-10-06", payments: 2, sales: "$1,000.00" },
  ]);
});

test("buildRangeView handles null averageMinor and empty ranges cleanly", () => {
  const emptySummary: BranchRangeSummaryV1 = {
    currency: "MXN",
    days: [makeDay("2026-10-05")],
    from: "2026-10-05",
    schemaVersion: 1,
    scope,
    timeZone: "America/Hermosillo",
    to: "2026-10-05",
    totals: {
      averageMinor: null,
      cashTipsMinor: 0,
      ordersPaid: 0,
      ordersPaidAmountMinor: 0,
      paymentCount: 0,
      salesMinor: 0,
      tipsMinor: 0,
    },
  };

  const view = buildRangeView(emptySummary);
  assert.equal(view.empty, true);
  const average = view.cards.find((card) => card.key === "average");
  assert.deepEqual([average?.label, average?.value, average?.detail], ["Ticket promedio", "—", "Sin órdenes pagadas"]);
  assert.equal(view.days.length, 1);
  assert.equal(view.days[0]?.sales, "$0.00");
});
