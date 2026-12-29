import assert from "node:assert/strict";
import test from "node:test";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { CUSTOMER_CONSENT_TEXTS, type MembershipRoleCode } from "@super-restaurant/shared-types";

import { AppModule } from "./app.module.js";
import { AUTH_PRINCIPAL_VERIFIER, SupabaseAuthGuard, type AuthenticatedPrincipal } from "./auth/authentication.js";
import { MembershipAuthorizationService } from "./auth/membership-authorization.js";
import { CustomerConsentError, CustomerConsentsService, MarketingConsentSettingService } from "./customer-consents.js";
import { CustomerConsentsController } from "./customer-consents.controller.js";
import { DATABASE_CLIENT, type DatabaseClientPort } from "./database.js";
import { SyncCursor } from "./sync/sync-cursor.js";

const restaurantId = "1e37ae13-8507-484c-969f-2176f77b7000";
const customerId = "ee50f0f6-746f-47cb-8383-ad7834ef3ef0";
const actorId = "2b99e67e-8bdd-42d9-bd2e-07ea4de87334";
const eventId = "cda1a49e-4e0a-435d-8d5f-7bc854946a90";
const principal: AuthenticatedPrincipal = Object.freeze({ actorId });

const channelStates = ["marketing_email", "marketing_whatsapp", "marketing_sms"].map((channel) => ({
  channel, state: null, allowed: false, textVersion: null, occurredAt: null, receivedAt: null,
}));
const state = {
  status: "ok", schemaVersion: 1, restaurantId, customerId, channels: channelStates, events: [], nextCursor: null,
};
const event = {
  status: "ok", schemaVersion: 1, restaurantId, customerId, eventId, channel: "marketing_email",
  state: "granted", allowed: true, textVersion: "1", textHash: CUSTOMER_CONSENT_TEXTS.marketing_email.sha256,
  occurredAt: "2026-12-12T10:00:00.000Z", receivedAt: "2026-12-12T10:00:01.000Z", reason: null,
};
const command = {
  schemaVersion: 1, restaurantId, customerId, channel: "marketing_email", state: "granted", deviceId: actorId,
  occurredAt: "2026-12-12T10:00:00Z", idempotencyKey: eventId, textVersion: "1",
  textHash: CUSTOMER_CONSENT_TEXTS.marketing_email.sha256, reason: null,
};

function fakeDatabase(result: unknown, status?: string): DatabaseClientPort & { readonly calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    query: async (sql: string, parameters: readonly unknown[]) => {
      calls.push([sql, ...parameters]);
      return { rows: [{ result: status === undefined ? result : { status } }] };
    },
  };
}

function isError(code: CustomerConsentError["code"]): (error: unknown) => boolean {
  return (error: unknown) => error instanceof CustomerConsentError && error.code === code;
}

test("read sends the parsed query to the read function and returns the validated state", async () => {
  const database = fakeDatabase(state);
  const service = new CustomerConsentsService(database);
  const result = await service.read(principal, { schemaVersion: 1, restaurantId, customerId, limit: 2, cursor: null });
  assert.equal(result.customerId, customerId);
  assert.equal(result.channels.length, 3);
  assert.equal(database.calls.length, 1);
  assert.match(String(database.calls[0]?.[0]), /read_customer_consent_state/);
  assert.equal(database.calls[0]?.[1], actorId);
  assert.deepEqual(JSON.parse(String(database.calls[0]?.[2])), {
    schemaVersion: 1, restaurantId, customerId, limit: 2, cursor: null,
  });
});

test("read rejects invalid input before touching the database and maps denied/rejected/garbage", async () => {
  const untouched = fakeDatabase(state);
  const service = new CustomerConsentsService(untouched);
  for (const input of [
    { schemaVersion: 1, restaurantId, customerId, limit: 0 },
    { schemaVersion: 1, restaurantId, customerId, limit: 51 },
    { schemaVersion: 1, restaurantId: "invalid", customerId },
    { schemaVersion: 1, restaurantId, customerId, extra: true },
    { schemaVersion: 2, restaurantId, customerId },
  ]) await assert.rejects(service.read(principal, input), isError("request"));
  assert.equal(untouched.calls.length, 0);

  await assert.rejects(new CustomerConsentsService(fakeDatabase(undefined, "denied")).read(principal,
    { schemaVersion: 1, restaurantId, customerId }), isError("authorization"));
  await assert.rejects(new CustomerConsentsService(fakeDatabase(undefined, "rejected")).read(principal,
    { schemaVersion: 1, restaurantId, customerId }), isError("request"));
  await assert.rejects(new CustomerConsentsService(fakeDatabase({ ...state, customerId: eventId })).read(principal,
    { schemaVersion: 1, restaurantId, customerId }), isError("unavailable"));
  await assert.rejects(new CustomerConsentsService({ query: async () => ({ rows: [] }) }).read(principal,
    { schemaVersion: 1, restaurantId, customerId }), isError("unavailable"));
  await assert.rejects(new CustomerConsentsService({ query: async () => { throw new Error("boom"); } }).read(principal,
    { schemaVersion: 1, restaurantId, customerId }), isError("unavailable"));
  await assert.rejects(new CustomerConsentsService(untouched).read({ actorId: "invalid" }, {
    schemaVersion: 1, restaurantId, customerId,
  }), isError("request"));
});

test("record forwards the command and returns the validated event", async () => {
  const database = fakeDatabase(event);
  const service = new CustomerConsentsService(database);
  const result = await service.record(principal, command, customerId);
  assert.equal(result.eventId, eventId);
  assert.equal(result.allowed, true);
  assert.match(String(database.calls[0]?.[0]), /record_customer_consent/);
  assert.equal(database.calls[0]?.[1], actorId);
  assert.deepEqual(JSON.parse(String(database.calls[0]?.[2])), command);
});

test("record rejects a forged text hash, a mismatched route customer and a revoke without reason", async () => {
  const untouched = fakeDatabase(event);
  const service = new CustomerConsentsService(untouched);
  await assert.rejects(service.record(principal, { ...command, textHash: "0".repeat(64) }, customerId), isError("request"));
  await assert.rejects(service.record(principal, command, eventId), isError("request"));
  await assert.rejects(service.record(principal, { ...command, state: "revoked" }, customerId), isError("request"));
  await assert.rejects(service.record(principal, { ...command, extra: true }, customerId), isError("request"));
  assert.equal(untouched.calls.length, 0);
});

test("record treats an identical idempotent replay as a successful write", async () => {
  const service = new CustomerConsentsService(fakeDatabase({ ...event, status: "replayed" }));
  const result = await service.record(principal, command, customerId);
  assert.equal(result.status, "ok");
  assert.equal(result.eventId, eventId);
  assert.equal(result.allowed, true);
});

test("record maps denied and conflict from the function and refuses foreign results", async () => {
  await assert.rejects(new CustomerConsentsService(fakeDatabase(undefined, "denied")).record(principal, command, customerId),
    isError("authorization"));
  await assert.rejects(new CustomerConsentsService(fakeDatabase(undefined, "conflict")).record(principal, command, customerId),
    isError("conflict"));
  await assert.rejects(new CustomerConsentsService(fakeDatabase(undefined, "rejected")).record(principal, command, customerId),
    isError("request"));
  await assert.rejects(new CustomerConsentsService(fakeDatabase({ ...event, restaurantId: eventId })).record(principal, command, customerId),
    isError("unavailable"));
});

test("controller maps errors to HTTP statuses and converts the limit query", async () => {
  const request: Record<string, unknown> = { headers: { authorization: "Bearer test-token-0123456789abcdef" } };
  const guard = new SupabaseAuthGuard({ verifyAccessToken: async () => principal }, { getAllAndOverride: () => false } as never);
  await guard.canActivate({ getClass: () => Object, getHandler: () => Object, switchToHttp: () => ({ getRequest: () => request }) } as never);

  const okDatabase = fakeDatabase(state);
  const okController = new CustomerConsentsController(new CustomerConsentsService(okDatabase));
  const list = await okController.read(request, customerId, restaurantId, "2", undefined);
  assert.equal(list.customerId, customerId);
  assert.deepEqual(JSON.parse(String(okDatabase.calls[0]?.[2])), { schemaVersion: 1, restaurantId, customerId, limit: 2 });

  const rejected = new CustomerConsentsController(new CustomerConsentsService(fakeDatabase(undefined, "rejected")));
  await assert.rejects(rejected.read(request, customerId, restaurantId, undefined, undefined),
    (error: unknown) => error instanceof BadRequestException && error.getStatus() === 400);
  await assert.rejects(rejected.read(request, customerId, restaurantId, "abc", undefined),
    (error: unknown) => error instanceof BadRequestException);

  const denied = new CustomerConsentsController(new CustomerConsentsService(fakeDatabase(undefined, "denied")));
  await assert.rejects(denied.read(request, customerId, restaurantId, undefined, undefined),
    (error: unknown) => error instanceof ForbiddenException && error.getStatus() === 403);

  const conflict = new CustomerConsentsController(new CustomerConsentsService(fakeDatabase(undefined, "conflict")));
  await assert.rejects(conflict.record(request, customerId, command),
    (error: unknown) => error instanceof ConflictException && error.getStatus() === 409);

  const unavailable = new CustomerConsentsController(new CustomerConsentsService({
    query: async () => { throw new Error("boom"); },
  }));
  await assert.rejects(unavailable.read(request, customerId, restaurantId, undefined, undefined),
    (error: unknown) => error instanceof ServiceUnavailableException && error.getStatus() === 503);

  const recorded = await new CustomerConsentsController(new CustomerConsentsService(fakeDatabase(event)))
    .record(request, customerId, command);
  assert.equal(recorded.eventId, eventId);
});

const scope = { restaurantId, branchId: "7d3f2c7e-3a52-4d0e-9a0c-0f7b6a1f5c11" };
const settingQuery = { schemaVersion: 1, scope };
const setCommand = {
  ...settingQuery, enabled: true, eventId, idempotencyKey: customerId, deviceId: actorId,
  occurredAt: "2026-12-28T10:00:00.000Z",
};

function authorizationFor(roles: () => readonly MembershipRoleCode[]): MembershipAuthorizationService {
  return new MembershipAuthorizationService({
    findActiveMembership: async (_principal, requested) =>
      requested.restaurantId === scope.restaurantId && requested.branchId === scope.branchId
        ? { roles: roles(), scope: requested } : undefined,
  });
}

test("record maps the disabled switch to its own error and 409 code", async () => {
  await assert.rejects(new CustomerConsentsService(fakeDatabase(undefined, "disabled")).record(principal, command, customerId),
    isError("disabled"));
});

test("consent setting: role matrix is enforced before the database", async () => {
  const readers: readonly MembershipRoleCode[] = ["owner", "admin", "manager", "supervisor", "cashier", "waiter"];
  const writers: readonly MembershipRoleCode[] = ["owner", "admin", "manager"];
  for (const role of [...readers, "viewer", "kitchen", "courier", "auditor"] as const) {
    const reads = fakeDatabase({ ...settingQuery, enabled: false });
    const read = new MarketingConsentSettingService(authorizationFor(() => [role]), reads).read(principal, settingQuery);
    if (readers.includes(role)) assert.equal((await read).enabled, false);
    else await assert.rejects(read, isError("authorization"));
    assert.equal(reads.calls.length, readers.includes(role) ? 1 : 0, role);

    const writes = fakeDatabase({ ...settingQuery, enabled: true, replayed: false });
    const set = new MarketingConsentSettingService(authorizationFor(() => [role]), writes).set(principal, setCommand);
    if (writers.includes(role)) assert.equal((await set).enabled, true);
    else await assert.rejects(set, isError("authorization"));
    assert.equal(writes.calls.length, writers.includes(role) ? 1 : 0, role);
  }
});

test("consent setting: forwards exact commands and refuses foreign or inconsistent results", async () => {
  const owner = authorizationFor(() => ["owner"]);
  const database = fakeDatabase({ ...settingQuery, enabled: true, replayed: true });
  const replay = await new MarketingConsentSettingService(owner, database).set(principal, setCommand);
  assert.deepEqual(replay, { ...settingQuery, enabled: true, replayed: true });
  assert.match(String(database.calls[0]?.[0]), /set_marketing_consent_setting/);
  assert.equal(database.calls[0]?.[1], actorId);
  assert.deepEqual(JSON.parse(String(database.calls[0]?.[2])), setCommand);

  const service = (result: unknown, status?: string) => new MarketingConsentSettingService(owner, fakeDatabase(result, status));
  await assert.rejects(service({ ...settingQuery, enabled: false, replayed: false }).set(principal, setCommand), isError("unavailable"));
  await assert.rejects(service({ schemaVersion: 1, scope: { ...scope, restaurantId: eventId }, enabled: false }).read(principal, settingQuery),
    isError("unavailable"));
  await assert.rejects(service(undefined, "conflict").set(principal, setCommand), isError("conflict"));
  await assert.rejects(service(undefined, "denied").set(principal, setCommand), isError("authorization"));
  await assert.rejects(service(undefined, "rejected").read(principal, settingQuery), isError("request"));
  await assert.rejects(service(undefined).read(principal, { ...settingQuery, extra: true }), isError("request"));
  await assert.rejects(service(undefined).read(principal, { ...settingQuery, scope: { ...scope, branchId: eventId } }),
    isError("authorization"));
});

test("HTTP: consent-setting routes do not collide with :customerId and errors keep their codes", async () => {
  let roles: readonly MembershipRoleCode[] = ["manager"];
  let result: unknown;
  let sql = "";
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SyncCursor).useValue(new SyncCursor("test-cursor-secret-only-for-tests-12345"))
    .overrideProvider(DATABASE_CLIENT).useValue({ query: async (text: string) => { sql = text; return { rows: [{ result }] }; } })
    .overrideProvider(MembershipAuthorizationService).useValue(authorizationFor(() => roles))
    .overrideProvider(AUTH_PRINCIPAL_VERIFIER).useValue({ verifyAccessToken: async () => principal })
    .compile();
  const app = module.createNestApplication({ logger: false });
  app.setGlobalPrefix("api/v1");
  await app.listen(0, "127.0.0.1");
  const base = `${await app.getUrl()}/api/v1/customers`;
  const send = async (path: string, body: unknown, authenticated = true) => {
    const response = await fetch(`${base}/${path}`, {
      method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...(authenticated ? { authorization: "Bearer consent-setting-fixture-token" } : {}) },
    });
    return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() as Record<string, unknown> };
  };
  try {
    assert.equal((await send("consent-setting/read", settingQuery, false)).status, 401);
    result = { ...settingQuery, enabled: false };
    assert.deepEqual(await send("consent-setting/read", settingQuery), { status: 200, cache: "private, no-store", body: result });
    assert.match(sql, /read_marketing_consent_setting/);
    result = { ...settingQuery, enabled: true, replayed: false };
    assert.deepEqual(await send("consent-setting/set", setCommand), { status: 200, cache: "private, no-store", body: result });
    assert.match(sql, /set_marketing_consent_setting/);

    const invalid = await send("consent-setting/set", { ...setCommand, enabled: "true" });
    assert.deepEqual([invalid.status, invalid.body.code], [400, "CUSTOMER_CONSENT_REQUEST_REJECTED"]);
    result = { status: "conflict" };
    const conflict = await send("consent-setting/set", setCommand);
    assert.deepEqual([conflict.status, conflict.body.code], [409, "CUSTOMER_CONSENT_CONFLICT"]);
    roles = ["cashier"];
    const denied = await send("consent-setting/set", setCommand);
    assert.deepEqual([denied.status, denied.body.code], [403, "ACTION_NOT_AUTHORIZED"]);

    result = { status: "disabled" };
    const disabled = await send(`${customerId}/consents`, command);
    assert.deepEqual([disabled.status, disabled.body.code], [409, "CUSTOMER_CONSENT_DISABLED"]);
    result = { status: "conflict" };
    const consentConflict = await send(`${customerId}/consents`, command);
    assert.deepEqual([consentConflict.status, consentConflict.body.code], [409, "CUSTOMER_CONSENT_CONFLICT"]);
  } finally {
    await app.close();
  }
});
