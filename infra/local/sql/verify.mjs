#!/usr/bin/env node
/**
 * OL-12: Idempotent bootstrap + Supabase migrations verifier/runner for local PostgreSQL 17.
 *
 * Connection configuration via environment variables:
 *   PGHOST          (default: 127.0.0.1)
 *   PGPORT          (default: 54322)
 *   PGUSER          (default: postgres)
 *   PGDATABASE      (default: superrestaurant)
 *   PGPASSWORD      or PGPASSWORD_FILE or PGPASSFILE (never hardcoded or logged)
 *   PSQL_BIN        optional explicit path to psql executable (otherwise uses PG_BIN_DIR or PATH)
 *   MIGRATIONS_DIR  optional path to migrations directory (default: <repo>/supabase/migrations)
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
const migrationsDir = process.env.MIGRATIONS_DIR
  ? resolve(process.env.MIGRATIONS_DIR)
  : join(repoRoot, "supabase", "migrations");

const bootstrapFiles = [
  join(scriptDir, "00-bootstrap.sql"),
  join(scriptDir, "01-storage-shim.sql"),
];

function resolvePsqlBin() {
  if (process.env.PSQL_BIN) {
    if (!existsSync(process.env.PSQL_BIN)) {
      throw new Error(`No se encontró psql en PSQL_BIN=${process.env.PSQL_BIN}`);
    }
    return process.env.PSQL_BIN;
  }

  if (process.env.PG_BIN_DIR) {
    const ext = process.platform === "win32" ? ".exe" : "";
    const candidate = join(process.env.PG_BIN_DIR, `psql${ext}`);
    if (!existsSync(candidate)) {
      throw new Error(`No se encontró psql en PG_BIN_DIR=${process.env.PG_BIN_DIR}`);
    }
    return candidate;
  }

  return process.platform === "win32" ? "psql.exe" : "psql";
}

function readConfig() {
  const host = (process.env.PGHOST || "127.0.0.1").trim();
  const portRaw = (process.env.PGPORT || "54322").trim();
  const user = (process.env.PGUSER || "postgres").trim();
  const database = (process.env.PGDATABASE || "superrestaurant").trim();

  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PGPORT inválido: ${portRaw}`);
  }
  if (!host || !user || !database) {
    throw new Error("PGHOST, PGUSER y PGDATABASE deben tener un valor no vacío.");
  }

  let password = process.env.PGPASSWORD;
  if (!password && process.env.PGPASSWORD_FILE) {
    if (!existsSync(process.env.PGPASSWORD_FILE)) {
      throw new Error(`No se encontró PGPASSWORD_FILE: ${process.env.PGPASSWORD_FILE}`);
    }
    password = readFileSync(process.env.PGPASSWORD_FILE, "utf8").replace(/\r?\n$/, "");
  }

  return {
    host,
    port: String(port),
    user,
    database,
    password,
    psqlBin: resolvePsqlBin(),
  };
}

function runPsql(config, { sql, file, tuplesOnly = false }) {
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

function parseMigrationName(filename) {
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

function main() {
  const t0 = Date.now();
  const config = readConfig();

  // 1. Apply idempotent bootstrap scripts
  for (const file of bootstrapFiles) {
    if (!existsSync(file)) {
      throw new Error(`Falta archivo de bootstrap: ${file}`);
    }
    runPsql(config, { file });
  }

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
  const files = listMigrations();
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

    const rawSql = readFileSync(join(migrationsDir, filename), "utf8").replace(/^\uFEFF/, "");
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
  const suffix = appliedCount === 0 && skippedCount === files.length ? " (no-op)" : "";

  console.log(
    `OL-12 verify (${config.host}:${config.port}/${config.database}): ${appliedCount}/${files.length} aplicadas, ${skippedCount} omitidas${suffix}; schema_migrations=${totalApplied}/${files.length} (${elapsedMs} ms)`
  );
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
