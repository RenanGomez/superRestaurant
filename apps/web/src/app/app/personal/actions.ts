"use server";

import { cookies } from "next/headers";
import { parseBranchScope, type BranchMemberV1, type BranchScope, type MembershipRoleCode } from "@super-restaurant/shared-types";

import { getServerEnv } from "../../../env";
import { authorizeBranch } from "../../../lib/branch-selection";
import { BRANCH_PREFERENCE_COOKIE, findMembership, listMemberships, parseBranchPreference } from "../../../lib/memberships";
import {
  canManageStaff,
  canViewStaff,
  createStaffMember,
  listStaff,
  parseStaffCreateDraft,
  parseStaffPassword,
  parseStaffReason,
  resetStaffPassword,
  setStaffMemberActive,
  StaffFeatureUnavailableError,
  type CreateStaffMemberCommandV1,
  type ResetStaffPasswordCommandV1,
  type SetStaffMemberActiveCommandV1,
} from "../../../lib/staff";
import { createServerSupabaseClient } from "../../../lib/supabase-server";

export type StaffFailureCode = "denied" | "invalid" | "not_available" | "unavailable";

export type StaffListResult =
  | Readonly<{ readonly ok: true; readonly value: readonly BranchMemberV1[] }>
  | Readonly<{ readonly ok: false; readonly code: StaffFailureCode }>;

export type StaffMutationResult =
  | Readonly<{ readonly ok: true }>
  | Readonly<{ readonly ok: false; readonly code: StaffFailureCode }>;

interface StaffContext {
  readonly roles: readonly MembershipRoleCode[];
  readonly scope: BranchScope;
  readonly token: string;
}

type ResolvedContext =
  | Readonly<{ readonly ok: true; readonly value: StaffContext }>
  | Readonly<{ readonly ok: false; readonly code: "denied" | "unavailable" }>;

async function resolveContext(): Promise<ResolvedContext> {
  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return { ok: false, code: "denied" };
  const scope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (scope === undefined) return { ok: false, code: "denied" };
  const env = getServerEnv();
  const memberships = await listMemberships(session.access_token, env.apiBaseUrl);
  if (memberships === undefined) return { ok: false, code: "unavailable" };
  const membership = findMembership(memberships.memberships, scope);
  if (membership === undefined) return { ok: false, code: "denied" };
  if (await authorizeBranch(session.access_token, env.apiBaseUrl, scope) === undefined) {
    return { ok: false, code: "denied" };
  }
  return { ok: true, value: { roles: membership.roles, scope, token: session.access_token } };
}

function mutationFailure(error: unknown): StaffMutationResult {
  return error instanceof StaffFeatureUnavailableError
    ? { ok: false, code: "not_available" }
    : { ok: false, code: "unavailable" };
}

export async function loadStaffAction(input: unknown): Promise<StaffListResult> {
  const requested = parseBranchScope(input);
  if (requested === undefined) return { ok: false, code: "invalid" };
  const context = await resolveContext();
  if (!context.ok) return { ok: false, code: context.code };
  if (requested.restaurantId !== context.value.scope.restaurantId || requested.branchId !== context.value.scope.branchId
    || !canViewStaff(context.value.roles)) return { ok: false, code: "denied" };
  const result = await listStaff(context.value.token, getServerEnv().apiBaseUrl, context.value.scope);
  return result.status === "ok" ? { ok: true, value: result.value } : { ok: false, code: result.status };
}

export async function createStaffAction(input: unknown): Promise<StaffMutationResult> {
  const draft = parseStaffCreateDraft(input);
  if (draft === undefined) return { ok: false, code: "invalid" };
  const context = await resolveContext();
  if (!context.ok) return { ok: false, code: context.code };
  if (!canManageStaff(context.value.roles)) return { ok: false, code: "denied" };
  const command: CreateStaffMemberCommandV1 = {
    displayName: draft.displayName,
    email: draft.email,
    initialPassword: draft.initialPassword,
    role: draft.role,
    schemaVersion: 1,
    scope: context.value.scope,
  };
  try {
    await createStaffMember(context.value.token, getServerEnv().apiBaseUrl, command);
    return { ok: true };
  } catch (error: unknown) {
    return mutationFailure(error);
  }
}

export async function deactivateStaffAction(input: unknown): Promise<StaffMutationResult> {
  const parsed = parseDeactivateInput(input);
  if (parsed === undefined) return { ok: false, code: "invalid" };
  const context = await resolveContext();
  if (!context.ok) return { ok: false, code: context.code };
  if (!canManageStaff(context.value.roles)) return { ok: false, code: "denied" };
  const command: SetStaffMemberActiveCommandV1 = {
    active: false,
    reason: parsed.reason,
    schemaVersion: 1,
    scope: context.value.scope,
    userId: parsed.userId,
  };
  try {
    await setStaffMemberActive(context.value.token, getServerEnv().apiBaseUrl, command);
    return { ok: true };
  } catch (error: unknown) {
    return mutationFailure(error);
  }
}

export async function resetStaffPasswordAction(input: unknown): Promise<StaffMutationResult> {
  const parsed = parseResetInput(input);
  if (parsed === undefined) return { ok: false, code: "invalid" };
  const context = await resolveContext();
  if (!context.ok) return { ok: false, code: context.code };
  if (!canManageStaff(context.value.roles)) return { ok: false, code: "denied" };
  const command: ResetStaffPasswordCommandV1 = {
    initialPassword: parsed.initialPassword,
    schemaVersion: 1,
    scope: context.value.scope,
    userId: parsed.userId,
  };
  try {
    await resetStaffPassword(context.value.token, getServerEnv().apiBaseUrl, command);
    return { ok: true };
  } catch (error: unknown) {
    return mutationFailure(error);
  }
}

function parseDeactivateInput(value: unknown): Readonly<{ reason: string | null; userId: string }> | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ["reason", "userId"])) return undefined;
  const reason = parseStaffReason(own(value, "reason"));
  const userId = parseUserId(own(value, "userId"));
  return reason === undefined || userId === undefined ? undefined : { reason, userId };
}

function parseResetInput(value: unknown): Readonly<{ initialPassword: string; userId: string }> | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ["initialPassword", "userId"])) return undefined;
  const initialPassword = parseStaffPassword(own(value, "initialPassword"));
  const userId = parseUserId(own(value, "userId"));
  return initialPassword === undefined || userId === undefined ? undefined : { initialPassword, userId };
}

function parseUserId(value: unknown): string | undefined {
  return typeof value === "string" && UUID_PATTERN.test(value) ? value.toLowerCase() : undefined;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  try {
    return typeof value === "object" && value !== null && !Array.isArray(value)
      && [Object.prototype, null].includes(Object.getPrototypeOf(value));
  } catch {
    return false;
  }
}

function hasOnlyKeys(record: Readonly<Record<string, unknown>>, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function own(record: Readonly<Record<string, unknown>>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
