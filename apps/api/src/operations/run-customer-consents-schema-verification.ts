import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertLocalConfirmation, listMigrationNames, LocalPostgres, readMigration, repositoryRoot } from "./local-postgres.js";
import { extractMigrationBody } from "./schema-verification.js";

// Rollback-only, fully local verification of the customer-consents candidate migration. No env
// URLs/PGHOST, remote configuration, services or global installation. Each invocation owns a
// brand-new disposable cluster and stops it in `finally`; nothing here ever touches Supabase or a
// shared database. No recursive deletion, DROP DATABASE or remote migrations.
const marker = "LOCAL_CUSTOMER_CONSENTS_ONLY";
const root = repositoryRoot;
const local = new LocalPostgres({ marker, databasePrefix: "superrestaurant_customer_consents", authUsersExtraColumns: ", raw_user_meta_data jsonb" });
const runId = local.runId;
let stopped = true;
let stage = "configuration";
let failed = false;

const SUMMARY_SQL = `select
  (select count(*)::integer from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
    where n.nspname='app' and c.relkind='r' and c.relrowsecurity and c.relforcerowsecurity) as "securedTables",
  (select count(*)::integer from pg_catalog.pg_policies where schemaname='app') as policies,
  (select count(*)::integer from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('app_rls','app_private') and p.prosecdef) as "securityDefinerFunctions"`;

const SIGNATURES = ["app_private.record_customer_consent(uuid,jsonb)", "app_private.read_customer_consent_state(uuid,jsonb)"] as const;

try {
  assertLocalConfirmation();
  await local.start((next) => { stage = next; });
  const admin = local.admin;
  const names = listMigrationNames();
  const candidateName = "20261202000100_customer_consents.sql";
  const candidateIndex = names.indexOf(candidateName);
  if (candidateIndex < 1) throw new Error("LOCAL_CANDIDATE_MIGRATION_REJECTED");
  const priorNames = names.slice(0, candidateIndex);
  if (names[candidateIndex - 1] !== "20261201000100_customer_segments.sql") throw new Error("LOCAL_MIGRATION_SET_REJECTED");
  const actorId = randomUUID();
  stage = "apply_prior_migrations";
  await local.applyMigrations(priorNames);
  await admin.query("INSERT INTO auth.users(id,email) VALUES($1,'local-customer-consents@invalid.test')", [actorId]);

  stage = "baseline";
  await admin.query("BEGIN READ ONLY");
  let baseline;
  try {
    baseline = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  const candidateSql = readMigration(candidateName);
  const invariantsSql = readFileSync(join(root, "supabase", "tests", "customer_consents_invariants.sql"), "utf8");

  stage = "migrated";
  await admin.query("BEGIN");
  let migrated;
  let migrationFailure: unknown;
  try {
    await admin.query(extractMigrationBody(candidateSql));
    migrated = (await admin.query(SUMMARY_SQL)).rows[0];
    for (const signature of SIGNATURES) {
      const privileges = await admin.query(`select
        to_regprocedure($1) is not null as present,
        has_function_privilege('app_api',$1,'EXECUTE') as api,
        has_function_privilege('authenticated',$1,'EXECUTE') as authenticated,
        has_function_privilege('anon',$1,'EXECUTE') as anon,
        has_function_privilege('service_role',$1,'EXECUTE') as service_role`, [signature]);
      assert.deepEqual(privileges.rows[0], { present: true, api: true, authenticated: false, anon: false, service_role: false });
    }
    const tablePrivileges = await admin.query(`select bool_or(has_table_privilege(role_name, 'app.customer_consents', privilege)) as allowed
      from unnest(array['app_api','authenticated','anon','service_role']) role_name
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege`);
    assert.equal(tablePrivileges.rows[0]?.allowed, false);
    await admin.query("SAVEPOINT invariant_file");
    await admin.query(extractMigrationBody(invariantsSql));
    await admin.query("ROLLBACK TO SAVEPOINT invariant_file");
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
  assert.deepEqual(baseline, postcheck);
  assert.deepEqual(migrated, { ...baseline, securedTables: baseline.securedTables + 1,
    securityDefinerFunctions: baseline.securityDefinerFunctions + 2 });

  process.stdout.write(`${JSON.stringify({
    stage: "customer_consents_rollback", status: "ok", runId,
    priorMigrationsApplied: priorNames.length, baseline, migrated, postcheck,
  })}\n`);
} catch (error: unknown) {
  failed = true;
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const localInvariant = typeof error === "object" && error !== null && "message" in error
    && typeof error.message === "string" && /^[A-Z_]+$/u.test(error.message) ? error.message : undefined;
  const detail = typeof error === "object" && error !== null && "detail" in error ? error.detail : undefined;
  const constraint = typeof error === "object" && error !== null && "constraint" in error ? error.constraint : undefined;
  const message = error instanceof Error ? error.message : undefined;
  process.stderr.write(`${JSON.stringify({ stage, status: "failed", code: "LOCAL_CUSTOMER_CONSENTS_FAILED",
    ...(typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code) ? { sqlState: code } : {}),
    ...(localInvariant === undefined ? {} : { invariant: localInvariant }),
    detail, constraint, message, where: typeof error === "object" && error !== null && "where" in error ? error.where : undefined, position: typeof error === "object" && error !== null && "position" in error ? error.position : undefined })}\n`);
} finally {
  const cleanup = await local.stop();
  stopped = cleanup.stopped;
  if (cleanup.failed) failed = true;
  process.stdout.write(`${JSON.stringify({ stage: "local_cleanup", status: failed ? "failed" : "ok", stopped, runId, marker })}\n`);
  if (failed) process.exitCode = 1;
}
