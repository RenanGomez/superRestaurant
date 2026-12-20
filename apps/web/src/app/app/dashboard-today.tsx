import type { BranchMembershipSummaryV1, BranchOperationalDashboardV1 } from "@super-restaurant/shared-types";
import Link from "next/link";
import type { ReactNode } from "react";

import { SyncHealthCard } from "../../components/sync-health-card";
import { buildTodayView } from "../../lib/dashboard-today";
import { formatInventoryNumber } from "../../lib/inventory-ui";
import type { ReportsApiResult } from "../../lib/reports";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const TABLE_HEADER = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";
const TABLE_ROW = "grid grid-cols-1 gap-2 border-b border-border/70 px-3 py-3 last:border-b-0 sm:table-row sm:h-11 sm:px-0 sm:py-0";
const TABLE_CELL = "flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2";
const MOBILE_LABEL = "text-xs text-text-muted sm:hidden";

export interface DashboardTodayProps {
  readonly membership: BranchMembershipSummaryV1;
  readonly result: ReportsApiResult<BranchOperationalDashboardV1>;
}

/**
 * Server component for the "Hoy" operational block on `/app`.
 * Renders only server-computed values via `buildTodayView`, never performs money math,
 * and shows a `role="alert"` recovery card instead of zeros when the API fails.
 */
export function DashboardToday({ membership, result }: DashboardTodayProps): ReactNode {
  const view = result.status === "ok" ? buildTodayView(result.value) : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-5 lg:p-6">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-accent">Hoy</p>
          <h1 className="break-words font-heading text-[22px] font-bold text-text">
            {membership.restaurantName} · {membership.branchName}
          </h1>
          {view !== null && (
            <p className="mt-1 text-[13px] text-text-muted">
              Día {view.date} · zona {view.timeZone} · Actualizado {view.generatedTime}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/app/reports/dashboard"
            prefetch
            className={`link-text inline-flex min-h-11 items-center rounded-lg border border-border bg-surface px-3 text-[13px] font-semibold transition-colors motion-reduce:transition-none hover:bg-bg ${FOCUS}`}
          >
            Ver tablero
          </Link>
        </div>
      </header>

      <SyncHealthCard
        scope={membership.scope}
        initialConfirmedAt={null}
        timeZone={view?.timeZone}
      />

      {view === null ? (
        <section role="alert" className="rounded-xl border border-border bg-surface p-5">
          <h2 className="font-heading text-[16px] font-semibold text-text">
            {result.status === "unauthorized"
              ? "Sin permiso para ver el resumen de hoy"
              : "No se pudo cargar el resumen de hoy"}
          </h2>
          <p className="mt-1 text-[13px] text-text-muted">
            {result.status === "unauthorized"
              ? "Tu rol actual no tiene acceso al tablero operativo en esta sucursal."
              : "El servicio no respondió con datos válidos. Reintenta en un momento."}
          </p>
          <a
            href="/app"
            className={`mt-4 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-[14px] font-semibold text-white ${FOCUS}`}
          >
            Reintentar
          </a>
        </section>
      ) : (
        <>
          {view.empty && (
            <p role="status" className="rounded-lg border border-border bg-surface px-3 py-2.5 text-[13px] text-text">
              Aún no hay ventas hoy.
            </p>
          )}

          <section aria-label="Métricas de hoy" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {view.metrics.map((metric) => (
              <Link
                key={metric.key}
                href={metric.href}
                prefetch
                className={`flex min-h-11 min-w-0 flex-col justify-between gap-1.5 rounded-lg border border-border bg-surface p-3 transition-colors motion-reduce:transition-none hover:border-accent ${FOCUS}`}
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">
                    {metric.label}
                  </p>
                  <p className="mt-0.5 break-words font-heading text-[20px] font-bold tabular-nums text-text">{metric.value}</p>
                  <p className="mt-0.5 break-words text-[11px] leading-snug text-text-muted">{metric.detail}</p>
                </div>
                {metric.registers !== undefined && metric.registers.length > 0 && (
                  <ul className="flex flex-col gap-1 border-t border-border pt-1.5 text-[11px] text-text">
                    {metric.registers.map((register) => (
                      <li key={register.key} className="flex items-center justify-between gap-2">
                        <span className="text-text-muted">{register.label}</span>
                        <span className="font-semibold tabular-nums">{register.expected}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Link>
            ))}
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section aria-label="Órdenes abiertas" className="min-w-0 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-heading text-[15px] font-semibold text-text">Órdenes abiertas</h2>
                  <p className="text-[12px] tabular-nums text-text-muted">
                    Total activas: {formatInventoryNumber(view.openOrders.total)}
                  </p>
                </div>
                <Link
                  href={view.openOrders.href}
                  prefetch
                  className={`link-text inline-flex min-h-11 items-center rounded-lg border border-border bg-bg px-3 text-[13px] font-semibold ${FOCUS}`}
                >
                  Ver órdenes
                </Link>
              </div>
              <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
                <table className="block w-full border-collapse text-left text-[13px] sm:table">
                  <caption className="sr-only">Órdenes abiertas por estado</caption>
                  <thead className="hidden sm:table-header-group">
                    <tr>
                      <th scope="col" className={TABLE_HEADER}>Estado</th>
                      <th scope="col" className={`${TABLE_HEADER} text-right`}>Órdenes</th>
                    </tr>
                  </thead>
                  <tbody className="block sm:table-row-group">
                    {view.openOrders.byStatus.map((item) => (
                      <tr key={item.status} className={TABLE_ROW}>
                        <td className={TABLE_CELL}>
                          <span className={MOBILE_LABEL}>Estado</span>
                          <span className="inline-flex h-7 items-center rounded-full bg-accent-soft px-2.5 text-xs font-semibold text-text">
                            {item.label}
                          </span>
                        </td>
                        <td className={`${TABLE_CELL} sm:text-right`}>
                          <span className={MOBILE_LABEL}>Órdenes</span>
                          <span className="font-semibold tabular-nums text-text">
                            {formatInventoryNumber(item.count)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {view.stock !== null && (
              <section aria-label="Alertas de stock" className="min-w-0 rounded-xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-heading text-[15px] font-semibold text-text">Alertas de stock</h2>
                    <p className="text-[12px] tabular-nums text-text-muted">
                      {view.stock.count === 0
                        ? "Sin alertas activas"
                        : `${formatInventoryNumber(view.stock.count)} ${view.stock.count === 1 ? "insumo bajo mínimo" : "insumos bajo mínimo"}`}
                    </p>
                  </div>
                  <Link
                    href={view.stock.href}
                    prefetch
                    className={`link-text inline-flex min-h-11 items-center rounded-lg border border-border bg-bg px-3 text-[13px] font-semibold ${FOCUS}`}
                  >
                    Ver inventario
                  </Link>
                </div>
                {view.stock.rows.length === 0 ? (
                  <p className="mt-3 text-[13px] text-text-muted">No hay insumos por debajo del mínimo configurado.</p>
                ) : (
                  <>
                    <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
                      <table className="block w-full border-collapse text-left text-[13px] sm:table">
                        <caption className="sr-only">Insumos por debajo del mínimo</caption>
                        <thead className="hidden sm:table-header-group">
                          <tr>
                            <th scope="col" className={TABLE_HEADER}>Insumo</th>
                            <th scope="col" className={`${TABLE_HEADER} sm:w-44`}>Almacén</th>
                          </tr>
                        </thead>
                        <tbody className="block sm:table-row-group">
                          {view.stock.rows.map((row) => (
                            <tr key={row.key} className={TABLE_ROW}>
                              <td className={TABLE_CELL}>
                                <span className={MOBILE_LABEL}>Insumo</span>
                                <span className="min-w-0 break-words font-medium text-text">{row.text}</span>
                              </td>
                              <td className={TABLE_CELL}>
                                <span className={MOBILE_LABEL}>Almacén</span>
                                <span className="min-w-0 break-words text-[12px] text-text-muted">{row.warehouseName}</span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {view.stock.hasMore && view.stock.more > 0 && (
                      <p className="mt-2 text-[12px] font-semibold tabular-nums text-text-muted">
                        y {formatInventoryNumber(view.stock.more)} más
                      </p>
                    )}
                  </>
                )}
              </section>
            )}
          </div>

          <section aria-label="Tiempos de cocina" className="min-w-0 rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-heading text-[15px] font-semibold text-text">Tiempos de cocina</h2>
              <p className="text-[12px] text-text-muted">
                Últimos 7 días ({view.kitchen.from} a {view.kitchen.to})
              </p>
            </div>
            {view.kitchen.stations.length === 0 ? (
              <p className="mt-2 text-[13px] text-text-muted">
                Sin tiempos registrados en los últimos 7 días.
              </p>
            ) : (
              <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
                <table className="block w-full border-collapse text-left text-[13px] sm:table">
                  <caption className="sr-only">Tiempos de cocina por estación</caption>
                  <thead className="hidden sm:table-header-group">
                    <tr>
                      <th scope="col" className={TABLE_HEADER}>Estación</th>
                      <th scope="col" className={`${TABLE_HEADER} text-right`}>Ítems</th>
                      <th scope="col" className={`${TABLE_HEADER} text-right`}>Promedio</th>
                      <th scope="col" className={`${TABLE_HEADER} text-right`}>P90</th>
                    </tr>
                  </thead>
                  <tbody className="block sm:table-row-group">
                    {view.kitchen.stations.map((station) => (
                      <tr key={station.station} className={TABLE_ROW}>
                        <th
                          scope="row"
                          className={`${TABLE_CELL} text-left font-medium text-text`}
                        >
                          <span className={MOBILE_LABEL}>Estación</span>
                          <span className="min-w-0 break-words">{station.station}</span>
                        </th>
                        <td className={TABLE_CELL}>
                          <span className={MOBILE_LABEL}>Ítems</span>
                          <span className="tabular-nums text-text">{formatInventoryNumber(station.count)}</span>
                        </td>
                        <td className={TABLE_CELL}>
                          <span className={MOBILE_LABEL}>Promedio</span>
                          <span className="tabular-nums text-text">{station.average}</span>
                        </td>
                        <td className={TABLE_CELL}>
                          <span className={MOBILE_LABEL}>P90</span>
                          <span className="tabular-nums text-text">{station.p90}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
