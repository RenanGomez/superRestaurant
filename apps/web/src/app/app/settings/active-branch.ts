import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../lib/memberships";
import { getRequestMemberships, getRequestSession } from "../../../lib/request-context";

/** Memberships and the selected one. Never redirects for a missing branch: each section says so itself. */
export async function getActiveBranch() {
  const session = await getRequestSession();
  if (session === null) redirect("/login");
  const [memberships, cookieStore] = await Promise.all([getRequestMemberships(session.access_token), cookies()]);
  const scope = parseBranchPreference(cookieStore.get(BRANCH_PREFERENCE_COOKIE)?.value);
  const membership = memberships === undefined || scope === undefined ? undefined : findMembership(memberships.memberships, scope);
  return { accessToken: session.access_token, memberships: memberships?.memberships, membership };
}
