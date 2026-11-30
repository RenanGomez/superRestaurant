import assert from "node:assert/strict";
import test from "node:test";

import { Test } from "@nestjs/testing";
import {
  parseBranchOperationalDashboardV1,
  parseBranchScope,
  type BranchOperationalDashboardRequestV1,
} from "@super-restaurant/shared-types";

import { AppModule } from "./app.module.js";
import { AUTH_PRINCIPAL_VERIFIER, type AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT } from "./database.js";
import {
  BRANCH_DAY_SUMMARY_PORT,
  PostgresBranchDaySummary,
  ReportsError,
  ReportsService,
  type BranchDaySummaryPort,
} from "./reports.js";
import { SyncCursor } from "./sync/sync-cursor.js";

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const branchId = "23723e10-c0bf-49fd-9363-4f0e2c60e955";
const actorId = "aa9a25b7-3c6a-4c0e-8f2e-9e4c5a6b7c8d";
const registerId = "33723e10-c0bf-49fd-9363-4f0e2c60e955";
const todayDate = "2026-11-29";
const scope = parseBranchScope({ restaurantId, branchId });
if (scope === undefined) throw new Error("TEST_SCOPE_INVALID");
const principal: AuthenticatedPrincipal = Object.freeze({ actorId });

function rawDashboard(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    restaurantId,
    branchId,
    date: todayDate,
    generatedAt: "2026-11-29T18:00:00.000Z",
    timeZone: "America/Hermosillo",
    currency: "MXN",
    moneyVisible: true,
    today: {
      salesMinor: 12_500,
      tipsMinor: 1_500,
      paymentCount: 2,
      ordersPaid: { count: 2, amountMinor: 12_500, averageMinor: 6_250 },
      cancellations: { orders: 0, captures: 0, refundPendingMinor: 0 },
    },
    openOrders: {
      byStatus: [
        { status: "draft", count: 1 },
        { status: "open", count: 2 },
        { status: "partially_paid", count: 0 },
      ],
      total: 3,
    },
    stockAlerts: { count: 0, items: [], hasMore: false },
    cash: {
      openShifts: 1,
      registers: [{ registerId, expectedCashBalanceMinor: 50_000 }],
    },
    kitchen: {
      windowDays: 7,
      from: "2026-11-23",
      to: todayDate,
      stations: [{ stationId: "grill", count: 4, avgSeconds: 420, p90Seconds: 600 }],
    },
    ...overrides,
  };
}

const expectedDashboard = parseBranchOperationalDashboardV1(rawDashboard());
if (expectedDashboard === undefined) throw new Error("TEST_DASHBOARD_INVALID");

test("PostgresBranchDaySummary.branchToday and dashboard bind parameters and validate single-key rows", async () => {
  const calls: { sql: string; parameters: readonly unknown[] }[] = [];
  const adapter = new PostgresBranchDaySummary({
    query: async (sql, parameters) => {
      calls.push({ sql, parameters: [...parameters] });
      if (sql.includes("as today")) return { rows: [{ today: "2026-12-01" }] };
      return { rows: [{ result: rawDashboard() }] };
    },
  });

  const today = await adapter.branchToday(actorId, scope);
  assert.equal(today, "2026-12-01");
  assert.match(
    calls[0]?.sql ?? "",
    /app_private\.read_branch_operational_context\(\$1::uuid, \$2::uuid, \$3::uuid\) ->> 'timeZone'/u,
  );
  assert.ok(!(calls[0]?.sql ?? "").includes("app.restaurants"));
  assert.deepEqual(calls[0]?.parameters, [actorId, restaurantId, branchId]);

  const req: BranchOperationalDashboardRequestV1 = { schemaVersion: 1, scope, date: today };
  const result = await adapter.dashboard(actorId, req);
  assert.deepEqual(result, rawDashboard());
  assert.equal(calls[1]?.parameters[0], actorId);
  assert.deepEqual(JSON.parse(calls[1]?.parameters[1] as string), req);

  const emptyAdapter = new PostgresBranchDaySummary({ query: async () => ({ rows: [] }) });
  await assert.rejects(
    emptyAdapter.branchToday(actorId, scope),
    (error: unknown) => error instanceof ReportsError && error.code === "unavailable",
  );

  const nullTodayAdapter = new PostgresBranchDaySummary({ query: async () => ({ rows: [{ today: null }] }) });
  await assert.rejects(
    nullTodayAdapter.branchToday(actorId, scope),
    (error: unknown) => error instanceof ReportsError && error.code === "unavailable" && error.message === "REPORTS_UNAVAILABLE",
  );
});

test("ReportsService.dashboard validates scope, authorization, SQL status and parser invariants", async () => {
  const serviceWith = (
    raw: unknown,
    authorize: () => Promise<unknown> = async () => ({ principal: { actorId }, roles: ["manager"] }),
    today: () => Promise<string> = async () => todayDate,
  ) => {
    const port: BranchDaySummaryPort = {
      daySummary: async () => { throw new Error("unused"); },
      branchToday: today,
      dashboard: async () => raw,
    };
    return new ReportsService({ authorizeBranch: authorize } as never, port);
  };

  assert.deepEqual(await serviceWith(rawDashboard()).dashboard(principal, restaurantId, branchId), expectedDashboard);

  const codeOf = async (service: ReportsService, rId: unknown = restaurantId, bId: unknown = branchId): Promise<string> => {
    try { await service.dashboard(principal, rId, bId); return "ok"; } catch (error) {
      return error instanceof ReportsError ? error.code : "other";
    }
  };

  assert.equal(await codeOf(serviceWith(rawDashboard()), restaurantId, "not-a-uuid"), "request");
  assert.equal(await codeOf(serviceWith(rawDashboard()), "not-a-uuid", branchId), "request");
  assert.equal(await codeOf(serviceWith(rawDashboard(), async () => { throw new Error("secret"); })), "authorization");
  assert.equal(await codeOf(serviceWith({ status: "denied" })), "authorization");
  assert.equal(await codeOf(serviceWith({ status: "rejected" })), "request");
  assert.equal(await codeOf(serviceWith({ status: "conflict" })), "unavailable");
  assert.equal(await codeOf(serviceWith(rawDashboard({ date: "2026-11-28" }))), "unavailable");
  assert.equal(await codeOf(serviceWith(rawDashboard({ branchId: actorId }))), "unavailable");
  assert.equal(await codeOf(serviceWith(rawDashboard({
    openOrders: {
      byStatus: [
        { status: "draft", count: 1 },
        { status: "open", count: 2 },
        { status: "partially_paid", count: 0 },
      ],
      total: 99,
    },
  }))), "unavailable");
  assert.equal(await codeOf(serviceWith(rawDashboard({
    moneyVisible: false,
    cash: null,
    today: {
      salesMinor: 12_500,
      tipsMinor: null,
      paymentCount: 2,
      ordersPaid: { count: 2, amountMinor: null, averageMinor: null },
      cancellations: { orders: 0, captures: 0, refundPendingMinor: null },
    },
  }))), "unavailable");
});

test("GET /api/v1/reports/branches/:branchId/dashboard: 200, 400, 403, 503 and parser rejections", async () => {
  let authorizeOk = true;
  let portResult: unknown = rawDashboard();
  let portError: Error | undefined;
  let capturedDate: string | undefined;

  const portDouble: BranchDaySummaryPort = {
    daySummary: async () => { throw new Error("unused"); },
    branchToday: async () => {
      if (portError !== undefined) throw portError;
      return todayDate;
    },
    dashboard: async (_actorId, request) => {
      capturedDate = request.date;
      if (portError !== undefined) throw portError;
      return portResult;
    },
  };

  const authorizationDouble = {
    authorizeBranch: async () => {
      if (!authorizeOk) throw new Error("forbidden by membership");
      return { principal: { actorId }, roles: ["manager"] };
    },
  };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SyncCursor).useValue(new SyncCursor("test-cursor-secret-only-for-tests-12345"))
    .overrideProvider(DATABASE_CLIENT).useValue({ query: async () => { throw new Error("unexpected db"); } })
    .overrideProvider(BRANCH_DAY_SUMMARY_PORT).useValue(portDouble)
    .overrideProvider(MembershipAuthorizationService).useValue(authorizationDouble)
    .overrideProvider(AUTH_PRINCIPAL_VERIFIER).useValue({ verifyAccessToken: async () => principal })
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix("api/v1");
  await app.listen(0, "127.0.0.1");
  const baseUrl = await app.getUrl();

  const get = (path: string, authenticated = true) =>
    fetch(`${baseUrl}/api/v1/reports/${path}`, {
      headers: authenticated ? { authorization: "Bearer dashboard-fixture-token" } : {},
    });

  try {
    // 200: exact contract, JSON content-type, private no-store cache-control
    const ok = await get(`branches/${branchId}/dashboard?restaurantId=${restaurantId}`);
    assert.equal(ok.status, 200, await ok.clone().text());
    assert.equal(ok.headers.get("cache-control"), "private, no-store");
    assert.match(ok.headers.get("content-type") ?? "", /^application\/json/u);
    assert.equal(capturedDate, todayDate);
    assert.deepEqual(await ok.json(), expectedDashboard);

    // 400: branchId not UUID, and missing restaurantId
    const badBranch = await get(`branches/not-a-uuid/dashboard?restaurantId=${restaurantId}`);
    assert.equal(badBranch.status, 400);
    assert.deepEqual(await badBranch.json(), { code: "REPORTS_REQUEST_REJECTED" });

    const missingRestaurant = await get(`branches/${branchId}/dashboard`);
    assert.equal(missingRestaurant.status, 400);
    assert.deepEqual(await missingRestaurant.json(), { code: "REPORTS_REQUEST_REJECTED" });

    // 403: authorizeBranch rejects
    authorizeOk = false;
    const deniedAuth = await get(`branches/${branchId}/dashboard?restaurantId=${restaurantId}`);
    assert.equal(deniedAuth.status, 403);
    assert.deepEqual(await deniedAuth.json(), { code: "ACTION_NOT_AUTHORIZED" });
    authorizeOk = true;

    // 403: SQL function responds denied
    portResult = { status: "denied" };
    const deniedSql = await get(`branches/${branchId}/dashboard?restaurantId=${restaurantId}`);
    assert.equal(deniedSql.status, 403);
    assert.deepEqual(await deniedSql.json(), { code: "ACTION_NOT_AUTHORIZED" });

    // 503: port throws -> no SQL detail leaked in body
    portError = new Error("ERROR: relation app.secret_table does not exist at postgres://user:pass@host/db");
    const down = await get(`branches/${branchId}/dashboard?restaurantId=${restaurantId}`);
    assert.equal(down.status, 503);
    const downText = await down.text();
    assert.deepEqual(JSON.parse(downText), { code: "REPORTS_UNAVAILABLE" });
    assert.ok(!downText.includes("secret_table") && !downText.includes("postgres://"));
    portError = undefined;

    // 503: parser rejects incoherent openOrders.total
    portResult = rawDashboard({
      openOrders: {
        byStatus: [
          { status: "draft", count: 1 },
          { status: "open", count: 2 },
          { status: "partially_paid", count: 0 },
        ],
        total: 5,
      },
    });
    const badTotal = await get(`branches/${branchId}/dashboard?restaurantId=${restaurantId}`);
    assert.equal(badTotal.status, 503);
    assert.deepEqual(await badTotal.json(), { code: "REPORTS_UNAVAILABLE" });

    // 503: parser rejects numeric money with moneyVisible=false
    portResult = rawDashboard({
      moneyVisible: false,
      cash: null,
      today: {
        salesMinor: 500,
        tipsMinor: null,
        paymentCount: 1,
        ordersPaid: { count: 1, amountMinor: null, averageMinor: null },
        cancellations: { orders: 0, captures: 0, refundPendingMinor: null },
      },
    });
    const badMoney = await get(`branches/${branchId}/dashboard?restaurantId=${restaurantId}`);
    assert.equal(badMoney.status, 503);
    assert.deepEqual(await badMoney.json(), { code: "REPORTS_UNAVAILABLE" });
  } finally {
    await app.close();
  }
});
