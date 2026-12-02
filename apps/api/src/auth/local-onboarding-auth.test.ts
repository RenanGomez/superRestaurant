import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { LocalOnboardingAuth } from "./local-onboarding-auth.js";

const id = "12345678-1234-4123-8123-123456789abc";
const secondId = "22345678-1234-4123-8123-123456789abc";

test("inviteUser uses default CSPRNG generator producing distinct >=32-char base64url passwords without sending invite email", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mock: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), ...(init === undefined ? {} : { init }) });
    return Response.json({ id: calls.length === 1 ? id : secondId });
  };
  const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", undefined, mock);

  assert.deepEqual(await adapter.inviteUser("first@example.test"), { id });
  assert.deepEqual(await adapter.inviteUser("second@example.test"), { id: secondId });

  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.url, "http://127.0.0.1:9999/admin/users");
  assert.equal(calls[0]?.init?.method, "POST");

  const body1 = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
  const body2 = JSON.parse(String(calls[1]?.init?.body)) as Record<string, unknown>;

  assert.equal(body1.email, "first@example.test");
  assert.equal(body1.email_confirm, true);
  assert.deepEqual(body1.user_metadata, { must_change_password: true });
  assert.equal(typeof body1.password, "string");
  assert.equal(typeof body2.password, "string");

  const pw1 = body1.password as string;
  const pw2 = body2.password as string;
  assert.ok(pw1.length >= 32);
  assert.ok(pw2.length >= 32);
  assert.match(pw1, /^[A-Za-z0-9_-]+$/u);
  assert.match(pw2, /^[A-Za-z0-9_-]+$/u);
  assert.notEqual(pw1, pw2);
});

test("inviteUser supports injected test password generator and rejects empty, whitespace-only, or short (<12) passwords", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mock: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), ...(init === undefined ? {} : { init }) });
    return Response.json({ id });
  };
  const validAdapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", () => "test-password", mock);
  assert.deepEqual(await validAdapter.inviteUser("test@example.test"), { id });
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
    email: "test@example.test",
    password: "test-password",
    email_confirm: true,
    user_metadata: { must_change_password: true },
  });

  let fetchCalls = 0;
  const neverCalled: typeof fetch = async () => {
    fetchCalls += 1;
    return Response.json({ id });
  };

  for (const invalidPassword of ["", "   ", "            ", "short", "12345678901", "   short   "]) {
    const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", () => invalidPassword, neverCalled);
    await assert.rejects(
      adapter.inviteUser("test@example.test"),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message, "AUTH_PASSWORD_REQUIRED");
        if (invalidPassword.trim() !== "") {
          assert.ok(!err.message.includes(invalidPassword));
        }
        return true;
      },
    );
  }
  assert.equal(fetchCalls, 0);
});

test("inviteUser is idempotent on 409 and 422 conflicts by looking up existing user without modifying it", async () => {
  for (const conflictStatus of [409, 422]) {
    const calls: { url: string; method?: string }[] = [];
    const mock: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), ...(init?.method === undefined ? {} : { method: init.method }) });
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ msg: "User already registered" }), { status: conflictStatus });
      }
      return Response.json({ users: [{ id, email: "EXISTING@example.test" }] });
    };
    const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", undefined, mock);
    const result = await adapter.inviteUser("existing@example.test");
    assert.deepEqual(result, { id });
    assert.deepEqual(calls, [
      { url: "http://127.0.0.1:9999/admin/users", method: "POST" },
      { url: "http://127.0.0.1:9999/admin/users?page=1&per_page=1000", method: "GET" },
    ]);
  }
});

test("inviteUser throws AUTH_INVITE_FAILED when 409/422 lookup finds no user or on other upstream errors", async () => {
  for (const conflictStatus of [409, 422]) {
    const mock: typeof fetch = async (_url, init) => {
      if (init?.method === "POST") return new Response(null, { status: conflictStatus });
      return Response.json({ users: [] });
    };
    const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", undefined, mock);
    await assert.rejects(adapter.inviteUser("missing@example.test"), /^Error: AUTH_INVITE_FAILED$/u);
  }

  let getCalled = false;
  const serverError: typeof fetch = async (_url, init) => {
    if (init?.method === "GET") getCalled = true;
    return new Response(null, { status: 500 });
  };
  const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", undefined, serverError);
  await assert.rejects(adapter.inviteUser("fail@example.test"), /^Error: AUTH_INVITE_FAILED$/u);
  assert.equal(getCalled, false);
});

test("findUserByEmail matches case-insensitively, paginates, skips null emails, and validates id only on match", async () => {
  const requestedUrls: string[] = [];
  const page1Users = Array.from({ length: 1000 }, (_, index) => {
    if (index === 0) return { id: "not-a-uuid", email: null };
    if (index === 1) return { id: "also-not-a-uuid" };
    return { id: `non-matching-id-${index}`, email: `user${index}@example.test` };
  });
  const mock: typeof fetch = async (url) => {
    const urlStr = String(url);
    requestedUrls.push(urlStr);
    if (urlStr.includes("page=1&per_page=1000")) {
      return Response.json({ users: page1Users });
    }
    if (urlStr.includes("page=2&per_page=1000")) {
      return Response.json({
        users: [
          { id: "ignored-bad-id", email: null },
          { id, email: "Manager.Case@Example.Test" },
        ],
      });
    }
    return Response.json({ users: [] });
  };

  const adapter = new LocalOnboardingAuth("http://localhost:9999", "test-token", undefined, mock);
  const found = await adapter.findUserByEmail("manager.case@example.test");
  assert.deepEqual(found, { id });
  assert.deepEqual(requestedUrls, [
    "http://localhost:9999/admin/users?page=1&per_page=1000",
    "http://localhost:9999/admin/users?page=2&per_page=1000",
  ]);
});

test("findUserByEmail returns undefined when not found and fails closed if matching user has invalid id", async () => {
  const notFoundFetch: typeof fetch = async () =>
    Response.json({
      users: [
        { id: "ignored", email: null },
        { id: "ignored-2", email: "other@example.test" },
      ],
    });
  const adapter = new LocalOnboardingAuth("http://localhost:9999", "test-token", undefined, notFoundFetch);
  assert.equal(await adapter.findUserByEmail("absent@example.test"), undefined);

  const badMatchIdFetch: typeof fetch = async () =>
    Response.json({
      users: [{ id: "not-a-valid-uuid", email: "target@example.test" }],
    });
  const badAdapter = new LocalOnboardingAuth("http://localhost:9999", "test-token", undefined, badMatchIdFetch);
  await assert.rejects(badAdapter.findUserByEmail("TARGET@example.test"), /^Error: AUTH_LOOKUP_FAILED$/u);
});

test("deleteUser succeeds for valid UUID and fails closed for invalid UUID or upstream error", async () => {
  const calls: { url: string; method?: string }[] = [];
  const okFetch: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), ...(init?.method === undefined ? {} : { method: init.method }) });
    return new Response(null, { status: 204 });
  };
  const adapter = new LocalOnboardingAuth("http://localhost:9999", "test-token", undefined, okFetch);
  await adapter.deleteUser(id);
  assert.deepEqual(calls, [{ url: `http://localhost:9999/admin/users/${id}`, method: "DELETE" }]);

  await assert.rejects(adapter.deleteUser("not-a-uuid"), /^Error: AUTH_DELETE_FAILED$/u);
  assert.equal(calls.length, 1);

  const failFetch: typeof fetch = async () => new Response(null, { status: 503 });
  const failAdapter = new LocalOnboardingAuth("http://localhost:9999", "test-token", undefined, failFetch);
  await assert.rejects(failAdapter.findUserByEmail("test@example.test"), /^Error: AUTH_LOOKUP_FAILED$/u);
  await assert.rejects(failAdapter.deleteUser(id), /^Error: AUTH_DELETE_FAILED$/u);
});

test("constructor and errors sanitize secrets, malformed URLs, and adminToken", async () => {
  const malformedWithSecret = "http://user:super-secret-key@:bad-port";
  assert.throws(
    () => new LocalOnboardingAuth(malformedWithSecret, "test-token"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.notEqual(err.name, "TypeError");
      assert.equal(err.message, "AUTH_INVALID_LOCAL_URL");
      assert.ok(!inspect(err).includes("super-secret-key"));
      assert.ok(!inspect(err).includes(malformedWithSecret));
      return true;
    },
  );

  assert.throws(() => new LocalOnboardingAuth("http://example.test", "test-token"), /^Error: AUTH_INVALID_LOCAL_URL$/u);
  assert.throws(() => new LocalOnboardingAuth("http://127.0.0.1:9999", ""), /^Error: AUTH_NOT_CONFIGURED$/u);
  assert.throws(() => new LocalOnboardingAuth("http://127.0.0.1:9999", "   "), /^Error: AUTH_NOT_CONFIGURED$/u);

  const secretToken = "service-role-secret-token-xyz";
  const secretPassword = "temporary-secret-password-xyz";
  const throwingFetch: typeof fetch = async () => {
    throw new Error(`network failure with ${secretToken} and ${secretPassword}`);
  };
  const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", secretToken, () => secretPassword, throwingFetch);

  assert.ok(!JSON.stringify(adapter).includes(secretToken));
  assert.ok(!inspect(adapter).includes(secretToken));

  await assert.rejects(
    adapter.inviteUser("test@example.test"),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, "AUTH_REQUEST_FAILED");
      assert.ok(!inspect(err).includes(secretToken));
      assert.ok(!inspect(err).includes(secretPassword));
      return true;
    },
  );
});
