import type { BranchRangeSummaryV1 } from "@super-restaurant/shared-types";

import { formatMinorUnits } from "./branch-order-work-tray";
import { todayInZone } from "./day-summary";

const DAY_MS = 86_400_000;

export interface DashboardDateRange {
  readonly from: string;
  readonly to: string;
}

export interface WeekComparisonRanges {
  readonly current: DashboardDateRange;
  readonly previous: DashboardDateRange;
}

export interface DashboardMetricRow {
  readonly key: "sales" | "ordersPaid" | "average" | "tips";
  readonly label: string;
  readonly value: string;
}

export interface DashboardWeekColumn {
  readonly key: "current" | "previous";
  readonly title: string;
  readonly from: string;
  readonly to: string;
  readonly rows: readonly DashboardMetricRow[];
}

function addUtcDays(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/**
 * ISO week ranges (Monday-first) in the restaurant's IANA time zone using UTC calendar math:
 * `current` runs from Monday of this week through today; `previous` covers the exact same
 * weekday span seven days earlier.
 */
export function weekComparisonRanges(now: Date, timeZone: string): WeekComparisonRanges {
  const today = todayInZone(now, timeZone);
  const utcDay = new Date(Date.parse(`${today}T00:00:00.000Z`)).getUTCDay();
  const daysSinceMonday = (utcDay + 6) % 7;
  const currentFrom = addUtcDays(today, -daysSinceMonday);
  return Object.freeze({
    current: Object.freeze({ from: currentFrom, to: today }),
    previous: Object.freeze({ from: addUtcDays(currentFrom, -7), to: addUtcDays(today, -7) }),
  });
}

function buildColumn(
  key: "current" | "previous",
  title: string,
  summary: BranchRangeSummaryV1,
): DashboardWeekColumn {
  const { currency, from, to, totals } = summary;
  return Object.freeze({
    from,
    key,
    rows: Object.freeze([
      Object.freeze({ key: "sales", label: "Ventas", value: formatMinorUnits(totals.salesMinor, currency) }),
      Object.freeze({ key: "ordersPaid", label: "Órdenes pagadas", value: String(totals.ordersPaid) }),
      Object.freeze({
        key: "average",
        label: "Ticket promedio",
        value: totals.averageMinor === null ? "—" : formatMinorUnits(totals.averageMinor, currency),
      }),
      Object.freeze({ key: "tips", label: "Propinas", value: formatMinorUnits(totals.tipsMinor, currency) }),
    ]),
    title,
    to,
  });
}

/**
 * Pure presentation mapping for the weekly manager dashboard. Formats only the server-provided
 * `totals` integers without performing any monetary arithmetic in the browser.
 */
export function buildWeekColumns(
  current: BranchRangeSummaryV1,
  previous: BranchRangeSummaryV1,
): readonly DashboardWeekColumn[] {
  return Object.freeze([
    buildColumn("current", "Semana en curso", current),
    buildColumn("previous", "Semana anterior", previous),
  ]);
}
