import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getServerEnv } from "../../../../env";
import { buildWeekColumns, weekComparisonRanges } from "../../../../lib/dashboard-period";
import { readBranchTimeZone } from "../../../../lib/deliveries";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../../lib/memberships";
import { rangeQuery } from "../../../../lib/range-summary";
import { readBranchRangeSummary } from "../../../../lib/reports";
import { getRequestAuthorizedBranch, getRequestMemberships, getRequestSession } from "../../../../lib/request-context";

export const dynamic = "force-dynamic";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const REPORT_ROLES = new Set(["owner", "admin", "manager", "supervisor", "viewer", "auditor"]);
const MONEY_ROLES = new Set(["owner", "admin", "manager", "supervisor"]);

export default async function ReportsDashboardPage(): Promise<ReactNode> {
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

  const shell = (children: ReactNode): ReactNode => (
    <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
      <div className="min-w-0">
        <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-accent">Reportes</p>
        <h1 className="break-words font-heading text-[22px] font-bold text-text">Reportes · {membership.branchName}</h1>
      </div>
      {children}
    </div>
  );

  const canReadReports = membership.roles.some((role) => REPORT_ROLES.has(role));
  if (!canReadReports) {
    return shell(
      <AlertCard
        title="Sin permiso de reportes"
        body="Tu rol actual no puede ver el tablero gerencial en esta sucursal."
        actionHref="/app/tables"
        actionLabel="Ir a Mesas"
      />,
    );
  }

  const canReadMoney = membership.roles.some((role) => MONEY_ROLES.has(role));
  if (!canReadMoney) {
    return shell(
      <div role="status" className="rounded-2xl border border-border bg-surface p-6">
        <p className="font-heading text-[16px] font-semibold">Importes restringidos</p>
        <p className="mt-1 text-[13px] text-text-muted">Tu rol no incluye los importes del tablero gerencial</p>
        <Link
          href="/app/reports/day"
          className={`mt-4 inline-flex min-h-11 items-center rounded-xl border border-border bg-bg px-4 text-[14px] font-semibold text-accent hover:bg-surface ${FOCUS}`}
        >
          Ver resumen del día
        </Link>
      </div>,
    );
  }

  const timeZone = await readBranchTimeZone(session.access_token, env.apiBaseUrl, scope);
  if (timeZone === undefined) {
    return shell(
      <AlertCard
        title="No se pudo cargar la sucursal"
        body="No se obtuvo la zona horaria. No se registró ningún cambio."
        actionHref="/app/reports/dashboard"
        actionLabel="Reintentar"
      />,
    );
  }

  const ranges = weekComparisonRanges(new Date(), timeZone);
  const [currentResult, previousResult] = await Promise.all([
    readBranchRangeSummary(session.access_token, env.apiBaseUrl, scope, ranges.current.from, ranges.current.to),
    readBranchRangeSummary(session.access_token, env.apiBaseUrl, scope, ranges.previous.from, ranges.previous.to),
  ]);

  if (currentResult.status === "unauthorized" || previousResult.status === "unauthorized") {
    return shell(
      <AlertCard
        title="Sin permiso de reportes"
        body="Tu rol actual no puede ver el tablero gerencial en esta sucursal."
        actionHref="/app/tables"
        actionLabel="Ir a Mesas"
      />,
    );
  }

  if (currentResult.status !== "ok" || previousResult.status !== "ok") {
    return shell(
      <AlertCard
        title="No se pudo cargar el tablero"
        body="El servicio no respondió con datos válidos para ambas semanas. Reintenta en un momento."
        actionHref="/app/reports/dashboard"
        actionLabel="Reintentar"
      />,
    );
  }

  const columns = buildWeekColumns(currentResult.value, previousResult.value);
  const empty = currentResult.value.totals.salesMinor === 0
    && currentResult.value.totals.ordersPaid === 0
    && previousResult.value.totals.salesMinor === 0
    && previousResult.value.totals.ordersPaid === 0;

  return shell(
    <>
      <p className="text-[13px] text-text-muted">Comparativa semanal · zona {currentResult.value.timeZone}</p>
      {empty && (
        <p role="status" className="rounded-xl border border-border bg-surface p-4 text-[14px]">
          Aún no hay ventas en este periodo
        </p>
      )}
      <section aria-label="Comparativa semanal" className="min-w-0 overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full min-w-[480px] border-collapse text-left text-[13px]">
          <thead><tr><th scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold">Métrica</th>
            {columns.map((column) => <th key={column.key} scope="col" className="bg-accent-soft/50 px-3 py-2 text-xs font-semibold">
              <span className="block">{column.title}</span><span className="block font-normal text-text-muted">{column.from} a {column.to}</span>
              <Link href={rangeQuery({ from: column.from, to: column.to })} className={`inline-flex min-h-11 items-center text-accent underline underline-offset-2 ${FOCUS}`}>Ver resumen del día</Link>
            </th>)}
          </tr></thead>
          <tbody>{columns[0]?.rows.map((row) => <tr key={row.key} className="h-11 border-t border-border">
            <th scope="row" className="px-3 py-2 font-semibold">{row.label}</th>
            {columns.map((column) => <td key={column.key} className="px-3 py-2 tabular-nums">{column.rows.find((item) => item.key === row.key)?.value}</td>)}
          </tr>)}</tbody>
        </table>
      </section>
    </>,
  );
}

function AlertCard({
  title,
  body,
  actionHref,
  actionLabel,
}: {
  readonly title: string;
  readonly body: string;
  readonly actionHref?: string;
  readonly actionLabel?: string;
}): ReactNode {
  return (
    <div role="alert" className="rounded-2xl border border-border bg-surface p-6">
      <p className="font-heading text-[16px] font-semibold">{title}</p>
      <p className="mt-1 text-[13px] text-text-muted">{body}</p>
      {actionHref !== undefined && actionLabel !== undefined && (
        <a
          href={actionHref}
          className={`mt-4 inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-[14px] font-semibold text-white ${FOCUS}`}
        >
          {actionLabel}
        </a>
      )}
    </div>
  );
}
