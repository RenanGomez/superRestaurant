import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import { assertLocalConfirmation, listMigrationNames, LocalPostgres, readMigration, repositoryRoot } from "./local-postgres.js";
import { extractMigrationBody } from "./schema-verification.js";

// Rollback-only, fully local verification of the marketing-consent-setting candidate migration. No env
// URLs/PGHOST, remote configuration, services or global installation. Each invocation owns a
// brand-new disposable cluster and stops it in `finally`; nothing here ever touches Supabase or a
// shared database. No recursive deletion, DROP DATABASE or remote migrations.
const marker = "LOCAL_MARKETING_CONSENT_SETTING_ONLY";
const root = repositoryRoot;
const local = new LocalPostgres({ marker, databasePrefix: "superrestaurant_marketing_consent", authUsersExtraColumns: ", raw_user_meta_data jsonb" });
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

const SIGNATURES = [
  "app_private.read_marketing_consent_setting(uuid,jsonb)",
  "app_private.set_marketing_consent_setting(uuid,jsonb)",
  "app_private.record_customer_consent(uuid,jsonb)",
] as const;

try {
  assertLocalConfirmation();
  await local.start((next) => { stage = next; });
  const admin = local.admin;
  const names = listMigrationNames();
  const candidateName = "20261228000100_marketing_consent_setting.sql";
  const candidateIndex = names.indexOf(candidateName);
  if (candidateIndex < 1) throw new Error("LOCAL_CANDIDATE_MIGRATION_REJECTED");
  const priorNames = names.slice(0, candidateIndex);
  const actorId = randomUUID();
  stage = "apply_prior_migrations";
  await local.applyMigrations(priorNames);
  await admin.query("INSERT INTO auth.users(id,email) VALUES($1,'local-marketing-consent@invalid.test')", [actorId]);

  stage = "baseline";
  await admin.query("BEGIN READ ONLY");
  let baseline;
  try {
    baseline = (await admin.query(SUMMARY_SQL)).rows[0];
  } finally { await admin.query("ROLLBACK"); }

  const candidateSql = readMigration(candidateName);
  const invariantFiles = ["marketing_consent_setting_invariants.sql", "customer_consents_invariants.sql"]
    .map((name) => readFileSync(join(root, "supabase", "tests", name), "utf8"));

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
    const tablePrivileges = await admin.query(`select bool_or(has_table_privilege(role_name, 'app.marketing_consent_setting_events', privilege)) as allowed
      from unnest(array['app_api','authenticated','anon','service_role']) role_name
      cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) privilege`);
    assert.equal(tablePrivileges.rows[0]?.allowed, false);
    for (const invariantsSql of invariantFiles) {
      await admin.query("SAVEPOINT invariant_file");
      await admin.query(extractMigrationBody(invariantsSql));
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
  assert.deepEqual(baseline, postcheck);
  assert.deepEqual(migrated, { ...baseline, securedTables: baseline.securedTables + 1,
    securityDefinerFunctions: baseline.securityDefinerFunctions + 2 });

  stage = "concurrency";
  await local.applyMigrations([candidateName]);
  await verifyConcurrency(actorId);

  process.stdout.write(`${JSON.stringify({
    stage: "marketing_consent_setting_rollback", status: "ok", runId,
    priorMigrationsApplied: priorNames.length, baseline, migrated, postcheck, concurrency: "ok",
  })}\n`);
} catch (error: unknown) {
  failed = true;
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const localInvariant = typeof error === "object" && error !== null && "message" in error
    && typeof error.message === "string" && /^[A-Z_]+$/u.test(error.message) ? error.message : undefined;
  const detail = typeof error === "object" && error !== null && "detail" in error ? error.detail : undefined;
  const constraint = typeof error === "object" && error !== null && "constraint" in error ? error.constraint : undefined;
  const message = error instanceof Error ? error.message : undefined;
  process.stderr.write(`${JSON.stringify({ stage, status: "failed", code: "LOCAL_MARKETING_CONSENT_SETTING_FAILED",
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

/** Real two-session races on committed fixtures; the disposable database is discarded afterwards. */
async function verifyConcurrency(actorId: string): Promise<void> {
  const restaurantId = randomUUID();
  const customerId = randomUUID();
  const branches = [randomUUID(), randomUUID()] as const;
  await local.admin.query("INSERT INTO app.restaurants(id,name,time_zone) VALUES($1,'Race','America/Hermosillo')", [restaurantId]);
  for (const [index, branchId] of branches.entries()) {
    const membershipId = randomUUID();
    await local.admin.query("INSERT INTO app.branches(id,restaurant_id,name) VALUES($1,$2,$3)", [branchId, restaurantId, `Race ${index}`]);
    await local.admin.query("INSERT INTO app.memberships(id,user_id,restaurant_id,branch_id,granted_by) VALUES($1,$2,$3,$4,$2)", [membershipId, actorId, restaurantId, branchId]);
    await local.admin.query("INSERT INTO app.membership_role_grants(membership_id,role_code,granted_by) VALUES($1,'owner',$2)", [membershipId, actorId]);
  }
  await local.admin.query("INSERT INTO app.customers(id,restaurant_id,display_name,created_by,updated_by) VALUES($1,$2,'Race',$3,$3)", [customerId, restaurantId, actorId]);

  const setting = (enabled: boolean, branchId: string = branches[0]): string => JSON.stringify({
    schemaVersion: 1, scope: { restaurantId, branchId }, enabled, eventId: randomUUID(),
    idempotencyKey: randomUUID(), deviceId: randomUUID(), occurredAt: new Date().toISOString(),
  });
  const grant = (): string => JSON.stringify({
    schemaVersion: 1, restaurantId, customerId, channel: "marketing_email", state: "granted", deviceId: randomUUID(),
    occurredAt: new Date().toISOString(), idempotencyKey: randomUUID(), textVersion: "1", textHash: "a".repeat(64),
  });
  const first = new Client({ connectionString: local.adminUrl, statement_timeout: 20_000 });
  const second = new Client({ connectionString: local.adminUrl, statement_timeout: 20_000 });
  const call = async (client: Client, name: "record_customer_consent" | "set_marketing_consent_setting", payload: string): Promise<Record<string, unknown>> =>
    (await client.query(`select app_private.${name}($1::uuid,$2::jsonb) as result`, [actorId, payload])).rows[0].result;
  /** Runs `held` inside an open transaction, proves `waiting` blocks on it, then commits. */
  const race = async (held: () => Promise<Record<string, unknown>>, waiting: () => Promise<Record<string, unknown>>): Promise<readonly [Record<string, unknown>, Record<string, unknown>]> => {
    const pid = (await second.query("select pg_backend_pid() as pid")).rows[0].pid as number;
    await first.query("BEGIN");
    const heldResult = await held();
    const pending = waiting();
    pending.catch(() => undefined);
    let blocked = false;
    for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
      blocked = (await local.admin.query("select cardinality(pg_blocking_pids($1)) > 0 as blocked", [pid])).rows[0].blocked as boolean;
      if (!blocked) await new Promise((done) => setTimeout(done, 50));
    }
    await first.query("COMMIT");
    const waitingResult = await pending;
    assert.equal(blocked, true);
    return [heldResult, waitingResult];
  };
  try {
    await first.connect();
    await second.connect();
    assert.equal((await call(first, "set_marketing_consent_setting", setting(true))).enabled, true);

    // Grant first: the switch waits for the grant to commit.
    const [granted, disabled] = await race(
      () => call(first, "record_customer_consent", grant()),
      () => call(second, "set_marketing_consent_setting", setting(false)),
    );
    assert.equal(granted.status, "ok");
    assert.equal(disabled.enabled, false);

    // Switch first: a grant that started while it was still on sees it off.
    assert.equal((await call(first, "set_marketing_consent_setting", setting(true))).enabled, true);
    const [off, rejected] = await race(
      () => call(first, "set_marketing_consent_setting", setting(false)),
      () => call(second, "record_customer_consent", grant()),
    );
    assert.equal(off.enabled, false);
    assert.deepEqual(rejected, { status: "disabled" });

    // Same command twice at once: applied once and replayed once.
    const command = setting(true);
    const [applied, replayed] = await race(
      () => call(first, "set_marketing_consent_setting", command),
      () => call(second, "set_marketing_consent_setting", command),
    );
    assert.equal(applied.replayed, false);
    assert.equal(replayed.replayed, true);

    // Two branches at once serialize without deadlock.
    await Promise.all([first, second].map(async (client, index) => {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        assert.equal((await call(client, "set_marketing_consent_setting", setting(index === 0, branches[index]))).replayed, false);
      }
    }));
    const consents = await local.admin.query("select count(*)::integer as total from app.customer_consents where restaurant_id=$1", [restaurantId]);
    assert.equal(consents.rows[0].total, 1);
  } finally {
    await first.end();
    await second.end();
  }
}
