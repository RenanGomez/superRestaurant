import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { BRANCH_PREFERENCE_COOKIE, findMembership, parseBranchPreference } from "../../../../lib/memberships";
import { getRequestAuthorizedBranch, getRequestMemberships, getRequestSession } from "../../../../lib/request-context";
import { tableNamesAction, transitionOrderItemAction } from "../actions";
import { kitchenBoardAction } from "./actions";
import { KitchenBoard } from "./kitchen-board";

export const dynamic = "force-dynamic";

export default async function KitchenBoardPage() {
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
  return <KitchenBoard
    branchName={membership.branchName}
    load={kitchenBoardAction}
    scope={scope}
    tableNamesAction={tableNamesAction}
    transitionItem={transitionOrderItemAction}
  />;
}
