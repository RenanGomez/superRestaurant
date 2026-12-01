import assert from "node:assert/strict";
import test from "node:test";

import {
  KDS_CONFIGURATION_USER_MESSAGE,
  KdsConfigurationError,
  loadKdsConfig,
  readKdsConfig,
} from "./config.js";

const valid = {
  VITE_API_BASE_URL: "http://127.0.0.1:3001",
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  VITE_SUPABASE_URL: "https://example.supabase.co",
};

function mockFetch(response: Response | Error): typeof fetch {
  return async () => {
    if (response instanceof Error) {
      throw response;
    }
    return response;
  };
}

test("reads only public, bounded KDS configuration", () => {
  assert.deepEqual(readKdsConfig(valid), {
    apiBaseUrl: "http://127.0.0.1:3001",
    supabasePublishableKey: "sb_publishable_test",
    supabaseUrl: "https://example.supabase.co",
  });
});

test("accepts https://localhost:<port>, trycloudflare tunnels, and explicit HTTPS hostnames", () => {
  assert.deepEqual(
    readKdsConfig({
      VITE_API_BASE_URL: "https://localhost:8444/",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local-test",
      VITE_SUPABASE_URL: "https://localhost:8444/",
    }),
    {
      apiBaseUrl: "https://localhost:8444",
      supabasePublishableKey: "sb_publishable_local-test",
      supabaseUrl: "https://localhost:8444",
    },
  );

  assert.deepEqual(
    readKdsConfig({
      VITE_API_BASE_URL: "https://cocina-demo.trycloudflare.com",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_tunnel-test",
      VITE_SUPABASE_URL: "https://cocina-demo.trycloudflare.com/",
    }),
    {
      apiBaseUrl: "https://cocina-demo.trycloudflare.com",
      supabasePublishableKey: "sb_publishable_tunnel-test",
      supabaseUrl: "https://cocina-demo.trycloudflare.com",
    },
  );

  assert.deepEqual(
    readKdsConfig({
      VITE_API_BASE_URL: "https://api.mi-restaurante.mx:8444",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_explicit-test",
      VITE_SUPABASE_URL: "https://api.mi-restaurante.mx:8444",
    }),
    {
      apiBaseUrl: "https://api.mi-restaurante.mx:8444",
      supabasePublishableKey: "sb_publishable_explicit-test",
      supabaseUrl: "https://api.mi-restaurante.mx:8444",
    },
  );
});

test("rejects secret keys, credentials, paths, wildcards, and remote plaintext URLs", () => {
  for (const environment of [
    { ...valid, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_no" },
    { ...valid, VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_" },
    { ...valid, VITE_SUPABASE_URL: "https://user:pass@example.supabase.co" },
    { ...valid, VITE_SUPABASE_URL: "http://localhost:8444" },
    { ...valid, VITE_SUPABASE_URL: "http://cocina-demo.trycloudflare.com" },
    { ...valid, VITE_SUPABASE_URL: "https://*.trycloudflare.com" },
    { ...valid, VITE_API_BASE_URL: "http://api.example.com" },
    { ...valid, VITE_API_BASE_URL: "http://cocina-demo.trycloudflare.com" },
    { ...valid, VITE_API_BASE_URL: "https://*.trycloudflare.com" },
    { ...valid, VITE_API_BASE_URL: "https://api.example.com/v1" },
  ]) assert.throws(() => readKdsConfig(environment), /KDS_CONFIGURATION_INVALID/u);
});

test("loadKdsConfig prefers a valid /config.json over VITE_* build variables", async () => {
  let requestedUrl = "";
  const fetchImpl: typeof fetch = async (input) => {
    requestedUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return new Response(
      JSON.stringify({
        apiBaseUrl: "https://localhost:8444/",
        supabasePublishableKey: "sb_publishable_runtime-local",
        supabaseUrl: "https://localhost:8444/",
      }),
      { headers: { "content-type": "application/json" }, status: 200 },
    );
  };

  const config = await loadKdsConfig(valid, { fetchImpl });
  assert.equal(requestedUrl, "/config.json");
  assert.deepEqual(config, {
    apiBaseUrl: "https://localhost:8444",
    supabasePublishableKey: "sb_publishable_runtime-local",
    supabaseUrl: "https://localhost:8444",
  });
});

test("loadKdsConfig falls back to VITE_* when /config.json is absent or fails to load", async () => {
  const from404 = await loadKdsConfig(valid, {
    fetchImpl: mockFetch(new Response("Not Found", { status: 404 })),
  });
  assert.deepEqual(from404, readKdsConfig(valid));

  const fromNetworkError = await loadKdsConfig(valid, {
    fetchImpl: mockFetch(new TypeError("Failed to fetch")),
  });
  assert.deepEqual(fromNetworkError, readKdsConfig(valid));
});

test("loadKdsConfig falls back to VITE_* when /config.json is invalid JSON or fails validation", async () => {
  const fromHtml = await loadKdsConfig(valid, {
    fetchImpl: mockFetch(new Response("<!doctype html><html></html>", { status: 200 })),
  });
  assert.deepEqual(fromHtml, readKdsConfig(valid));

  const fromRemoteHttp = await loadKdsConfig(valid, {
    fetchImpl: mockFetch(
      new Response(
        JSON.stringify({
          apiBaseUrl: "http://api.mi-restaurante.mx",
          supabasePublishableKey: "sb_publishable_runtime-bad",
          supabaseUrl: "https://api.mi-restaurante.mx",
        }),
        { status: 200 },
      ),
    ),
  });
  assert.deepEqual(fromRemoteHttp, readKdsConfig(valid));

  const fromMissingFields = await loadKdsConfig(valid, {
    fetchImpl: mockFetch(new Response(JSON.stringify({ apiBaseUrl: "https://localhost:8444" }), { status: 200 })),
  });
  assert.deepEqual(fromMissingFields, readKdsConfig(valid));
});

test("loadKdsConfig aborts /config.json after 3 s and falls back to VITE_*", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let aborted = false;

  const fetchImpl: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      assert.ok(signal instanceof AbortSignal);
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
          reject(new DOMException("The operation was aborted.", "AbortError"));
        },
        { once: true },
      );
    });

  const configPromise = loadKdsConfig(valid, { fetchImpl });

  t.mock.timers.tick(2_999);
  assert.equal(aborted, false);

  t.mock.timers.tick(1);
  assert.equal(aborted, true);

  const config = await configPromise;
  assert.deepEqual(config, readKdsConfig(valid));
});

test("loadKdsConfig throws a clear Spanish error when both /config.json and VITE_* are missing", async () => {
  await assert.rejects(
    () =>
      loadKdsConfig(
        {},
        {
          fetchImpl: mockFetch(new Response("Not Found", { status: 404 })),
        },
      ),
    (error: unknown) => {
      assert.ok(error instanceof KdsConfigurationError);
      assert.equal(error.userMessage, KDS_CONFIGURATION_USER_MESSAGE);
      assert.match(error.message, /configuración de conexión de la pantalla de cocina/u);
      return true;
    },
  );
});
