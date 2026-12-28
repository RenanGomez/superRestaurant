"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  parseReadMarketingConsentSettingQueryV1,
  parseSetMarketingConsentSettingCommandV1,
  rolesGrantPermission,
  type MarketingConsentSettingScopeV1,
} from "@super-restaurant/shared-types";

import { getServerEnv } from "../../../../env";
import { authorizeBranch } from "../../../../lib/branch-selection";
import { readMarketingConsentSetting, setMarketingConsentSetting, type MarketingConsentSettingResult } from "../../../../lib/marketing-consent-setting";
import { BRANCH_PREFERENCE_COOKIE, findMembership, listMemberships, parseBranchPreference } from "../../../../lib/memberships";
import { createServerSupabaseClient } from "../../../../lib/supabase-server";

/** Session token only when the submitted scope is the selected branch and the role may configure it. */
async function tokenFor(requested: MarketingConsentSettingScopeV1): Promise<string | undefined> {
  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined || requested.restaurantId !== scope.restaurantId || requested.branchId !== scope.branchId) return undefined;
  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return undefined;
  const env = getServerEnv();
  const memberships = await listMemberships(session.access_token, env.apiBaseUrl);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, scope);
  if (membership === undefined || !rolesGrantPermission(membership.roles, "branch.settings.manage")
    || await authorizeBranch(session.access_token, env.apiBaseUrl, scope) === undefined) return undefined;
  return session.access_token;
}

export async function readMarketingConsentSettingAction(input: unknown): Promise<MarketingConsentSettingResult> {
  const query = parseReadMarketingConsentSettingQueryV1(input);
  if (query === undefined) return { ok: false, error: "invalid" };
  const token = await tokenFor(query.scope);
  if (token === undefined) return { ok: false, error: "denied" };
  return readMarketingConsentSetting(token, getServerEnv().apiBaseUrl, query.scope);
}

export async function setMarketingConsentSettingAction(input: unknown): Promise<MarketingConsentSettingResult> {
  const command = parseSetMarketingConsentSettingCommandV1(input);
  if (command === undefined) return { ok: false, error: "invalid" };
  const token = await tokenFor(command.scope);
  if (token === undefined) return { ok: false, error: "denied" };
  const result = await setMarketingConsentSetting(token, getServerEnv().apiBaseUrl, command);
  // Also after a failure: an unconfirmed change may have been applied, so Clientes must read again.
  revalidatePath("/app/customers");
  return result;
}
