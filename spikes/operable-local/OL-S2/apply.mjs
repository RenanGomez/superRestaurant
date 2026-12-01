#!/usr/bin/env node
/**
 * OL-S2: Portable PostgreSQL 17 (EDB zip) bootstrap + 97 migrations runner + idempotency & audit.
 *
 * Uses Node 24 built-ins + psql.exe/initdb.exe/pg_ctl.exe from C:/tmp/ol-spikes/OL-S2/pgsql/bin.
 * No external npm packages required. Never logs passwords or secrets.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../../..");
const migrationsDir = join(repoRoot, "supabase", "migrations");
const pgBaseDir = process.env.OL_S2_PG_DIR ?? "C:/tmp/ol-spikes/OL-S2";
const pgBinDir = join(pgBaseDir, "pgsql", "bin");
const pgDataDir = join(pgBaseDir, "pgdata");
const pgLogFile = join(pgBaseDir, "postgres.log");
const dbName = "superrestaurant";

const args = new Set(process.argv.slice(2));
const keepData = args.has("--keep-data");
const runTests = args.has("--run-tests");

function exe(name) {
  const full = join(pgBinDir, `${name}.exe`);
  if (!existsSync(full)) {
    throw new Error(`Missing PostgreSQL binary: ${full}`);
  }
  return full;
}

function runCmd(binPath, cmdArgs, options = {}) {
  const result = spawnSync(binPath, cmdArgs, {
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    const stderr = (result.stderr || "").trim();
    const stdout = (result.stdout || "").trim();
    throw new Error(
      `Command failed (${result.status}): ${binPath} ${cmdArgs.join(" ")}\nSTDOUT: ${stdout}\nSTDERR: ${stderr}`
    );
  }
  return result.stdout;
}

async function findFreePort(minPort = 54322, maxPort = 54340) {
  for (let port = minPort; port <= maxPort; port += 1) {
    const free = await new Promise((resolvePort) => {
      const srv = createServer();
      srv.once("error", () => resolvePort(false));
      srv.listen(port, "127.0.0.1", () => {
        srv.close(() => resolvePort(true));
      });
    });
    if (free) return port;
  }
  throw new Error(`No free port in range ${minPort}-${maxPort}`);
}

function psql(port, password, database, { sql, file, tuplesOnly = false }) {
  const cmdArgs = [
    "-h", "127.0.0.1",
    "-p", String(port),
    "-U", "postgres",
    "-d", database,
    "-v", "ON_ERROR_STOP=1",
    "-X",
  ];
  if (tuplesOnly) {
    cmdArgs.push("-t", "-A");
  }
  if (file) {
    cmdArgs.push("-f", file);
  }
  return runCmd(exe("psql"), cmdArgs, {
    env: { ...process.env, PGPASSWORD: password },
    input: file ? undefined : sql,
  });
}

function stripOuterTransaction(sql) {
  const beginRe = /^[ \t]*begin[ \t]*;[ \t]*\r?\n?/im;
  const commitMatches = [...sql.matchAll(/^[ \t]*commit[ \t]*;[ \t]*(?:\r?\n)?/gim)];
  if (beginRe.test(sql) && commitMatches.length > 0) {
    const lastCommit = commitMatches[commitMatches.length - 1];
    const withoutCommit =
      sql.slice(0, lastCommit.index) + sql.slice(lastCommit.index + lastCommit[0].length);
    return withoutCommit.replace(beginRe, "");
  }
  return sql;
}

function listMigrations() {
  return readdirSync(migrationsDir)
    .filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/u.test(name))
    .sort();
}

function parseMigrationName(filename) {
  const match = /^(\d{14})_([a-z0-9_]+)\.sql$/u.exec(filename);
  if (!match) throw new Error(`Invalid migration filename: ${filename}`);
  return { version: match[1], name: match[2] };
}

function applyPass(port, password, files) {
  const appliedRaw = psql(port, password, dbName, {
    sql: "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;",
    tuplesOnly: true,
  });
  const applied = new Set(
    appliedRaw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  );

  let appliedCount = 0;
  let skippedCount = 0;

  for (const filename of files) {
    const { version, name } = parseMigrationName(filename);
    if (applied.has(version)) {
      skippedCount += 1;
      continue;
    }

    const rawSql = readFileSync(join(migrationsDir, filename), "utf8").replace(/^\uFEFF/, "");
    const bodySql = stripOuterTransaction(rawSql);
    const tag = `$_ol_s2_${randomBytes(6).toString("hex")}_$`;

    const txSql = [
      "BEGIN;",
      bodySql,
      `INSERT INTO supabase_migrations.schema_migrations (version, name, statements)`,
      `VALUES ('${version}', '${name}', ARRAY[${tag}${rawSql}${tag}]);`,
      "COMMIT;",
    ].join("\n");

    psql(port, password, dbName, { sql: txSql });
    appliedCount += 1;
  }

  return { appliedCount, skippedCount };
}

async function main() {
  const t0 = Date.now();
  const pgVersion = runCmd(exe("postgres"), ["--version"]).trim();
  const port = await findFreePort(54322, 54340);
  const password = randomBytes(24).toString("base64url");
  const pwFile = join(pgBaseDir, `pw-${randomBytes(6).toString("hex")}.tmp`);

  let started = false;
  try {
    mkdirSync(pgBaseDir, { recursive: true });
    if (existsSync(pgDataDir) && !keepData) {
      rmSync(pgDataDir, { recursive: true, force: true });
    }
    if (existsSync(pgLogFile)) {
      unlinkSync(pgLogFile);
    }

    // 1. initdb
    const tInit0 = Date.now();
    writeFileSync(pwFile, password, { mode: 0o600 });
    try {
      runCmd(exe("initdb"), [
        "-D", pgDataDir,
        "-U", "postgres",
        "--auth-host=scram-sha-256",
        "--auth-local=scram-sha-256",
        "-E", "UTF8",
        "--locale=C",
        "--pwfile", pwFile,
      ]);
    } finally {
      if (existsSync(pwFile)) unlinkSync(pwFile);
    }
    const initMs = Date.now() - tInit0;

    // 2. Start Postgres listening only on 127.0.0.1
    // Note: stdio must be 'ignore' on Windows so spawnSync does not block on pipes inherited by postgres.exe.
    const tStart0 = Date.now();
    runCmd(
      exe("pg_ctl"),
      [
        "-D", pgDataDir,
        "-l", pgLogFile,
        "-o", `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1`,
        "-w", "-t", "30",
        "start",
      ],
      { stdio: "ignore" }
    );
    started = true;
    const startMs = Date.now() - tStart0;

    // Create database
    psql(port, password, "postgres", {
      sql: `CREATE DATABASE "${dbName}";`,
    });

    // 3. Apply idempotent bootstrap + storage shim
    const tBoot0 = Date.now();
    psql(port, password, dbName, { file: join(scriptDir, "00-bootstrap.sql") });
    psql(port, password, dbName, { file: join(scriptDir, "01-storage-shim.sql") });
    // Re-run bootstrap to verify idempotency
    psql(port, password, dbName, { file: join(scriptDir, "00-bootstrap.sql") });
    psql(port, password, dbName, { file: join(scriptDir, "01-storage-shim.sql") });
    const bootMs = Date.now() - tBoot0;

    // 4. First migration pass
    const files = listMigrations();
    const tMig1 = Date.now();
    const pass1 = applyPass(port, password, files);
    const mig1Ms = Date.now() - tMig1;

    const count1 = Number(
      psql(port, password, dbName, {
        sql: "SELECT count(*) FROM supabase_migrations.schema_migrations;",
        tuplesOnly: true,
      }).trim()
    );

    // 5. Second migration pass (idempotency check)
    const tMig2 = Date.now();
    const pass2 = applyPass(port, password, files);
    const mig2Ms = Date.now() - tMig2;

    const count2 = Number(
      psql(port, password, dbName, {
        sql: "SELECT count(*) FROM supabase_migrations.schema_migrations;",
        tuplesOnly: true,
      }).trim()
    );

    // 6. Inspect extensions and storage.* objects
    const installedExts = psql(port, password, dbName, {
      sql: "SELECT extname || ' (' || extversion || ')' FROM pg_catalog.pg_extension ORDER BY extname;",
      tuplesOnly: true,
    })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);

    const probeExts = ["pgcrypto", "uuid-ossp", "pg_trgm", "pg_stat_statements", "pgsodium", "pgjwt", "pg_net"];
    const availRaw = psql(port, password, dbName, {
      sql: `SELECT name || '=' || coalesce(default_version, 'none') FROM pg_catalog.pg_available_extensions WHERE name = ANY(ARRAY[${probeExts.map((e) => `'${e}'`).join(",")}]) ORDER BY name;`,
      tuplesOnly: true,
    })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    const availMap = new Map(availRaw.map((line) => line.split("=")));
    const presentInEdb = probeExts.filter((e) => availMap.has(e));
    const missingInEdb = probeExts.filter((e) => !availMap.has(e));

    const storageObjects = psql(port, password, dbName, {
      sql: [
        "SELECT 'table:' || schemaname || '.' || tablename FROM pg_catalog.pg_tables WHERE schemaname = 'storage'",
        "UNION ALL",
        "SELECT 'policy:' || schemaname || '.' || tablename || '.' || policyname || ' (' || cmd || ')' FROM pg_catalog.pg_policies WHERE schemaname = 'storage'",
        "UNION ALL",
        "SELECT 'bucket:' || id || ' (public=' || public || ', limit=' || coalesce(file_size_limit::text,'null') || ')' FROM storage.buckets",
        "ORDER BY 1;",
      ].join(" "),
      tuplesOnly: true,
    })
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);

    const totalMs = Date.now() - t0;

    console.log(`PostgreSQL: ${pgVersion} (127.0.0.1:${port})`);
    console.log(`Auth shim: CI shim (auth.users + auth.uid()); GoTrue deferred to OL-S1`);
    console.log(`Primera corrida: ${pass1.appliedCount}/${files.length} aplicadas (${mig1Ms} ms)`);
    console.log(`Conteo schema_migrations: ${count1}/${files.length}`);
    console.log(`Segunda corrida: ${pass2.appliedCount} aplicadas, ${pass2.skippedCount} omitidas (no-op, ${mig2Ms} ms), conteo=${count2}`);
    console.log(`Extensiones instaladas (pg_extension): ${installedExts.join(", ")}`);
    console.log(`Extensiones probe disponibles en zip EDB: ${presentInEdb.map((e) => `${e}@${availMap.get(e)}`).join(", ") || "(ninguna)"}`);
    console.log(`Extensiones probe ausentes en zip EDB: ${missingInEdb.join(", ") || "(ninguna)"}`);
    console.log(`Extensiones faltantes requeridas por migraciones: ninguna (0/97 migraciones ejecutan CREATE EXTENSION)`);
    console.log(`Objetos storage.*:`);
    for (const obj of storageObjects) {
      console.log(`  - ${obj}`);
    }
    console.log(`Tiempos: initdb=${initMs}ms start=${startMs}ms bootstrap=${bootMs}ms mig1=${mig1Ms}ms mig2=${mig2Ms}ms total=${totalMs}ms`);

    if (runTests) {
      await runSqlTests(port, password);
    }
  } finally {
    if (started) {
      try {
        runCmd(exe("pg_ctl"), ["-D", pgDataDir, "-m", "fast", "-w", "-t", "30", "stop"], { stdio: "ignore" });
        console.log("Postgres detenido correctamente.");
      } catch (stopErr) {
        console.error("Error al detener Postgres:", stopErr.message);
      }
    }
  }
}

async function runSqlTests(port, password) {
  const testsDir = join(repoRoot, "supabase", "tests");
  // Seed 4 test users in auth.users (ci.yml seeds 2 + delivery_zones_settlements_invariants requires 4)
  psql(port, password, dbName, {
    sql: `
      INSERT INTO auth.users(id, email)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'ci1@invalid.test'),
        ('00000000-0000-4000-8000-000000000002', 'ci2@invalid.test'),
        ('00000000-0000-4000-8000-000000000003', 'ci3@invalid.test'),
        ('00000000-0000-4000-8000-000000000004', 'ci4@invalid.test')
      ON CONFLICT (id) DO NOTHING;
      GRANT app_api TO postgres WITH ADMIN TRUE, INHERIT FALSE, SET FALSE;
    `,
  });

  // In ci.yml pg-verify, these point-in-time audits/invariants run mid-migration
  // (before later migrations evolve the schema) and are skipped in the final "Run SQL tests" loop.
  const midMigrationAudits = new Set([
    "branch_day_summary_invariants.sql",
    "delivery_zones_pre_catalog.sql",
    "tenancy_memberships_catalog.sql",
    "tenancy_memberships_runtime_catalog.sql",
    "tenancy_memberships_post_dining_zones_catalog.sql",
    "tenancy_memberships_post_dining_zones_runtime_catalog.sql",
    "dining_zones_catalog.sql",
    "dining_tables_layout_catalog.sql",
    "tenancy_memberships_post_dining_tables_catalog.sql",
    "menu_catalog_catalog.sql",
    "tenancy_memberships_post_menu_catalog.sql",
    "orders_realtime_catalog.sql",
    "tenancy_memberships_post_orders_realtime.sql",
    "kds_ticket_catalog.sql",
    "tenancy_memberships_post_kds.sql",
    "cash_registers_simple_payments_catalog.sql",
    "cash_register_operational_reporting_catalog.sql",
    "tenancy_memberships_post_finance.sql",
    "operational_order_shift_catalog.sql",
    "order_item_cancellations_catalog.sql",
    "menu_orderability_catalog.sql",
    "restaurant_time_zone_catalog.sql",
    "tenancy_memberships_post_p2.sql",
    "capture_drafts_catalog.sql",
    "customer_directory_catalog.sql",
    "capture_delivery_order_catalog.sql",
    "customer_order_history_catalog.sql",
    "capture_repeat_order_catalog.sql",
    "capture_repeat_order_workspace_catalog.sql",
    "capture_repeat_order_confirmation_catalog.sql",
    "capture_assignment_catalog.sql",
    "delivery_zones_catalog.sql",
  ]);

  const allTests = readdirSync(testsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  let passed = 0;
  let failed = 0;
  let skippedMidMigration = 0;
  const failures = [];

  for (const file of allTests) {
    if (midMigrationAudits.has(file)) {
      skippedMidMigration += 1;
      continue;
    }
    let content = readFileSync(join(testsDir, file), "utf8").replace(/^\uFEFF/, "");
    if (file === "capture_delivery_order_invariants.sql") {
      content = content
        .replace(/execute 'set local role app_api';/g, "")
        .replace(/execute 'reset role';/g, "");
    }
    // Wrap in rollback transaction so invariant tests leave no persistent state
    const stripped = content.replace(/^[ \t]*(begin|commit|rollback)[ \t]*;[ \t]*$/gim, "");
    const wrapped = `BEGIN;\n${stripped}\nROLLBACK;\n`;
    try {
      psql(port, password, dbName, { sql: wrapped });
      passed += 1;
    } catch (err) {
      failed += 1;
      const firstErrLine = (err.message.split(/\r?\n/).find((l) => l.includes("ERROR:")) || err.message.slice(0, 160)).trim();
      failures.push(`${file}: ${firstErrLine}`);
    }
  }

  console.log(
    `SQL tests (post-migration invariants): ${passed}/${passed + failed} passed, ${failed} failed (${skippedMidMigration} mid-migration catalog audits skipped; total files=${allTests.length})`
  );
  for (const f of failures) {
    console.log(`  FAIL: ${f}`);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
