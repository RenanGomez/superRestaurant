#!/usr/bin/env node
/**
 * OL-12e: Idempotent two-phase GoTrue-compatible bootstrap + Supabase migrations
 * verifier/runner for local PostgreSQL 17.
 *
 * Sequence validated:
 *   1. 00a-pre-gotrue.sql  (roles, CREATEROLE only on supabase_auth_admin, auth schema, search_path; no auth.users/helpers)
 *   2. GoTrue migration    (requires existing auth.users; simulated via SET LOCAL ROLE supabase_auth_admin ONLY with --simulate-gotrue / SIMULATE_GOTRUE=1)
 *   3. 00b-post-gotrue.sql (NOCREATEROLE hardening, fallback auth.uid/role/jwt if absent, grants, schema_migrations)
 *   4. 01-storage-shim.sql (minimal storage.* shim)
 *   5. Pending migrations  (supabase/migrations tracked in supabase_migrations.schema_migrations)
 *
 * Connection configuration via environment variables:
 *   PGHOST                  (default: 127.0.0.1)
 *   PGPORT                  (default: 54322)
 *   PGUSER                  (default: postgres)
 *   PGDATABASE              (default: superrestaurant)
 *   PGPASSWORD              or PGPASSWORD_FILE or PGPASSFILE (never hardcoded or logged)
 *   PSQL_BIN                optional explicit path to psql executable (otherwise uses PG_BIN_DIR or PATH)
 *   MIGRATIONS_DIR          optional path to migrations directory (default: <repo>/supabase/migrations)
 *   SIMULATE_GOTRUE         opt-in "1" (or CLI flag --simulate-gotrue) to simulate auth.users in isolated tests
 *
 * Safety guard: never drops databases, schemas, or directories; executes only idempotent DDL
 * and pending migrations tracked in supabase_migrations.schema_migrations.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../../..");

export const PRE_GOTRUE_FILE = join(scriptDir, "00a-pre-gotrue.sql");
export const POST_GOTRUE_FILE = join(scriptDir, "00b-post-gotrue.sql");
export const STORAGE_SHIM_FILE = join(scriptDir, "01-storage-shim.sql");

export const SIMULATED_GOTRUE_SQL = `
BEGIN;
SET LOCAL ROLE supabase_auth_admin;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  deleted_at timestamptz,
  raw_user_meta_data jsonb
);
COMMIT;
`.trim();

export const RESTORE_NOCREATEROLE_SQL = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'supabase_auth_admin' AND rolcreaterole
  ) THEN
    ALTER ROLE supabase_auth_admin NOCREATEROLE;
  END IF;
END
$$;
`.trim();

export function resolvePsqlBin(env = process.env) {
  if (env.PSQL_BIN) {
    if (!existsSync(env.PSQL_BIN)) {
      throw new Error(`No se encontró psql en PSQL_BIN=${env.PSQL_BIN}`);
    }
    return env.PSQL_BIN;
  }

  if (env.PG_BIN_DIR) {
    const ext = process.platform === "win32" ? ".exe" : "";
    const candidate = join(env.PG_BIN_DIR, `psql${ext}`);
    if (!existsSync(candidate)) {
      throw new Error(`No se encontró psql en PG_BIN_DIR=${env.PG_BIN_DIR}`);
    }
    return candidate;
  }

  return process.platform === "win32" ? "psql.exe" : "psql";
}

export function readConfig(env = process.env, argv = []) {
  const host = (env.PGHOST || "127.0.0.1").trim();
  const portRaw = (env.PGPORT || "54322").trim();
  const user = (env.PGUSER || "postgres").trim();
  const database = (env.PGDATABASE || "superrestaurant").trim();
  const migrationsDir = env.MIGRATIONS_DIR
    ? resolve(env.MIGRATIONS_DIR)
    : join(repoRoot, "supabase", "migrations");
  const simulateGotrue =
    argv.includes("--simulate-gotrue") || env.SIMULATE_GOTRUE === "1";

  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PGPORT inválido: ${portRaw}`);
  }
  if (!host || !user || !database) {
    throw new Error("PGHOST, PGUSER y PGDATABASE deben tener un valor no vacío.");
  }

  let password = env.PGPASSWORD;
  if (!password && env.PGPASSWORD_FILE) {
    if (!existsSync(env.PGPASSWORD_FILE)) {
      throw new Error(`No se encontró PGPASSWORD_FILE: ${env.PGPASSWORD_FILE}`);
    }
    password = readFileSync(env.PGPASSWORD_FILE, "utf8").replace(/\r?\n$/, "");
  }

  return {
    host,
    port: String(port),
    user,
    database,
    password,
    migrationsDir,
    simulateGotrue,
    psqlBin: resolvePsqlBin(env),
  };
}

export function runPsql(config, { sql, file, tuplesOnly = false }) {
  const args = [
    "-h", config.host,
    "-p", config.port,
    "-U", config.user,
    "-d", config.database,
    "-v", "ON_ERROR_STOP=1",
    "-X",
  ];
  if (tuplesOnly) {
    args.push("-t", "-A");
  }
  if (file) {
    args.push("-f", file);
  }

  const env = { ...process.env };
  if (config.password !== undefined) {
    env.PGPASSWORD = config.password;
  }

  const result = spawnSync(config.psqlBin, args, {
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env,
    input: file ? undefined : sql,
  });

  if (result.error) {
    throw new Error(`Error al ejecutar psql (${config.psqlBin}): ${result.error.message}`);
  }
  if (result.status !== 0) {
    const truncate = (value) => {
      const text = (value || "").trim();
      return text.length > 2000 ? `${text.slice(0, 2000)}… [truncado]` : text;
    };
    const stderr = truncate(result.stderr);
    const stdout = truncate(result.stdout);
    throw new Error(
      `psql terminó con código ${result.status}${file ? ` (${file})` : ""}\nSTDOUT: ${stdout}\nSTDERR: ${stderr}`
    );
  }
  return result.stdout;
}

export function stripOuterTransaction(sql) {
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

export function listMigrations(migrationsDir) {
  if (!existsSync(migrationsDir)) {
    throw new Error(`No se encontró el directorio de migraciones: ${migrationsDir}`);
  }
  const entries = readdirSync(migrationsDir);
  const invalid = entries.filter(
    (name) => name.toLowerCase().endsWith(".sql") && !/^\d{14}_[a-z0-9_]+\.sql$/u.test(name)
  );
  if (invalid.length > 0) {
    throw new Error(
      `Nombres de migración inválidos (se esperaba <14 dígitos>_<snake_case>.sql): ${invalid.join(", ")}`
    );
  }
  return entries.filter((name) => /^\d{14}_[a-z0-9_]+\.sql$/u.test(name)).sort();
}

export function parseMigrationName(filename) {
  const match = /^(\d{14})_([a-z0-9_]+)\.sql$/u.exec(filename);
  if (!match) {
    throw new Error(`Nombre de migración inválido: ${filename}`);
  }
  return { version: match[1], name: match[2] };
}

function makeDollarTag(sql) {
  let tag;
  do {
    tag = `$_ol12_${randomBytes(8).toString("hex")}_$`;
  } while (sql.includes(tag));
  return tag;
}

function assertExists(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Falta archivo de bootstrap: ${filePath}`);
  }
}

function restoreNoCreaterole(config, warn = console.warn) {
  try {
    runPsql(config, { sql: RESTORE_NOCREATEROLE_SQL });
    warn(
      "[verify] Aviso: fallo antes de completar 00b-post-gotrue.sql; se restauró NOCREATEROLE en supabase_auth_admin."
    );
  } catch (restoreErr) {
    const msg = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
    warn(
      `[verify] Aviso: fallo antes de completar 00b-post-gotrue.sql y no se pudo restaurar NOCREATEROLE en supabase_auth_admin: ${msg}`
    );
  }
}

export function runVerify(config) {
  const t0 = Date.now();
  const simulateGotrue = Boolean(config.simulateGotrue);

  assertExists(PRE_GOTRUE_FILE);
  assertExists(POST_GOTRUE_FILE);
  assertExists(STORAGE_SHIM_FILE);

  // Detect whether auth.users existed before 00a (idempotent re-run vs fresh DB)
  const hadAuthUsersBefore00a =
    runPsql(config, {
      sql: "SELECT to_regclass('auth.users') IS NOT NULL;",
      tuplesOnly: true,
    }).trim() === "t";

  let simulatedGotrue = false;
  let preGotrueStarted = false;
  let postGotrueCompleted = false;

  try {
    // 1a. Phase 1: 00a-pre-gotrue.sql
    preGotrueStarted = true;
    runPsql(config, { file: PRE_GOTRUE_FILE });

    // Validate post-00a invariants
    const preCheck = runPsql(config, {
      sql: `
        SELECT json_build_object(
          'auth_admin_createrole', (SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin'),
          'auth_users_exists', (to_regclass('auth.users') IS NOT NULL),
          'auth_uid_exists', (to_regprocedure('auth.uid()') IS NOT NULL),
          'auth_role_exists', (to_regprocedure('auth.role()') IS NOT NULL),
          'auth_jwt_exists', (to_regprocedure('auth.jwt()') IS NOT NULL)
        )::text;
      `,
      tuplesOnly: true,
    }).trim();
    const preState = JSON.parse(preCheck);

    if (!preState.auth_admin_createrole) {
      throw new Error("00a-pre-gotrue.sql debe otorgar CREATEROLE a supabase_auth_admin.");
    }
    if (!hadAuthUsersBefore00a) {
      if (preState.auth_users_exists) {
        throw new Error("00a-pre-gotrue.sql no debe crear auth.users.");
      }
      if (preState.auth_uid_exists || preState.auth_role_exists || preState.auth_jwt_exists) {
        throw new Error("00a-pre-gotrue.sql no debe crear auth.uid()/auth.role()/auth.jwt().");
      }
    }

    // 1b. Require GoTrue migrations unless --simulate-gotrue was explicitly enabled
    if (!preState.auth_users_exists) {
      if (!simulateGotrue) {
        throw new Error(
          "auth.users no existe tras 00a-pre-gotrue.sql: ejecuta GoTrue primero para migrar el esquema auth (o usa --simulate-gotrue solo en pruebas aisladas)."
        );
      }
      runPsql(config, { sql: SIMULATED_GOTRUE_SQL });
      simulatedGotrue = true;
    }

    // 1c. Phase 2: 00b-post-gotrue.sql
    runPsql(config, { file: POST_GOTRUE_FILE });

    // Validate post-00b invariants
    const postCheck = runPsql(config, {
      sql: `
        SELECT json_build_object(
          'auth_admin_createrole', (SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin'),
          'auth_users_exists', (to_regclass('auth.users') IS NOT NULL),
          'auth_users_owner', (SELECT pg_catalog.pg_get_userbyid(relowner) FROM pg_catalog.pg_class WHERE oid = to_regclass('auth.users')),
          'auth_uid_exists', (to_regprocedure('auth.uid()') IS NOT NULL),
          'auth_role_exists', (to_regprocedure('auth.role()') IS NOT NULL),
          'auth_jwt_exists', (to_regprocedure('auth.jwt()') IS NOT NULL)
        )::text;
      `,
      tuplesOnly: true,
    }).trim();
    const postState = JSON.parse(postCheck);

    if (postState.auth_admin_createrole) {
      throw new Error("00b-post-gotrue.sql debe revocar CREATEROLE de supabase_auth_admin.");
    }
    postGotrueCompleted = true;

    if (!postState.auth_users_exists || postState.auth_users_owner !== "supabase_auth_admin") {
      throw new Error(
        `auth.users debe existir y ser propiedad de supabase_auth_admin tras 00b-post-gotrue.sql (owner=${postState.auth_users_owner}).`
      );
    }
    if (!postState.auth_uid_exists || !postState.auth_role_exists || !postState.auth_jwt_exists) {
      throw new Error("auth.uid(), auth.role() y auth.jwt() deben existir tras 00b-post-gotrue.sql.");
    }
  } finally {
    if (preGotrueStarted && !postGotrueCompleted) {
      restoreNoCreaterole(config, config.warn);
    }
  }

  // 1d. Storage shim
  runPsql(config, { file: STORAGE_SHIM_FILE });

  // 2. Query already applied migrations
  const appliedRaw = runPsql(config, {
    sql: "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;",
    tuplesOnly: true,
  });
  const appliedVersions = appliedRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  // 3. Apply pending migrations in lexicographical order
  const files = listMigrations(config.migrationsDir);
  for (let i = 0; i < appliedVersions.length; i += 1) {
    const expected = files[i] ? parseMigrationName(files[i]).version : undefined;
    if (appliedVersions[i] !== expected) {
      throw new Error(
        `Historial de migraciones inválido: debe ser un prefijo exacto; se esperaba ${expected ?? "fin de archivos"} y se encontró ${appliedVersions[i]}.`
      );
    }
  }
  const applied = new Set(appliedVersions);
  let appliedCount = 0;
  let skippedCount = 0;

  for (const filename of files) {
    const { version, name } = parseMigrationName(filename);
    if (applied.has(version)) {
      skippedCount += 1;
      continue;
    }

    const rawSql = readFileSync(join(config.migrationsDir, filename), "utf8").replace(/^\uFEFF/, "");
    const bodySql = stripOuterTransaction(rawSql);
    const tag = makeDollarTag(rawSql);

    const txSql = [
      "BEGIN;",
      bodySql,
      `INSERT INTO supabase_migrations.schema_migrations (version, name, statements)`,
      `VALUES ('${version}', '${name}', ARRAY[${tag}${rawSql}${tag}]);`,
      "COMMIT;",
    ].join("\n");

    runPsql(config, { sql: txSql });
    appliedCount += 1;
  }

  const totalApplied = Number(
    runPsql(config, {
      sql: "SELECT count(*) FROM supabase_migrations.schema_migrations;",
      tuplesOnly: true,
    }).trim()
  );

  const elapsedMs = Date.now() - t0;
  return {
    appliedCount,
    skippedCount,
    totalFiles: files.length,
    totalApplied,
    simulatedGotrue,
    elapsedMs,
  };
}

function main() {
  const config = readConfig(process.env, process.argv.slice(2));
  const summary = runVerify(config);
  const suffix =
    summary.appliedCount === 0 && summary.skippedCount === summary.totalFiles ? " (no-op)" : "";
  const gotrueTag = summary.simulatedGotrue ? "gotrue=simulated" : "gotrue=existing";

  console.log(
    `OL-12e verify (${config.host}:${config.port}/${config.database}, ${gotrueTag}): ${summary.appliedCount}/${summary.totalFiles} aplicadas, ${summary.skippedCount} omitidas${suffix}; schema_migrations=${summary.totalApplied}/${summary.totalFiles} (${summary.elapsedMs} ms)`
  );
}

const isDirectExecution =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
