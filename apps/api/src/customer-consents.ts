import { Inject, Injectable } from "@nestjs/common";
import {
  parseCustomerConsentMutationResultV1,
  parseCustomerConsentStateV1,
  parseCustomerConsentsQueryV1,
  parseMarketingConsentSettingV1,
  parseReadMarketingConsentSettingQueryV1,
  parseRecordCustomerConsentCommandV1,
  parseSetMarketingConsentSettingCommandV1,
  parseSetMarketingConsentSettingResultV1,
  type CustomerConsentMutationResultV1,
  type CustomerConsentStateV1,
  type MarketingConsentSettingScopeV1,
  type MarketingConsentSettingV1,
  type RbacPermissionCode,
  type SetMarketingConsentSettingResultV1,
} from "@super-restaurant/shared-types";

import type { AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";

const readSql = "select app_private.read_customer_consent_state($1::uuid, $2::jsonb) as result";
const recordSql = "select app_private.record_customer_consent($1::uuid, $2::jsonb) as result";
const readSettingSql = "select app_private.read_marketing_consent_setting($1::uuid, $2::jsonb) as result";
const setSettingSql = "select app_private.set_marketing_consent_setting($1::uuid, $2::jsonb) as result";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type CustomerConsentErrorCode = "authorization" | "conflict" | "disabled" | "request" | "unavailable";

export class CustomerConsentError extends Error {
  public constructor(public readonly code: CustomerConsentErrorCode) {
    super(`CUSTOMER_CONSENT_${code.toUpperCase()}`);
    this.name = "CustomerConsentError";
  }
}

function failure(code: CustomerConsentErrorCode): CustomerConsentError {
  return new CustomerConsentError(code);
}

function actorId(principal: AuthenticatedPrincipal): string | undefined {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(principal, "actorId");
    return descriptor !== undefined && "value" in descriptor && typeof descriptor.value === "string"
      && uuidPattern.test(descriptor.value) ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key)) ? value as Record<string, unknown> : undefined;
}

function statusOf(value: unknown): string | undefined {
  try {
    if (typeof value !== "object" || value === null || Object.getPrototypeOf(value) !== Object.prototype) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, "status");
    return descriptor !== undefined && "value" in descriptor && typeof descriptor.value === "string"
      ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

async function callConsentFunction(
  database: DatabaseClientPort,
  sql: string,
  actor: string,
  request: object,
): Promise<unknown> {
  let rows: readonly unknown[];
  try {
    rows = (await database.query(sql, [actor, JSON.stringify(request)])).rows;
  } catch {
    throw failure("unavailable");
  }
  if (rows.length !== 1) throw failure("unavailable");
  const row = exactRecord(rows[0], ["result"]);
  if (row === undefined) throw failure("unavailable");
  const result = row.result;
  const status = statusOf(result);
  if (status === "denied") throw failure("authorization");
  if (status === "rejected") throw failure("request");
  if (status === "conflict") throw failure("conflict");
  if (status === "disabled") throw failure("disabled");
  // An identical idempotent replay is a success: the client retried a write whose first response
  // was lost and must not see a 5xx. Normalize the function status to the public contract.
  if (status === "replayed") return { ...(result as Record<string, unknown>), status: "ok" };
  return result;
}

@Injectable()
export class CustomerConsentsService {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async read(principal: AuthenticatedPrincipal, input: unknown): Promise<CustomerConsentStateV1> {
    const query = parseCustomerConsentsQueryV1(input);
    const actor = actorId(principal);
    if (query === undefined || actor === undefined) throw failure("request");
    const result = await callConsentFunction(this.database, readSql, actor, query);
    const parsed = parseCustomerConsentStateV1(result);
    if (parsed === undefined || parsed.restaurantId !== query.restaurantId
      || parsed.customerId !== query.customerId) throw failure("unavailable");
    return parsed;
  }

  public async record(
    principal: AuthenticatedPrincipal,
    input: unknown,
    routeCustomerId: unknown,
  ): Promise<CustomerConsentMutationResultV1> {
    const command = parseRecordCustomerConsentCommandV1(input);
    const actor = actorId(principal);
    if (command === undefined || actor === undefined || routeCustomerId !== command.customerId) {
      throw failure("request");
    }
    const result = await callConsentFunction(this.database, recordSql, actor, command);
    const parsed = parseCustomerConsentMutationResultV1(result);
    if (parsed === undefined || parsed.restaurantId !== command.restaurantId
      || parsed.customerId !== command.customerId) throw failure("unavailable");
    return parsed;
  }
}

/** Per-restaurant switch. The branch scope only proves the actor's active membership and role. */
@Injectable()
export class MarketingConsentSettingService {
  public constructor(
    @Inject(MembershipAuthorizationService) private readonly authorization: MembershipAuthorizationService,
    @Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort,
  ) {}

  public async read(principal: AuthenticatedPrincipal, input: unknown): Promise<MarketingConsentSettingV1> {
    const query = parseReadMarketingConsentSettingQueryV1(input);
    if (query === undefined) throw failure("request");
    const actor = await this.authorize(principal, query.scope, "customers.read");
    const parsed = parseMarketingConsentSettingV1(await callConsentFunction(this.database, readSettingSql, actor, query));
    if (parsed === undefined || !sameScope(parsed.scope, query.scope)) throw failure("unavailable");
    return parsed;
  }

  public async set(principal: AuthenticatedPrincipal, input: unknown): Promise<SetMarketingConsentSettingResultV1> {
    const command = parseSetMarketingConsentSettingCommandV1(input);
    if (command === undefined) throw failure("request");
    const actor = await this.authorize(principal, command.scope, "branch.settings.manage");
    const parsed = parseSetMarketingConsentSettingResultV1(
      await callConsentFunction(this.database, setSettingSql, actor, command),
    );
    if (parsed === undefined || !sameScope(parsed.scope, command.scope) || parsed.enabled !== command.enabled) {
      throw failure("unavailable");
    }
    return parsed;
  }

  private async authorize(
    principal: AuthenticatedPrincipal,
    scope: MarketingConsentSettingScopeV1,
    permission: RbacPermissionCode,
  ): Promise<string> {
    try {
      return (await this.authorization.authorizeBranch(principal, scope, permission)).principal.actorId;
    } catch {
      throw failure("authorization");
    }
  }
}

function sameScope(left: MarketingConsentSettingScopeV1, right: MarketingConsentSettingScopeV1): boolean {
  return left.restaurantId === right.restaurantId && left.branchId === right.branchId;
}
