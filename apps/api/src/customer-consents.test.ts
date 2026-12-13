import assert from "node:assert/strict";
import test from "node:test";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { CUSTOMER_CONSENT_TEXTS } from "@super-restaurant/shared-types";

import { SupabaseAuthGuard, type AuthenticatedPrincipal } from "./auth/authentication.js";
import { CustomerConsentError, CustomerConsentsService } from "./customer-consents.js";
import { CustomerConsentsController } from "./customer-consents.controller.js";
import type { DatabaseClientPort } from "./database.js";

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
