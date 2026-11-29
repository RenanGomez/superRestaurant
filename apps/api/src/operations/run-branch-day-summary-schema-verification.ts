import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { extractMigrationBody } from "./schema-verification.js";

// Rollback-only, fully local verification of the branch-day-summary candidate migration. No env
// URLs/PGHOST, remote configuration, services or global installation. Each invocation owns a
// brand-new disposable cluster and stops it in `finally`; nothing here ever touches Supabase or a
// shared database. No recursive deletion, DROP DATABASE or remote migrations.
const marker = "LOCAL_BRANCH_DAY_SUMMARY_ONLY";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const cache = join(root, ".cache", "postgres-local");
const binaries = join(cache, "pgsql", "bin");
const runId = randomUUID().replaceAll("-", "");
const runDirectory = join(cache, runId);
const data = join(runDirectory, "data");
const passwordFile = join(runDirectory, "password.tmp");
const database = `superrestaurant_branch_day_summary_${runId}`;
let clusterCreated = false;
let started = false;
let stopped = true;
let admin: Client | undefined;
let stage = "configuration";
let failed = false;

const SUMMARY_SQL = `select
  (select count(*)::integer from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='app' and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity) as "securedTables",
  (select count(*)::integer from pg_catalog.pg_policies where schemaname='app') as policies,
  (select count(*)::integer from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('app_rls','app_private') and p.prosecdef) as "securityDefinerFunctions"`;

const READER_SIGNATURE = "app_private.read_branch_day_summary(uuid,jsonb)";
const READER_SQL = `select
  to_regprocedure('${READER_SIGNATURE}') is not null as "hasReader",
  has_function_privilege('app_api','${READER_SIGNATURE}','EXECUTE') as "readerApi",
  has_function_privilege('authenticated','${READER_SIGNATURE}','EXECUTE') as "readerAuthenticated",
  has_function_privilege('anon','${READER_SIGNATURE}','EXECUTE') as "readerAnon",
  has_function_privilege('service_role','${READER_SIGNATURE}','EXECUTE') as "readerServiceRole"`;

const RANGE_SIGNATURE = "app_private.read_branch_range_summary(uuid,jsonb)";
const RANGE_SQL = `select
  to_regprocedure('${RANGE_SIGNATURE}') is not null as "hasReader",
  has_function_privilege('app_api','${RANGE_SIGNATURE}','EXECUTE') as "readerApi",
  has_function_privilege('authenticated','${RANGE_SIGNATURE}','EXECUTE') as "readerAuthenticated",
  has_function_privilege('anon','${RANGE_SIGNATURE}','EXECUTE') as "readerAnon",
  has_function_privilege('service_role','${RANGE_SIGNATURE}','EXECUTE') as "readerServiceRole"`;

const DASHBOARD_SIGNATURE = "app_private.read_branch_operational_dashboard(uuid,jsonb)";
const DASHBOARD_SQL = `select
  to_regprocedure('${DASHBOARD_SIGNATURE}') is not null as "hasReader",
  has_function_privilege('app_api','${DASHBOARD_SIGNATURE}','EXECUTE') as "readerApi",
  has_function_privilege('authenticated','${DASHBOARD_SIGNATURE}','EXECUTE') as "readerAuthenticated",
  has_function_privilege('anon','${DASHBOARD_SIGNATURE}','EXECUTE') as "readerAnon",
  has_function_privilege('service_role','${DASHBOARD_SIGNATURE}','EXECUTE') as "readerServiceRole"`;

const KITCHEN_TIMES_SIGNATURE = "app_private.read_branch_kitchen_times(uuid,jsonb)";
const KITCHEN_TIMES_SQL = `select
  to_regprocedure('${KITCHEN_TIMES_SIGNATURE}') is not null as "hasReader",
  has_function_privilege('app_api','${KITCHEN_TIMES_SIGNATURE}','EXECUTE') as "readerApi",
  has_function_privilege('authenticated','${KITCHEN_TIMES_SIGNATURE}','EXECUTE') as "readerAuthenticated",
  has_function_privilege('anon','${KITCHEN_TIMES_SIGNATURE}','EXECUTE') as "readerAnon",
  has_function_privilege('service_role','${KITCHEN_TIMES_SIGNATURE}','EXECUTE') as "readerServiceRole"`;

const CUSTOMER_SEGMENTS_SIGNATURE = "app_private.list_customer_segments(uuid,jsonb)";
const CUSTOMER_SEGMENTS_SQL = `select
  to_regprocedure('${CUSTOMER_SEGMENTS_SIGNATURE}') is not null as "hasReader",
  has_function_privilege('app_api','${CUSTOMER_SEGMENTS_SIGNATURE}','EXECUTE') as "readerApi",
  has_function_privilege('authenticated','${CUSTOMER_SEGMENTS_SIGNATURE}','EXECUTE') as "readerAuthenticated",
  has_function_privilege('anon','${CUSTOMER_SEGMENTS_SIGNATURE}','EXECUTE') as "readerAnon",
  has_function_privilege('service_role','${CUSTOMER_SEGMENTS_SIGNATURE}','EXECUTE') as "readerServiceRole"`;

function executable(name: string): string {
  const path = realpathSync(join(binaries, `${name}.exe`));
  if (!path.toLowerCase().startsWith(`${realpathSync(cache).toLowerCase()}\\`)) throw new Error("LOCAL_BINARY_PATH_REJECTED");
  return path;
}
function run(name: string, args: readonly string[]): void {
  const result = spawnSync(executable(name), [...args], { windowsHide: true, timeout: 60_000, stdio: "ignore" });
  if (result.status !== 0 || result.error !== undefined) throw new Error("LOCAL_PROCESS_FAILED");
}
async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((ok, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ok); });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("LOCAL_PORT_REJECTED");
  await new Promise<void>((ok, reject) => server.close((error) => error === undefined ? ok() : reject(error)));
  return address.port;
}

try {
  if (process.platform !== "win32" || process.argv.slice(2).join(" ") !== "--local-disposable-only") throw new Error("LOCAL_CONFIRMATION_REQUIRED");
  const version = spawnSync(executable("postgres"), ["--version"], { windowsHide: true, encoding: "utf8", timeout: 5000 });
  if (version.status !== 0 || !/^postgres \(PostgreSQL\) 17\./u.test(version.stdout.trim())) throw new Error("LOCAL_PG17_REQUIRED");
  mkdirSync(runDirectory, { recursive: true });
  const password = randomBytes(32).toString("base64url");
  writeFileSync(passwordFile, password, { flag: "wx" });
  const port = await availablePort();
  stage = "initdb";
  run("initdb", ["-D", data, "-U", "postgres", "--auth-host=scram-sha-256", "--auth-local=scram-sha-256",
    "--pwfile", passwordFile, "--encoding=UTF8", "--locale=C"]);
  clusterCreated = true;
  unlinkSync(passwordFile);
  stage = "start";
  stopped = false;
  run("pg_ctl", ["-D", data, "-l", join(runDirectory, "postgres.log"), "-o", `-h 127.0.0.1 -p ${port}`, "-w", "-t", "30", "start"]);
  started = true;
  const config = { host: "127.0.0.1" as const, port, user: "postgres", password,
    connectionTimeoutMillis: 5000, query_timeout: 30_000, statement_timeout: 30_000 };
  stage = "bootstrap";
  admin = new Client({ ...config, database: "postgres" });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${database}"`);
  await admin.end();
  admin = new Client({ ...config, database });
  await admin.connect();
  // Minimal LOCAL Auth shim supplies FK targets only; no Auth provider is simulated.
  await admin.query(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY, email text, deleted_at timestamptz, raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';`);
  const migrations = join(root, "supabase", "migrations");
  const names = readdirSync(migrations).filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/u.test(name)).sort();
  const candidateName = "20261007000500_branch_day_summary.sql";
  const candidateIndex = names.indexOf(candidateName);
  if (candidateIndex < 1) throw new Error("LOCAL_CANDIDATE_MIGRATION_REJECTED");
  const priorNames = names.slice(0, candidateIndex);
  const actorId = randomUUID();
  stage = "apply_prior_migrations";
  for (const name of priorNames) await admin.query(readFileSync(join(migrations, name), "utf8"));
  await admin.query("INSERT INTO auth.users(id,email) VALUES($1,'local-branch-day-summary@invalid.test')", [actorId]);

  stage = "baseline";
  await admin.query("BEGIN READ ONLY");
  let baseline;
  try {
    baseline = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  const candidateSql = readFileSync(join(migrations, candidateName), "utf8");
  // Applies the additive sql-average-ticket migration right after the candidate in the same rollback transaction.
  const averageTicketMigrationPath = join(migrations, "20261128000100_branch_day_summary_average_ticket.sql");
  if (!existsSync(averageTicketMigrationPath)) throw new Error("LOCAL_AVERAGE_TICKET_MIGRATION_MISSING");
  const averageTicketSql = readFileSync(averageTicketMigrationPath, "utf8");
  const rangeSummaryMigrationPath = join(migrations, "20261129000100_branch_range_summary.sql");
  if (!existsSync(rangeSummaryMigrationPath)) throw new Error("LOCAL_RANGE_SUMMARY_MIGRATION_MISSING");
  const rangeSummarySql = readFileSync(rangeSummaryMigrationPath, "utf8");
  const invariantsSql = readFileSync(join(root, "supabase", "tests", "branch_day_summary_invariants.sql"), "utf8");
  const averageTicketInvariantsSql = readFileSync(
    join(root, "supabase", "tests", "branch_day_summary_average_ticket_invariants.sql"),
    "utf8",
  );
  const rangeSummaryInvariantsSql = readFileSync(
    join(root, "supabase", "tests", "branch_range_summary_invariants.sql"),
    "utf8",
  );
  // Regression: the payment and cash reports that share the tables are untouched by this additive candidate.
  const regressionSql = ["cash_transfer_method_invariants.sql"]
    .map((name) => readFileSync(join(root, "supabase", "tests", name), "utf8"));

  stage = "migrated";
  await admin.query("BEGIN");
  let migrated;
  let migrationFailure: unknown;
  try {
    await admin.query(extractMigrationBody(candidateSql));
    // Historical branch_day_summary invariants run right after 20261007000500 (same point in history as CI).
    await admin.query("SAVEPOINT invariant_file");
    await admin.query(extractMigrationBody(invariantsSql));
    await admin.query("ROLLBACK TO SAVEPOINT invariant_file");
    await admin.query(extractMigrationBody(averageTicketSql));
    await admin.query(extractMigrationBody(rangeSummarySql));
    migrated = (await admin.query(SUMMARY_SQL)).rows[0];
    // Only app_api executes the day and range readers; nobody else (and no client role) can.
    assert.deepEqual((await admin.query(READER_SQL)).rows[0], {
      hasReader: true, readerApi: true, readerAuthenticated: false, readerAnon: false, readerServiceRole: false,
    });
    assert.deepEqual((await admin.query(RANGE_SQL)).rows[0], {
      hasReader: true, readerApi: true, readerAuthenticated: false, readerAnon: false, readerServiceRole: false,
    });
    // An unknown actor/scope is denied, never an error or data; the range index the reader relies on exists.
    const unknown = await admin.query(
      "select app_private.read_branch_day_summary($1::uuid,$2::jsonb) as result",
      [actorId, JSON.stringify({ schemaVersion: 1, scope: { restaurantId: actorId, branchId: actorId }, date: "2026-10-05" })]);
    assert.deepEqual(unknown.rows[0]?.result, { status: "denied" });
    const unknownRange = await admin.query(
      "select app_private.read_branch_range_summary($1::uuid,$2::jsonb) as result",
      [actorId, JSON.stringify({
        schemaVersion: 1, scope: { restaurantId: actorId, branchId: actorId }, from: "2026-10-05", to: "2026-10-07",
      })]);
    assert.deepEqual(unknownRange.rows[0]?.result, { status: "denied" });
    assert.equal((await admin.query("select to_regclass('app.payments_branch_captured_idx') is not null as present")).rows[0]?.present, true);
    // Each file defines its own pg_temp helpers: isolate them with a savepoint so names cannot collide.
    for (const sql of [averageTicketInvariantsSql, rangeSummaryInvariantsSql, ...regressionSql]) {
      await admin.query("SAVEPOINT invariant_file");
      await admin.query(extractMigrationBody(sql));
      await admin.query("ROLLBACK TO SAVEPOINT invariant_file");
    }
  } catch (error: unknown) {
    migrationFailure = error;
  } finally { await admin.query("ROLLBACK"); }

  stage = "postcheck";
  await admin.query("BEGIN READ ONLY");
  let postcheck;
  try {
    postcheck = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  if (migrationFailure !== undefined) { stage = "migrated"; throw migrationFailure; }
  // The day and range candidates add exactly two SECURITY DEFINER functions and no table or policy.
  assert.deepEqual(baseline, postcheck);
  assert.deepEqual(migrated, { ...baseline, securityDefinerFunctions: baseline.securityDefinerFunctions + 2 });

  // Apply all migrations prior to the operational dashboard candidate (including inventory alerts),
  // then verify 20261130000100_branch_operational_dashboard.sql in its own rollback transaction.
  const dashboardCandidateName = "20261130000100_branch_operational_dashboard.sql";
  const dashboardCandidateIndex = names.indexOf(dashboardCandidateName);
  if (dashboardCandidateIndex <= candidateIndex) throw new Error("LOCAL_DASHBOARD_MIGRATION_MISSING");
  const interveningNames = names.slice(candidateIndex, dashboardCandidateIndex);
  stage = "apply_intervening_migrations";
  for (const name of interveningNames) await admin.query(readFileSync(join(migrations, name), "utf8"));

  stage = "dashboard_baseline";
  await admin.query("BEGIN READ ONLY");
  let dashboardBaseline;
  try {
    dashboardBaseline = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  const dashboardSql = readFileSync(join(migrations, dashboardCandidateName), "utf8");
  const dashboardInvariantsSql = readFileSync(
    join(root, "supabase", "tests", "branch_operational_dashboard_invariants.sql"),
    "utf8",
  );

  stage = "dashboard_migrated";
  await admin.query("BEGIN");
  let dashboardMigrated;
  let dashboardFailure: unknown;
  try {
    await admin.query(extractMigrationBody(dashboardSql));
    dashboardMigrated = (await admin.query(SUMMARY_SQL)).rows[0];
    assert.deepEqual((await admin.query(DASHBOARD_SQL)).rows[0], {
      hasReader: true, readerApi: true, readerAuthenticated: false, readerAnon: false, readerServiceRole: false,
    });
    assert.deepEqual((await admin.query(KITCHEN_TIMES_SQL)).rows[0], {
      hasReader: true, readerApi: true, readerAuthenticated: false, readerAnon: false, readerServiceRole: false,
    });
    const unknownDashboard = await admin.query(
      "select app_private.read_branch_operational_dashboard($1::uuid,$2::jsonb) as result",
      [actorId, JSON.stringify({ schemaVersion: 1, scope: { restaurantId: actorId, branchId: actorId }, date: "2026-10-07" })],
    );
    assert.deepEqual(unknownDashboard.rows[0]?.result, { status: "denied" });
    const unknownKitchen = await admin.query(
      "select app_private.read_branch_kitchen_times($1::uuid,$2::jsonb) as result",
      [actorId, JSON.stringify({ schemaVersion: 1, scope: { restaurantId: actorId, branchId: actorId }, date: "2026-10-07" })],
    );
    assert.deepEqual(unknownKitchen.rows[0]?.result, { status: "denied" });
    assert.equal(
      (await admin.query("select to_regclass('app.kds_events_branch_received_idx') is not null as present")).rows[0]?.present,
      true,
    );
    await admin.query("SAVEPOINT invariant_file");
    await admin.query(extractMigrationBody(dashboardInvariantsSql));
    await admin.query("ROLLBACK TO SAVEPOINT invariant_file");
  } catch (error: unknown) {
    dashboardFailure = error;
  } finally { await admin.query("ROLLBACK"); }

  stage = "dashboard_postcheck";
  await admin.query("BEGIN READ ONLY");
  let dashboardPostcheck;
  try {
    dashboardPostcheck = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  if (dashboardFailure !== undefined) { stage = "dashboard_migrated"; throw dashboardFailure; }
  // The dashboard candidate adds exactly two SECURITY DEFINER functions and no table or policy.
  assert.deepEqual(dashboardBaseline, dashboardPostcheck);
  assert.deepEqual(dashboardMigrated, {
    ...dashboardBaseline,
    securityDefinerFunctions: dashboardBaseline.securityDefinerFunctions + 2,
  });

  // Apply migrations up to the customer segments candidate, then verify 20261201000100_customer_segments.sql
  // in its own rollback transaction (+1 SECURITY DEFINER function, no table or policy).
  const segmentsCandidateName = "20261201000100_customer_segments.sql";
  const segmentsCandidateIndex = names.indexOf(segmentsCandidateName);
  if (segmentsCandidateIndex <= dashboardCandidateIndex) throw new Error("LOCAL_CUSTOMER_SEGMENTS_MIGRATION_MISSING");
  const segmentsInterveningNames = names.slice(dashboardCandidateIndex, segmentsCandidateIndex);
  stage = "apply_segments_intervening_migrations";
  for (const name of segmentsInterveningNames) await admin.query(readFileSync(join(migrations, name), "utf8"));

  stage = "segments_baseline";
  await admin.query("BEGIN READ ONLY");
  let segmentsBaseline;
  try {
    segmentsBaseline = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  const segmentsSql = readFileSync(join(migrations, segmentsCandidateName), "utf8");
  const segmentsInvariantsSql = readFileSync(
    join(root, "supabase", "tests", "customer_segments_invariants.sql"),
    "utf8",
  );

  stage = "segments_migrated";
  await admin.query("BEGIN");
  let segmentsMigrated;
  let segmentsFailure: unknown;
  try {
    await admin.query(extractMigrationBody(segmentsSql));
    segmentsMigrated = (await admin.query(SUMMARY_SQL)).rows[0];
    assert.deepEqual((await admin.query(CUSTOMER_SEGMENTS_SQL)).rows[0], {
      hasReader: true, readerApi: true, readerAuthenticated: false, readerAnon: false, readerServiceRole: false,
    });
    const unknownSegments = await admin.query(
      "select app_private.list_customer_segments($1::uuid,$2::jsonb) as result",
      [actorId, JSON.stringify({
        branchId: actorId, from: "2026-10-01", restaurantId: actorId, schemaVersion: 1, to: "2026-10-31",
      })],
    );
    assert.deepEqual(unknownSegments.rows[0]?.result, { status: "denied" });
    assert.equal(
      (await admin.query("select to_regclass('app.order_fulfillment_snapshots_restaurant_customer_idx') is not null as present")).rows[0]?.present,
      true,
    );
    await admin.query("SAVEPOINT invariant_file");
    await admin.query(extractMigrationBody(segmentsInvariantsSql));
    await admin.query("ROLLBACK TO SAVEPOINT invariant_file");
  } catch (error: unknown) {
    segmentsFailure = error;
  } finally { await admin.query("ROLLBACK"); }

  stage = "segments_postcheck";
  await admin.query("BEGIN READ ONLY");
  let segmentsPostcheck;
  try {
    segmentsPostcheck = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  if (segmentsFailure !== undefined) { stage = "segments_migrated"; throw segmentsFailure; }
  assert.deepEqual(segmentsBaseline, segmentsPostcheck);
  assert.deepEqual(segmentsMigrated, {
    ...segmentsBaseline,
    securityDefinerFunctions: segmentsBaseline.securityDefinerFunctions + 1,
  });

  process.stdout.write(`${JSON.stringify({
    stage: "branch_day_summary_rollback", status: "ok", runId,
    priorMigrationsApplied: priorNames.length, baseline, migrated, postcheck,
    dashboardBaseline, dashboardMigrated, dashboardPostcheck,
    segmentsBaseline, segmentsMigrated, segmentsPostcheck,
  })}\n`);
} catch (error: unknown) {
  failed = true;
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const localInvariant = typeof error === "object" && error !== null && "message" in error
    && typeof error.message === "string" && /^[A-Z_]+$/u.test(error.message) ? error.message : undefined;
  const detail = typeof error === "object" && error !== null && "detail" in error ? error.detail : undefined;
  const constraint = typeof error === "object" && error !== null && "constraint" in error ? error.constraint : undefined;
  const message = error instanceof Error ? error.message : undefined;
  process.stderr.write(`${JSON.stringify({ stage, status: "failed", code: "LOCAL_BRANCH_DAY_SUMMARY_FAILED",
    ...(typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? { sqlState: code } : {}),
    ...(localInvariant === undefined ? {} : { invariant: localInvariant }),
    detail, constraint, message, where: typeof error === "object" && error !== null && "where" in error ? error.where : undefined, position: typeof error === "object" && error !== null && "position" in error ? error.position : undefined })}\n`);
} finally {
  try { await admin?.end(); } catch { failed = true; }
  if (clusterCreated) {
    try { run("pg_ctl", ["-D", data, "-m", "fast", "-w", "-t", "30", "stop"]); started = false; stopped = true; }
    catch { if (started || stage === "start") failed = true; }
  }
  try { if (existsSync(passwordFile)) unlinkSync(passwordFile); } catch { failed = true; }
  process.stdout.write(`${JSON.stringify({ stage: "local_cleanup", status: failed ? "failed" : "ok", stopped, runId, marker })}\n`);
  if (failed) process.exitCode = 1;
}
