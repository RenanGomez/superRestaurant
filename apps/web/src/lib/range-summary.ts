import type { BranchRangeSummaryV1 } from "@super-restaurant/shared-types";

import { formatMinorUnits } from "./branch-order-work-tray";

const DAY_MS = 86_400_000;

export type RangePreset = "today" | "yesterday" | "last7" | "month" | "custom";
export type NamedRangePreset = Exclude<RangePreset, "custom">;

export interface CalendarRange {
  readonly from: string;
  readonly to: string;
}

export type RangeQueryParams = CalendarRange | Readonly<{ readonly date: string }>;

export interface RangeSummaryCard {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

export interface RangeSummaryDayRow {
  readonly date: string;
  readonly href: string;
  readonly payments: number;
  readonly sales: string;
  /** Propinas en efectivo del día (`day.totals.cashTipsMinor`), sin aritmética entre días. */
  readonly cashTips: string;
}

export interface RangeSummaryView {
  readonly empty: boolean;
  readonly cards: readonly RangeSummaryCard[];
  readonly days: readonly RangeSummaryDayRow[];
}

function addUtcDays(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** Calendar-only UTC date math for period presets; never exceeds 31 inclusive days. */
export function presetRange(preset: NamedRangePreset, today: string): CalendarRange {
  if (preset === "today") return Object.freeze({ from: today, to: today });
  if (preset === "yesterday") {
    const yesterday = addUtcDays(today, -1);
    return Object.freeze({ from: yesterday, to: yesterday });
  }
  if (preset === "last7") return Object.freeze({ from: addUtcDays(today, -6), to: today });
  return Object.freeze({ from: `${today.slice(0, 7)}-01`, to: today });
}

export function detectRangePreset(from: string, to: string, today: string): RangePreset {
  for (const preset of ["today", "yesterday", "last7", "month"] as const) {
    const candidate = presetRange(preset, today);
    if (candidate.from === from && candidate.to === to) return preset;
  }
  return "custom";
}

export function rangeQuery(params: RangeQueryParams): string {
  const query = new URLSearchParams();
  if ("date" in params) {
    query.set("date", params.date);
  } else {
    query.set("from", params.from);
    query.set("to", params.to);
  }
  return `/app/reports/day?${query.toString()}`;
}

export function rangeHref(preset: NamedRangePreset, today: string): string {
  return rangeQuery(presetRange(preset, today));
}

/** Pure formatting: every amount and average comes from the server; nothing is summed or recomputed. */
export function buildRangeView(summary: BranchRangeSummaryV1): RangeSummaryView {
  const money = (minor: number): string => formatMinorUnits(minor, summary.currency);
  const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
  const { totals } = summary;
  const singleDay = summary.days.length === 1 ? summary.days[0] : undefined;

  const deliveryCard: RangeSummaryCard = singleDay !== undefined
    ? {
      detail: `${plural(singleDay.deliveryFees.orderCount, "orden con envío", "órdenes con envío")} · ${plural(singleDay.deliveriesSettled.count, "entrega liquidada", "entregas liquidadas")}`,
      key: "delivery",
      label: "Envíos",
      value: money(singleDay.deliveryFees.amountMinor),
    }
    : {
      detail: summary.days.some((day) => day.deliveryFees.orderCount > 0 || day.deliveriesSettled.count > 0)
        ? "Ver detalle por día" : "Sin envíos en el periodo",
      key: "delivery",
      label: "Envíos",
      value: "—",
    };

  const cancelledCard: RangeSummaryCard = singleDay !== undefined
    ? {
      detail: singleDay.cancellations.refundPendingMinor > 0
        ? `${plural(singleDay.cancellations.captures, "captura cerrada", "capturas cerradas")} · Devoluciones pendientes ${money(singleDay.cancellations.refundPendingMinor)}`
        : plural(singleDay.cancellations.captures, "captura cerrada", "capturas cerradas"),
      key: "cancelled",
      label: "Canceladas",
      value: plural(singleDay.cancellations.orders, "orden", "órdenes"),
    }
    : {
      detail: summary.days.some((day) => day.cancellations.orders > 0 || day.cancellations.captures > 0)
        ? "Con cancelaciones · ver detalle por día" : "Sin cancelaciones en el periodo",
      key: "cancelled",
      label: "Canceladas",
      value: "—",
    };

  const averageCard: RangeSummaryCard = totals.averageMinor === null
    ? { detail: "Sin órdenes pagadas", key: "average", label: "Ticket promedio", value: "—" }
    : { detail: "Promedio por orden pagada", key: "average", label: "Ticket promedio", value: money(totals.averageMinor) };

  const empty = totals.paymentCount === 0
    && summary.days.every((day) => day.shifts.length === 0 && day.cancellations.orders === 0 && day.cancellations.captures === 0);

  return Object.freeze({
    cards: Object.freeze([
      {
        detail: `${plural(totals.paymentCount, "pago", "pagos")} · ${plural(totals.ordersPaid, "orden pagada", "órdenes pagadas")}`,
        key: "sales",
        label: "Ventas",
        value: money(totals.salesMinor),
      },
      {
        detail: `En efectivo: ${money(totals.cashTipsMinor)}`,
        key: "tips",
        label: "Propinas",
        value: money(totals.tipsMinor),
      },
      deliveryCard,
      cancelledCard,
      averageCard,
    ]),
    days: Object.freeze(summary.days.map((day) => Object.freeze({
      cashTips: money(day.totals.cashTipsMinor),
      date: day.date,
      href: rangeQuery({ date: day.date }),
      payments: day.totals.paymentCount,
      sales: money(day.totals.salesMinor),
    }))),
    empty,
  });
}
