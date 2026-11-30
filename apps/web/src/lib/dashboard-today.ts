import type {
  BranchOperationalDashboardV1,
  DashboardOpenOrderStatusV1,
} from "@super-restaurant/shared-types";

import { formatMinorUnits, formatOrderWorkTime } from "./branch-order-work-tray";
import { formatInventoryNumber, inventoryUnitLabel } from "./inventory-ui";

const OPEN_ORDER_LABELS: Readonly<Record<DashboardOpenOrderStatusV1, string>> = {
  draft: "Borrador",
  open: "Abierta",
  partially_paid: "Parcialmente pagada",
};

export type TodayMetricKey = "sales" | "tickets" | "average" | "tips" | "cancellations" | "cash";

export interface TodayCashRegisterRow {
  readonly key: string;
  readonly label: string;
  readonly expected: string;
}

export interface TodayMetricCard {
  readonly key: TodayMetricKey;
  readonly label: string;
  readonly value: string;
  readonly detail: string;
  readonly href: string;
  readonly registers?: readonly TodayCashRegisterRow[];
}

export interface TodayOpenOrderRow {
  readonly status: DashboardOpenOrderStatusV1;
  readonly label: string;
  readonly count: number;
}

export interface TodayOpenOrdersView {
  readonly total: number;
  readonly byStatus: readonly TodayOpenOrderRow[];
  readonly href: string;
}

export interface TodayStockRow {
  readonly key: string;
  readonly itemName: string;
  readonly warehouseName: string;
  readonly text: string;
}

export interface TodayStockView {
  readonly count: number;
  readonly hasMore: boolean;
  readonly more: number;
  readonly rows: readonly TodayStockRow[];
  readonly href: string;
}

export interface TodayKitchenRow {
  readonly station: string;
  readonly count: number;
  readonly average: string;
  readonly p90: string;
}

export interface TodayKitchenView {
  readonly windowDays: number;
  readonly from: string;
  readonly to: string;
  readonly stations: readonly TodayKitchenRow[];
}

export interface TodayView {
  readonly date: string;
  readonly timeZone: string;
  readonly generatedTime: string;
  readonly moneyVisible: boolean;
  readonly empty: boolean;
  readonly metrics: readonly TodayMetricCard[];
  readonly openOrders: TodayOpenOrdersView;
  readonly stock: TodayStockView | null;
  readonly kitchen: TodayKitchenView;
}

/** Formats kitchen elapsed seconds as «m min s» (or «s» under 1 min) and «—» when null. */
export function formatKitchenSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isSafeInteger(seconds) || seconds < 0) return "—";
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return minutes > 0 ? `${minutes} min ${remaining} s` : `${remaining} s`;
}

/**
 * Pure, deterministic mapper from `BranchOperationalDashboardV1` to display strings.
 * Never performs money arithmetic and always renders `null` amounts as `"—"`.
 */
export function buildTodayView(dashboard: BranchOperationalDashboardV1): TodayView {
  const money = (amountMinor: number | null): string =>
    amountMinor === null ? "—" : formatMinorUnits(amountMinor, dashboard.currency);
  const plural = (count: number, one: string, many: string): string =>
    `${formatInventoryNumber(count)} ${count === 1 ? one : many}`;

  const { today, cash, openOrders, stockAlerts, kitchen } = dashboard;

  const cancellationsNote = today.cancellations.refundPendingMinor === null
    ? `${plural(today.cancellations.captures, "captura cerrada", "capturas cerradas")} · Devoluciones pendientes: —`
    : today.cancellations.refundPendingMinor > 0
      ? `${plural(today.cancellations.captures, "captura cerrada", "capturas cerradas")} · Devoluciones pendientes: ${money(today.cancellations.refundPendingMinor)}`
      : `${plural(today.cancellations.captures, "captura cerrada", "capturas cerradas")} · Sin devoluciones pendientes`;

  let cashMetric: TodayMetricCard;
  if (cash === null) {
    cashMetric = Object.freeze({
      detail: "Importe oculto para tu rol",
      href: "/app/caja",
      key: "cash",
      label: "Caja esperada",
      registers: Object.freeze([]),
      value: "—",
    });
  } else {
    const registers = Object.freeze(
      cash.registers.map((register, index) =>
        Object.freeze({
          expected: money(register.expectedCashBalanceMinor),
          key: register.registerId,
          label: `Caja ${index + 1}`,
        })),
    );
    const shiftsText = plural(cash.openShifts, "turno abierto", "turnos abiertos");
    const firstRegister = registers[0];
    const cashValue = cash.openShifts === 0
      ? "—"
      : registers.length === 1 && firstRegister !== undefined
        ? firstRegister.expected
        : shiftsText;
    const cashDetail = cash.openShifts === 0
      ? "Sin turnos abiertos"
      : registers.length === 1 && firstRegister !== undefined
        ? `${shiftsText} · ${firstRegister.label}`
        : registers.length === 0
          ? "Sin cajas registradas"
          : plural(registers.length, "caja abierta", "cajas abiertas");

    cashMetric = Object.freeze({
      detail: cashDetail,
      href: "/app/caja",
      key: "cash",
      label: "Caja esperada",
      registers,
      value: cashValue,
    });
  }

  const metrics: readonly TodayMetricCard[] = Object.freeze([
    Object.freeze({
      detail: today.salesMinor === null ? "Importe oculto para tu rol" : plural(today.paymentCount, "pago", "pagos"),
      href: "/app/reports/day",
      key: "sales",
      label: "Ventas",
      value: money(today.salesMinor),
    }),
    Object.freeze({
      detail: today.ordersPaid.count === 1 ? "Orden pagada hoy" : "Órdenes pagadas hoy",
      href: "/app/reports/day",
      key: "tickets",
      label: "Tickets",
      value: formatInventoryNumber(today.ordersPaid.count),
    }),
    Object.freeze({
      detail: today.ordersPaid.averageMinor !== null
        ? "Promedio por orden pagada"
        : today.ordersPaid.count === 0
          ? "Sin órdenes pagadas"
          : "Importe oculto para tu rol",
      href: "/app/reports/day",
      key: "average",
      label: "Ticket promedio",
      value: money(today.ordersPaid.averageMinor),
    }),
    Object.freeze({
      detail: today.tipsMinor === null ? "Importe oculto para tu rol" : plural(today.paymentCount, "pago registrado", "pagos registrados"),
      href: "/app/reports/day",
      key: "tips",
      label: "Propinas",
      value: money(today.tipsMinor),
    }),
    Object.freeze({
      detail: cancellationsNote,
      href: "/app/orders",
      key: "cancellations",
      label: "Cancelaciones",
      value: plural(today.cancellations.orders, "orden", "órdenes"),
    }),
    cashMetric,
  ]);

  const openOrdersView: TodayOpenOrdersView = Object.freeze({
    byStatus: Object.freeze(
      openOrders.byStatus.map((entry) =>
        Object.freeze({
          count: entry.count,
          label: OPEN_ORDER_LABELS[entry.status],
          status: entry.status,
        })),
    ),
    href: "/app/orders",
    total: openOrders.total,
  });

  const stockView: TodayStockView | null = stockAlerts === null
    ? null
    : Object.freeze({
        count: stockAlerts.count,
        hasMore: stockAlerts.hasMore,
        href: "/app/inventario",
        more: Math.max(0, stockAlerts.count - stockAlerts.items.length),
        rows: Object.freeze(
          stockAlerts.items.map((item) =>
            Object.freeze({
              itemName: item.itemName,
              key: `${item.itemId}:${item.warehouseId}`,
              text: `${item.itemName} · ${formatInventoryNumber(item.deficit)} ${stockUnitLabel(item.unitCode, item.deficit)}`,
              warehouseName: item.warehouseName,
            })),
        ),
      });

  const kitchenView: TodayKitchenView = Object.freeze({
    from: kitchen.from,
    stations: Object.freeze(
      kitchen.stations.map((station) =>
        Object.freeze({
          average: formatKitchenSeconds(station.avgSeconds),
          count: station.count,
          p90: formatKitchenSeconds(station.p90Seconds),
          station: station.stationId,
        })),
    ),
    to: kitchen.to,
    windowDays: kitchen.windowDays,
  });

  return Object.freeze({
    date: dashboard.date,
    empty: today.paymentCount === 0 && today.ordersPaid.count === 0,
    generatedTime: formatOrderWorkTime(dashboard.generatedAt, dashboard.timeZone),
    kitchen: kitchenView,
    metrics,
    moneyVisible: dashboard.moneyVisible,
    openOrders: openOrdersView,
    stock: stockView,
    timeZone: dashboard.timeZone,
  });
}

function stockUnitLabel(unitCode: string, deficit: number): string {
  const unit = inventoryUnitLabel(unitCode);
  if (deficit === 1) return unit;
  if (unit === "pieza") return "piezas";
  if (unit === "unidad") return "unidades";
  return unit;
}
