import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  listMigrations,
  parseMigrationName,
  POST_GOTRUE_FILE,
  PRE_GOTRUE_FILE,
  readConfig,
  runPsql,
  runVerify,
  SIMULATED_GOTRUE_SQL,
  STORAGE_SHIM_FILE,
  stripOuterTransaction,
} from "./verify.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../../..");
const realMigrationsDir = join(repoRoot, "supabase", "migrations");

function findPgBinDir() {
  const ext = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    process.env.PG_BIN_DIR,
    process.platform === "win32" ? "C:\\tmp\\ol-spikes\\_cache\\pgx\\pgsql\\bin" : undefined,
  ].filter(Boolean);

  for (const dir of candidates) {
    if (
      existsSync(join(dir, `initdb${ext}`)) &&
      existsSync(join(dir, `postgres${ext}`)) &&
      existsSync(join(dir, `psql${ext}`)) &&
      existsSync(join(dir, `pg_ctl${ext}`))
    ) {
      return dir;
    }
  }
  return null;
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolvePort(port);
      });
    });
  });
}

async function waitForPgReady(pgIsReadyBin, port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = spawnSync(pgIsReadyBin, ["-h", "127.0.0.1", "-p", String(port), "-q"], {
      windowsHide: true,
    });
    if (res.status === 0) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`PostgreSQL no estuvo listo en 127.0.0.1:${port} tras ${timeoutMs} ms`);
}

describe("OL-12e static contract & verify.mjs helpers", () => {
  it("00a-pre-gotrue.sql prepara roles y esquema auth sin auth.users ni helpers", () => {
    assert.ok(existsSync(PRE_GOTRUE_FILE), "Falta 00a-pre-gotrue.sql");
    assert.ok(!existsSync(join(scriptDir, "00-bootstrap.sql")), "00-bootstrap.sql debe haberse eliminado");

    const sql = readFileSync(PRE_GOTRUE_FILE, "utf8");
    assert.match(sql, /ALTER ROLE supabase_auth_admin\b[^;]*\bCREATEROLE\b/i);
    assert.match(sql, /ALTER ROLE supabase_auth_admin SET search_path = auth, public;/i);
    assert.match(sql, /CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION supabase_auth_admin;/i);
    assert.doesNotMatch(sql, /CREATE TABLE[^;]*auth\.users/i);
    assert.doesNotMatch(sql, /CREATE(?: OR REPLACE)? FUNCTION\s+auth\.(uid|role|jwt)\s*\(/i);
  });

  it("00b-post-gotrue.sql revoca CREATEROLE, protege auth.* con condicional y no recrea auth.users", () => {
    assert.ok(existsSync(POST_GOTRUE_FILE), "Falta 00b-post-gotrue.sql");
    assert.ok(existsSync(STORAGE_SHIM_FILE), "Falta 01-storage-shim.sql");

    const sql = readFileSync(POST_GOTRUE_FILE, "utf8");
    assert.match(sql, /ALTER ROLE supabase_auth_admin\b[^;]*\bNOCREATEROLE\b/i);
    assert.match(sql, /to_regclass\('auth\.users'\)\s+IS\s+NULL/i);
    assert.doesNotMatch(sql, /CREATE TABLE[^;]*auth\.users/i);
    assert.match(sql, /to_regprocedure\('auth\.uid\(\)'\)\s+IS\s+NULL/i);
    assert.match(sql, /to_regprocedure\('auth\.role\(\)'\)\s+IS\s+NULL/i);
    assert.match(sql, /to_regprocedure\('auth\.jwt\(\)'\)\s+IS\s+NULL/i);
  });

  it("parseMigrationName y listMigrations validan nombres y rechazan archivos malformados", () => {
    const parsed = parseMigrationName("20261004000100_catalog_images.sql");
    assert.deepEqual(parsed, { version: "20261004000100", name: "catalog_images" });
    assert.throws(() => parseMigrationName("bad_name.sql"));

    const realFiles = listMigrations(realMigrationsDir);
    assert.ok(realFiles.length > 0, "Debe listar migraciones reales");

    const tmpDir = mkdtempSync(join(tmpdir(), "ol12e-mig-"));
    try {
      writeFileSync(join(tmpDir, "20261004000100_ok.sql"), "SELECT 1;\n");
      writeFileSync(join(tmpDir, "Bad Name.sql"), "SELECT 1;\n");
      assert.throws(() => listMigrations(tmpDir), /Nombres de migración inválidos/);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("stripOuterTransaction quita BEGIN/COMMIT externos", () => {
    const stripped = stripOuterTransaction("BEGIN;\nSELECT 1;\nCOMMIT;\n");
    assert.equal(stripped.trim(), "SELECT 1;");
  });

  it("readConfig deja simulateGotrue desactivado por defecto y lo activa con --simulate-gotrue o SIMULATE_GOTRUE=1", () => {
    assert.equal(readConfig({}, []).simulateGotrue, false);
    assert.equal(readConfig({}, ["--simulate-gotrue"]).simulateGotrue, true);
    assert.equal(readConfig({ SIMULATE_GOTRUE: "1" }, []).simulateGotrue, true);
    assert.equal(readConfig({ SIMULATE_GOTRUE: "0" }, []).simulateGotrue, false);
  });
});

const pgBinDir = findPgBinDir();

describe("OL-12e PostgreSQL 17 integration (00a -> GoTrue -> 00b -> migrations)", { skip: !pgBinDir }, () => {
  const ext = process.platform === "win32" ? ".exe" : "";
  let workDir;
  let pgData;
  let port;
  let password;
  let pgProc;
  let psqlBin;
  let pgCtlBin;

  before(async () => {
    workDir = mkdtempSync(join(tmpdir(), "ol12e-pg-"));
    pgData = join(workDir, "pgdata");
    mkdirSync(pgData, { recursive: true });
    password = randomBytes(18).toString("base64url");
    port = await getFreePort();

    const initdbBin = join(pgBinDir, `initdb${ext}`);
    const postgresBin = join(pgBinDir, `postgres${ext}`);
    const pgIsReadyBin = join(pgBinDir, `pg_isready${ext}`);
    psqlBin = join(pgBinDir, `psql${ext}`);
    pgCtlBin = join(pgBinDir, `pg_ctl${ext}`);

    const pwFile = join(workDir, "pw.tmp");
    writeFileSync(pwFile, password, "utf8");
    const initRes = spawnSync(
      initdbBin,
      [
        "-D", pgData,
        "-U", "postgres",
        "--auth-host=scram-sha-256",
        "--auth-local=scram-sha-256",
        `--pwfile=${pwFile}`,
        "--encoding=UTF8",
        "--locale=C",
        "--no-sync",
      ],
      { windowsHide: true, encoding: "utf8" }
    );
    rmSync(pwFile, { force: true });
    assert.equal(initRes.status, 0, `initdb falló: ${initRes.stderr}`);

    writeFileSync(
      join(pgData, "postgresql.auto.conf"),
      `listen_addresses = '127.0.0.1'\nport = ${port}\n`,
      "utf8"
    );

    pgProc = spawn(postgresBin, ["-D", pgData], {
      windowsHide: true,
      stdio: "ignore",
    });

    await waitForPgReady(pgIsReadyBin, port);

    const adminCfg = {
      host: "127.0.0.1",
      port: String(port),
      user: "postgres",
      database: "postgres",
      password,
      psqlBin,
    };
    runPsql(adminCfg, { sql: "CREATE DATABASE phase_test;" });
    runPsql(adminCfg, { sql: "CREATE DATABASE preserve_gotrue_test;" });
    runPsql(adminCfg, { sql: "CREATE DATABASE fresh_no_gotrue_test;" });
    runPsql(adminCfg, { sql: "CREATE DATABASE superrestaurant;" });
  });

  after(() => {
    if (pgData && pgCtlBin && existsSync(join(pgData, "postmaster.pid"))) {
      spawnSync(pgCtlBin, ["-D", pgData, "-m", "fast", "-w", "-t", "15", "stop"], {
        windowsHide: true,
      });
    }
    if (pgProc && pgProc.exitCode === null) {
      try {
        pgProc.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    if (workDir && existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  it("valida 00a aislado, fallo de 00b sin auth.users, migración simulada y hardening 00b idempotente", () => {
    const cfg = {
      host: "127.0.0.1",
      port: String(port),
      user: "postgres",
      database: "phase_test",
      password,
      psqlBin,
    };

    // 00a twice (idempotent)
    runPsql(cfg, { file: PRE_GOTRUE_FILE });
    runPsql(cfg, { file: PRE_GOTRUE_FILE });

    const preJson = JSON.parse(
      runPsql(cfg, {
        sql: `
          SELECT json_build_object(
            'auth_admin_createrole', (SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin'),
            'auth_admin_config', (SELECT rolconfig FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin'),
            'auth_users', (to_regclass('auth.users') IS NOT NULL),
            'auth_uid', (to_regprocedure('auth.uid()') IS NOT NULL),
            'auth_role', (to_regprocedure('auth.role()') IS NOT NULL),
            'auth_jwt', (to_regprocedure('auth.jwt()') IS NOT NULL)
          )::text;
        `,
        tuplesOnly: true,
      }).trim()
    );

    assert.equal(preJson.auth_admin_createrole, true);
    assert.ok(
      Array.isArray(preJson.auth_admin_config) &&
        preJson.auth_admin_config.some((c) => /search_path=auth,\s*public/i.test(c)),
      `search_path esperado en rolconfig: ${JSON.stringify(preJson.auth_admin_config)}`
    );
    assert.equal(preJson.auth_users, false);
    assert.equal(preJson.auth_uid, false);
    assert.equal(preJson.auth_role, false);
    assert.equal(preJson.auth_jwt, false);

    // 00b before GoTrue must fail fast
    assert.throws(() => runPsql(cfg, { file: POST_GOTRUE_FILE }), /auth\.users no existe/);

    // Simulate GoTrue creating auth.users as supabase_auth_admin
    runPsql(cfg, { sql: SIMULATED_GOTRUE_SQL });

    // 00b twice (idempotent)
    runPsql(cfg, { file: POST_GOTRUE_FILE });
    runPsql(cfg, { file: POST_GOTRUE_FILE });

    const postJson = JSON.parse(
      runPsql(cfg, {
        sql: `
          SELECT json_build_object(
            'auth_admin_createrole', (SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin'),
            'auth_users_owner', (SELECT pg_catalog.pg_get_userbyid(relowner) FROM pg_catalog.pg_class WHERE oid = to_regclass('auth.users')),
            'uid_val', (SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true) IS NOT NULL AND auth.uid() = '11111111-1111-1111-1111-111111111111'::uuid),
            'role_val', (SELECT auth.role()),
            'jwt_role', (SELECT auth.jwt() ->> 'role')
          )::text;
        `,
        tuplesOnly: true,
      }).trim()
    );

    assert.equal(postJson.auth_admin_createrole, false);
    assert.equal(postJson.auth_users_owner, "supabase_auth_admin");
    assert.equal(postJson.uid_val, true);
    assert.equal(postJson.role_val, "authenticated");
    assert.equal(postJson.jwt_role, "authenticated");
  });

  it("00b no sobrescribe auth.uid()/auth.role()/auth.jwt() ni recrea auth.users cuando GoTrue ya los creó", () => {
    const cfg = {
      host: "127.0.0.1",
      port: String(port),
      user: "postgres",
      database: "preserve_gotrue_test",
      password,
      psqlBin,
    };

    runPsql(cfg, { file: PRE_GOTRUE_FILE });

    // Simulate GoTrue creating auth.users with extra column + its own auth.uid/role/jwt
    runPsql(cfg, {
      sql: `
        BEGIN;
        SET LOCAL ROLE supabase_auth_admin;
        CREATE TABLE auth.users (
          id uuid PRIMARY KEY,
          email text,
          gotrue_sentinel text NOT NULL
        );
        INSERT INTO auth.users (id, email, gotrue_sentinel)
        VALUES ('22222222-2222-2222-2222-222222222222', 'test@example.com', 'kept');

        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$ SELECT '22222222-2222-2222-2222-222222222222'::uuid $f$;
        CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $f$ SELECT 'gotrue_native_role'::text $f$;
        CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $f$ SELECT '{"native":true}'::jsonb $f$;
        COMMIT;
      `,
    });

    runPsql(cfg, { file: POST_GOTRUE_FILE });

    const check = JSON.parse(
      runPsql(cfg, {
        sql: `
          SELECT json_build_object(
            'sentinel', (SELECT gotrue_sentinel FROM auth.users LIMIT 1),
            'uid', auth.uid()::text,
            'role', auth.role(),
            'jwt_native', (auth.jwt() ->> 'native')
          )::text;
        `,
        tuplesOnly: true,
      }).trim()
    );

    assert.equal(check.sentinel, "kept");
    assert.equal(check.uid, "22222222-2222-2222-2222-222222222222");
    assert.equal(check.role, "gotrue_native_role");
    assert.equal(check.jwt_native, "true");
  });

  it("sin --simulate-gotrue falla tras 00a cuando auth.users no existe y restaura NOCREATEROLE con aviso", () => {
    const warnings = [];
    const cfg = {
      host: "127.0.0.1",
      port: String(port),
      user: "postgres",
      database: "fresh_no_gotrue_test",
      password,
      migrationsDir: realMigrationsDir,
      psqlBin,
      warn: (msg) => warnings.push(msg),
    };

    assert.throws(() => runVerify(cfg), /ejecuta GoTrue primero/i);

    const state = JSON.parse(
      runPsql(cfg, {
        sql: `
          SELECT json_build_object(
            'auth_users_exists', (to_regclass('auth.users') IS NOT NULL),
            'auth_admin_createrole', (SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin')
          )::text;
        `,
        tuplesOnly: true,
      }).trim()
    );

    assert.equal(state.auth_users_exists, false, "No debe crear auth.users sin --simulate-gotrue");
    assert.equal(
      state.auth_admin_createrole,
      false,
      "Debe restaurar NOCREATEROLE en supabase_auth_admin tras fallo previo a 00b"
    );
    assert.ok(
      warnings.some((w) => /NOCREATEROLE/i.test(w)),
      `Debe emitir aviso de restauración NOCREATEROLE; recibido: ${JSON.stringify(warnings)}`
    );

    // Verifica también ejecución CLI directa sin --simulate-gotrue
    const cliRes = spawnSync(process.execPath, [join(scriptDir, "verify.mjs")], {
      windowsHide: true,
      encoding: "utf8",
      env: {
        ...process.env,
        PGHOST: "127.0.0.1",
        PGPORT: String(port),
        PGUSER: "postgres",
        PGDATABASE: "fresh_no_gotrue_test",
        PGPASSWORD: password,
        PSQL_BIN: psqlBin,
        MIGRATIONS_DIR: realMigrationsDir,
        SIMULATE_GOTRUE: "",
      },
    });
    assert.notEqual(cliRes.status, 0, "CLI sin --simulate-gotrue debe fallar en BD vacía");
    assert.match(cliRes.stderr, /ejecuta GoTrue primero/i);
    assert.match(cliRes.stderr, /NOCREATEROLE/i);

    const cliCreaterole = runPsql(cfg, {
      sql: "SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin';",
      tuplesOnly: true,
    }).trim();
    assert.equal(cliCreaterole, "f");
  });

  it("runVerify con simulateGotrue explícito ejecuta 00a -> GoTrue simulado -> 00b -> 01-storage-shim -> migraciones y es idempotente", () => {
    const cfg = {
      host: "127.0.0.1",
      port: String(port),
      user: "postgres",
      database: "superrestaurant",
      password,
      migrationsDir: realMigrationsDir,
      simulateGotrue: true,
      psqlBin,
    };

    const run1 = runVerify(cfg);
    assert.equal(run1.simulatedGotrue, true);
    assert.equal(run1.appliedCount, run1.totalFiles);
    assert.equal(run1.skippedCount, 0);
    assert.equal(run1.totalApplied, run1.totalFiles);

    // 2.ª corrida sin simulateGotrue: auth.users ya existe y no debe fallar (idempotente no-op)
    const run2 = runVerify({ ...cfg, simulateGotrue: false });
    assert.equal(run2.simulatedGotrue, false);
    assert.equal(run2.appliedCount, 0);
    assert.equal(run2.skippedCount, run2.totalFiles);
    assert.equal(run2.totalApplied, run2.totalFiles);
  });
});
