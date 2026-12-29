import type { BranchDaySummaryV1, BranchScope } from "@super-restaurant/shared-types";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { Field } from "../../../../components/field-hint";
import { getServerEnv } from "../../../../env";
import { buildDaySummaryView, isCalendarDate, todayInZone, type DaySummaryRow } from "../../../../lib/day-summary";
import { readBranchTimeZone } from "../../../../lib/deliveries";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../../lib/memberships";
import {
  buildRangeView,
  detectRangePreset,
  presetRange,
  rangeHref,
  rangeQuery,
  type NamedRangePreset,
  type RangePreset,
} from "../../../../lib/range-summary";
import { readBranchRangeSummary, readDaySummary } from "../../../../lib/reports";
import { getRequestAuthorizedBranch, getRequestMemberships, getRequestSession } from "../../../../lib/request-context";
import { selectSummaryDateAction, selectSummaryRangeAction } from "./actions";
import { RangeExportButton } from "./range-export-button";
import { ReportExportButton } from "./report-export-button";

export const dynamic = "force-dynamic";

interface PageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | readonly string[] | undefined>>>;
}

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const RANGE_LIMIT_MESSAGE = "El periodo máximo es de 31 días y el archivo de 50 000 filas.";
const PRESET_OPTIONS: readonly { readonly id: NamedRangePreset; readonly label: string }[] = [
  { id: "today", label: "Hoy" },
  { id: "yesterday", label: "Ayer" },
  { id: "last7", label: "Últimos 7 días" },
  { id: "month", label: "Mes en curso" },
];

export default async function DaySummaryPage({ searchParams }: PageProps): Promise<ReactNode> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) redirect("/app");
  const env = getServerEnv();
  const memberships = await getRequestMemberships(session.access_token);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, scope);
  if (membership === undefined || await getRequestAuthorizedBranch(session.access_token, scope.restaurantId, scope.branchId) === undefined) {
    redirect("/app?branchError=not_authorized");
  }

  const params = await searchParams;
  const rawDate = typeof params.date === "string" ? params.date : undefined;
  const isDayDetail = rawDate !== undefined || params.error === "invalid_date";

  if (isDayDetail) {
    return renderDayDetail({
      apiBaseUrl: env.apiBaseUrl,
      branchName: membership.branchName,
      errorParam: typeof params.error === "string" ? params.error : undefined,
      rawDate,
      scope,
      token: session.access_token,
    });
  }

  const rawFrom = typeof params.from === "string" ? params.from : undefined;
  const rawTo = typeof params.to === "string" ? params.to : undefined;
  const timeZone = await readBranchTimeZone(session.access_token, env.apiBaseUrl, scope);

  const shell = (children: ReactNode, headerAction?: ReactNode, selector?: ReactNode): ReactNode => (
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-accent">Reportes</p>
          <h1 className="break-words font-heading text-[22px] font-bold text-text">Reportes · {membership.branchName}</h1>
        </div>
        {headerAction}
      </div>
      {selector}
      {children}
    </div>
  );

  if (timeZone === undefined) {
    return shell(
      <AlertCard
        title="No se pudo cargar la sucursal"
        body="No se obtuvo la zona horaria. No se registró ningún cambio."
        retryHref="/app/reports/day"
      />,
    );
  }

  const today = todayInZone(new Date(), timeZone);
  const hasExplicitRange = rawFrom !== undefined || rawTo !== undefined;
  const invalidRangeParam = params.error === "invalid_range"
    || (hasExplicitRange && (rawFrom === undefined || rawTo === undefined || !isCalendarDate(rawFrom) || !isCalendarDate(rawTo)));
  const defaultRange = presetRange("today", today);
  const from = !invalidRangeParam && rawFrom !== undefined ? rawFrom : defaultRange.from;
  const to = !invalidRangeParam && rawTo !== undefined ? rawTo : defaultRange.to;
  const activePreset: RangePreset = invalidRangeParam ? "custom" : detectRangePreset(from, to, today);

  const selector = <PeriodSelector activePreset={activePreset} from={from} to={to} today={today} />;

  if (invalidRangeParam) {
    return shell(
      <AlertCard
        title="Periodo no válido"
        body={`Elige fechas válidas. ${RANGE_LIMIT_MESSAGE}`}
        retryHref="/app/reports/day"
      />,
      undefined,
      selector,
    );
  }

  const result = await readBranchRangeSummary(session.access_token, env.apiBaseUrl, scope, from, to);
  if (result.status === "unauthorized") {
    return shell(
      <AlertCard
        title="Sin permiso de reportes"
        body="Tu rol actual no puede ver los reportes en esta sucursal."
      />,
      undefined,
      selector,
    );
  }
  if (result.status === "invalid") {
    return shell(
      <AlertCard
        title="Periodo fuera de límite"
        body={RANGE_LIMIT_MESSAGE}
      />,
      undefined,
      selector,
    );
  }
  if (result.status !== "ok") {
    return shell(
      <AlertCard
        title="No se pudo cargar el periodo"
        body="El servicio no respondió con datos válidos. Reintenta en un momento."
        retryHref={rangeQuery({ from, to })}
      />,
      undefined,
      selector,
    );
  }

  const view = buildRangeView(result.value);

  return shell(
    <>
      <p className="text-[13px] text-text-muted">Periodo {from} a {to} · zona {result.value.timeZone}</p>
      {view.empty && (
        <p role="status" className="rounded-xl border border-border bg-surface p-4 text-[14px]">
          Sin movimientos en este periodo
        </p>
      )}
      <section aria-label="Totales" className="grid grid-cols-2 overflow-hidden rounded-lg border border-border bg-surface lg:grid-cols-5 lg:divide-x lg:divide-border">
        {view.cards.map((card) => (
          <div key={card.key} className="border-b border-border p-3 lg:border-b-0">
            <p className="text-xs text-text-muted">{card.label}</p>
            <p className="mt-1 font-heading text-xl font-bold tabular-nums text-text">{card.value}</p>
            <p className="mt-1 text-[12px] text-text-muted">{card.detail}</p>
          </div>
        ))}
      </section>
      <section aria-label="Resumen por día" className="rounded-2xl border border-border bg-surface p-4">
        <h2 className="font-heading text-[16px] font-semibold">Por día</h2>
        <div className="mt-3 min-w-0 overflow-hidden rounded-lg border border-border">
          <table className="block w-full border-collapse text-left text-[13px] sm:table">
            <thead className="hidden sm:table-header-group"><tr>
              {["Fecha", "Pagos", "Ventas", "Propinas en efectivo"].map((label) => <th key={label} scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold text-text">{label}</th>)}
            </tr></thead>
            <tbody className="block sm:table-row-group">
              {view.days.map((day) => <tr key={day.date} className="grid grid-cols-1 gap-2 border-b border-border/70 px-3 py-3 last:border-b-0 sm:table-row sm:h-11 sm:py-0">
                <th scope="row" className="text-left font-medium sm:px-3"><a href={day.href} className={`inline-flex min-h-11 items-center font-semibold text-accent underline underline-offset-2 ${FOCUS}`}>{day.date}</a></th>
                <td className="flex justify-between sm:table-cell sm:px-3"><span className="sm:hidden">Pagos</span>{day.payments}</td>
                <td className="flex justify-between sm:table-cell sm:px-3"><span className="sm:hidden">Ventas</span>{day.sales}</td>
                <td className="flex justify-between sm:table-cell sm:px-3"><span className="sm:hidden">Propinas en efectivo</span>{day.cashTips}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </>,
    <RangeExportButton from={from} to={to} />,
    selector,
  );
}

interface DayDetailArgs {
  readonly apiBaseUrl: string;
  readonly branchName: string;
  readonly errorParam: string | undefined;
  readonly rawDate: string | undefined;
  readonly scope: BranchScope;
  readonly token: string;
}

async function renderDayDetail({
  apiBaseUrl,
  branchName,
  errorParam,
  rawDate,
  scope,
  token,
}: DayDetailArgs): Promise<ReactNode> {
  const invalidDate = errorParam === "invalid_date" || (rawDate !== undefined && !isCalendarDate(rawDate));
  const [timeZone, requestedSummary] = await Promise.all([
    readBranchTimeZone(token, apiBaseUrl, scope),
    rawDate !== undefined && isCalendarDate(rawDate) ? readDaySummary(token, apiBaseUrl, scope, rawDate) : undefined,
  ]);
  const date = rawDate !== undefined && isCalendarDate(rawDate)
    ? rawDate
    : timeZone === undefined ? undefined : todayInZone(new Date(), timeZone);

  const shell = (children: ReactNode, allowExport = true): ReactNode => (
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-accent">Reportes</p>
          <h1 className="break-words font-heading text-[22px] font-bold text-text">Reportes · {branchName}</h1>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <a
            href="/app/reports/day"
            className={`relative inline-flex h-9 items-center rounded-lg border border-border bg-surface px-4 text-[14px] font-semibold text-text before:absolute before:-inset-y-1 before:content-[''] ${FOCUS}`}
          >
            Volver al periodo
          </a>
          <form action={selectSummaryDateAction} className="flex items-end gap-2">
            <Field id="day-summary-date" className="flex flex-col gap-1 text-[12px] font-semibold text-text-muted" hint="Día del que quieres ver el resumen de ventas, en la zona horaria del restaurante." label="Fecha">
              <input id="day-summary-date" type="date" name="date" required defaultValue={date ?? ""} className={`min-h-11 rounded-xl border border-border bg-surface px-3 text-[14px] text-text ${FOCUS}`} />
            </Field>
            <button type="submit" className={`min-h-11 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white ${FOCUS}`}>Ver</button>
          </form>
          {date !== undefined && allowExport && <ReportExportButton date={date} />}
        </div>
      </div>
      {invalidDate && <p role="alert" className="rounded-xl border border-border bg-error-bg p-3 text-[13px]">La fecha no es válida. Elige otra.</p>}
      {children}
    </div>
  );

  if (date === undefined) {
    return shell(
      <AlertCard
        title="No se pudo cargar la sucursal"
        body="No se obtuvo la zona horaria. No se registró ningún cambio."
        retryHref="/app/reports/day"
      />,
      false,
    );
  }
  const result = requestedSummary ?? await readDaySummary(token, apiBaseUrl, scope, date);
  if (result.status === "unauthorized") {
    return shell(
      <AlertCard
        title="Sin permiso de reportes"
        body="Tu rol actual no puede ver el resumen del día en esta sucursal."
      />,
      false,
    );
  }
  if (result.status !== "ok") {
    return shell(
      <AlertCard
        title="No se pudo cargar el resumen"
        body="El servicio no respondió con datos válidos. Reintenta en un momento."
        retryHref={`/app/reports/day?date=${date}`}
      />,
    );
  }
  return shell(<DaySummaryDetail date={date} summary={result.value} />);
}

function DaySummaryDetail({ date, summary }: { readonly date: string; readonly summary: BranchDaySummaryV1 }): ReactNode {
  const view = buildDaySummaryView(summary);
  return (
    <>
      <p className="text-[13px] text-text-muted">Día {date} · zona {summary.timeZone}</p>
      {view.empty && <p role="status" className="rounded-xl border border-border bg-surface p-4 text-[14px]">Sin movimientos este día: no hay pagos, turnos ni cancelaciones.</p>}
      <section aria-label="Totales" className="grid grid-cols-2 overflow-hidden rounded-lg border border-border bg-surface lg:grid-cols-5 lg:divide-x lg:divide-border">
        {view.cards.map((card) => (
          <div key={card.key} className="border-b border-border p-3 lg:border-b-0">
            <p className="text-xs text-text-muted">{card.label}</p>
            <p className="mt-1 font-heading text-xl font-bold tabular-nums text-text">{card.value}</p>
            <p className="mt-1 text-[12px] text-text-muted">{card.detail}</p>
          </div>
        ))}
      </section>
      <SalesTable title="Ventas por canal" first="Canal" rows={view.channels} total={view.salesTotal} />
      <SalesTable title="Ventas por método" first="Método" rows={view.methods} total={view.salesTotal} />
      <section aria-label="Turnos y cajas" className="rounded-2xl border border-border bg-surface p-4">
        <h2 className="font-heading text-[16px] font-semibold">Turnos y cajas</h2>
        {view.shifts.length === 0 ? <p className="mt-2 text-[13px] text-text-muted">No hubo turnos este día.</p> : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[13px]">
              <thead className="bg-accent-soft/50 text-text-muted"><tr>
                {["Turno", "Caja", "Apertura", "Cierre", "Fondo", "Esperado", "Contado", "Diferencia"].map((h) => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}
              </tr></thead>
              <tbody>
                {view.shifts.map((s, index) => (
                  <tr key={s.key} className="border-t border-border align-top">
                    <th scope="row" className="py-2 pr-3 font-semibold">{s.shift}</th>
                    <td className="py-2 pr-3">{s.status}{s.movements.length > 0 && <details className="text-[12px] text-text-muted"><summary className="flex min-h-11 cursor-pointer items-center">{s.movements.length} movimientos</summary><ul>{s.movements.map((m) => <li key={m}>{m}</li>)}</ul></details>}</td>
                    <td className="py-2 pr-3">{s.opened}</td><td className="py-2 pr-3">{s.closed}</td>
                    <td className="py-2 pr-3">{s.float}</td><td className="py-2 pr-3">{s.expected}</td>
                    <td className="py-2 pr-3">{s.counted}</td><td className="py-2 pr-3"><span className={`inline-flex h-7 items-center rounded-full px-2.5 text-xs font-semibold ${(summary.shifts.flatMap((shift) => shift.registers)[index]?.differenceMinor ?? 0) > 0 ? "bg-success-bg text-success" : (summary.shifts.flatMap((shift) => shift.registers)[index]?.differenceMinor ?? 0) < 0 ? "bg-error-bg text-error" : "bg-bg text-text-muted"}`}>{s.difference}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function PeriodSelector({
  activePreset,
  from,
  to,
  today,
}: {
  readonly activePreset: RangePreset;
  readonly from: string;
  readonly to: string;
  readonly today: string;
}): ReactNode {
  return (
    <section aria-label="Selector de periodo" className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 rounded-lg border border-border bg-surface px-3 py-2">
      <nav aria-label="Periodos rápidos" className="flex flex-wrap gap-2">
        {PRESET_OPTIONS.map((option) => {
          const active = activePreset === option.id;
          return (
            <a
              key={option.id}
              href={rangeHref(option.id, today)}
              aria-current={active ? "page" : undefined}
              className={`relative inline-flex h-9 items-center rounded-lg border px-3 text-[14px] font-semibold before:absolute before:-inset-y-1 before:content-[''] ${active ? "border-accent bg-accent text-white" : "border-border bg-bg text-text"} ${FOCUS}`}
            >
              {option.label}
            </a>
          );
        })}
      </nav>
      <form
        action={selectSummaryRangeAction}
        aria-label="Rango explícito"
        aria-current={activePreset === "custom" ? "page" : undefined}
        className="flex flex-wrap items-end gap-2"
      >
        <p className="w-full text-[12px] font-semibold uppercase tracking-[0.1em] text-text-muted">Rango explícito</p>
        <Field id="range-from" className="flex flex-col gap-1 text-[12px] font-semibold text-text-muted" hint="Fecha inicial del periodo en la zona horaria del restaurante." label="Desde">
          <input id="range-from" type="date" name="from" required defaultValue={from} className={`min-h-11 rounded-xl border border-border bg-bg px-3 text-[14px] text-text ${FOCUS}`} />
        </Field>
        <Field id="range-to" className="flex flex-col gap-1 text-[12px] font-semibold text-text-muted" hint="Fecha final del periodo (máximo 31 días)." label="Hasta">
          <input id="range-to" type="date" name="to" required defaultValue={to} className={`min-h-11 rounded-xl border border-border bg-bg px-3 text-[14px] text-text ${FOCUS}`} />
        </Field>
        <button type="submit" className={`min-h-11 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white ${FOCUS}`}>
          Aplicar
        </button>
      </form>
    </section>
  );
}

function AlertCard({ title, body, retryHref }: { readonly title: string; readonly body: string; readonly retryHref?: string }): ReactNode {
  return (
    <div role="alert" className="rounded-2xl border border-border bg-surface p-6">
      <p className="font-heading text-[16px] font-semibold">{title}</p>
      <p className="mt-1 text-[13px] text-text-muted">{body}</p>
      {retryHref !== undefined && (
        <a href={retryHref} className={`mt-4 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-[14px] font-semibold text-white ${FOCUS}`}>
          Reintentar
        </a>
      )}
    </div>
  );
}

function SalesTable({ title, first, rows, total }: { readonly title: string; readonly first: string; readonly rows: readonly DaySummaryRow[]; readonly total: string }): ReactNode {
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-surface p-4">
      <h2 className="font-heading text-[16px] font-semibold">{title}</h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[360px] text-left text-[13px]">
          <thead className="bg-accent-soft/50 text-text-muted"><tr>
            <th scope="col" className="py-2 pr-3 font-semibold">{first}</th><th scope="col" className="py-2 pr-3 text-right font-semibold">Pagos</th>
            <th scope="col" className="py-2 pr-3 text-right font-semibold">Ventas</th><th scope="col" className="py-2 text-right font-semibold">Propinas</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-border sm:h-11">
                <th scope="row" className="py-2 pr-3 font-medium">{r.label}</th><td className="py-2 pr-3 text-right">{r.count}</td>
                <td className="py-2 pr-3 text-right">{r.amount}</td><td className="py-2 text-right">{r.tip}</td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold"><th scope="row" className="py-2 pr-3">Total</th><td /><td className="py-2 pr-3 text-right">{total}</td><td /></tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
