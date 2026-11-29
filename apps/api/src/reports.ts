import { Inject, Injectable } from "@nestjs/common";
import {
  parseBranchDaySummaryRequestV1,
  parseBranchDaySummaryV1,
  parseBranchOperationalDashboardRequestV1,
  parseBranchOperationalDashboardV1,
  parseBranchRangeSummaryRequestV1,
  parseBranchRangeSummaryV1,
  parseBranchScope,
  type BranchDaySummaryRequestV1,
  type BranchDaySummaryV1,
  type BranchOperationalDashboardRequestV1,
  type BranchOperationalDashboardV1,
  type BranchRangeSummaryRequestV1,
  type BranchRangeSummaryV1,
} from "@super-restaurant/shared-types";

import type { AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";

const daySummarySql = "select app_private.read_branch_day_summary($1::uuid, $2::jsonb) as result";
const rangeSummarySql = "select app_private.read_branch_range_summary($1::uuid, $2::jsonb) as result";
const branchTodaySql = "select (pg_catalog.now() at time zone r.time_zone)::date::text as today from app.restaurants r where r.id = $1 and exists (select 1 from app.branches b where b.id = $2 and b.restaurant_id = r.id)";
const dashboardSql = "select app_private.read_branch_operational_dashboard($1::uuid, $2::jsonb) as result";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

export type ReportsErrorCode = "authorization" | "range" | "request" | "unavailable";

export class ReportsError extends Error {
  public constructor(public readonly code: ReportsErrorCode) {
    super(`REPORTS_${code.toUpperCase()}`);
    this.name = "ReportsError";
  }
}

export interface BranchDaySummaryPort {
  daySummary(actorId: string, request: BranchDaySummaryRequestV1): Promise<unknown>;
  rangeSummary?(actorId: string, request: BranchRangeSummaryRequestV1): Promise<unknown>;
  branchToday?(actorId: string, scope: { restaurantId: string; branchId: string }): Promise<string>;
  dashboard?(actorId: string, request: BranchOperationalDashboardRequestV1): Promise<unknown>;
}

export const BRANCH_DAY_SUMMARY_PORT = Symbol("BRANCH_DAY_SUMMARY_PORT");

@Injectable()
export class PostgresBranchDaySummary implements BranchDaySummaryPort {
  public constructor(@Inject(DATABASE_CLIENT) private readonly database: DatabaseClientPort) {}

  public async daySummary(actorId: string, input: BranchDaySummaryRequestV1): Promise<unknown> {
    const request = parseBranchDaySummaryRequestV1(input);
    if (!UUID_PATTERN.test(actorId) || request === undefined) throw new ReportsError("unavailable");
    return this.readSummary(daySummarySql, actorId, request);
  }

  public async rangeSummary(actorId: string, input: BranchRangeSummaryRequestV1): Promise<unknown> {
    const request = parseBranchRangeSummaryRequestV1(input);
    if (!UUID_PATTERN.test(actorId) || request === undefined) throw new ReportsError("unavailable");
    return this.readSummary(rangeSummarySql, actorId, request);
  }

  public async branchToday(actorId: string, scope: { restaurantId: string; branchId: string }): Promise<string> {
    if (!UUID_PATTERN.test(actorId) || !UUID_PATTERN.test(scope.restaurantId) || !UUID_PATTERN.test(scope.branchId)) {
      throw new ReportsError("unavailable");
    }
    let rows: readonly unknown[];
    try {
      rows = (await this.database.query(branchTodaySql, [scope.restaurantId, scope.branchId])).rows;
    } catch { throw new ReportsError("unavailable"); }
    if (rows.length !== 1) throw new ReportsError("unavailable");
    const row = rows[0];
    if (row === null || typeof row !== "object" || Array.isArray(row) || Object.getPrototypeOf(row) !== Object.prototype
      || Reflect.ownKeys(row).length !== 1) throw new ReportsError("unavailable");
    const descriptor = Object.getOwnPropertyDescriptor(row, "today");
    if (descriptor === undefined || !("value" in descriptor) || typeof descriptor.value !== "string"
      || !DATE_PATTERN.test(descriptor.value)) throw new ReportsError("unavailable");
    return descriptor.value;
  }

  public async dashboard(actorId: string, input: BranchOperationalDashboardRequestV1): Promise<unknown> {
    const request = parseBranchOperationalDashboardRequestV1(input);
    if (!UUID_PATTERN.test(actorId) || request === undefined) throw new ReportsError("unavailable");
    return this.readSummary(dashboardSql, actorId, request);
  }

  private async readSummary(sql: string, actorId: string, request: unknown): Promise<unknown> {
    let rows: readonly unknown[];
    try {
      rows = (await this.database.query(sql, [actorId, JSON.stringify(request)])).rows;
    } catch { throw new ReportsError("unavailable"); }
    if (rows.length !== 1) throw new ReportsError("unavailable");
    const row = rows[0];
    if (row === null || typeof row !== "object" || Array.isArray(row) || Object.getPrototypeOf(row) !== Object.prototype
      || Reflect.ownKeys(row).length !== 1) throw new ReportsError("unavailable");
    const descriptor = Object.getOwnPropertyDescriptor(row, "result");
    if (descriptor === undefined || !("value" in descriptor)) throw new ReportsError("unavailable");
    return descriptor.value;
  }
}

@Injectable()
export class ReportsService {
  public constructor(
    @Inject(MembershipAuthorizationService) private readonly authorization: MembershipAuthorizationService,
    @Inject(BRANCH_DAY_SUMMARY_PORT) private readonly summaries: BranchDaySummaryPort,
  ) {}

  /** `reports.read` in the exact Branch; the SQL reader revalidates membership and role before reading anything. */
  public async daySummary(principal: AuthenticatedPrincipal, input: unknown): Promise<BranchDaySummaryV1> {
    const request = parseBranchDaySummaryRequestV1(input);
    if (request === undefined) throw new ReportsError("request");
    let actorId: string;
    try {
      const authorized = await this.authorization.authorizeBranch(principal, request.scope, "reports.read");
      actorId = authorized.principal.actorId;
    } catch { throw new ReportsError("authorization"); }
    let raw: unknown;
    try { raw = await this.summaries.daySummary(actorId, request); } catch { throw new ReportsError("unavailable"); }
    const status = statusOf(raw);
    if (status === "denied") throw new ReportsError("authorization");
    if (status === "rejected") throw new ReportsError("request");
    if (status !== undefined) throw new ReportsError("unavailable");
    const summary = parseBranchDaySummaryV1(raw);
    // Defence in depth: the answer must be about exactly the Branch and day that were asked for.
    if (summary === undefined || summary.date !== request.date
      || summary.scope.restaurantId !== request.scope.restaurantId
      || summary.scope.branchId !== request.scope.branchId) throw new ReportsError("unavailable");
    return summary;
  }

  /** `reports.read` in the exact Branch; the SQL reader revalidates membership, role and range bounds. */
  public async rangeSummary(principal: AuthenticatedPrincipal, input: unknown): Promise<BranchRangeSummaryV1> {
    const request = parseBranchRangeSummaryRequestV1(input);
    if (request === undefined) throw new ReportsError("range");
    let actorId: string;
    try {
      const authorized = await this.authorization.authorizeBranch(principal, request.scope, "reports.read");
      actorId = authorized.principal.actorId;
    } catch { throw new ReportsError("authorization"); }
    let raw: unknown;
    try {
      if (this.summaries.rangeSummary === undefined) throw new ReportsError("unavailable");
      raw = await this.summaries.rangeSummary(actorId, request);
    } catch { throw new ReportsError("unavailable"); }
    const status = statusOf(raw);
    if (status === "denied") throw new ReportsError("authorization");
    if (status === "rejected") throw new ReportsError("range");
    if (status !== undefined) throw new ReportsError("unavailable");
    const summary = parseBranchRangeSummaryV1(raw);
    // Defence in depth: the answer must be about exactly the Branch and range that were asked for.
    if (summary === undefined || summary.from !== request.from || summary.to !== request.to
      || summary.scope.restaurantId !== request.scope.restaurantId
      || summary.scope.branchId !== request.scope.branchId) throw new ReportsError("unavailable");
    return summary;
  }

  /** `reports.read` in the exact Branch; resolves today in the Restaurant's zone and reads the operational dashboard. */
  public async dashboard(
    principal: AuthenticatedPrincipal,
    restaurantId: unknown,
    branchId: unknown,
  ): Promise<BranchOperationalDashboardV1> {
    if (typeof restaurantId !== "string" || typeof branchId !== "string"
      || !UUID_PATTERN.test(restaurantId) || !UUID_PATTERN.test(branchId)) {
      throw new ReportsError("request");
    }
    const scope = parseBranchScope({
      restaurantId: restaurantId.toLowerCase(),
      branchId: branchId.toLowerCase(),
    });
    if (scope === undefined) throw new ReportsError("request");
    let actorId: string;
    try {
      const authorized = await this.authorization.authorizeBranch(principal, scope, "reports.read");
      actorId = authorized.principal.actorId;
    } catch { throw new ReportsError("authorization"); }
    if (this.summaries.branchToday === undefined || this.summaries.dashboard === undefined) {
      throw new ReportsError("unavailable");
    }
    let today: string;
    try { today = await this.summaries.branchToday(actorId, scope); } catch { throw new ReportsError("unavailable"); }
    const request = parseBranchOperationalDashboardRequestV1({ schemaVersion: 1, scope, date: today });
    if (request === undefined) throw new ReportsError("unavailable");
    let raw: unknown;
    try { raw = await this.summaries.dashboard(actorId, request); } catch { throw new ReportsError("unavailable"); }
    const status = statusOf(raw);
    if (status === "denied") throw new ReportsError("authorization");
    if (status === "rejected") throw new ReportsError("request");
    if (status !== undefined) throw new ReportsError("unavailable");
    const dashboard = parseBranchOperationalDashboardV1(raw);
    // Defence in depth: the answer must be about exactly the Branch and day that were asked for.
    if (dashboard === undefined || dashboard.date !== request.date
      || dashboard.restaurantId !== request.scope.restaurantId
      || dashboard.branchId !== request.scope.branchId) throw new ReportsError("unavailable");
    return dashboard;
  }
}

function statusOf(raw: unknown): string | undefined {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const keys = Reflect.ownKeys(raw);
  if (keys.length !== 1 || keys[0] !== "status") return undefined;
  const value = Object.getOwnPropertyDescriptor(raw, "status")?.value;
  return typeof value === "string" ? value : "unknown";
}
