import { Inject, Injectable } from "@nestjs/common";
import {
  CUSTOMER_SEGMENTS_MAX_DAYS,
  CUSTOMER_SEGMENTS_SCHEMA_VERSION,
  parseBranchScope,
  parseCustomerDirectorySegmentPageV1,
  parseCustomerDirectorySegmentQueryV1,
  parseCustomerSegmentsV1,
  rolesGrantPermission,
  rolesSeeCustomerSegmentMoney,
  type CustomerDirectorySegmentPageV1,
  type CustomerSegmentsV1,
} from "@super-restaurant/shared-types";

import type { AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";

const customerSegmentsSql = "select app_private.list_customer_segments($1::uuid, $2::jsonb) as result";
const customerDirectorySegmentsSql = "select app_private.list_customer_directory_segments($1::uuid, $2::jsonb) as result";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type CustomerSegmentsErrorCode = "authorization" | "range" | "request" | "unavailable";

export interface CustomerSegmentsRangeRejection {
  readonly from: unknown;
  readonly to: unknown;
  readonly maxDays: number;
}

export class CustomerSegmentsError extends Error {
  public readonly range?: CustomerSegmentsRangeRejection;

  public constructor(
    public readonly code: CustomerSegmentsErrorCode,
    range?: CustomerSegmentsRangeRejection,
  ) {
    super(`CUSTOMER_SEGMENTS_${code.toUpperCase()}`);
    this.name = "CustomerSegmentsError";
    if (range !== undefined) this.range = range;
  }
}

export interface CustomerSegmentsPort {
  segments(actorId: string, request: Record<string, unknown>): Promise<unknown>;
  segmentPage?(actorId: string, request: Record<string, unknown>): Promise<unknown>;
}

export const CUSTOMER_SEGMENTS_PORT = Symbol("CUSTOMER_SEGMENTS_PORT");

@Injectable()
export class PostgresCustomerSegments implements CustomerSegmentsPort {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async segments(actorId: string, request: Record<string, unknown>): Promise<unknown> {
    return this.singleResult(actorId, customerSegmentsSql, request);
  }

  public async segmentPage(actorId: string, request: Record<string, unknown>): Promise<unknown> {
    return this.singleResult(actorId, customerDirectorySegmentsSql, request);
  }

  private async singleResult(actorId: string, sql: string, request: Record<string, unknown>): Promise<unknown> {
    if (!UUID_PATTERN.test(actorId)) throw new CustomerSegmentsError("unavailable");
    let rows: readonly unknown[];
    try {
      rows = (await this.database.query(sql, [actorId, JSON.stringify(request)])).rows;
    } catch {
      throw new CustomerSegmentsError("unavailable");
    }
    if (rows.length !== 1) throw new CustomerSegmentsError("unavailable");
    const row = rows[0];
    if (
      row === null
      || typeof row !== "object"
      || Array.isArray(row)
      || Object.getPrototypeOf(row) !== Object.prototype
      || Reflect.ownKeys(row).length !== 1
    ) {
      throw new CustomerSegmentsError("unavailable");
    }
    const descriptor = Object.getOwnPropertyDescriptor(row, "result");
    if (descriptor === undefined || !("value" in descriptor)) {
      throw new CustomerSegmentsError("unavailable");
    }
    return descriptor.value;
  }
}

export interface CustomerSegmentsQuery {
  readonly restaurantId?: unknown;
  readonly branchId?: unknown;
  readonly from?: unknown;
  readonly to?: unknown;
  readonly minOrders?: unknown;
  readonly segment?: unknown;
  readonly limit?: unknown;
  readonly cursor?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
}

@Injectable()
export class CustomerSegmentsService {
  public constructor(
    @Inject(MembershipAuthorizationService) private readonly authorization: MembershipAuthorizationService,
    @Inject(CUSTOMER_SEGMENTS_PORT) private readonly port: CustomerSegmentsPort,
  ) {}

  /** Paginated all-history directory segmentation (no date window). */
  public async segmentPage(principal: AuthenticatedPrincipal, query: CustomerSegmentsQuery): Promise<CustomerDirectorySegmentPageV1> {
    const restaurantId = typeof query.restaurantId === "string" && UUID_PATTERN.test(query.restaurantId)
      ? query.restaurantId.toLowerCase() : undefined;
    const branchId = typeof query.branchId === "string" && UUID_PATTERN.test(query.branchId)
      ? query.branchId.toLowerCase() : undefined;
    if (restaurantId === undefined || branchId === undefined) throw new CustomerSegmentsError("request");
    const scope = parseBranchScope({ restaurantId, branchId });
    if (scope === undefined) throw new CustomerSegmentsError("request");

    let actorId: string;
    let moneyVisible: boolean;
    try {
      const authorized = await this.authorization.authorizeBranch(principal, scope, "reports.read");
      actorId = authorized.principal.actorId;
      moneyVisible = rolesSeeCustomerSegmentMoney(authorized.roles);
    } catch {
      throw new CustomerSegmentsError("authorization");
    }

    const page = typeof query.page === "string" && /^\d+$/u.test(query.page) ? Number(query.page) : query.page;
    const pageSize = typeof query.pageSize === "string" && /^\d+$/u.test(query.pageSize) ? Number(query.pageSize) : query.pageSize;
    const request: Record<string, unknown> = {
      schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      segment: query.segment ?? null,
      page: page ?? 1,
      pageSize: pageSize ?? 10,
    };
    const validatedRequest = parseCustomerDirectorySegmentQueryV1(request);
    if (validatedRequest === undefined) throw new CustomerSegmentsError("request");
    if (this.port.segmentPage === undefined) throw new CustomerSegmentsError("unavailable");

    let raw: unknown;
    try {
      raw = await this.port.segmentPage(actorId, {
        schemaVersion: validatedRequest.schemaVersion,
        restaurantId: validatedRequest.restaurantId,
        branchId: validatedRequest.branchId,
        segment: validatedRequest.segment ?? null,
        page: validatedRequest.page,
        pageSize: validatedRequest.pageSize,
      });
    } catch {
      throw new CustomerSegmentsError("unavailable");
    }
    const status = statusOf(raw);
    if (status !== undefined) {
      if (status.status === "denied") throw new CustomerSegmentsError("authorization");
      if (status.status === "rejected") throw new CustomerSegmentsError("request");
      throw new CustomerSegmentsError("unavailable");
    }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new CustomerSegmentsError("unavailable");
    const validated = parseCustomerDirectorySegmentPageV1({ ...(raw as Record<string, unknown>), moneyVisible: true });
    if (validated === undefined) throw new CustomerSegmentsError("unavailable");
    const redacted = moneyVisible ? validated : {
      ...validated,
      moneyVisible: false,
      items: validated.items.map((item) => ({ ...item, spentMinor: null, averageMinor: null })),
    };
    const parsed = parseCustomerDirectorySegmentPageV1(redacted, { moneyVisible });
    if (parsed === undefined || parsed.restaurantId !== scope.restaurantId || parsed.branchId !== scope.branchId) {
      throw new CustomerSegmentsError("unavailable");
    }
    return parsed;
  }

  /** `reports.read` in the exact Branch; SQL revalidates scope, permissions, phone visibility, and request bounds. */
  public async segments(principal: AuthenticatedPrincipal, query: CustomerSegmentsQuery): Promise<CustomerSegmentsV1> {
    const restaurantId = typeof query.restaurantId === "string" && UUID_PATTERN.test(query.restaurantId)
      ? query.restaurantId.toLowerCase()
      : undefined;
    const branchId = typeof query.branchId === "string" && UUID_PATTERN.test(query.branchId)
      ? query.branchId.toLowerCase()
      : undefined;
    if (restaurantId === undefined || branchId === undefined) {
      throw new CustomerSegmentsError("request");
    }
    const scope = parseBranchScope({ restaurantId, branchId });
    if (scope === undefined) throw new CustomerSegmentsError("request");

    let actorId: string;
    let allowPhone: boolean;
    let moneyVisible: boolean;
    try {
      const authorized = await this.authorization.authorizeBranch(principal, scope, "reports.read");
      actorId = authorized.principal.actorId;
      allowPhone = rolesGrantPermission(authorized.roles, "customers.read");
      moneyVisible = rolesSeeCustomerSegmentMoney(authorized.roles);
    } catch {
      throw new CustomerSegmentsError("authorization");
    }

    const from = typeof query.from === "string" ? query.from : null;
    const to = typeof query.to === "string" ? query.to : null;
    const request: Record<string, unknown> = {
      schemaVersion: CUSTOMER_SEGMENTS_SCHEMA_VERSION,
      restaurantId: scope.restaurantId,
      branchId: scope.branchId,
      from,
      to,
      ...(query.minOrders !== undefined ? { minOrders: parseOptionalInt(query.minOrders) } : {}),
      ...(query.segment !== undefined ? { segment: query.segment } : {}),
      ...(query.limit !== undefined ? { limit: parseOptionalInt(query.limit) } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    };

    let raw: unknown;
    try {
      raw = await this.port.segments(actorId, request);
    } catch {
      throw new CustomerSegmentsError("unavailable");
    }

    const status = statusOf(raw);
    if (status !== undefined) {
      if (status.status === "denied") throw new CustomerSegmentsError("authorization");
      if (status.status === "rejected") {
        throw new CustomerSegmentsError("range", {
          from: status.from !== undefined ? status.from : from,
          to: status.to !== undefined ? status.to : to,
          maxDays: CUSTOMER_SEGMENTS_MAX_DAYS,
        });
      }
      throw new CustomerSegmentsError("unavailable");
    }

    // Validate the SQL response before redaction so malformed fields cannot be hidden.
    const validated = parseCustomerSegmentsV1(raw, { allowPhone, moneyVisible: true, isCursorPage: typeof query.cursor === "string" && query.cursor.length > 0 });
    if (validated === undefined) throw new CustomerSegmentsError("unavailable");
    const response = moneyVisible ? validated : {
      ...validated,
      moneyVisible: false,
      items: validated.items.map((item) => ({ ...item, spentMinor: null, averageMinor: null })),
    };
    const parsed = parseCustomerSegmentsV1(response, {
      allowPhone,
      moneyVisible,
      isCursorPage: typeof query.cursor === "string" && query.cursor.length > 0,
    });
    if (
      parsed === undefined
      || parsed.restaurantId !== scope.restaurantId
      || parsed.branchId !== scope.branchId
      || parsed.from !== from
      || parsed.to !== to
    ) {
      throw new CustomerSegmentsError("unavailable");
    }
    return parsed;
  }
}

function parseOptionalInt(value: unknown): unknown {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d+$/u.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return value;
}

function statusOf(raw: unknown): { readonly status: string; readonly from?: unknown; readonly to?: unknown } | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || Object.getPrototypeOf(raw) !== Object.prototype) {
    return undefined;
  }
  const keys = Reflect.ownKeys(raw);
  if (keys.length === 1 && keys[0] === "status") {
    const value = Object.getOwnPropertyDescriptor(raw, "status")?.value;
    return { status: typeof value === "string" ? value : "unknown" };
  }
  if (
    keys.length === 4
    && keys.includes("status")
    && keys.includes("from")
    && keys.includes("to")
    && keys.includes("maxDays")
  ) {
    const value = Object.getOwnPropertyDescriptor(raw, "status")?.value;
    return {
      status: typeof value === "string" ? value : "unknown",
      from: Object.getOwnPropertyDescriptor(raw, "from")?.value,
      to: Object.getOwnPropertyDescriptor(raw, "to")?.value,
    };
  }
  return undefined;
}
