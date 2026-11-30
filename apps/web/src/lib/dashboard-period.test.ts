import assert from "node:assert/strict";
import test from "node:test";

import type { BranchDaySummaryV1, BranchRangeSummaryV1, BranchScope } from "@super-restaurant/shared-types";

import { buildWeekColumns, weekComparisonRanges } from "./dashboard-period";

const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const ID = "11111111-1111-4111-8111-111111111111";
const SCOPE = Object.freeze({ branchId: ID, restaurantId: ID }) as unknown as BranchScope;

function inclusiveDays(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS + 1;
}

function dayDiff(later: string, earlier: string): number {
  return (Date.parse(`${later}T00:00:00.000Z`) - Date.parse(`${earlier}T00:00:00.000Z`)) / DAY_MS;
}

function makeDay(date: string, salesMinor: number): BranchDaySummaryV1 {
  return Object.freeze({
    cancellations: Object.freeze({ captures: 0, orders: 0, refundPendingMinor: 0 }),
    currency: "MXN",
    date,
    deliveriesSettled: Object.freeze({ cashCollectedMinor: 0, count: 0 }),
    deliveryFees: Object.freeze({ amountMinor: 0, orderCount: 0 }),
    ordersPaid: Object.freeze({ amountMinor: salesMinor, averageMinor: salesMinor > 0 ? salesMinor : null, count: salesMinor > 0 ? 1 : 0 }),
    salesByChannel: Object.freeze([]),
    salesByMethod: Object.freeze([]),
    schemaVersion: 1,
    scope: SCOPE,
    shifts: Object.freeze([]),
    timeZone: "America/Hermosillo",
    totals: Object.freeze({ cashTipsMinor: 0, paymentCount: salesMinor > 0 ? 1 : 0, salesMinor, tipsMinor: 0 }),
  }) as unknown as BranchDaySummaryV1;
}

test("weekComparisonRanges handles Monday, Sunday, month/year boundaries, and Feb 29", () => {
  const cases: ReadonlyArray<{
    readonly label: string;
    readonly now: string;
    readonly timeZone: string;
    readonly expectedCurrent: { readonly from: string; readonly to: string };
    readonly expectedPrevious: { readonly from: string; readonly to: string };
  }> = [
    {
      expectedCurrent: { from: "2026-10-05", to: "2026-10-05" },
      expectedPrevious: { from: "2026-09-28", to: "2026-09-28" },
      label: "Monday (1-day span crossing month boundary)",
      now: "2026-10-05T18:00:00.000Z",
      timeZone: "America/Hermosillo",
    },
    {
      expectedCurrent: { from: "2026-10-05", to: "2026-10-11" },
      expectedPrevious: { from: "2026-09-28", to: "2026-10-04" },
      label: "Sunday (full 7-day span)",
      now: "2026-10-11T18:00:00.000Z",
      timeZone: "America/Hermosillo",
    },
    {
      expectedCurrent: { from: "2026-02-23", to: "2026-03-01" },
      expectedPrevious: { from: "2026-02-16", to: "2026-02-22" },
      label: "Month crossing on non-leap March 1 (Sunday)",
      now: "2026-03-01T18:00:00.000Z",
      timeZone: "America/Hermosillo",
    },
    {
      expectedCurrent: { from: "2025-12-29", to: "2026-01-01" },
      expectedPrevious: { from: "2025-12-22", to: "2025-12-25" },
      label: "Year crossing on January 1 (Thursday)",
      now: "2026-01-01T18:00:00.000Z",
      timeZone: "America/Hermosillo",
    },
    {
      expectedCurrent: { from: "2024-02-26", to: "2024-02-29" },
      expectedPrevious: { from: "2024-02-19", to: "2024-02-22" },
      label: "Leap day Feb 29 (Thursday)",
      now: "2024-02-29T18:00:00.000Z",
      timeZone: "America/Hermosillo",
    },
    {
      expectedCurrent: { from: "2024-02-26", to: "2024-03-03" },
      expectedPrevious: { from: "2024-02-19", to: "2024-02-25" },
      label: "Week crossing leap day Feb 29 into March",
      now: "2024-03-03T18:00:00.000Z",
      timeZone: "America/Hermosillo",
    },
    {
      expectedCurrent: { from: "2026-10-05", to: "2026-10-05" },
      expectedPrevious: { from: "2026-09-28", to: "2026-09-28" },
      label: "Time zone resolves local Monday before UTC Tuesday",
      now: "2026-10-06T03:30:00.000Z",
      timeZone: "America/Hermosillo",
    },
  ];

  for (const entry of cases) {
    const ranges = weekComparisonRanges(new Date(entry.now), entry.timeZone);
    assert.equal(Object.isFrozen(ranges), true, entry.label);
    assert.deepEqual(ranges.current, entry.expectedCurrent, entry.label);
    assert.deepEqual(ranges.previous, entry.expectedPrevious, entry.label);
    assert.match(ranges.current.from, ISO_DATE_RE, entry.label);
    assert.match(ranges.current.to, ISO_DATE_RE, entry.label);
    assert.match(ranges.previous.from, ISO_DATE_RE, entry.label);
    assert.match(ranges.previous.to, ISO_DATE_RE, entry.label);
    assert.equal(
      inclusiveDays(ranges.current.from, ranges.current.to),
      inclusiveDays(ranges.previous.from, ranges.previous.to),
      `${entry.label}: equal day count`,
    );
    assert.equal(dayDiff(ranges.current.from, ranges.previous.from), 7, `${entry.label}: from -7 days`);
    assert.equal(dayDiff(ranges.current.to, ranges.previous.to), 7, `${entry.label}: to -7 days`);
  }
});

test("buildWeekColumns uses literal server totals without summing days[] and renders null average as —", () => {
  // days[] intentionally differs from totals to confirm no client-side summing occurs.
  const current: BranchRangeSummaryV1 = Object.freeze({
    currency: "MXN",
    days: Object.freeze([makeDay("2026-10-05", 10000), makeDay("2026-10-06", 20000)]),
    from: "2026-10-05",
    schemaVersion: 1,
    scope: SCOPE,
    timeZone: "America/Hermosillo",
    to: "2026-10-06",
    totals: Object.freeze({
      averageMinor: 45550,
      cashTipsMinor: 5000,
      ordersPaid: 9,
      ordersPaidAmountMinor: 409950,
      paymentCount: 11,
      salesMinor: 410000,
      tipsMinor: 21500,
    }),
  });

  const previous: BranchRangeSummaryV1 = Object.freeze({
    currency: "MXN",
    days: Object.freeze([makeDay("2026-09-28", 99900)]),
    from: "2026-09-28",
    schemaVersion: 1,
    scope: SCOPE,
    timeZone: "America/Hermosillo",
    to: "2026-09-29",
    totals: Object.freeze({
      averageMinor: null,
      cashTipsMinor: 0,
      ordersPaid: 0,
      ordersPaidAmountMinor: 0,
      paymentCount: 0,
      salesMinor: 0,
      tipsMinor: 0,
    }),
  });

  const columns = buildWeekColumns(current, previous);
  assert.equal(Object.isFrozen(columns), true);
  assert.equal(columns.length, 2);

  assert.equal(columns[0]?.key, "current");
  assert.equal(columns[0]?.title, "Semana en curso");
  assert.equal(columns[0]?.from, "2026-10-05");
  assert.equal(columns[0]?.to, "2026-10-06");
  assert.deepEqual(
    columns[0]?.rows.map((row) => [row.key, row.label, row.value]),
    [
      ["sales", "Ventas", "$4,100.00"],
      ["ordersPaid", "Órdenes pagadas", "9"],
      ["average", "Ticket promedio", "$455.50"],
      ["tips", "Propinas", "$215.00"],
    ],
  );

  assert.equal(columns[1]?.key, "previous");
  assert.equal(columns[1]?.title, "Semana anterior");
  assert.equal(columns[1]?.from, "2026-09-28");
  assert.equal(columns[1]?.to, "2026-09-29");
  assert.deepEqual(
    columns[1]?.rows.map((row) => [row.key, row.label, row.value]),
    [
      ["sales", "Ventas", "$0.00"],
      ["ordersPaid", "Órdenes pagadas", "0"],
      ["average", "Ticket promedio", "—"],
      ["tips", "Propinas", "$0.00"],
    ],
  );
});
