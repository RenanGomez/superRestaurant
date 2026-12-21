import Link from "next/link";
import type { ReactNode } from "react";

import type { CashRegisterOperationalReportV1 } from "@super-restaurant/shared-types";

import { Field, CheckField } from "../../../../components/field-hint";
import { formatMinorUnits } from "../../../../lib/branch-order-work-tray";
import { uiButton } from "../../../../lib/ui-classes";
import { closeCashRegisterAction } from "../actions";
import { movementLabel } from "../caja-helpers";
import {
  AuditFields, CajaHeader, EmptyState, ErrorBanner, KNOWN_ERRORS, KNOWN_STATUSES, Metric, MoneyField, SuccessBanner,
  formatDate, formatTime, loadCajaContext, newAudit, scalar, type SearchParams,
} from "../caja-shared";
import { COBRAR_PATH, CORTE_PATH, corteView, registerState } from "../caja-view";
import { CashierSubmitButton } from "../submit-button";

export const dynamic = "force-dynamic";

const PANEL = "min-w-0 rounded-xl border border-border bg-surface p-4";
const tableHeaderClass = "bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text";

export default async function CashCutPage({ searchParams }: { readonly searchParams: SearchParams }): Promise<ReactNode> {
  const context = await loadCajaContext(searchParams);
  const { canOperate, membership, report } = context;
  const error = scalar(context.params.cashError);
  const status = scalar(context.params.cashStatus);
  const register = registerState(report);
  const view = corteView({ canOperate, register });
  const value = report?.status === "ok" ? report.value : undefined;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 px-4 pb-4 pt-1 sm:px-5 sm:pb-5 sm:pt-1 lg:px-8 lg:pb-8 lg:pt-2">
      <CajaHeader
        active="corte"
        membership={membership}
        registerStatus={register === "open" || register === "closed" ? register : "none"}
        openedAt={register === "open" ? value?.register.openedAt : undefined}
      />
      {error !== undefined && KNOWN_ERRORS.has(error) && <ErrorBanner code={error} />}
      {status !== undefined && KNOWN_STATUSES.has(status) && <SuccessBanner code={status} />}
      {view === "no_permission" ? (
        <EmptyState title="Sin permiso de caja" body="Tu rol actual no permite abrir, cobrar o cerrar una caja en esta sucursal." />
      ) : view === "unavailable" ? (
        <EmptyState
          title="No se pudo recuperar la caja"
          body="El estado autoritativo no está disponible. No se realizó ningún cobro ni cierre."
          action={<Link href={CORTE_PATH} className={uiButton("primary", "inline-flex items-center px-3 text-xs lg:min-h-8")}>Reintentar</Link>}
        />
      ) : view === "no_register" || value === undefined ? (
        <EmptyState
          title="No hay una caja abierta"
          body="Abre la caja en Cobrar para empezar el turno; el corte aparece aquí después."
          action={<Link href={COBRAR_PATH} className={uiButton("primary", "inline-flex items-center px-3 text-xs lg:min-h-8")}>Ir a Cobrar</Link>}
        />
      ) : view === "closed" ? (
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <OperationalReport report={value} title="Corte Z · caja cerrada" />
          <section className={`self-start ${PANEL}`}>
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">Siguiente turno</p>
            <h2 className="mt-0.5 font-heading text-[17px] font-semibold">Abrir una caja nueva</h2>
            <p className="mt-1.5 text-[13px] text-text-muted">El cierre anterior permanece disponible en esta vista. Una nueva apertura tendrá otra sesión y otro turno.</p>
            <Link href={COBRAR_PATH} className={`mt-4 ${uiButton("primary", "inline-flex items-center px-3 text-xs lg:min-h-8")}`}>Abrir caja en Cobrar</Link>
          </section>
        </div>
      ) : (
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(300px,0.8fr)]">
          <OperationalReport report={value} title="Corte X · vista operativa" />
          <CloseRegisterPanel report={value} />
        </div>
      )}
    </div>
  );
}

function CloseRegisterPanel({ report }: { readonly report: CashRegisterOperationalReportV1 }): ReactNode {
  const audit = newAudit();
  return (
    <aside className={`self-start xl:sticky xl:top-5 ${PANEL}`}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-error">Corte Z · cierre operativo</p>
      <h2 className="mt-0.5 font-heading text-[17px] font-semibold">Cerrar caja</h2>
      <p className="mt-1.5 text-[13px] leading-relaxed text-text-muted">El cierre congela esperado, contado y diferencia. No es un comprobante fiscal.</p>
      <div className="my-3 rounded-lg bg-bg px-3 py-2.5"><Metric label="Efectivo esperado" value={formatMinorUnits(report.register.expectedCashBalanceMinor, report.register.currency)} emphasis /></div>
      <form action={closeCashRegisterAction} className="grid gap-3">
        <AuditFields audit={audit} />
        <input type="hidden" name="cashRegisterSessionId" value={report.register.cashRegisterSessionId} />
        <MoneyField hint="Efectivo que realmente hay en la caja al cerrar. El sistema lo compara con el esperado y guarda la diferencia." label="Efectivo contado" name="countedClosingBalancePesos" currency={report.register.currency} defaultValue="" />
        <Field id="close-reason" className="grid gap-1.5 text-[12px] font-semibold text-text" hint="Si el efectivo contado no coincide con el esperado, explica por qué (faltante, sobrante, error de cambio). Queda en la auditoría." label="Motivo de diferencia, si aplica"><textarea id="close-reason" name="reason" maxLength={500} rows={3} className="w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-[13px] font-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" /></Field>
        <CheckField id="close-confirm" className="flex items-center gap-3 rounded-lg border border-border bg-error-bg px-3 text-[13px]" labelClassName="flex min-h-11 flex-1 items-center py-2" hint="El cierre queda registrado y no se puede deshacer; revisa el efectivo contado antes de confirmar." label="Este cierre es definitivo. Confirmo el efectivo contado."><input id="close-confirm" required type="checkbox" name="confirmClose" value="yes" className="h-5 w-5 shrink-0" /></CheckField>
        <CashierSubmitButton idle="Cerrar caja" pending="Guardando cierre…" tone="danger" />
      </form>
    </aside>
  );
}

function OperationalReport({ report, title }: { readonly report: CashRegisterOperationalReportV1; readonly title: string }): ReactNode {
  const register = report.register;
  return (
    <section className={`self-start ${PANEL}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent">Resumen no fiscal</p>
          <h2 className="mt-0.5 font-heading text-[17px] font-semibold">{title}</h2>
        </div>
        <Link href={CORTE_PATH} className={uiButton("secondary", "inline-flex items-center px-3 text-xs lg:min-h-8")}>Actualizar</Link>
      </div>
      <p className="mt-1.5 text-[12px] text-text-muted">Lectura autoritativa del turno. No cierra la caja ni genera folio, impresión o efecto fiscal.</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Fondo inicial" value={formatMinorUnits(register.openingFloatMinor, register.currency)} /></div>
        <div className="rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Ventas en efectivo" value={formatMinorUnits(report.cashCapturedMinor, register.currency)} /></div>
        <div className="rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Tarjeta externa" value={formatMinorUnits(report.cardManualCapturedMinor, register.currency)} /></div>
        <div className="rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Transferencias" value={formatMinorUnits(report.transferCapturedMinor, register.currency)} /></div>
        <div className="rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Propinas" value={formatMinorUnits(report.tipsMinor, register.currency)} /></div>
        <div className="rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Cobros" value={String(report.paymentCount)} /></div>
        <div className="col-span-2 rounded-lg border border-border bg-bg px-3 py-2.5"><Metric label="Efectivo esperado" value={formatMinorUnits(register.expectedCashBalanceMinor, register.currency)} emphasis /></div>
      </div>
      <dl className="mt-3 grid gap-1.5 rounded-lg border border-border bg-bg px-3 py-2.5 text-[12px] text-text-muted sm:grid-cols-2">
        <div><dt className="inline font-semibold text-text">Apertura: </dt><dd className="inline tabular-nums">{formatDate(register.openedAt)}</dd></div>
        <div><dt className="inline font-semibold text-text">Fondo: </dt><dd className="inline tabular-nums">{formatMinorUnits(register.openingFloatMinor, register.currency)}</dd></div>
        {register.closedAt !== null && <div><dt className="inline font-semibold text-text">Cierre: </dt><dd className="inline tabular-nums">{formatDate(register.closedAt)}</dd></div>}
        {register.countedClosingBalanceMinor !== null && <div><dt className="inline font-semibold text-text">Contado: </dt><dd className="inline tabular-nums">{formatMinorUnits(register.countedClosingBalanceMinor, register.currency)}</dd></div>}
        {register.differenceMinor !== null && <div><dt className="inline font-semibold text-text">Diferencia: </dt><dd className="inline tabular-nums">{formatMinorUnits(register.differenceMinor, register.currency)}</dd></div>}
      </dl>
      <div className="mt-4 border-t border-border pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-heading text-[15px] font-semibold">Movimientos de efectivo</h3>
          <span className="text-xs text-text-muted">{report.movementCount} en el turno</span>
        </div>
        {report.movements.length === 0 ? <p role="status" className="mt-2 rounded-lg bg-bg px-3 py-3 text-[13px] text-text-muted">Todavía no hay movimientos de efectivo.</p> : (
          <div className="mt-2 min-w-0 overflow-hidden rounded-lg border border-border">
            <table className="block w-full border-collapse text-left text-[13px] sm:table">
              <caption className="sr-only">Movimientos de efectivo</caption>
              <thead className="hidden sm:table-header-group">
                <tr>
                  <th scope="col" className={`${tableHeaderClass} w-[84px] rounded-l-lg`}>Hora</th>
                  <th scope="col" className={`${tableHeaderClass} w-full`}>Movimiento</th>
                  <th scope="col" className={`${tableHeaderClass} w-[140px] rounded-r-lg text-right`}>Monto</th>
                </tr>
              </thead>
              <tbody className="block sm:table-row-group">
                {report.movements.map((movement) => (
                  <tr key={movement.movementId} className="grid grid-cols-1 gap-2 border-b border-border/70 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0">
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                      <span className="text-xs text-text-muted sm:hidden">Hora</span>
                      <span className="whitespace-nowrap tabular-nums text-text">{formatTime(movement.occurredAt)}</span>
                    </td>
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2">
                      <span className="shrink-0 text-xs text-text-muted sm:hidden">Movimiento</span>
                      <span className="min-w-0 break-words text-text">
                        {movementLabel(movement.type)}
                        {movement.sourcePaymentId !== null && <span className="text-text-muted"> · Cobro</span>}
                      </span>
                    </td>
                    <td className="flex min-w-0 items-center justify-between gap-2 sm:table-cell sm:px-3 sm:py-2 sm:text-right">
                      <span className="text-xs text-text-muted sm:hidden">Monto</span>
                      <span className="whitespace-nowrap font-semibold tabular-nums text-text">{movement.direction === "in" ? "+" : "−"}{formatMinorUnits(movement.amountMinor, register.currency)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {report.movementCount > report.movements.length && <p className="mt-1.5 text-xs text-text-muted">Se muestran los {report.movements.length} movimientos más recientes.</p>}
      </div>
    </section>
  );
}
