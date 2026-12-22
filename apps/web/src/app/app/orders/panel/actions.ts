"use server";

import { cookies } from "next/headers";
import { getServerEnv } from "../../../../env";
import { authorizeBranch } from "../../../../lib/branch-selection";
import { requestBranchOrderWorkTray } from "../../../../lib/branch-order-work-tray";
import { loadKitchenBoard, requestKdsTickets, type KitchenBoardResult } from "../../../../lib/kitchen-board";
import { BRANCH_PREFERENCE_COOKIE, parseBranchPreference } from "../../../../lib/memberships";
import { requestOrderDetail } from "../../../../lib/order-detail";
import { createServerSupabaseClient } from "../../../../lib/supabase-server";

/** One round trip per refresh; the reads fan out on the server (browser server actions run one at a time). */
export async function kitchenBoardAction(): Promise<KitchenBoardResult> {
  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) return { error: "invalid", ok: false };
  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return { error: "denied", ok: false };
  const env = getServerEnv();
  if (await authorizeBranch(session.access_token, env.apiBaseUrl, scope) === undefined) {
    return { error: "denied", ok: false };
  }
  return loadKitchenBoard({
    detail: (orderId) => requestOrderDetail(session.access_token, env.apiBaseUrl, scope, orderId),
    tickets: (stationId) => requestKdsTickets(session.access_token, env.apiBaseUrl, scope, stationId),
    tray: (cursor) => requestBranchOrderWorkTray(session.access_token, env.apiBaseUrl, scope, cursor, 100),
  });
}
