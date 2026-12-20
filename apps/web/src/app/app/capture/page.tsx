import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { getServerEnv } from "../../../env";
import { getCaptureConfirmationContext } from "../../../lib/capture-confirmation-context";
import { parseInitialDraftId } from "../../../lib/capture-workspace";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { getMenuCatalog } from "../../../lib/menu-catalog";
import { MenuImageBaseUrlProvider } from "../../../lib/menu-image-url-context";
import { getRequestSession, getRequestMemberships, getRequestAuthorizedBranch } from "../../../lib/request-context";
import { orderDetailAction, sendToKitchenAction } from "../orders/actions";
import { captureWorkspaceAction, quoteCaptureLineAction, reloadCaptureCatalog } from "./actions";
import { CaptureHeader, CaptureOriginProvider } from "./capture-origin";
import { CaptureWorkspace } from "./capture-workspace";
import { OfflinePosNotice } from "./offline-pos-notice";

export const dynamic = "force-dynamic";

const CUSTOMER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const CUSTOMER_NAME_MAX_LENGTH = 120;

export default async function CapturePage({ searchParams }: { readonly searchParams: Promise<{ draftId?: string | string[]; customerId?: string | string[]; customerName?: string | string[] }> }): Promise<ReactNode> {
  const resolvedSearchParams = await searchParams;
  const initialDraftId = parseInitialDraftId(resolvedSearchParams.draftId);
  const rawCustomerId = resolvedSearchParams.customerId;
  const initialCustomerId = typeof rawCustomerId === "string" && CUSTOMER_ID_PATTERN.test(rawCustomerId)
    ? rawCustomerId : undefined;
  const rawCustomerName = resolvedSearchParams.customerName;
  const initialCustomerName = typeof rawCustomerName === "string" && rawCustomerName.trim() !== ""
    ? rawCustomerName.trim().slice(0, CUSTOMER_NAME_MAX_LENGTH) : undefined;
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
  const canOperate = membership.roles.some((role) => ["owner", "admin", "manager", "supervisor", "cashier", "waiter"].includes(role));
  const canManageAssignment = membership.roles.some((role) => ["owner", "admin", "manager", "supervisor"].includes(role));
  const [confirmationContext, catalog] = canOperate
    ? await Promise.all([getCaptureConfirmationContext(session.access_token, env.apiBaseUrl, scope), getMenuCatalog(session.access_token, env.apiBaseUrl, scope)])
    : [undefined, undefined];
  return <CaptureOriginProvider initialChooserOpen={initialDraftId === undefined}>
    <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
      <CaptureHeader restaurantName={membership.restaurantName} branchName={membership.branchName} />
      {canOperate && <OfflinePosNotice scope={scope} />}
      {canOperate && catalog !== undefined
        ? <MenuImageBaseUrlProvider url={env.supabaseUrl}><CaptureWorkspace scope={scope} action={captureWorkspaceAction} quoteLine={quoteCaptureLineAction} canManageAssignment={canManageAssignment} catalog={catalog}
          reloadCatalog={reloadCaptureCatalog} orderDetail={orderDetailAction} sendToKitchen={sendToKitchenAction}
          {...(initialDraftId === undefined ? {} : { initialDraftId })}
          {...(initialCustomerId === undefined ? {} : { initialCustomerId })}
          {...(initialCustomerId === undefined || initialCustomerName === undefined ? {} : { initialCustomerName })}
          {...(confirmationContext === undefined ? {} : { confirmationContext })} /></MenuImageBaseUrlProvider>
        : canOperate ? <p role="alert" className="rounded-xl border border-border bg-surface p-5">No fue posible leer el catálogo de esta sucursal. Recarga la página.</p>
          : <p role="alert" className="rounded-xl border border-border bg-surface p-5">Tu rol no permite capturar pedidos.</p>}
    </div>
  </CaptureOriginProvider>;
}
