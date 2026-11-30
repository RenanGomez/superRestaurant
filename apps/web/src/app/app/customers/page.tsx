import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getServerEnv } from "../../../env";
import { lastDaysRange, readCustomerSegments, segmentsQuery } from "../../../lib/customer-segments";
import { readBranchTimeZone } from "../../../lib/deliveries";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { getRequestSession, getRequestMemberships, getRequestAuthorizedBranch } from "../../../lib/request-context";
import { customerDirectoryAction } from "./actions";
import { customerHistoryAction } from "./history-action";
import { customerOpenCapturesAction } from "./open-captures-action";
import { CustomerEditor } from "./customer-editor";
import { CustomerSegmentsPanel } from "./customer-segments-panel";

export const dynamic = "force-dynamic";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

interface CustomersPageProps {
  readonly searchParams: Promise<Readonly<Record<string, string | readonly string[] | undefined>>>;
}

export default async function CustomersPage({ searchParams }: CustomersPageProps): Promise<ReactNode> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) redirect("/app");
  const memberships = await getRequestMemberships(session.access_token);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, scope);
  if (membership === undefined || await getRequestAuthorizedBranch(session.access_token, scope.restaurantId, scope.branchId) === undefined) redirect("/app?branchError=not_authorized");
  const requestedCustomerId = (await searchParams).customerId;
  const initialCustomerId = typeof requestedCustomerId === "string" && UUID_PATTERN.test(requestedCustomerId)
    ? requestedCustomerId : undefined;
  const canOperate = membership.roles.some(role => ["owner", "admin", "manager", "supervisor", "cashier", "waiter"].includes(role));
  const canViewSegmentAmounts = membership.roles.some(role => ["owner", "admin", "manager", "supervisor"].includes(role));
  const isViewerOrAuditor = !canViewSegmentAmounts && membership.roles.some(role => ["viewer", "auditor"].includes(role));

  let segmentsSection: ReactNode = null;
  if (canViewSegmentAmounts) {
    const env = getServerEnv();
    const timeZone = await readBranchTimeZone(session.access_token, env.apiBaseUrl, scope);
    if (timeZone === undefined) {
      segmentsSection = <section aria-label="Segmentos de clientes" className="rounded-xl border border-border bg-surface p-5">
        <p role="alert" className="text-sm text-text-muted">No se pudo obtener la zona horaria de la sucursal para cargar los segmentos de clientes.</p>
      </section>;
    } else {
      const range = lastDaysRange(new Date(), timeZone, 30);
      const initialSegments = await readCustomerSegments(
        session.access_token,
        env.apiBaseUrl,
        scope,
        segmentsQuery(scope, range, null, null),
      );
      segmentsSection = <CustomerSegmentsPanel
        key={`segments:${scope.restaurantId}/${scope.branchId}`}
        scope={scope}
        apiFrom={range.from}
        apiTo={range.to}
        initial={initialSegments.ok ? initialSegments.value : null}
        timeZone={timeZone}
      />;
    }
  } else if (isViewerOrAuditor) {
    segmentsSection = <section aria-label="Segmentos de clientes" className="rounded-xl border border-border bg-surface p-5">
      <h2 className="font-heading text-lg font-bold">Segmentos de clientes</h2>
      <p className="mt-1 text-sm text-text-muted">Tu rol no permite consultar los importes de gasto por cliente.</p>
    </section>;
  }

  return <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
    <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Directorio operativo</p>
        <h1 className="break-words font-heading text-2xl font-bold">Clientes · {membership.restaurantName}</h1>
        <p className="mt-1 break-words text-sm text-text-muted">Sucursal: {membership.branchName} · Conexión requerida</p></div>
      <Link href="/app?change=1" className="rounded-lg border border-border px-3 py-3 text-sm focus-visible:outline-2">Cambiar sucursal</Link>
    </header>
    {canOperate ? <CustomerEditor key={`${scope.restaurantId}/${scope.branchId}`} scope={scope} branchName={membership.branchName} action={customerDirectoryAction} historyAction={customerHistoryAction} openCapturesAction={customerOpenCapturesAction} initialCustomerId={initialCustomerId} />
      : <p role="alert" className="rounded-xl border border-border bg-surface p-5">Tu rol no permite consultar ni modificar clientes. Solicita acceso al responsable de la sucursal.</p>}
    {segmentsSection}
  </div>;
}
