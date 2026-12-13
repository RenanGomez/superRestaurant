import { Inject, Injectable } from "@nestjs/common";
import {
  parseCustomerConsentMutationResultV1,
  parseCustomerConsentStateV1,
  parseCustomerConsentsQueryV1,
  parseRecordCustomerConsentCommandV1,
  type CustomerConsentMutationResultV1,
  type CustomerConsentStateV1,
  type CustomerConsentsQueryV1,
  type RecordCustomerConsentCommandV1,
} from "@super-restaurant/shared-types";

import type { AuthenticatedPrincipal } from "./auth/authentication.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";

const readSql = "select app_private.read_customer_consent_state($1::uuid, $2::jsonb) as result";
const recordSql = "select app_private.record_customer_consent($1::uuid, $2::jsonb) as result";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type CustomerConsentErrorCode = "authorization" | "conflict" | "request" | "unavailable";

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

@Injectable()
export class CustomerConsentsService {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async read(principal: AuthenticatedPrincipal, input: unknown): Promise<CustomerConsentStateV1> {
    const query = parseCustomerConsentsQueryV1(input);
    const actor = actorId(principal);
    if (query === undefined || actor === undefined) throw failure("request");
    const result = await this.call(readSql, actor, query);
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
    const result = await this.call(recordSql, actor, command);
    const parsed = parseCustomerConsentMutationResultV1(result);
    if (parsed === undefined || parsed.restaurantId !== command.restaurantId
      || parsed.customerId !== command.customerId) throw failure("unavailable");
    return parsed;
  }

  private async call(sql: string, actor: string, request: CustomerConsentsQueryV1 | RecordCustomerConsentCommandV1): Promise<unknown> {
    let rows: readonly unknown[];
    try {
      rows = (await this.database.query(sql, [actor, JSON.stringify(request)])).rows;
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
    // An identical idempotent replay is a success: the client retried a write whose first response
    // was lost and must not see a 5xx. Normalize the function status to the public contract.
    if (status === "replayed") return { ...(result as Record<string, unknown>), status: "ok" };
    return result;
  }
}
