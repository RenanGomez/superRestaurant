"use server";

import { cookies } from "next/headers";
import {
  CUSTOMER_CONSENT_CHANNELS,
  CUSTOMER_CONSENT_STATES,
  parseBranchScope,
  parseCustomerConsentsQueryV1,
  rolesGrantPermission,
  type BranchScope,
} from "@super-restaurant/shared-types";

import { getServerEnv } from "../../../env";
import {
  buildConsentCommand,
  normalizeConsentReason,
  readCustomerConsents,
  recordCustomerConsent,
  type CustomerConsentFailure,
  type CustomerConsentReadResult,
  type CustomerConsentSaveResult,
} from "../../../lib/customer-consents";
import { BRANCH_PREFERENCE_COOKIE, findMembership, listMemberships, parseBranchPreference } from "../../../lib/memberships";
import { createServerSupabaseClient } from "../../../lib/supabase-server";

const READ_KEYS = new Set(["scope", "customerId", "cursor"]);
const WRITE_KEYS = new Set(["scope", "customerId", "deviceId", "channel", "state", "reason"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

interface RequestContext {
  readonly scope: BranchScope;
  readonly token: string;
  readonly baseUrl: string;
}

function exactObject(value: unknown, allowed: ReadonlySet<string>): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
  const keys = Reflect.ownKeys(value);
  if (!keys.every((key) => typeof key === "string" && allowed.has(key))) return undefined;
  return value as Record<string, unknown>;
}

async function requestContext(scopeInput: unknown, permission: "customers.read" | "customers.update"): Promise<RequestContext | undefined> {
  const scope = parseBranchScope(scopeInput);
  if (scope === undefined) return undefined;

  const supabase = await createServerSupabaseClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (session === null) return undefined;

  const cookieScope = parseBranchPreference((await cookies()).get(BRANCH_PREFERENCE_COOKIE)?.value);
  if (cookieScope === undefined || cookieScope.restaurantId !== scope.restaurantId) return undefined;

  const env = getServerEnv();
  const memberships = await listMemberships(session.access_token, env.apiBaseUrl);
  const membership = memberships === undefined ? undefined : findMembership(memberships.memberships, cookieScope);
  if (membership === undefined || !rolesGrantPermission(membership.roles, permission)) return undefined;
  return { baseUrl: env.apiBaseUrl, scope: cookieScope, token: session.access_token };
}

function deniedResult(error: CustomerConsentFailure = "denied"): { readonly ok: false; readonly error: CustomerConsentFailure } {
  return { error, ok: false };
}

export async function loadCustomerConsentsAction(input: unknown): Promise<CustomerConsentReadResult> {
  const record = exactObject(input, READ_KEYS);
  if (record === undefined) return deniedResult("invalid");
  const customerId = record.customerId;
  if (typeof customerId !== "string" || !UUID_PATTERN.test(customerId)) return deniedResult("invalid");
  const cursor = record.cursor ?? null;
  if (cursor !== null && typeof cursor !== "string") return deniedResult("invalid");
  const context = await requestContext(record.scope, "customers.read");
  if (context === undefined) return deniedResult();

  const query = parseCustomerConsentsQueryV1({
    customerId,
    cursor,
    restaurantId: context.scope.restaurantId,
    schemaVersion: 1,
  });
  if (query === undefined) return deniedResult("invalid");

  return readCustomerConsents(context.token, context.baseUrl, query.restaurantId, query.customerId, query.cursor ?? null);
}

export async function saveCustomerConsentAction(input: unknown): Promise<CustomerConsentSaveResult> {
  const record = exactObject(input, WRITE_KEYS);
  if (record === undefined) return deniedResult("invalid");
  const customerId = record.customerId;
  const deviceId = record.deviceId;
  if (typeof customerId !== "string" || !UUID_PATTERN.test(customerId)) return deniedResult("invalid");
  if (typeof deviceId !== "string" || !UUID_PATTERN.test(deviceId)) return deniedResult("invalid");
  const channel = record.channel;
  const state = record.state;
  if (typeof channel !== "string" || !(CUSTOMER_CONSENT_CHANNELS as readonly string[]).includes(channel)) return deniedResult("invalid");
  if (typeof state !== "string" || !(CUSTOMER_CONSENT_STATES as readonly string[]).includes(state)) return deniedResult("invalid");

  let reason: string | null = null;
  if (state === "revoked") {
    const normalized = normalizeConsentReason(record.reason);
    if (!normalized.ok) return deniedResult("invalid");
    reason = normalized.reason;
  }

  const context = await requestContext(record.scope, "customers.update");
  if (context === undefined) return deniedResult();

  const command = buildConsentCommand({
    channel: channel as (typeof CUSTOMER_CONSENT_CHANNELS)[number],
    customerId,
    deviceId,
    idempotencyKey: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    reason,
    scope: context.scope,
    state: state as (typeof CUSTOMER_CONSENT_STATES)[number],
  });
  return recordCustomerConsent(context.token, context.baseUrl, command);
}
