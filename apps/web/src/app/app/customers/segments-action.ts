"use server";

import { cookies } from "next/headers";
import {
  CUSTOMER_SEGMENTS_SCHEMA_VERSION,
  parseBranchScope,
  parseCustomerDirectorySegmentQueryV1,
  parseCustomerSegmentsRequestV1,
  rolesGrantPermission,
  type BranchScope,
  type CustomerDirectorySegmentPageV1,
  type CustomerSegmentCodeV1,
  type CustomerSegmentsV1,
} from "@super-restaurant/shared-types";

import { getServerEnv } from "../../../env";
import { authorizeBranch } from "../../../lib/branch-selection";
import { directorySegmentsQuery, readCustomerDirectoryPage, readCustomerSegments, segmentsQuery } from "../../../lib/customer-segments";
import { BRANCH_PREFERENCE_COOKIE, findMembership, listMemberships, parseBranchPreference } from "../../../lib/memberships";
import { createServerSupabaseClient } from "../../../lib/supabase-server";

const ALLOWED_INPUT_KEYS = new Set(["scope", "from", "to", "segment", "cursor", "limit"]);

export interface LoadCustomerSegmentsInput {
  readonly scope: BranchScope;
  readonly from: string;
  readonly to: string;
  readonly segment: CustomerSegmentCodeV1 | null;
  readonly cursor: string | null;
  readonly limit?: number;
}

export type LoadCustomerSegmentsResult =
  | Readonly<{ readonly ok: true; readonly value: CustomerSegmentsV1 }>
  | Readonly<{ readonly ok: false }>;

function parseActionInput(input: unknown): {
  readonly scope: BranchScope;
  readonly from: string;
  readonly to: string;
  readonly segment: CustomerSegmentCodeV1 | null;
  readonly cursor: string | null;
  readonly limit: number | undefined;
} | undefined {
  if (
    input === null
    || typeof input !== "object"
    || Array.isArray(input)
    || Object.getPrototypeOf(input) !== Object.prototype
  ) {
    return undefined;
  }
  const keys = Reflect.ownKeys(input);
  if (!keys.every((key) => typeof key === "string" && ALLOWED_INPUT_KEYS.has(key))) return undefined;
  const record = input as Record<string, unknown>;
  const scope = parseBranchScope(record.scope);
  if (scope === undefined) return undefined;

  const parsed = parseCustomerSegmentsRequestV1({
    branchId: scope.branchId,
    cursor: record.cursor ?? null,
    from: record.from,
    limit: record.limit ?? null,
    restaurantId: scope.restaurantId,
    schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
    segment: record.segment ?? null,
    to: record.to,
  });
  if (parsed === undefined) return undefined;

  return {
    cursor: parsed.cursor ?? null,
    from: parsed.from,
    limit: parsed.limit,
    scope,
    segment: parsed.segment ?? null,
    to: parsed.to,
  };
}

export async function loadCustomerSegmentsAction(input: unknown): Promise<LoadCustomerSegmentsResult> {
  const validated = parseActionInput(input);
  if (validated === undefined) return { ok: false };

  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return { ok: false };

  const cookieScope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (
    cookieScope === undefined
    || validated.scope.restaurantId !== cookieScope.restaurantId
    || validated.scope.branchId !== cookieScope.branchId
  ) {
    return { ok: false };
  }

  const env = getServerEnv();
  const memberships = await listMemberships(session.access_token, env.apiBaseUrl);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, cookieScope);
  if (
    membership === undefined
    || !rolesGrantPermission(membership.roles, "reports.read")
    || await authorizeBranch(session.access_token, env.apiBaseUrl, cookieScope) === undefined
  ) {
    return { ok: false };
  }

  const query = segmentsQuery(
    cookieScope,
    { from: validated.from, to: validated.to },
    validated.segment,
    validated.cursor,
    validated.limit,
  );
  const result = await readCustomerSegments(session.access_token, env.apiBaseUrl, cookieScope, query);
  return result.ok ? { ok: true, value: result.value } : { ok: false };
}

export type LoadCustomerDirectoryPageResult =
  | Readonly<{ readonly ok: true; readonly value: CustomerDirectorySegmentPageV1 }>
  | Readonly<{ readonly ok: false }>;

export async function loadCustomerDirectoryPageAction(input: unknown): Promise<LoadCustomerDirectoryPageResult> {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return { ok: false };
  const record = input as Record<string, unknown>;
  const scope = parseBranchScope(record.scope);
  if (scope === undefined) return { ok: false };
  const parsed = parseCustomerDirectorySegmentQueryV1({
    schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
    restaurantId: scope.restaurantId,
    branchId: scope.branchId,
    segment: record.segment ?? null,
    page: record.page ?? 1,
    pageSize: record.pageSize ?? 10,
  });
  if (parsed === undefined) return { ok: false };

  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return { ok: false };
  const cookieScope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (cookieScope === undefined || cookieScope.restaurantId !== scope.restaurantId || cookieScope.branchId !== scope.branchId) {
    return { ok: false };
  }
  const env = getServerEnv();
  const memberships = await listMemberships(session.access_token, env.apiBaseUrl);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, cookieScope);
  if (
    membership === undefined || !rolesGrantPermission(membership.roles, "reports.read")
    || await authorizeBranch(session.access_token, env.apiBaseUrl, cookieScope) === undefined
  ) return { ok: false };

  const result = await readCustomerDirectoryPage(
    session.access_token,
    env.apiBaseUrl,
    cookieScope,
    directorySegmentsQuery(cookieScope, parsed.segment ?? null, parsed.page, parsed.pageSize),
  );
  return result.ok ? { ok: true, value: result.value } : { ok: false };
}
