import type { BranchMembershipSummaryV1, BranchOperationalDashboardV1 } from "@super-restaurant/shared-types";
import Link from "next/link";
import type { ReactNode } from "react";

import { SyncHealthCard } from "../../components/sync-health-card";
import { buildTodayView } from "../../lib/dashboard-today";
import { formatInventoryNumber } from "../../lib/inventory-ui";
import type { ReportsApiResult } from "../../lib/reports";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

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
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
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
            className={`link-text inline-flex min-h-11 items-center rounded-xl border border-border bg-surface px-4 text-[14px] font-semibold transition-colors motion-reduce:transition-none hover:bg-bg ${FOCUS}`}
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
        <section role="alert" className="rounded-2xl border border-border bg-surface p-6">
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
            className={`mt-4 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-[14px] font-semibold text-white ${FOCUS}`}
          >
            Reintentar
          </a>
        </section>
      ) : (
        <>
          {view.empty && (
            <p role="status" className="rounded-xl border border-border bg-surface p-4 text-[14px] text-text">
              Aún no hay ventas hoy.
            </p>
          )}

          <section aria-label="Métricas de hoy" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {view.metrics.map((metric) => (
              <Link
                key={metric.key}
                href={metric.href}
                prefetch
                className={`flex min-h-11 flex-col justify-between rounded-2xl border border-border bg-surface p-4 transition-colors motion-reduce:transition-none hover:border-accent ${FOCUS}`}
              >
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-text-muted">
                    {metric.label}
                  </p>
                  <p className="mt-1 font-heading text-[26px] font-bold text-text">{metric.value}</p>
                  <p className="mt-1 text-[12px] text-text-muted">{metric.detail}</p>
                </div>
                {metric.registers !== undefined && metric.registers.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1 border-t border-border pt-2 text-[12px] text-text">
                    {metric.registers.map((register) => (
                      <li key={register.key} className="flex items-center justify-between gap-2">
                        <span className="text-text-muted">{register.label}</span>
                        <span className="font-semibold">{register.expected}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Link>
            ))}
          </section>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section aria-label="Órdenes abiertas" className="rounded-2xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-heading text-[16px] font-semibold text-text">Órdenes abiertas</h2>
                  <p className="text-[12px] text-text-muted">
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
              <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {view.openOrders.byStatus.map((item) => (
                  <div key={item.status} className="rounded-xl border border-border bg-bg p-3">
                    <dt className="text-[12px] font-medium text-text-muted">{item.label}</dt>
                    <dd className="mt-1 font-heading text-[22px] font-bold text-text">
                      {formatInventoryNumber(item.count)}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>

            {view.stock !== null && (
              <section aria-label="Alertas de stock" className="rounded-2xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-heading text-[16px] font-semibold text-text">Alertas de stock</h2>
                    <p className="text-[12px] text-text-muted">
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
                    <ul className="mt-3 flex flex-col divide-y divide-border text-[13px]">
                      {view.stock.rows.map((row) => (
                        <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                          <span className="font-medium text-text">{row.text}</span>
                          <span className="text-[12px] text-text-muted">{row.warehouseName}</span>
                        </li>
                      ))}
                    </ul>
                    {view.stock.hasMore && view.stock.more > 0 && (
                      <p className="mt-2 text-[12px] font-semibold text-text-muted">
                        y {formatInventoryNumber(view.stock.more)} más
                      </p>
                    )}
                  </>
                )}
              </section>
            )}
          </div>

          <section aria-label="Tiempos de cocina" className="rounded-2xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-heading text-[16px] font-semibold text-text">Tiempos de cocina</h2>
              <p className="text-[12px] text-text-muted">
                Últimos 7 días ({view.kitchen.from} a {view.kitchen.to})
              </p>
            </div>
            {view.kitchen.stations.length === 0 ? (
              <p className="mt-2 text-[13px] text-text-muted">
                Sin tiempos registrados en los últimos 7 días.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[360px] text-left text-[13px]">
                  <thead className="text-text-muted">
                    <tr>
                      <th scope="col" className="py-2 pr-3 font-semibold">Estación</th>
                      <th scope="col" className="py-2 pr-3 text-right font-semibold">Ítems</th>
                      <th scope="col" className="py-2 pr-3 text-right font-semibold">Promedio</th>
                      <th scope="col" className="py-2 text-right font-semibold">P90</th>
                    </tr>
                  </thead>
                  <tbody>
                    {view.kitchen.stations.map((station) => (
                      <tr key={station.station} className="border-t border-border">
                        <th scope="row" className="py-2 pr-3 font-medium text-text">{station.station}</th>
                        <td className="py-2 pr-3 text-right">{formatInventoryNumber(station.count)}</td>
                        <td className="py-2 pr-3 text-right">{station.average}</td>
                        <td className="py-2 text-right">{station.p90}</td>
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
