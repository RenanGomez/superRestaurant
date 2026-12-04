import assert from "node:assert/strict";
import test from "node:test";

import { HttpException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { SystemOnboardingResultV1 } from "@super-restaurant/shared-types";

import { PUBLIC_ROUTE, RATE_LIMIT } from "./auth/authentication.js";
import {
  LocalSetupController,
  PostgresLocalSetupProvisioner,
  PostgresLocalSetupRestaurantProbe,
  type LocalSetupAuthPort,
  type LocalSetupProvisionerPort,
  type LocalSetupRestaurantProbePort,
} from "./local-setup.controller.js";
import type { DatabaseClientPort } from "./database.js";
import { SystemOnboardingError } from "./system-onboarding.js";

const ownerId = "11111111-1111-4111-8111-111111111111";
const restaurantId = "22222222-2222-4222-8222-222222222222";
const branchId = "33333333-3333-4333-8333-333333333333";
const operationId = "44444444-4444-4444-8444-444444444444";
const password = "correct-horse-battery-staple";

const successResult: SystemOnboardingResultV1 = Object.freeze({
  status: "invitation_pending",
  operationId,
  restaurantId,
  branchId,
  managerEmail: "duena@example.com",
  seedProfile: "development_minimal_v1",
});

interface AuthCalls {
  readonly created: { readonly email: string; readonly password: string }[];
  readonly deleted: string[];
}

function fakeAuth(options: { readonly delayMs?: number; readonly createError?: Error } = {}): {
  readonly auth: LocalSetupAuthPort;
  readonly calls: AuthCalls;
} {
  const created: { email: string; password: string }[] = [];
  const deleted: string[] = [];
  const auth: LocalSetupAuthPort = {
    findUserByEmail: async () => undefined,
    inviteUser: async () => Object.freeze({ id: ownerId }),
    deleteUser: async (id: string) => {
      deleted.push(id);
    },
    createUserWithPassword: async (email: string, value: string) => {
      if (options.delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
      if (options.createError !== undefined) throw options.createError;
      created.push({ email, password: value });
      return Object.freeze({ id: ownerId });
    },
  };
  return { auth, calls: { created, deleted } };
}

function fakeOnboarding(
  handler: (actorId: string, input: unknown) => Promise<SystemOnboardingResultV1> = async () => successResult,
): { readonly onboarding: LocalSetupProvisionerPort; readonly calls: readonly { actorId: string; input: unknown }[] } {
  const calls: { actorId: string; input: unknown }[] = [];
  const onboarding: LocalSetupProvisionerPort = {
    provision: async (principal: { readonly actorId: string }, input: unknown) => {
      calls.push({ actorId: principal.actorId, input });
      return handler(principal.actorId, input);
    },
  };
  return { onboarding, calls };
}

function fakeProbe(hasAny = false, fail = false): {
  readonly probe: LocalSetupRestaurantProbePort;
  readonly calls: () => number;
} {
  let count = 0;
  const probe: LocalSetupRestaurantProbePort = {
    hasAnyRestaurant: async () => {
      count += 1;
      if (fail) throw new Error("database unavailable");
      return hasAny;
    },
  };
  return { probe, calls: () => count };
}

function makeController(
  auth: LocalSetupAuthPort = fakeAuth().auth,
  onboarding: LocalSetupProvisionerPort = fakeOnboarding().onboarding,
  probe: LocalSetupRestaurantProbePort = fakeProbe().probe,
): LocalSetupController {
  return new LocalSetupController(onboarding, auth, probe);
}

function request(remoteAddress: unknown = "127.0.0.1", headers: Record<string, string> = {}): unknown {
  return { socket: { remoteAddress }, headers };
}

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ownerEmail: "duena@example.com",
    ownerPassword: password,
    restaurantName: "Casa Oliva",
    branchName: "Centro",
    timeZone: "America/Mexico_City",
    currency: "MXN",
    ...overrides,
  };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error: unknown) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

async function expectHttpError(promise: Promise<unknown>, status: number, code: string): Promise<void> {
  const error = await rejection(promise);
  assert.ok(error instanceof HttpException);
  assert.equal(error.getStatus(), status);
  assert.deepEqual(error.getResponse(), { code });
}

async function withMode<T>(mode: string | undefined, operation: () => Promise<T>): Promise<T> {
  const previous = process.env.DEPLOYMENT_MODE;
  if (mode === undefined) delete process.env.DEPLOYMENT_MODE;
  else process.env.DEPLOYMENT_MODE = mode;
  try {
    return await operation();
  } finally {
    if (previous === undefined) delete process.env.DEPLOYMENT_MODE;
    else process.env.DEPLOYMENT_MODE = previous;
  }
}

test("creates the owner, the restaurant and the branch with MXN without returning the password", async () => {
  const auth = fakeAuth();
  const onboarding = fakeOnboarding();
  const probe = fakeProbe();
  const controller = makeController(auth.auth, onboarding.onboarding, probe.probe);

  const result = await withMode("local", () =>
    controller.bootstrap(request(), body({ ownerEmail: "  Duena@Example.COM " })));

  assert.deepEqual(result, {
    status: "created",
    restaurantId,
    branchId,
    ownerEmail: "duena@example.com",
  });
  assert.equal(auth.calls.created.length, 1);
  assert.equal(auth.calls.created[0]?.email, "duena@example.com");
  assert.equal(onboarding.calls.length, 1);
  const input = onboarding.calls[0]?.input as {
    readonly restaurant: { readonly name: string; readonly timeZone: string; readonly currency: string };
    readonly branch: { readonly name: string };
    readonly manager: { readonly email: string; readonly role: string };
    readonly seedProfile: string;
  };
  assert.equal(input.restaurant.name, "Casa Oliva");
  assert.equal(input.restaurant.timeZone, "America/Mexico_City");
  assert.equal(input.restaurant.currency, "MXN");
  assert.equal(input.branch.name, "Centro");
  assert.equal(input.manager.email, "duena@example.com");
  assert.equal(input.manager.role, "manager");
  assert.equal(input.seedProfile, "development_minimal_v1");
  assert.equal(JSON.stringify(result).includes(password), false);
});

test("rejects a non-loopback socket with LOCAL_SETUP_FORBIDDEN", async () => {
  for (const req of [{ socket: { remoteAddress: "10.0.0.5" } }, { socket: { remoteAddress: "::ffff:10.0.0.5" } }, {}]) {
    const controller = makeController();
    await withMode("local", () => expectHttpError(
      controller.bootstrap(req, body()),
      403,
      "LOCAL_SETUP_FORBIDDEN",
    ));
  }
});

test("rejects every tunnel header with LOCAL_SETUP_FORBIDDEN", async () => {
  for (const header of ["x-forwarded-for", "cf-connecting-ip", "forwarded", "x-forwarded-host"]) {
    const controller = makeController();
    await withMode("local", () => expectHttpError(
      controller.bootstrap(request("127.0.0.1", { [header]: "203.0.113.9" }), body()),
      403,
      "LOCAL_SETUP_FORBIDDEN",
    ));
  }
});

test("rejects the request outside DEPLOYMENT_MODE=local", async () => {
  for (const mode of ["hosted", "selfhost", undefined]) {
    const controller = makeController();
    await withMode(mode, () => expectHttpError(
      controller.bootstrap(request(), body()),
      403,
      "LOCAL_SETUP_FORBIDDEN",
    ));
  }
});

test("returns LOCAL_SETUP_ALREADY_DONE when a restaurant exists or on a second attempt", async () => {
  const existing = makeController(undefined, undefined, fakeProbe(true).probe);
  await withMode("local", () => expectHttpError(
    existing.bootstrap(request(), body()),
    409,
    "LOCAL_SETUP_ALREADY_DONE",
  ));

  const auth = fakeAuth();
  const onboarding = fakeOnboarding();
  const controller = makeController(auth.auth, onboarding.onboarding, fakeProbe(false).probe);
  await withMode("local", async () => {
    await controller.bootstrap(request(), body());
    await expectHttpError(controller.bootstrap(request(), body()), 409, "LOCAL_SETUP_ALREADY_DONE");
  });
  assert.equal(auth.calls.created.length, 1);
  assert.equal(onboarding.calls.length, 1);
});

test("rejects a short password and an invalid IANA time zone without creating the owner", async () => {
  const auth = fakeAuth();
  const onboarding = fakeOnboarding();
  const controller = makeController(auth.auth, onboarding.onboarding, fakeProbe().probe);

  await withMode("local", async () => {
    await expectHttpError(
      controller.bootstrap(request(), body({ ownerPassword: "short" })),
      400,
      "LOCAL_SETUP_REQUEST_REJECTED",
    );
    await expectHttpError(
      controller.bootstrap(request(), body({ timeZone: "Mars/Olympus" })),
      400,
      "LOCAL_SETUP_REQUEST_REJECTED",
    );
  });
  assert.equal(auth.calls.created.length, 0);
  assert.equal(onboarding.calls.length, 0);
});

test("serializes two simultaneous requests so only one creates the restaurant", async () => {
  const auth = fakeAuth({ delayMs: 20 });
  const onboarding = fakeOnboarding(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return successResult;
  });
  const probe = fakeProbe(false);
  const controller = makeController(auth.auth, onboarding.onboarding, probe.probe);

  const settled = await withMode("local", () => Promise.allSettled([
    controller.bootstrap(request(), body()),
    controller.bootstrap(request(), body()),
  ]));

  const fulfilled = settled.filter((entry) => entry.status === "fulfilled");
  const rejected = settled.filter((entry) => entry.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  const reason = rejected[0]?.status === "rejected" ? rejected[0].reason : undefined;
  assert.ok(reason instanceof HttpException);
  assert.equal(reason.getStatus(), 409);
  assert.deepEqual(reason.getResponse(), { code: "LOCAL_SETUP_ALREADY_DONE" });
  assert.equal(auth.calls.created.length, 1);
  assert.equal(onboarding.calls.length, 1);
});

test("deletes the newly created owner when provisioning fails", async () => {
  const auth = fakeAuth();
  const onboarding = fakeOnboarding(async () => {
    throw new SystemOnboardingError("unavailable");
  });
  const controller = makeController(auth.auth, onboarding.onboarding, fakeProbe().probe);

  await withMode("local", () => expectHttpError(
    controller.bootstrap(request(), body()),
    503,
    "LOCAL_SETUP_UNAVAILABLE",
  ));
  assert.deepEqual(auth.calls.deleted, [ownerId]);
  assert.equal(onboarding.calls.length, 1);
});

test("never echoes the password in a validation error response", async () => {
  const controller = makeController();
  const error = await rejection(withMode("local", () => controller.bootstrap(
    request(),
    body({ ownerPassword: "short" }),
  )));
  assert.ok(error instanceof HttpException);
  assert.equal(error.getStatus(), 400);
  assert.equal(JSON.stringify(error.getResponse()).includes("short"), false);
});

test("declares the public route and the 5-per-minute rate limit metadata", () => {
  const reflector = new Reflector();
  assert.equal(reflector.get(PUBLIC_ROUTE, LocalSetupController.prototype.bootstrap), true);
  assert.deepEqual(reflector.get(RATE_LIMIT, LocalSetupController.prototype.bootstrap), {
    limit: 5,
    windowMs: 60_000,
  });
});

test("rate limits the sixth loopback request within a minute", async () => {
  const controller = makeController(undefined, undefined, fakeProbe(true).probe);
  await withMode("local", async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expectHttpError(
        controller.bootstrap(request(), body()),
        409,
        "LOCAL_SETUP_ALREADY_DONE",
      );
    }
    await expectHttpError(controller.bootstrap(request(), body()), 429, "RATE_LIMITED");
  });
});

function fakeDatabase(handler: (sql: string, parameters: readonly unknown[]) => Promise<readonly unknown[]>): {
  readonly database: DatabaseClientPort;
  readonly calls: { sql: string; parameters: readonly unknown[] }[];
} {
  const calls: { sql: string; parameters: readonly unknown[] }[] = [];
  const database: DatabaseClientPort = {
    query: async (sql, parameters) => {
      calls.push({ sql, parameters });
      return { rows: await handler(sql, parameters) };
    },
  };
  return { database, calls };
}

test("probe asks the narrow SQL function instead of reading app.restaurants", async () => {
  const fake = fakeDatabase(async () => [{ has_any: true }]);
  assert.equal(await new PostgresLocalSetupRestaurantProbe(fake.database).hasAnyRestaurant(), true);
  assert.match(fake.calls[0]?.sql ?? "", /app_private\.local_setup_has_restaurant\(\)/u);
  assert.doesNotMatch(fake.calls[0]?.sql ?? "", /app\.restaurants/u);
  const empty = fakeDatabase(async () => [{ has_any: false }]);
  assert.equal(await new PostgresLocalSetupRestaurantProbe(empty.database).hasAnyRestaurant(), false);
});

test("provisioner calls provision_local_first_restaurant with the owner as actor and maps SQL errors", async () => {
  const controllerInput = (() => {
    const calls: unknown[] = [];
    const onboarding = fakeOnboarding();
    return { calls, onboarding };
  })();
  await withMode("local", () =>
    makeController(undefined, controllerInput.onboarding.onboarding).bootstrap(request(), body()));
  const input = controllerInput.onboarding.calls[0]?.input;

  const ok = fakeDatabase(async () => [{ result: successResult }]);
  const result = await new PostgresLocalSetupProvisioner(ok.database).provision({ actorId: ownerId }, input);
  assert.equal(result.restaurantId, restaurantId);
  assert.match(ok.calls[0]?.sql ?? "", /provision_local_first_restaurant/u);
  assert.equal(ok.calls[0]?.parameters[0], ownerId);
  assert.equal(ok.calls[0]?.parameters[1], "duena@example.com");
  assert.equal(String(ok.calls[0]?.parameters[3]).length, 64);

  const cases: readonly [string, string][] = [["LS409", "duplicate"], ["22023", "request"], ["XX000", "unavailable"]];
  for (const [code, expected] of cases) {
    const failing = fakeDatabase(async () => {
      throw Object.assign(new Error("db"), { code });
    });
    const error = await rejection(new PostgresLocalSetupProvisioner(failing.database).provision({ actorId: ownerId }, input));
    assert.ok(error instanceof SystemOnboardingError);
    assert.equal(error.code, expected);
  }
  const malformed = fakeDatabase(async () => [{ result: { status: "forbidden" } }]);
  const malformedError = await rejection(
    new PostgresLocalSetupProvisioner(malformed.database).provision({ actorId: ownerId }, input),
  );
  assert.ok(malformedError instanceof SystemOnboardingError);
  assert.equal(malformedError.code, "unavailable");
});

test("orphan Auth email returns LOCAL_SETUP_OWNER_EXISTS without latching completion", async () => {
  const auth = fakeAuth({ createError: new Error("AUTH_USER_ALREADY_EXISTS") });
  const onboarding = fakeOnboarding();
  const controller = makeController(auth.auth, onboarding.onboarding, fakeProbe(false).probe);
  await withMode("local", async () => {
    await expectHttpError(controller.bootstrap(request(), body()), 409, "LOCAL_SETUP_OWNER_EXISTS");
    await expectHttpError(controller.bootstrap(request(), body()), 409, "LOCAL_SETUP_OWNER_EXISTS");
  });
  assert.equal(onboarding.calls.length, 0);
});
