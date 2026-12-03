import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import pg from "pg";

import { runMigrations } from "../local-host/migrate.ts";

const { Client } = pg;

const env = process.env;
const host = env.PGHOST ?? "postgres";
const port = Number(env.PGPORT ?? "5432");
const database = env.POSTGRES_DB ?? "superrestaurant";
const adminUser = env.POSTGRES_USER ?? "postgres";
const adminPassword = required("POSTGRES_PASSWORD");
const caCertPath = env.CA_CERT_PATH ?? "/certs/root.crt";
const bootstrapDir = env.BOOTSTRAP_DIR ?? "/bootstrap";
const initSqlDir = env.INIT_SQL_DIR ?? "/app/init-sql";
const migrationsDir = env.MIGRATIONS_DIR ?? "/migrations";
const backupsDir = env.BACKUPS_DIR ?? "/backups";
const kdsConfigDir = env.KDS_CONFIG_DIR ?? "/kds-config";
const gotrueHealthUrl = env.GOTRUE_HEALTH_URL ?? "http://gotrue:9999/health";
const srHost = env.SR_HOST ?? "superrestaurant.localhost";
const srHttpsPort = env.SR_HTTPS_PORT ?? "8443";
const publishableKey = required("SUPABASE_PUBLISHABLE_KEY");

const log = (message) => console.log(`[init] ${message}`);

function required(name) {
  const value = env[name];
  if (value === undefined || value.trim() === "") throw new Error(`${name} is required`);
  return value;
}

function pgEnv() {
  return {
    ...process.env,
    PGPASSWORD: adminPassword,
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: caCertPath
  };
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve(Buffer.concat(stdout).toString("utf8"));
        return;
      }
      const detail = Buffer.concat(stderr).toString("utf8").trim().slice(0, 2_000);
      reject(new Error(`${command} exited with ${code}${detail ? `: ${detail}` : ""}`));
    });
  });
}

function psqlArgs(file, variables) {
  const args = [
    "-h", host,
    "-p", String(port),
    "-U", adminUser,
    "-d", database,
    "-v", "ON_ERROR_STOP=1",
    "-X",
    "-f", file
  ];
  for (const [name, value] of Object.entries(variables ?? {})) {
    args.push("-v", `${name}=${value}`);
  }
  return args;
}

function adminConnection() {
  return {
    host,
    port,
    user: adminUser,
    password: adminPassword,
    database,
    ssl: {
      ca: readFileSync(caCertPath, "utf8"),
      servername: host,
      rejectUnauthorized: true
    }
  };
}

async function waitForPostgres() {
  for (let attempt = 1; attempt <= 60; attempt += 1) {
    const client = new Client(adminConnection());
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end();
      log(`PostgreSQL listo (intento ${attempt})`);
      return;
    } catch {
      await client.end().catch(() => undefined);
      await sleep(2_000);
    }
  }
  throw new Error("PostgreSQL no respondió en 120 s");
}

async function waitForGotrue() {
  for (let attempt = 1; attempt <= 90; attempt += 1) {
    try {
      const response = await fetch(gotrueHealthUrl, { signal: AbortSignal.timeout(3_000) });
      if (response.status === 200) {
        log(`GoTrue saludable (intento ${attempt})`);
        return;
      }
    } catch {
      // GoTrue may still be migrating or restarting after the pre-bootstrap.
    }
    await sleep(2_000);
  }
  throw new Error("GoTrue no respondió 200 en /health en 180 s");
}

async function stageMigrations() {
  const target = "/tmp/sr-migrations";
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  const entries = await readdir(migrationsDir);
  let staged = 0;
  for (const name of entries) {
    if (!name.toLowerCase().endsWith(".sql")) continue;
    const raw = await readFile(join(migrationsDir, name), "utf8");
    const normalized = raw
      .replace(/^\uFEFF/u, "")
      .replace(/^\s*begin\s*;\s*/iu, "")
      .replace(/\s*commit\s*;\s*$/iu, "");
    await writeFile(join(target, name), normalized, "utf8");
    staged += 1;
  }
  log(`Migraciones preparadas para el runner: ${staged}`);
  return target;
}

const backup = {
  async backupBeforeMigrate() {
    await mkdir(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
    const file = join(backupsDir, `pre-migrate-${stamp}.dump`);
    await run("pg_dump", [
      "-h", host,
      "-p", String(port),
      "-U", adminUser,
      "-d", database,
      "--format=custom",
      "--file", file
    ], { env: pgEnv() });
    log(`Respaldo previo escrito en ${file}`);
  }
};

async function applyMigrations() {
  const stagedDir = await stageMigrations();
  const client = new Client(adminConnection());
  await client.connect();
  try {
    const applied = await runMigrations(client, stagedDir, backup);
    log(applied.length === 0 ? "Migraciones al día" : `Migraciones aplicadas: ${applied.join(", ")}`);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function writeKdsConfig() {
  await mkdir(kdsConfigDir, { recursive: true });
  const origin = `https://${srHost}:${srHttpsPort}`;
  const payload = {
    apiBaseUrl: origin,
    supabaseUrl: origin,
    supabasePublishableKey: publishableKey
  };
  await writeFile(join(kdsConfigDir, "config.json"), `${JSON.stringify(payload, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o644
  });
  log(`Configuración de KDS escrita en ${join(kdsConfigDir, "config.json")}`);
}

async function main() {
  await waitForPostgres();

  await run("psql", psqlArgs(join(bootstrapDir, "00a-pre-gotrue.sql")), { env: pgEnv() });
  log("00a-pre-gotrue.sql aplicado");

  await run("psql", psqlArgs(join(initSqlDir, "10-passwords.sql")), { env: { ...pgEnv(), SR_API_PASSWORD: required("SR_API_PASSWORD"), AUTH_ADMIN_PASSWORD: required("SUPABASE_AUTH_ADMIN_PASSWORD") } });
  log("Contraseñas de roles LOGIN asignadas");

  await waitForGotrue();

  await run("psql", psqlArgs(join(bootstrapDir, "00b-post-gotrue.sql")), { env: pgEnv() });
  log("00b-post-gotrue.sql aplicado");

  await run("psql", psqlArgs(join(bootstrapDir, "01-storage-shim.sql")), { env: pgEnv() });
  log("01-storage-shim.sql aplicado");

  await applyMigrations();

  await run("psql", psqlArgs(join(initSqlDir, "20-app-api-password.sql")), { env: { ...pgEnv(), APP_API_PASSWORD: required("APP_API_PASSWORD") } });
  log("Login de app_api habilitado");

  await writeKdsConfig();
  log("Inicialización completa");
}

main().catch((error) => {
  console.error(`[init] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
