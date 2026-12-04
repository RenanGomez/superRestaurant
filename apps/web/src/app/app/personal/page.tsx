import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getServerEnv } from "../../../env";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { getRequestAuthorizedBranch, getRequestMemberships, getRequestSession } from "../../../lib/request-context";
import { canManageStaff, canViewStaff, listStaff } from "../../../lib/staff";
import { createStaffAction, deactivateStaffAction, loadStaffAction, resetStaffPasswordAction } from "./actions";
import { StaffPanel } from "./staff-panel";

export const dynamic = "force-dynamic";

export default async function PersonalPage(): Promise<ReactNode> {
  const session = await getRequestSession();
  if (session === null) redirect("/login");

  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) redirect("/app");

  const memberships = await getRequestMemberships(session.access_token);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, scope);
  if (membership === undefined
    || await getRequestAuthorizedBranch(session.access_token, scope.restaurantId, scope.branchId) === undefined) {
    redirect("/app?branchError=not_authorized");
  }

  const header = (
    <header>
      <p className="text-xs font-semibold uppercase tracking-widest text-accent">Operación</p>
      <h1 className="break-words font-heading text-2xl font-bold">Personal · {membership.restaurantName}</h1>
      <p className="mt-1 break-words text-sm text-text-muted">Sucursal: {membership.branchName}</p>
    </header>
  );

  if (!canViewStaff(membership.roles)) {
    return <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
      {header}
      <p role="alert" className="rounded-xl border border-border bg-surface p-5 text-sm text-text">
        Tu rol no permite consultar la pantalla de Personal. Solicita acceso al responsable de la sucursal.
      </p>
    </div>;
  }

  const result = await listStaff(session.access_token, getServerEnv().apiBaseUrl, scope);

  return <div className="flex min-w-0 flex-1 flex-col gap-5 p-4 sm:p-5 lg:p-8">
    {header}
    <StaffPanel
      actions={{
        create: createStaffAction,
        deactivate: deactivateStaffAction,
        load: loadStaffAction,
        resetPassword: resetStaffPasswordAction,
      }}
      branchName={membership.branchName}
      canManage={canManageStaff(membership.roles)}
      initialError={result.status === "ok" ? undefined : result.status}
      initialMembers={result.status === "ok" ? result.value : undefined}
      scope={scope}
    />
  </div>;
}
