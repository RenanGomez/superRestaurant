import assert from "node:assert/strict";
import test from "node:test";

import { Pool } from "pg";

import {
  buildPostgresPoolConfig,
  DatabaseConfigurationError,
  guardPostgresPool,
  readDatabaseConfig,
  runDatabaseTransaction,
} from "./database.js";
import { readExternalTestDatabaseUrl } from "./operations/local-postgres.js";

const projectRef = "abcdefghijklmnopqrst";
const validEnvironment = Object.freeze({
  DATABASE_CA_CERT_PATH: "C:/private/prod-ca.crt",
  DATABASE_URL: `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
  SUPABASE_URL: `https://${projectRef}.supabase.co`,
});

test("transaction uses one connection and rolls back failed work", async () => {
  const calls: string[] = [];
  let released = false;
  const connection = {
    query: async (sql: string) => { calls.push(sql); return { rows: [] }; },
    release: () => { released = true; },
  };
  await assert.rejects(runDatabaseTransaction(connection, async (database) => {
    await database.query("business write", []);
    await database.query("ledger write", []);
    throw new Error("failure");
  }), /failure/u);
  assert.deepEqual(calls, ["BEGIN ISOLATION LEVEL READ COMMITTED", "business write", "ledger write", "ROLLBACK"]);
  assert.equal(released, true);
});

test("requires a dedicated app_api Supabase connection and strips the driver ssl query", () => {
  const config = readDatabaseConfig(validEnvironment, (path) => {
    assert.equal(path, "C:/private/prod-ca.crt");
    return "TEST CA";
  });

  assert.equal(config.connectionString, `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres`);
  assert.equal(config.caCertificate, "TEST CA");
  assert.ok(Object.isFrozen(config));
});

test("accepts only direct or pooler hosts bound to the configured project ref", () => {
  const direct = readDatabaseConfig({
    ...validEnvironment,
    DATABASE_URL: `postgresql://app_api:private-password@db.${projectRef}.supabase.co:5432/postgres?sslmode=verify-full`,
  }, () => "TEST CA");
  assert.equal(new URL(direct.connectionString).hostname, `db.${projectRef}.supabase.co`);

  for (const databaseUrl of [
    `postgresql://postgres.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    `postgresql://app_api.otherprojectref00000:private-password@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    `postgresql://app_api.${projectRef}:private-password@pooler.supabase.com.evil.test:5432/postgres?sslmode=verify-full`,
    `postgresql://app_api:private-password@db.otherprojectref00000.supabase.co:5432/postgres?sslmode=verify-full`,
  ]) {
    assert.throws(() => readDatabaseConfig({ ...validEnvironment, DATABASE_URL: databaseUrl }, () => "TEST CA"), DatabaseConfigurationError);
  }
});

test("rejects weaker TLS, unexpected URL capabilities and missing private credentials", () => {
  for (const databaseUrl of [
    `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=require`,
    `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres`,
    `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full&application_name=attacker`,
    `postgresql://app_api.${projectRef}@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
    `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/other?sslmode=verify-full`,
    `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres?sslmode=verify-full#fragment`,
  ]) {
    assert.throws(() => readDatabaseConfig({ ...validEnvironment, DATABASE_URL: databaseUrl }, () => "TEST CA"), DatabaseConfigurationError);
  }
});

test("fails closed when the CA cannot be loaded or validated", () => {
  assert.throws(() => readDatabaseConfig(validEnvironment, () => { throw new Error("private path"); }), (error: unknown) => {
    assert.ok(error instanceof DatabaseConfigurationError);
    assert.equal(error.message, "DATABASE_CONFIGURATION_REJECTED");
    assert.equal(error.message.includes("private"), false);
    return true;
  });
  assert.throws(() => readDatabaseConfig(validEnvironment, () => ""), DatabaseConfigurationError);
});

test("guards idle PostgreSQL transport errors without masking query promises", async () => {
  const pool = guardPostgresPool(new Pool());
  try {
    assert.doesNotThrow(() => pool.emit("error", new Error("idle connection terminated")));
    await assert.rejects(pool.query("select 1"), Error);
  } finally {
    await pool.end();
  }
});

test("test database URL is restricted to numeric loopback and never accepted in production", () => {
  const url = "postgresql://postgres:password@127.0.0.1:5432/postgres";
  assert.equal(readDatabaseConfig({ NODE_ENV: "test", SR_TEST_DATABASE_URL: url }).connectionString, url);
  for (const bad of [url.replace("127.0.0.1", "localhost"), url + "?sslmode=disable", url.replace("127.0.0.1", "192.0.2.1")]) {
    assert.throws(() => readDatabaseConfig({ NODE_ENV: "test", SR_TEST_DATABASE_URL: bad }), DatabaseConfigurationError);
  }
  assert.throws(() => readDatabaseConfig({ NODE_ENV: "production", SR_TEST_DATABASE_URL: url }), DatabaseConfigurationError);
});

test("external test cluster requires test mode and a numeric loopback PostgreSQL URL", () => {
  const url = "postgresql://postgres:password@127.0.0.1:5432/postgres";
  assert.equal(readExternalTestDatabaseUrl({ CI: "true", SR_TEST_DATABASE_URL: url }).hostname, "127.0.0.1");
  for (const environment of [
    { SR_TEST_DATABASE_URL: url },
    { CI: "true", SR_TEST_DATABASE_URL: url.replace("127.0.0.1", "localhost") },
    { CI: "true", SR_TEST_DATABASE_URL: url + "?sslmode=disable" },
    { CI: "true", SR_TEST_DATABASE_URL: url.replace("postgres:password", "other:password") },
  ]) assert.throws(() => readExternalTestDatabaseUrl(environment), /LOCAL_DATABASE_URL_REJECTED/u);
});

test("hosted mode remains identical with explicit DEPLOYMENT_MODE=hosted and enforces TLS verify-full without custom servername", () => {
  const config = readDatabaseConfig({ ...validEnvironment, DEPLOYMENT_MODE: "hosted" }, () => "TEST CA");
  assert.equal(config.connectionString, `postgresql://app_api.${projectRef}:private-password@aws-0-region.pooler.supabase.com:5432/postgres`);
  assert.equal(config.caCertificate, "TEST CA");
  assert.equal(config.servername, undefined);

  const poolConfig = buildPostgresPoolConfig(config);
  assert.deepEqual(poolConfig.ssl, { ca: "TEST CA", rejectUnauthorized: true });
});

test("local mode enforces TLS verify-full with local CA, servername=localhost and matching DATABASE_URL host", () => {
  const localEnvironment = {
    DEPLOYMENT_MODE: "local",
    DATABASE_CA_CERT_PATH: "data/ca/root.crt",
    DATABASE_URL: "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=verify-full",
  };
  const config = readDatabaseConfig(localEnvironment, (path) => {
    assert.equal(path, "data/ca/root.crt");
    return "LOCAL CA";
  });

  assert.equal(config.connectionString, "postgresql://sr_api:example-pass@localhost:54322/superrestaurant");
  assert.equal(config.caCertificate, "LOCAL CA");
  assert.equal(config.servername, "localhost");
  assert.ok(Object.isFrozen(config));

  const poolConfig = buildPostgresPoolConfig(config);
  assert.deepEqual(poolConfig.ssl, { ca: "LOCAL CA", rejectUnauthorized: true, servername: "localhost" });
});

test("selfhost mode defaults expected host to postgres and honors explicit DATABASE_EXPECTED_HOST overrides", () => {
  const selfhostConfig = readDatabaseConfig({
    DEPLOYMENT_MODE: "selfhost",
    DATABASE_CA_CERT_PATH: "/etc/certs/ca.crt",
    DATABASE_URL: "postgresql://sr_api:example-pass@postgres:5432/superrestaurant?sslmode=verify-full",
  }, () => "SELFHOST CA");

  assert.equal(selfhostConfig.connectionString, "postgresql://sr_api:example-pass@postgres:5432/superrestaurant");
  assert.equal(selfhostConfig.caCertificate, "SELFHOST CA");
  assert.equal(selfhostConfig.servername, "postgres");
  assert.deepEqual(buildPostgresPoolConfig(selfhostConfig).ssl, {
    ca: "SELFHOST CA",
    rejectUnauthorized: true,
    servername: "postgres",
  });

  const customHostConfig = readDatabaseConfig({
    DEPLOYMENT_MODE: "selfhost",
    DATABASE_CA_CERT_PATH: "/etc/certs/ca.crt",
    DATABASE_EXPECTED_HOST: "db.internal",
    DATABASE_URL: "postgresql://sr_api:example-pass@db.internal:5432/superrestaurant?sslmode=verify-full",
  }, () => "SELFHOST CA");
  assert.equal(customHostConfig.servername, "db.internal");

  const ipv6Config = readDatabaseConfig({
    DEPLOYMENT_MODE: "local",
    DATABASE_CA_CERT_PATH: "data/ca/root.crt",
    DATABASE_EXPECTED_HOST: "::1",
    DATABASE_URL: "postgresql://sr_api:example-pass@[::1]:54322/superrestaurant?sslmode=verify-full",
  }, () => "LOCAL CA");
  assert.equal(ipv6Config.servername, "::1");
});

test("local and selfhost reject host mismatches between DATABASE_URL and DATABASE_EXPECTED_HOST", () => {
  for (const environment of [
    {
      DEPLOYMENT_MODE: "local",
      DATABASE_CA_CERT_PATH: "data/ca/root.crt",
      DATABASE_URL: "postgresql://sr_api:example-pass@127.0.0.1:54322/superrestaurant?sslmode=verify-full",
    },
    {
      DEPLOYMENT_MODE: "local",
      DATABASE_CA_CERT_PATH: "data/ca/root.crt",
      DATABASE_URL: "postgresql://sr_api:example-pass@localhost.evil.test:54322/superrestaurant?sslmode=verify-full",
    },
    {
      DEPLOYMENT_MODE: "selfhost",
      DATABASE_CA_CERT_PATH: "/etc/certs/ca.crt",
      DATABASE_URL: "postgresql://sr_api:example-pass@localhost:5432/superrestaurant?sslmode=verify-full",
    },
    {
      DEPLOYMENT_MODE: "selfhost",
      DATABASE_CA_CERT_PATH: "/etc/certs/ca.crt",
      DATABASE_EXPECTED_HOST: "db.internal",
      DATABASE_URL: "postgresql://sr_api:example-pass@postgres:5432/superrestaurant?sslmode=verify-full",
    },
  ]) {
    assert.throws(
      () => readDatabaseConfig(environment, () => "TEST CA"),
      (error: unknown) => error instanceof DatabaseConfigurationError && error.message === "DATABASE_HOST_MISMATCH",
    );
  }
});

test("local and selfhost fail with DATABASE_CA_CERT_UNREADABLE without leaking paths when CA is missing or unreadable", () => {
  const baseLocal = {
    DEPLOYMENT_MODE: "local",
    DATABASE_URL: "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=verify-full",
  };

  for (const caPath of [undefined, "", "   "]) {
    assert.throws(
      () => readDatabaseConfig({ ...baseLocal, DATABASE_CA_CERT_PATH: caPath }, () => "TEST CA"),
      (error: unknown) => error instanceof DatabaseConfigurationError && error.message === "DATABASE_CA_CERT_UNREADABLE",
    );
  }

  assert.throws(
    () => readDatabaseConfig(
      { ...baseLocal, DATABASE_CA_CERT_PATH: "C:/sensitive-tenant-dir/ca.crt" },
      () => { throw new Error("ENOENT: C:/sensitive-tenant-dir/ca.crt"); },
    ),
    (error: unknown) => {
      assert.ok(error instanceof DatabaseConfigurationError);
      assert.equal(error.message, "DATABASE_CA_CERT_UNREADABLE");
      assert.equal(error.message.includes("sensitive-tenant-dir"), false);
      return true;
    },
  );

  assert.throws(
    () => readDatabaseConfig(
      { ...baseLocal, DATABASE_CA_CERT_PATH: "C:/nonexistent-sensitive-path/missing-ca.crt" },
    ),
    (error: unknown) => {
      assert.ok(error instanceof DatabaseConfigurationError);
      assert.equal(error.message, "DATABASE_CA_CERT_UNREADABLE");
      assert.equal(error.message.includes("nonexistent-sensitive-path"), false);
      return true;
    },
  );

  assert.throws(
    () => readDatabaseConfig(
      { ...baseLocal, DEPLOYMENT_MODE: "selfhost", DATABASE_EXPECTED_HOST: "localhost", DATABASE_CA_CERT_PATH: "/certs/ca.crt" },
      () => "",
    ),
    (error: unknown) => error instanceof DatabaseConfigurationError && error.message === "DATABASE_CA_CERT_UNREADABLE",
  );
});

test("local and selfhost reject weaker TLS, invalid deployment modes, invalid expected hosts and malformed URLs", () => {
  const baseLocal = {
    DEPLOYMENT_MODE: "local",
    DATABASE_CA_CERT_PATH: "data/ca/root.crt",
    DATABASE_URL: "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=verify-full",
  };

  assert.throws(
    () => readDatabaseConfig({ ...baseLocal, DEPLOYMENT_MODE: "staging" }, () => "TEST CA"),
    (error: unknown) => error instanceof DatabaseConfigurationError && error.message === "DEPLOYMENT_MODE_INVALID",
  );

  for (const badHost of [" ", "http://localhost", "bad..host", "-bad.local"]) {
    assert.throws(
      () => readDatabaseConfig({ ...baseLocal, DATABASE_EXPECTED_HOST: badHost }, () => "TEST CA"),
      (error: unknown) => error instanceof DatabaseConfigurationError && error.message === "DATABASE_EXPECTED_HOST_INVALID",
    );
  }

  for (const badUrl of [
    "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=disable",
    "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=require",
    "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=verify-ca",
    "postgresql://sr_api:example-pass@localhost:54322/superrestaurant",
    "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=verify-full&application_name=attacker",
    "postgresql://sr_api@localhost:54322/superrestaurant?sslmode=verify-full",
    "postgresql://sr_api:example-pass@localhost:54322/?sslmode=verify-full",
    "postgresql://sr_api:example-pass@localhost:54322/a/b?sslmode=verify-full",
    "postgresql://sr_api:example-pass@localhost:54322/superrestaurant?sslmode=verify-full#frag",
  ]) {
    assert.throws(() => readDatabaseConfig({ ...baseLocal, DATABASE_URL: badUrl }, () => "TEST CA"), DatabaseConfigurationError);
  }
});
