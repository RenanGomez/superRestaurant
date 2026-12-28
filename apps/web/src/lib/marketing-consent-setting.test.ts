import assert from "node:assert/strict";
import test from "node:test";

import { marketingConsentSettingMessage, readMarketingConsentSetting, setMarketingConsentSetting } from "./marketing-consent-setting";

const SCOPE = { branchId: "22222222-2222-4222-8222-222222222222", restaurantId: "11111111-1111-4111-8111-111111111111" };
const ID = "44444444-4444-4444-8444-444444444444";
const COMMAND = { deviceId: ID, enabled: true, eventId: ID, idempotencyKey: ID, occurredAt: "2026-12-28T10:00:00.000Z", schemaVersion: 1, scope: SCOPE };
const BASE = "http://127.0.0.1:4000";

async function withFetch<T>(replies: Readonly<Record<string, () => Response>>, run: (calls: string[]) => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const operation = String(input).split("/").pop() ?? "";
    calls.push(operation);
    const reply = replies[operation];
    if (reply === undefined) throw new Error("unexpected call");
    return reply();
  }) as typeof fetch;
  try { return await run(calls); } finally { globalThis.fetch = original; }
}

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });

test("read returns the server value and fails closed on a foreign scope or an error status", async () => {
  await withFetch({ read: json({ enabled: true, schemaVersion: 1, scope: SCOPE }) }, async () => {
    assert.deepEqual(await readMarketingConsentSetting("t", BASE, SCOPE), { enabled: true, ok: true });
  });
  await withFetch({ read: json({ enabled: true, schemaVersion: 1, scope: { ...SCOPE, restaurantId: ID } }) }, async () => {
    assert.deepEqual(await readMarketingConsentSetting("t", BASE, SCOPE), { error: "unavailable", ok: false });
  });
  for (const [status, error] of [[400, "invalid"], [403, "denied"], [409, "conflict"], [503, "unavailable"]] as const) {
    await withFetch({ read: json({}, status) }, async () => {
      assert.deepEqual(await readMarketingConsentSetting("t", BASE, SCOPE), { error, ok: false });
    });
  }
});

test("set confirms a fresh result without reading again", async () => {
  await withFetch({ set: json({ enabled: true, replayed: false, schemaVersion: 1, scope: SCOPE }) }, async (calls) => {
    assert.deepEqual(await setMarketingConsentSetting("t", BASE, COMMAND), { enabled: true, ok: true });
    assert.deepEqual(calls, ["set"]);
  });
});

test("a replayed set shows the current value, not the one of that command", async () => {
  await withFetch({
    read: json({ enabled: false, schemaVersion: 1, scope: SCOPE }),
    set: json({ enabled: true, replayed: true, schemaVersion: 1, scope: SCOPE }),
  }, async (calls) => {
    assert.deepEqual(await setMarketingConsentSetting("t", BASE, COMMAND), { enabled: false, ok: true });
    assert.deepEqual(calls, ["set", "read"]);
  });
});

test("set rejects an invalid command before calling the API", async () => {
  await withFetch({}, async (calls) => {
    assert.deepEqual(await setMarketingConsentSetting("t", BASE, { enabled: true }), { error: "invalid", ok: false });
    assert.deepEqual(calls, []);
  });
});

test("each failure has its own wording", () => {
  assert.match(marketingConsentSettingMessage("denied", "set"), /rol/u);
  assert.match(marketingConsentSettingMessage("conflict", "set"), /conflicto/u);
  assert.match(marketingConsentSettingMessage("unavailable", "read"), /leer/u);
  assert.match(marketingConsentSettingMessage("unavailable", "set"), /confirmar/u);
});
