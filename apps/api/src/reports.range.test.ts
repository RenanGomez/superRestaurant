import assert from "node:assert/strict";
import test from "node:test";
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
  StreamableFile,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import {
  parseBranchRangeSummaryV1,
  parseBranchScope,
  type BranchRangeSummaryV1,
} from "@super-restaurant/shared-types";

import { AppModule } from "./app.module.js";
import { SupabaseAuthGuard, AUTH_PRINCIPAL_VERIFIER, type AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT } from "./database.js";
import { ReportsController, assertExportSize } from "./reports.controller.js";
import { rangeSummaryRows, serializeRfc4180 } from "./reports/export/csv.js";
import { PostgresBranchDaySummary, ReportsError, ReportsService } from "./reports.js";
import { SyncCursor } from "./sync/sync-cursor.js";

const actorId = "aa9a25b7-3c6a-4c0e-8f2e-9e4c5a6b7c8d";
const scope = parseBranchScope({
  restaurantId: "1e37ae13-8507-484c-969f-2176f77b7000",
  branchId: "23723e10-c0bf-49fd-9363-4f0e2c60e955",
});
if (scope === undefined) throw new Error("TEST_SCOPE_INVALID");

const zero = { amountMinor: 0, paymentCount: 0, tipMinor: 0 };
function rawDay(date: string) {
  return {
    schemaVersion: 1,
    scope,
    date,
    timeZone: "America/Hermosillo",
    currency: "MXN",
    salesByChannel: ["table", "counter", "takeout", "delivery"].map((channel) => ({ channel, ...zero })),
    salesByMethod: ["cash", "card_manual", "transfer"].map((method) => ({ method, ...zero })),
    totals: { paymentCount: 0, salesMinor: 0, tipsMinor: 0, cashTipsMinor: 0 },
    ordersPaid: { count: 0, amountMinor: 0, averageMinor: null },
    deliveryFees: { orderCount: 0, amountMinor: 0 },
    deliveriesSettled: { count: 0, cashCollectedMinor: 0 },
    cancellations: { orders: 0, captures: 0, refundPendingMinor: 0 },
    shifts: [],
  };
}

const rawRange = {
  schemaVersion: 1,
  scope,
  from: "2026-10-05",
  to: "2026-10-06",
  timeZone: "America/Hermosillo",
  currency: "MXN",
  days: [rawDay("2026-10-05"), rawDay("2026-10-06")],
  totals: {
    salesMinor: 0,
    tipsMinor: 0,
    cashTipsMinor: 0,
    paymentCount: 0,
    ordersPaid: 0,
    ordersPaidAmountMinor: 0,
    averageMinor: null,
  },
};
const parsedSummary = parseBranchRangeSummaryV1(rawRange);
if (parsedSummary === undefined) throw new Error("TEST_RANGE_SUMMARY_INVALID");
const summary: BranchRangeSummaryV1 = parsedSummary;

const body = { schemaVersion: 1 as const, scope, from: summary.from, to: summary.to };
const query = { ...scope, from: summary.from, to: summary.to, format: "csv" };

async function authenticatedRequest(handler: unknown): Promise<object> {
  const request = { headers: { authorization: `Bearer ${"t".repeat(40)}` }, ip: "127.0.0.1" };
  const guard = new SupabaseAuthGuard({ verifyAccessToken: async () => ({ actorId }) }, new Reflector());
  await guard.canActivate({
    getHandler: () => handler,
    getClass: () => ReportsController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext);
  return request;
}

function setup(rangeSummary: ReportsService["rangeSummary"] = async () => summary) {
  const controller = new ReportsController({ rangeSummary } as ReportsService);
  const headers: Record<string, string> = {};
  const response = { setHeader: (name: string, value: string) => { headers[name.toLowerCase()] = value; } };
  return { controller, headers, response };
}

function code(error: unknown): unknown {
  return error instanceof HttpException ? error.getResponse() : undefined;
}

test("POST /reports/branch-range returns summary and sets only Cache-Control header", async () => {
  const { controller } = setup();
  const request = await authenticatedRequest(ReportsController.prototype.rangeSummary);
  const result = await controller.rangeSummary(request, body);
  assert.deepEqual(result, summary);
  const metadata = Reflect.getMetadata("__headers__", ReportsController.prototype.rangeSummary) as { name: string; value: string }[];
  assert.deepEqual(metadata, [{ name: "Cache-Control", value: "private, no-store" }]);
});

test("POST /reports/branch-range rejects 32 days or from > to without calling service", async () => {
  let calls = 0;
  const { controller } = setup(async () => { calls += 1; return summary; });
  const request = await authenticatedRequest(ReportsController.prototype.rangeSummary);
  for (const invalid of [
    { body: { ...body, from: "2026-10-01", to: "2026-11-01" }, from: "2026-10-01", to: "2026-11-01" },
    { body: { ...body, from: "2026-10-10", to: "2026-10-05" }, from: "2026-10-10", to: "2026-10-05" },
    { body: { schemaVersion: 1 as const, scope, to: "2026-10-09" }, from: null, to: "2026-10-09" },
  ]) {
    await assert.rejects(controller.rangeSummary(request, invalid.body), (error: unknown) =>
      error instanceof BadRequestException
      && error.getStatus() === 400
      && JSON.stringify(code(error)) === JSON.stringify({
        code: "REPORT_RANGE_REJECTED",
        from: invalid.from,
        to: invalid.to,
        maxDays: 31,
      }));
    assert.equal(calls, 0);
  }
});

test("POST /reports/branch-range maps authorization to 403 and unavailable to 503", async () => {
  const request = await authenticatedRequest(ReportsController.prototype.rangeSummary);
  const denied = setup(async () => { throw new ReportsError("authorization"); });
  await assert.rejects(denied.controller.rangeSummary(request, body), (error: unknown) =>
    error instanceof ForbiddenException
    && error.getStatus() === 403
    && JSON.stringify(code(error)) === JSON.stringify({ code: "ACTION_NOT_AUTHORIZED" }));

  const down = setup(async () => { throw new ReportsError("unavailable"); });
  await assert.rejects(down.controller.rangeSummary(request, body), (error: unknown) =>
    error instanceof ServiceUnavailableException
    && error.getStatus() === 503
    && JSON.stringify(code(error)) === JSON.stringify({ code: "REPORTS_UNAVAILABLE" }));
});

test("GET /reports/branch-range/export rejects unsupported format", async () => {
  let calls = 0;
  const { controller, response } = setup(async () => { calls += 1; return summary; });
  const request = await authenticatedRequest(ReportsController.prototype.exportRangeSummary);
  await assert.rejects(controller.exportRangeSummary(request, { ...query, format: "xml" }, response), (error: unknown) =>
    error instanceof BadRequestException
    && error.getStatus() === 400
    && JSON.stringify(code(error)) === JSON.stringify({ code: "REPORT_EXPORT_FORMAT_REJECTED" }));
  assert.equal(calls, 0);
});

test("GET /reports/branch-range/export sets download headers and serializes range CSV", async () => {
  const { controller, headers, response } = setup();
  const request = await authenticatedRequest(ReportsController.prototype.exportRangeSummary);
  const before = new Date().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  const csv = await controller.exportRangeSummary(request, query, response);
  const after = new Date().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  const disposition = headers["content-disposition"];
  assert.ok(
    disposition === `attachment; filename="range-summary_${scope.branchId}_${summary.from}_${summary.to}_${before}.csv"`
    || disposition === `attachment; filename="range-summary_${scope.branchId}_${summary.from}_${summary.to}_${after}.csv"`,
  );
  assert.equal(headers["content-type"], "text/csv; charset=utf-8");
  const metadata = Reflect.getMetadata("__headers__", ReportsController.prototype.exportRangeSummary) as { name: string; value: string }[];
  assert.ok(metadata.some((header) => header.name.toLowerCase() === "cache-control" && header.value === "private, no-store"));
  assert.equal(typeof csv, "string");
  assert.equal(csv, serializeRfc4180(rangeSummaryRows(summary)));
  assert.ok(typeof csv === "string" && !csv.startsWith("\uFEFF"));
  const bomCsv = await controller.exportRangeSummary(request, { ...query, bom: "1" }, response);
  assert.ok(typeof bomCsv === "string" && bomCsv.startsWith("\uFEFF"));
});

test("GET /reports/branch-range/export returns an XLSX StreamableFile with type and disposition", async () => {
  const { controller, response } = setup();
  const request = await authenticatedRequest(ReportsController.prototype.exportRangeSummary);
  const before = new Date().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  const xlsx = await controller.exportRangeSummary(request, { ...query, format: "xlsx" }, response);
  const after = new Date().toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
  assert.ok(xlsx instanceof StreamableFile);
  const headers = xlsx.getHeaders();
  assert.equal(headers.type, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.ok(
    headers.disposition === `attachment; filename="range-summary_${scope.branchId}_${summary.from}_${summary.to}_${before}.xlsx"`
    || headers.disposition === `attachment; filename="range-summary_${scope.branchId}_${summary.from}_${summary.to}_${after}.xlsx"`,
  );
});

test("GET /reports/branch-range/export rejects invalid date without calling service", async () => {
  let calls = 0;
  const { controller, response } = setup(async () => { calls += 1; return summary; });
  const request = await authenticatedRequest(ReportsController.prototype.exportRangeSummary);
  await assert.rejects(controller.exportRangeSummary(request, { ...query, from: "2026-02-30" }, response), (error: unknown) =>
    error instanceof BadRequestException
    && error.getStatus() === 400
    && JSON.stringify(code(error)) === JSON.stringify({
      code: "REPORT_RANGE_REJECTED",
      from: "2026-02-30",
      to: summary.to,
      maxDays: 31,
    }));
  assert.equal(calls, 0);
});

test("GET /reports/branch-range/export rejects missing from with explicit null", async () => {
  let calls = 0;
  const { controller, response } = setup(async () => { calls += 1; return summary; });
  const request = await authenticatedRequest(ReportsController.prototype.exportRangeSummary);
  const withoutFrom = { restaurantId: scope.restaurantId, branchId: scope.branchId, to: summary.to, format: "csv" };
  await assert.rejects(controller.exportRangeSummary(request, withoutFrom, response), (error: unknown) =>
    error instanceof BadRequestException
    && error.getStatus() === 400
    && JSON.stringify(code(error)) === JSON.stringify({
      code: "REPORT_RANGE_REJECTED",
      from: null,
      to: summary.to,
      maxDays: 31,
    }));
  assert.equal(calls, 0);
});

test("shared assertExportSize rejects >50000 rows with 413 REPORT_EXPORT_TOO_LARGE", () => {
  assert.throws(() => assertExportSize(50_001, 0), (error: unknown) =>
    error instanceof HttpException
    && error.getStatus() === 413
    && JSON.stringify(code(error)) === JSON.stringify({ code: "REPORT_EXPORT_TOO_LARGE", rows: 50_001, maxRows: 50_000 }));
});

test("GET /reports/branch-range/export serves real XLSX and PDF bytes over HTTP and rejects unknown format", async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SyncCursor).useValue(new SyncCursor("test-cursor-secret-only-for-tests-12345"))
    .overrideProvider(MembershipAuthorizationService).useValue(new MembershipAuthorizationService({
      findActiveMembership: async () => ({ roles: ["manager"] as never, scope }),
    }))
    .overrideProvider(AUTH_PRINCIPAL_VERIFIER).useValue({ verifyAccessToken: async () => ({ actorId }) })
    .overrideProvider(DATABASE_CLIENT).useValue({ query: async () => ({ rows: [{ result: rawRange }] }) })
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix("api/v1");
  await app.listen(0, "127.0.0.1");
  const base = `${await app.getUrl()}/api/v1/reports/branch-range/export?restaurantId=${scope.restaurantId}`
    + `&branchId=${scope.branchId}&from=${summary.from}&to=${summary.to}`;
  const get = (format: string) =>
    fetch(`${base}&format=${format}`, { headers: { authorization: "Bearer reports-fixture-token" } });
  try {
    const xlsx = await get("xlsx");
    assert.equal(xlsx.status, 200);
    assert.equal(xlsx.headers.get("content-type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const xlsxBytes = Buffer.from(await xlsx.arrayBuffer());
    assert.equal(xlsxBytes.subarray(0, 2).toString("latin1"), "PK");
    assert.notEqual(xlsxBytes.subarray(0, 1).toString("latin1"), "{");

    const pdf = await get("pdf");
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    const pdfBytes = Buffer.from(await pdf.arrayBuffer());
    assert.equal(pdfBytes.subarray(0, 5).toString("latin1"), "%PDF-");

    const rejected = await get("xml");
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { code: "REPORT_EXPORT_FORMAT_REJECTED" });
  } finally {
    await app.close();
  }
});

test("PostgresBranchDaySummary.rangeSummary and ReportsService.rangeSummary enforce SQL contract and defense in depth", async () => {
  const calls: unknown[][] = [];
  const adapter = new PostgresBranchDaySummary({
    query: async (_sql, parameters) => {
      calls.push([...parameters]);
      return { rows: [{ result: rawRange }] };
    },
  });
  const principal: AuthenticatedPrincipal = Object.freeze({ actorId });
  const authorization = { authorizeBranch: async () => ({ principal: { actorId }, roles: ["manager"] }) } as never;
  const service = new ReportsService(authorization, adapter);
  assert.deepEqual(await service.rangeSummary(principal, body), summary);
  assert.equal(calls[0]?.[0], actorId);
  assert.deepEqual(JSON.parse(calls[0]?.[1] as string), body);

  const codeOf = async (raw: unknown): Promise<string> => {
    const svc = new ReportsService(authorization, new PostgresBranchDaySummary({ query: async () => ({ rows: [{ result: raw }] }) }));
    try { await svc.rangeSummary(principal, body); return "ok"; } catch (error) {
      return error instanceof ReportsError ? error.code : "other";
    }
  };
  assert.equal(await codeOf({ status: "denied" }), "authorization");
  assert.equal(await codeOf({ status: "rejected" }), "range");
  assert.equal(await codeOf({ status: "conflict" }), "unavailable");
  assert.equal(await codeOf({ ...rawRange, from: "2026-10-04", days: [rawDay("2026-10-04"), rawDay("2026-10-05"), rawDay("2026-10-06")] }), "unavailable");
});
