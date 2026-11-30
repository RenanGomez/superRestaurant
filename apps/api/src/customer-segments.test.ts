import assert from "node:assert/strict";
import test from "node:test";
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  ServiceUnavailableException,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import {
  CUSTOMER_SEGMENTS_MAX_DAYS,
  parseBranchScope,
  parseCustomerSegmentsV1,
  type CustomerSegmentsV1,
} from "@super-restaurant/shared-types";

import { AppModule } from "./app.module.js";
import { AUTH_PRINCIPAL_VERIFIER, SupabaseAuthGuard, type AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { DATABASE_CLIENT } from "./database.js";
import { CustomerSegmentsController } from "./customer-segments.controller.js";
import {
  CustomerSegmentsService,
  PostgresCustomerSegments,
  type CustomerSegmentsPort,
} from "./customer-segments.js";
import { SyncCursor } from "./sync/sync-cursor.js";

const actorId = "aa9a25b7-3c6a-4c0e-8f2e-9e4c5a6b7c8d";
const customerA = "3d4f8a10-12b4-4d5e-8a9b-0c1d2e3f4a5b";
const customerB = "4e5f9b21-23c5-4e6f-9b0c-1d2e3f4a5b6c";
const scope = parseBranchScope({
  restaurantId: "1e37ae13-8507-484c-969f-2176f77b7000",
  branchId: "23723e10-c0bf-49fd-9363-4f0e2c60e955",
});
if (scope === undefined) throw new Error("TEST_SCOPE_INVALID");

const rawSegmentsWithPhone = {
  schemaVersion: 1,
  restaurantId: scope.restaurantId,
  branchId: scope.branchId,
  from: "2026-10-01",
  to: "2026-10-31",
  currency: "MXN",
  timeZone: "America/Hermosillo",
  items: [
    {
      customerId: customerA,
      displayName: "Ana Lopez",
      segment: "recurring",
      ordersCount: 3,
      spentMinor: 45000,
      averageMinor: 15000,
      lastPurchaseAt: "2026-10-20T18:30:00.000Z",
      dominantChannel: "table",
      phone: "+52 662 111 2233",
    },
    {
      customerId: customerB,
      displayName: "Luis Perez",
      segment: "new",
      ordersCount: 1,
      spentMinor: 12000,
      averageMinor: 12000,
      lastPurchaseAt: "2026-10-10T12:00:00.000Z",
      dominantChannel: "delivery",
    },
  ],
  totalsBySegment: [
    { segment: "new", customers: 1 },
    { segment: "recurring", customers: 1 },
    { segment: "inactive", customers: 0 },
  ],
  nextCursor: null,
};

const rawSegmentsWithoutPhone = {
  ...rawSegmentsWithPhone,
  items: [
    {
      customerId: customerA,
      displayName: "Ana Lopez",
      segment: "recurring",
      ordersCount: 3,
      spentMinor: 45000,
      averageMinor: 15000,
      lastPurchaseAt: "2026-10-20T18:30:00.000Z",
      dominantChannel: "table",
    },
  ],
  totalsBySegment: [
    { segment: "new", customers: 0 },
    { segment: "recurring", customers: 1 },
    { segment: "inactive", customers: 0 },
  ],
};

const parsedExpected = parseCustomerSegmentsV1(rawSegmentsWithPhone);
if (parsedExpected === undefined) throw new Error("TEST_SEGMENTS_INVALID");
const expectedSegments: CustomerSegmentsV1 = parsedExpected;

const baseQuery = {
  restaurantId: scope.restaurantId,
  branchId: scope.branchId,
  from: "2026-10-01",
  to: "2026-10-31",
};

async function authenticatedRequest(handler: unknown): Promise<object> {
  const request = { headers: { authorization: `Bearer ${"t".repeat(40)}` }, ip: "127.0.0.1" };
  const guard = new SupabaseAuthGuard({ verifyAccessToken: async () => ({ actorId }) }, new Reflector());
  await guard.canActivate({
    getHandler: () => handler,
    getClass: () => CustomerSegmentsController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext);
  return request;
}

function responseOf(error: unknown): unknown {
  return error instanceof HttpException ? error.getResponse() : undefined;
}

function makeController(
  port: CustomerSegmentsPort,
  roles: readonly string[] = ["manager"],
  authorizeError?: Error,
): CustomerSegmentsController {
  const authorization = {
    authorizeBranch: async (_principal: AuthenticatedPrincipal, requestedScope: unknown, permission: string) => {
      assert.equal(permission, "reports.read");
      assert.deepEqual(requestedScope, scope);
      if (authorizeError !== undefined) throw authorizeError;
      return { principal: { actorId }, roles, scope };
    },
  } as unknown as MembershipAuthorizationService;
  return new CustomerSegmentsController(new CustomerSegmentsService(authorization, port));
}

test("GET /customers/segments returns valid CustomerSegmentsV1 and sets Cache-Control: private, no-store", async () => {
  const seen: { actorId: string; request: Record<string, unknown> }[] = [];
  const controller = makeController({
    segments: async (actor, request) => {
      seen.push({ actorId: actor, request });
      return rawSegmentsWithPhone;
    },
  });
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);
  const result = await controller.segments(request, {
    ...baseQuery,
    minOrders: "3",
    segment: "recurring",
    limit: "50",
  });

  assert.deepEqual(result, expectedSegments);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.actorId, actorId);
  assert.deepEqual(seen[0]?.request, {
    schemaVersion: 1,
    restaurantId: scope.restaurantId,
    branchId: scope.branchId,
    from: "2026-10-01",
    to: "2026-10-31",
    minOrders: 3,
    segment: "recurring",
    limit: 50,
  });

  const metadata = Reflect.getMetadata("__headers__", CustomerSegmentsController.prototype.segments) as { name: string; value: string }[];
  assert.deepEqual(metadata, [{ name: "Cache-Control", value: "private, no-store" }]);
});

test("GET /customers/segments returns 400 REPORTS_REQUEST_REJECTED when branchId or restaurantId is missing/invalid", async () => {
  let portCalls = 0;
  let authCalls = 0;
  const authorization = {
    authorizeBranch: async () => {
      authCalls += 1;
      return { principal: { actorId }, roles: ["manager"], scope };
    },
  } as unknown as MembershipAuthorizationService;
  const controller = new CustomerSegmentsController(
    new CustomerSegmentsService(authorization, {
      segments: async () => {
        portCalls += 1;
        return rawSegmentsWithPhone;
      },
    }),
  );
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);

  for (const invalidQuery of [
    { restaurantId: scope.restaurantId, from: "2026-10-01", to: "2026-10-31" },
    { restaurantId: scope.restaurantId, branchId: "", from: "2026-10-01", to: "2026-10-31" },
    { restaurantId: scope.restaurantId, branchId: "not-a-uuid", from: "2026-10-01", to: "2026-10-31" },
    { branchId: scope.branchId, from: "2026-10-01", to: "2026-10-31" },
  ]) {
    await assert.rejects(controller.segments(request, invalidQuery), (error: unknown) =>
      error instanceof BadRequestException
      && error.getStatus() === 400
      && JSON.stringify(responseOf(error)) === JSON.stringify({ code: "REPORTS_REQUEST_REJECTED" }));
  }
  assert.equal(authCalls, 0);
  assert.equal(portCalls, 0);
});

test("GET /customers/segments returns 400 with from, to, and maxDays when SQL rejects the range", async () => {
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);
  const controllerWithRange = makeController({
    segments: async () => ({
      status: "rejected",
      from: "2025-01-01",
      to: "2026-10-31",
      maxDays: CUSTOMER_SEGMENTS_MAX_DAYS,
    }),
  });
  await assert.rejects(
    controllerWithRange.segments(request, { ...baseQuery, from: "2025-01-01", to: "2026-10-31" }),
    (error: unknown) =>
      error instanceof BadRequestException
      && error.getStatus() === 400
      && JSON.stringify(responseOf(error)) === JSON.stringify({
        code: "REPORT_RANGE_REJECTED",
        from: "2025-01-01",
        to: "2026-10-31",
        maxDays: 366,
      }),
  );

  const controllerBareRejected = makeController({
    segments: async () => ({ status: "rejected" }),
  });
  await assert.rejects(
    controllerBareRejected.segments(request, { ...baseQuery, segment: "bogus" }),
    (error: unknown) =>
      error instanceof BadRequestException
      && error.getStatus() === 400
      && JSON.stringify(responseOf(error)) === JSON.stringify({
        code: "REPORT_RANGE_REJECTED",
        from: "2026-10-01",
        to: "2026-10-31",
        maxDays: 366,
      }),
  );
});

test("GET /customers/segments returns 403 ACTION_NOT_AUTHORIZED when authorization fails or SQL returns denied", async () => {
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);

  let portCalls = 0;
  const authDenied = makeController(
    {
      segments: async () => {
        portCalls += 1;
        return rawSegmentsWithPhone;
      },
    },
    ["manager"],
    new Error("SCOPE_AUTHORIZATION_REJECTED"),
  );
  await assert.rejects(authDenied.segments(request, baseQuery), (error: unknown) =>
    error instanceof ForbiddenException
    && error.getStatus() === 403
    && JSON.stringify(responseOf(error)) === JSON.stringify({ code: "ACTION_NOT_AUTHORIZED" }));
  assert.equal(portCalls, 0);

  const sqlDenied = makeController({ segments: async () => ({ status: "denied" }) });
  await assert.rejects(sqlDenied.segments(request, baseQuery), (error: unknown) =>
    error instanceof ForbiddenException
    && error.getStatus() === 403
    && JSON.stringify(responseOf(error)) === JSON.stringify({ code: "ACTION_NOT_AUTHORIZED" }));
});

test("GET /customers/segments returns 503 when port throws, parser rejects totalsBySegment, or scope/date mismatches", async () => {
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);

  const cases: CustomerSegmentsPort[] = [
    { segments: async () => { throw new Error("DB_DOWN"); } },
    { segments: async () => ({ status: "conflict" }) },
    {
      // totalsBySegment does not sum to listed items on unpaginated response
      segments: async () => ({
        ...rawSegmentsWithPhone,
        totalsBySegment: [
          { segment: "new", customers: 5 },
          { segment: "recurring", customers: 1 },
          { segment: "inactive", customers: 0 },
        ],
      }),
    },
    {
      // echoed date does not match requested date
      segments: async () => ({ ...rawSegmentsWithPhone, from: "2026-10-02" }),
    },
    {
      // echoed branchId does not match requested branchId
      segments: async () => ({ ...rawSegmentsWithPhone, branchId: null }),
    },
  ];

  for (const port of cases) {
    const controller = makeController(port);
    await assert.rejects(controller.segments(request, baseQuery), (error: unknown) =>
      error instanceof ServiceUnavailableException
      && error.getStatus() === 503
      && JSON.stringify(responseOf(error)) === JSON.stringify({ code: "REPORTS_UNAVAILABLE" }));
  }
});

test("response without phone arrives without phone and viewer receiving phone fails closed with 503", async () => {
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);

  const viewerNoPhone = makeController({ segments: async () => rawSegmentsWithoutPhone }, ["viewer"]);
  const result = await viewerNoPhone.segments(request, baseQuery);
  assert.equal(result.items.length, 1);
  assert.equal(Object.hasOwn(result.items[0] as object, "phone"), false);
  assert.equal(result.items[0]?.phone, undefined);

  const viewerWithLeakedPhone = makeController({ segments: async () => rawSegmentsWithPhone }, ["viewer"]);
  await assert.rejects(viewerWithLeakedPhone.segments(request, baseQuery), (error: unknown) =>
    error instanceof ServiceUnavailableException
    && error.getStatus() === 503
    && JSON.stringify(responseOf(error)) === JSON.stringify({ code: "REPORTS_UNAVAILABLE" }));
});

test("PostgresCustomerSegments calls app_private.list_customer_segments and validates single-key result row", async () => {
  const calls: { sql: string; parameters: readonly unknown[] }[] = [];
  const adapter = new PostgresCustomerSegments({
    query: async (sql, parameters) => {
      calls.push({ sql, parameters });
      return { rows: [{ result: rawSegmentsWithoutPhone }] };
    },
  });

  const payload = { schemaVersion: 1, ...baseQuery };
  const result = await adapter.segments(actorId, payload);
  assert.deepEqual(result, rawSegmentsWithoutPhone);
  assert.equal(calls[0]?.sql, "select app_private.list_customer_segments($1::uuid, $2::jsonb) as result");
  assert.equal(calls[0]?.parameters[0], actorId);
  assert.deepEqual(JSON.parse(calls[0]?.parameters[1] as string), payload);

  const badRows = new PostgresCustomerSegments({
    query: async () => ({ rows: [{ result: rawSegmentsWithoutPhone, extra: 1 }] }),
  });
  await assert.rejects(badRows.segments(actorId, payload), /CUSTOMER_SEGMENTS_UNAVAILABLE/u);
});

test("money visibility follows authorized roles without changing SQL request", async () => {
  const request = await authenticatedRequest(CustomerSegmentsController.prototype.segments);
  const calls: Record<string, unknown>[] = [];
  for (const role of ["manager", "viewer", "auditor"]) {
    const controller = makeController({ segments: async (_actor, payload) => { calls.push(payload); return rawSegmentsWithoutPhone; } }, [role]);
    const result = await controller.segments(request, baseQuery);
    assert.equal(result.moneyVisible, role === "manager");
    assert.equal(result.items[0]?.spentMinor, role === "manager" ? 45000 : null);
    assert.equal(result.items[0]?.averageMinor, role === "manager" ? 15000 : null);
  }
  assert.deepEqual(calls, Array(3).fill({ schemaVersion: 1, ...baseQuery }));
});

test("GET /api/v1/customers/segments serves 200 with Cache-Control over HTTP through AppModule", async () => {
  let role = "viewer";
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SyncCursor).useValue(new SyncCursor("test-cursor-secret-only-for-tests-12345"))
    .overrideProvider(MembershipAuthorizationService).useValue(new MembershipAuthorizationService({
      findActiveMembership: async () => ({ roles: [role] as never, scope }),
    }))
    .overrideProvider(AUTH_PRINCIPAL_VERIFIER).useValue({ verifyAccessToken: async () => ({ actorId }) })
    .overrideProvider(DATABASE_CLIENT).useValue({ query: async () => ({ rows: [{ result: rawSegmentsWithoutPhone }] }) })
    .compile();

  const app = moduleRef.createNestApplication({ logger: false });
  app.setGlobalPrefix("api/v1");
  await app.listen(0, "127.0.0.1");
  try {
    const url = `${await app.getUrl()}/api/v1/customers/segments?restaurantId=${scope.restaurantId}`
      + `&branchId=${scope.branchId}&from=2026-10-01&to=2026-10-31`;
    const response = await fetch(url, { headers: { authorization: "Bearer segments-fixture-token" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    const body = (await response.json()) as CustomerSegmentsV1;
    assert.equal(body.restaurantId, scope.restaurantId);
    assert.equal(body.branchId, scope.branchId);
    assert.equal(body.items.length, 1);
    assert.equal(Object.hasOwn(body.items[0] as object, "phone"), false);
    assert.equal(body.moneyVisible, false);
    assert.ok(body.items.every((item) => item.spentMinor === null && item.averageMinor === null));
    role = "owner";
    const ownerResponse = await fetch(url, { headers: { authorization: "Bearer segments-fixture-token" } });
    assert.equal(ownerResponse.status, 200);
    const ownerBody = (await ownerResponse.json()) as CustomerSegmentsV1;
    assert.equal(ownerBody.moneyVisible, true);
    assert.equal(ownerBody.items[0]?.spentMinor, 45000);
    assert.equal(ownerBody.items[0]?.averageMinor, 15000);
  } finally {
    await app.close();
  }
});
