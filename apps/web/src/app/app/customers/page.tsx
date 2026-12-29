import { rolesGrantPermission, type CustomerDirectorySegmentPageV1 } from "@super-restaurant/shared-types";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getServerEnv } from "../../../env";
import { directorySegmentsQuery, readCustomerDirectoryPage } from "../../../lib/customer-segments";
import { readBranchTimeZone } from "../../../lib/deliveries";
import { readMarketingConsentSetting } from "../../../lib/marketing-consent-setting";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { getRequestSession, getRequestMemberships, getRequestAuthorizedBranch } from "../../../lib/request-context";
import { customerDirectoryAction } from "./actions";
import { loadCustomerConsentsAction, saveCustomerConsentAction } from "./consents-action";
import { customerHistoryAction } from "./history-action";
import { customerOpenCapturesAction } from "./open-captures-action";
import { CustomerEditor } from "./customer-editor";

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
  const canOperate = rolesGrantPermission(membership.roles, "customers.update");
  const canReadSegments = rolesGrantPermission(membership.roles, "reports.read");

  // Started first so it runs alongside the directory reads; unreadable keeps the consent panel hidden.
  const consentSetting = canOperate
    ? readMarketingConsentSetting(session.access_token, getServerEnv().apiBaseUrl, scope)
    : Promise.resolve(undefined);

  let timeZone: string | undefined;
  let initialDirectoryPage: CustomerDirectorySegmentPageV1 | null = null;
  if (canReadSegments) {
    const env = getServerEnv();
    timeZone = await readBranchTimeZone(session.access_token, env.apiBaseUrl, scope);
    if (timeZone !== undefined) {
      const initial = await readCustomerDirectoryPage(
        session.access_token,
        env.apiBaseUrl,
        scope,
        directorySegmentsQuery(scope, null, 1, 10),
      );
      initialDirectoryPage = initial.ok ? initial.value : null;
    }
  }

  const consentResult = await consentSetting;
  const marketingConsentEnabled = consentResult?.ok === true && consentResult.enabled;

  return <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
    {canOperate ? <CustomerEditor key={`${scope.restaurantId}/${scope.branchId}`} scope={scope} branchName={membership.branchName}
      restaurantName={membership.restaurantName}
      action={customerDirectoryAction} historyAction={customerHistoryAction} openCapturesAction={customerOpenCapturesAction}
      consentsReadAction={loadCustomerConsentsAction} consentsSaveAction={saveCustomerConsentAction}
      marketingConsentEnabled={marketingConsentEnabled}
      initialCustomerId={initialCustomerId} timeZone={timeZone}
      canReadSegments={canReadSegments} initialDirectoryPage={initialDirectoryPage} />
      : <><header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><p className="text-xs font-semibold uppercase tracking-widest text-accent">Directorio operativo</p>
          <h1 className="break-words font-heading text-2xl font-bold">Clientes · {membership.restaurantName}</h1>
          <p className="mt-1 break-words text-sm text-text-muted">Sucursal: {membership.branchName} · Conexión requerida</p></div>
        <Link href="/app?change=1" className="rounded-lg border border-border px-3 py-3 text-sm focus-visible:outline-2">Cambiar sucursal</Link>
      </header>
        <p role="alert" className="rounded-xl border border-border bg-surface p-5">Tu rol no permite consultar ni modificar clientes. Solicita acceso al responsable de la sucursal.</p></>}
  </div>;
}
