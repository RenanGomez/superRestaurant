import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiConfigurationError,
  DEFAULT_RATE_LIMIT_POLICY,
  readApiConfig,
  readRateLimitPolicy,
} from "./config.js";

const validEnvironment = Object.freeze({
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_example-key",
  SUPABASE_URL: "https://example.supabase.co",
});

test("reads only the public Supabase Auth configuration and a bounded port", () => {
  assert.deepEqual(readApiConfig({ ...validEnvironment, PORT: "4100" }), {
    deploymentMode: "hosted",
    databaseExpectedHost: undefined,
    trustProxyHops: 0,
    port: 4100,
    supabasePublishableKey: "sb_publishable_example-key",
    supabaseUrl: "https://example.supabase.co",
  });
});

test("local and selfhost require a CA and expose their TLS host and proxy settings", () => {
  const local = { ...validEnvironment, DEPLOYMENT_MODE: "local", DATABASE_CA_CERT_PATH: "test-ca.crt", SUPABASE_URL: "https://localhost:8444/" };
  assert.deepEqual(readApiConfig(local), {
    deploymentMode: "local", databaseExpectedHost: "localhost", trustProxyHops: 1,
    port: 3000, supabasePublishableKey: validEnvironment.SUPABASE_PUBLISHABLE_KEY, supabaseUrl: "https://localhost:8444",
  });
  assert.equal(readApiConfig({ ...local, DEPLOYMENT_MODE: "selfhost", DATABASE_EXPECTED_HOST: "postgres" }).databaseExpectedHost, "postgres");
  assert.throws(() => readApiConfig({ ...local, DATABASE_CA_CERT_PATH: " " }), /DATABASE_CA_CERT_PATH_REQUIRED/u);
  assert.throws(() => readApiConfig({ ...local, SUPABASE_URL: "http://localhost:8444/" }), /SUPABASE_URL_INVALID/u);
  assert.throws(() => readApiConfig({ ...local, DATABASE_EXPECTED_HOST: " " }), /DATABASE_EXPECTED_HOST_INVALID/u);
  assert.throws(() => readApiConfig({ ...local, DEPLOYMENT_MODE: "invalid" }), /DEPLOYMENT_MODE_INVALID/u);
});

test("validates DNS labels and IP literals for the expected database host", () => {
  const local = { ...validEnvironment, DEPLOYMENT_MODE: "local", DATABASE_CA_CERT_PATH: "test-ca.crt" };
  for (const host of ["db.example.com", "a-b.example", "a".repeat(63), "127.0.0.1", "::1", "2001:db8::1"]) {
    assert.equal(readApiConfig({ ...local, DATABASE_EXPECTED_HOST: host }).databaseExpectedHost, host);
  }
  for (const host of ["a..b", "-a.example", "a-.example", `${"a".repeat(64)}.example`, ".example", "example.", "http://localhost", "2001:db8:::1"]) {
    assert.throws(() => readApiConfig({ ...local, DATABASE_EXPECTED_HOST: host }), /DATABASE_EXPECTED_HOST_INVALID/u);
  }
});

test("rejects missing, legacy or secret-key configuration", () => {
  assert.throws(() => readApiConfig({ ...validEnvironment, SUPABASE_PUBLISHABLE_KEY: undefined }), ApiConfigurationError);
  assert.throws(() => readApiConfig({ ...validEnvironment, SUPABASE_PUBLISHABLE_KEY: "eyJhbGciOiJIUzI1NiJ9.legacy" }), ApiConfigurationError);
  assert.throws(() => readApiConfig({ ...validEnvironment, SUPABASE_PUBLISHABLE_KEY: "sb_secret_private" }), ApiConfigurationError);
});

test("requires an HTTPS URL without embedded credentials or fragments", () => {
  for (const invalidUrl of [
    "http://example.supabase.co",
    "https://user:password@example.supabase.co",
    "https://example.supabase.co/#token",
    "https://example.supabase.co/project-path",
    "https://example.supabase.co/?token=sensitive",
    "not-a-url",
  ]) {
    assert.throws(() => readApiConfig({ ...validEnvironment, SUPABASE_URL: invalidUrl }), ApiConfigurationError);
  }
});

test("rejects ambiguous or out-of-range ports", () => {
  for (const invalidPort of ["0", "65536", "3.5", " 3000", "3000 ", "abc"]) {
    assert.throws(() => readApiConfig({ ...validEnvironment, PORT: invalidPort }), ApiConfigurationError);
  }
});

test("rejects malformed or unbounded publishable keys", () => {
  for (const invalidKey of [
    "sb_publishable_contains whitespace",
    "sb_publishable_contains.dot",
    `sb_publishable_${"a".repeat(1_100)}`,
  ]) {
    assert.throws(() => readApiConfig({ ...validEnvironment, SUPABASE_PUBLISHABLE_KEY: invalidKey }), ApiConfigurationError);
  }
});

test("rate limit policy defaults to bounded, non-proxy-trusting login metering", () => {
  const policy = readRateLimitPolicy({});
  assert.deepEqual(policy, DEFAULT_RATE_LIMIT_POLICY);
  assert.equal(Object.isFrozen(policy), true);
});

test("rate limit policy accepts explicit bounded overrides", () => {
  assert.deepEqual(readRateLimitPolicy({
    RATE_LIMIT_LOGIN_MAX: "5",
    RATE_LIMIT_LOGIN_WINDOW_MS: "30000",
    RATE_LIMIT_MAX_KEYS: "500",
    RATE_LIMIT_TRUST_FORWARDED_FOR: "TRUE",
    RATE_LIMIT_TRUSTED_PROXY_HOPS: "2",
  }), {
    loginMax: 5,
    loginWindowMs: 30_000,
    maxTrackedKeys: 500,
    trustForwardedFor: true,
    trustedProxyHops: 2,
  });
});

test("forwarded-for trust requires a bounded number of trusted proxy hops", () => {
  assert.equal(readRateLimitPolicy({}).trustedProxyHops, 1);
  assert.equal(readRateLimitPolicy({ RATE_LIMIT_TRUSTED_PROXY_HOPS: "3" }).trustedProxyHops, 3);
  for (const hops of ["0", "11", "-1", "1.5", "one"]) {
    assert.throws(() => readRateLimitPolicy({ RATE_LIMIT_TRUSTED_PROXY_HOPS: hops }), ApiConfigurationError);
  }
});

test("rate limit policy rejects malformed or out-of-range values instead of guessing", () => {
  const invalid: NodeJS.ProcessEnv[] = [
    { RATE_LIMIT_LOGIN_MAX: "0" },
    { RATE_LIMIT_LOGIN_MAX: "10001" },
    { RATE_LIMIT_LOGIN_MAX: "3.5" },
    { RATE_LIMIT_LOGIN_WINDOW_MS: "999" },
    { RATE_LIMIT_LOGIN_WINDOW_MS: "3600001" },
    { RATE_LIMIT_MAX_KEYS: "99" },
    { RATE_LIMIT_MAX_KEYS: "1000001" },
    { RATE_LIMIT_TRUST_FORWARDED_FOR: "yes" },
  ];
  for (const environment of invalid) {
    assert.throws(() => readRateLimitPolicy(environment), ApiConfigurationError);
  }
});

test("reads an optional comma-separated CORS origin allowlist and normalizes it", () => {
  const config = readApiConfig({
    ...validEnvironment,
    CORS_ORIGINS: "http://localhost:3000, https://pos.example.com/ , https://pos.example.com",
  });
  assert.deepEqual(config.corsOrigins, ["http://localhost:3000", "https://pos.example.com"]);
  assert.equal("corsOrigins" in readApiConfig(validEnvironment), false);
  assert.equal(readApiConfig({ ...validEnvironment, CORS_ORIGINS: "  " }).corsOrigins, undefined);
  for (const invalid of ["not-a-url", "ftp://example.com", "https://user:pass@example.com", "https://example.com/path", "https://example.com/?token=x"]) {
    assert.throws(() => readApiConfig({ ...validEnvironment, CORS_ORIGINS: invalid }), /CORS_ORIGINS_INVALID/u);
  }
});
