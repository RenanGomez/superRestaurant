import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalOnboardingAuth } from "./local-onboarding-auth.js";

const id = "12345678-1234-4123-8123-123456789abc";
test("admin create uses password and metadata without sending an invitation", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mock: typeof fetch = async (url, init) => { calls.push({ url: String(url), ...(init === undefined ? {} : { init }) }); return Response.json({ id }); };
  const adapter = new LocalOnboardingAuth("http://127.0.0.1:9999", "test-token", () => "test-password", mock);
  assert.deepEqual(await adapter.inviteUser("test@example.test"), { id });
  assert.equal(calls[0]?.url, "http://127.0.0.1:9999/admin/users");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { email: "test@example.test", password: "test-password", email_confirm: true, user_metadata: { must_change_password: true } });
});
test("lookup and delete fail closed", async () => {
  const fail: typeof fetch = async () => new Response(null, { status: 503 });
  const adapter = new LocalOnboardingAuth("http://localhost:9999", "test-token", () => "test-password", fail);
  await assert.rejects(adapter.findUserByEmail("test@example.test"), /AUTH_LOOKUP_FAILED/u);
  await assert.rejects(adapter.deleteUser(id), /AUTH_DELETE_FAILED/u);
  assert.throws(() => new LocalOnboardingAuth("http://example.test", "test-token", () => "test-password"), /AUTH_INVALID_LOCAL_URL/u);
});
