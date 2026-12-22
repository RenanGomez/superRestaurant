import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { OfflineRuntimeMount } from "../../components/offline-runtime-mount";
import { SyncStatusBar } from "../../components/sync-status-bar";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../lib/memberships";
import { NAV_EXPANDED_VALUE, NAV_PREFERENCE_COOKIE } from "../../lib/nav-preference";
import { getRequestMemberships, getRequestSession, getRequestSystemAdminAccess, getRequestUser } from "../../lib/request-context";

import { AppNav, UserMenu } from "./app-nav";
import { GlobalShortcuts } from "./global-shortcuts";
import { AppBreadcrumb, NavigationTrailProvider } from "./navigation-trail";
import { logoutAction } from "./actions";

export const dynamic = "force-dynamic";

const REPORT_ROLES = new Set(["owner", "admin", "manager", "supervisor", "viewer", "auditor"]);

/**
 * Protected shell for FE-0. The authoritative gate — Supabase `getUser()`
 * AND the server-to-server cross-check against `GET /api/v1/session` on
 * apps/api — runs in `src/proxy.ts`, the only boundary able to persist a
 * cleared cookie when Nest rejects a token: Server Components cannot write
 * cookies during render, so `supabase-server.ts`'s cookie adapter silently
 * swallows any write attempted from here.
 *
 * This layout only reads the already-verified user for display and redirects
 * to the fixed "/login" destination as defense in depth if it somehow
 * renders without one (a request that reached here outside the proxy's
 * matcher) — it never calls `signOut()` itself, since that write would be a
 * no-op here and previously produced a stale cookie and a `/login` ↔ `/app`
 * redirect loop.
 *
 * Remote reads go through `request-context.ts` so the page rendered inside
 * this layout reuses them instead of repeating the same calls.
 */
export default async function AppLayout({ children }: { readonly children: ReactNode }): Promise<ReactNode> {
  const [user, session] = await Promise.all([getRequestUser(), getRequestSession()]);

  if (user === null) {
    redirect("/login");
  }

  const [canAccessSystemAdmin, memberships] = session === null
    ? [false, undefined]
    : await Promise.all([getRequestSystemAdminAccess(session.access_token), getRequestMemberships(session.access_token)]);

  // Menu hint only (mirrors the RBAC policy's `reports.read` roles); the API decides.
  const cookieStore = await cookies();
  const scope = parseBranchPreference(cookieStore.get(BRANCH_PREFERENCE_COOKIE)?.value);
  // Collapsed unless the user chose otherwise.
  const navExpanded = cookieStore.get(NAV_PREFERENCE_COOKIE)?.value === NAV_EXPANDED_VALUE;
  const membership = memberships === undefined || scope === undefined ? undefined : findMembership(memberships.memberships, scope);
  const canReadReports = membership?.roles.some((role) => REPORT_ROLES.has(role)) ?? false;
  const canSwitchBranch = (memberships?.memberships.length ?? 0) > 1;

  return (
    <NavigationTrailProvider>
      <div className="flex min-h-screen bg-bg">
        <GlobalShortcuts />
        <OfflineRuntimeMount scope={membership?.scope} actorId={user.id} />
        <AppNav canAccessSystemAdmin={canAccessSystemAdmin} canReadReports={canReadReports} defaultExpanded={navExpanded} branchName={membership?.branchName} />

        <div className="flex min-w-0 flex-1 flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] sm:pb-0">
        <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 border-b border-border bg-surface px-3 sm:px-8">
          <span className="text-sm font-semibold text-text-muted">superRestaurant</span>
          {membership !== undefined && <span className="min-w-0 max-w-40 truncate rounded-full bg-bg px-2 py-1 text-xs font-semibold text-text"><span className="sr-only">Sucursal activa: </span>{membership.branchName}</span>}
          <div className="order-last -mx-3 w-[calc(100%+1.5rem)] lg:order-none lg:mx-0 lg:ml-auto lg:w-auto">
            <SyncStatusBar scope={membership?.scope} initialServerReachable={memberships !== undefined ? true : null} initialConfirmedAt={null} />
          </div>
          <div className="ml-auto lg:ml-0"><UserMenu email={user.email ?? "Cuenta"} canSwitchBranch={canSwitchBranch} logoutAction={logoutAction} /></div>
        </header>
          <main className="flex min-w-0 flex-1 flex-col">
            <AppBreadcrumb global />
            <div className="flex min-w-0 flex-1">{children}</div>
          </main>
        </div>
      </div>
    </NavigationTrailProvider>
  );
}
