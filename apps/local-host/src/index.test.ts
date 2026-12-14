import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { parseInstallConfig, type InstallConfig } from "./config.js";
import {
  LocalHostError,
  buildLocalHostPaths,
  buildPgRestoreArgs,
  buildServiceSpecs,
  createLocalHost,
  createVersionJunction,
  describeError,
  isDirectRun,
  main,
  resolveDataDir,
  runFirstBootMigrations,
  type AutostartController,
  type BackupController,
  type LocalHostBinaries,
  type LocalHostPorts,
  type LocalHostRuntime,
  type MigrationController,
  type StatusController,
  type SupervisorController,
  type UpdaterController,
} from "./index.js";
import type { BackupResult } from "./backup.js";
import { MigrationError } from "./migrate.js";
import { LocalInitError } from "./init.js";
import type { AutostartStatus } from "./autostart.js";
import type { BackupStatus } from "./status-page/index.js";
import type { UpdateResult } from "./update.js";

interface Calls {
  readonly items: string[];
}

interface Faults {
  supervisorStart?: boolean;
  schedulerStart?: boolean;
}

function installConfig(dataDir: string): InstallConfig {
  return parseInstallConfig({
    deploymentMode: "local",
    ports: { web: 18543, api: 18544, kds: 18545, auth: 18546, postgres: 18547, gateway: 18548 },
    dataDir,
    corsOrigins: [],
  });
}

function autostartStatus(enabled: boolean): AutostartStatus {
  return {
    enabled,
    shortcutInstalled: enabled,
    shortcutPath: "C:\\Startup\\superRestaurant-autostart.bat",
    launcherPath: "C:\\superRestaurant\\Iniciar superRestaurant.bat",
    power: {
      currentStandbyTimeoutAcMinutes: 30,
      sleepPrevented: enabled,
      previousStandbyTimeoutAcMinutes: 30,
    },
  };
}

const backupResult = (path: string): BackupResult => ({
  reason: "pre-migrate",
  filename: "superrestaurant-20261203-030000-pre-migrate.dump",
  path,
  sizeBytes: 1024,
  createdAt: new Date("2026-12-03T03:00:00.000Z"),
  verification: "custom",
  rotation: { keptDaily: [], keptWeekly: [], keptProtected: [], deleted: [] },
  externalCopy: { copied: false, skippedReason: "not_configured" },
});

const updateResult = (version: string): UpdateResult => ({
  status: "updated",
  fromVersion: "1.0.0",
  toVersion: version,
  activeVersion: version,
  migrationsApplied: ["20261203000100"],
  databaseRestored: false,
  servicesRunning: true,
});

interface Harness {
  readonly ports: LocalHostPorts;
  readonly calls: Calls;
  readonly faults: Faults;
  readonly restored: string[];
  readonly updated: string[];
  readonly lastBackup: BackupStatus | null;
}

function createHarness(dataDir: string, faults: Faults = {}): Harness {
  const calls: Calls = { items: [] };
  const restored: string[] = [];
  const updated: string[] = [];
  const state: { lastBackup: BackupStatus | null } = { lastBackup: null };
  const scheduler = {
    async start(): Promise<void> {
      calls.items.push("scheduler:start");
      if (faults.schedulerStart === true) throw new Error("scheduler roto");
    },
    stop(): void {
      calls.items.push("scheduler:stop");
    },
  };
  const backup: BackupController = {
    scheduler,
    async run(reason) {
      calls.items.push(`backup:${reason}`);
      return backupResult("C:\\backups\\pre.dump");
    },
    async backupBeforeMigrate() {
      calls.items.push("backup:pre-migrate");
    },
    async restore(path) {
      calls.items.push("restore");
      restored.push(path);
    },
    async lastBackup() {
      return state.lastBackup;
    },
  };
  const migration: MigrationController = {
    async run() {
      calls.items.push("migrate");
      return ["20261203000100"];
    },
  };
  const status: StatusController = {
    async start() {
      calls.items.push("status:start");
    },
    async stop() {
      calls.items.push("status:stop");
    },
    url: "http://127.0.0.1:8440/estado",
  };
  const supervisor: SupervisorController = {
    async start() {
      calls.items.push("supervisor:start");
      if (faults.supervisorStart === true) throw new Error("servicio roto password=hunter2");
    },
    async stop() {
      calls.items.push("supervisor:stop");
    },
    async restart() {
      calls.items.push("supervisor:restart");
    },
    getStatus() {
      return [{ name: "postgres", state: "healthy", pid: 10, restarts: 0 }];
    },
    async waitForHealth() {
      calls.items.push("supervisor:health");
    },
  };
  const updater: UpdaterController = {
    async run(version) {
      updated.push(version);
      calls.items.push(`update:${version}`);
      return updateResult(version);
    },
  };
  const autostart: AutostartController = {
    async enable() {
      calls.items.push("autostart:enable");
      return autostartStatus(true);
    },
    async disable() {
      calls.items.push("autostart:disable");
      return autostartStatus(false);
    },
    async status() {
      calls.items.push("autostart:status");
      return autostartStatus(true);
    },
  };
  return {
    ports: {
      paths: buildLocalHostPaths(dataDir),
      config: installConfig(dataDir),
      supervisor,
      backup,
      migration,
      status,
      updater,
      autostart,
    },
    calls,
    faults,
    restored,
    updated,
    lastBackup: state.lastBackup,
  };
}

const binaries: LocalHostBinaries = {
  node: "C:\\runtime\\node\\node.exe",
  initdb: "C:\\runtime\\pgsql\\bin\\initdb.exe",
  postgres: "C:\\runtime\\pgsql\\bin\\postgres.exe",
  pgCtl: "C:\\runtime\\pgsql\\bin\\pg_ctl.exe",
  pgDump: "C:\\runtime\\pgsql\\bin\\pg_dump.exe",
  pgRestore: "C:\\runtime\\pgsql\\bin\\pg_restore.exe",
  psql: "C:\\runtime\\pgsql\\bin\\psql.exe",
  gotrue: "C:\\runtime\\gotrue\\gotrue.exe",
  caddy: "C:\\runtime\\caddy\\caddy.exe",
};

test("start arranca respaldo, estado y servicios en orden y stop los baja al revés", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-start-"));
  try {
    const harness = createHarness(dir);
    const runtime = await createLocalHost({ ports: harness.ports });
    await runtime.start();
    assert.deepEqual(harness.calls.items, ["scheduler:start", "status:start", "supervisor:start"]);

    await runtime.stop();
    assert.deepEqual(harness.calls.items.slice(3), ["supervisor:stop", "status:stop", "scheduler:stop"]);
    await runtime.stop();
    assert.equal(harness.calls.items.length, 6);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("start espera a que el respaldo diario quede armado antes de los servicios", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-await-"));
  try {
    const harness = createHarness(dir);
    let armed = false;
    const scheduler = {
      async start(): Promise<void> {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        armed = true;
      },
      stop(): void {
        armed = false;
      },
    };
    harness.ports.backup.scheduler.start = scheduler.start;
    const runtime = await createLocalHost({ ports: harness.ports });
    const observer = harness.ports.status;
    const originalStart = observer.start.bind(observer);
    observer.start = async () => {
      assert.equal(armed, true, "el scheduler debe estar armado antes de abrir /estado");
      await originalStart();
    };
    await runtime.start();
    assert.equal(armed, true);
    await runtime.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("si un servicio falla, start apaga respaldo y estado y no deja el runtime iniciado", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-fail-"));
  try {
    const harness = createHarness(dir, { supervisorStart: true });
    const runtime = await createLocalHost({ ports: harness.ports });
    await assert.rejects(runtime.start(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes("hunter2"));
      return true;
    });
    assert.deepEqual(harness.calls.items, [
      "scheduler:start",
      "status:start",
      "supervisor:start",
      "supervisor:stop",
      "status:stop",
      "scheduler:stop",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("autostartEnabled activa el arranque automático después de los servicios", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-autostart-"));
  try {
    const harness = createHarness(dir);
    const runtime = await createLocalHost({ ports: harness.ports, autostartEnabled: true });
    await runtime.start();
    assert.equal(harness.calls.items.at(-1), "autostart:enable");
    await runtime.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("si autostart falla tras arrancar el supervisor, start baja supervisor y estado", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-autostart-fail-"));
  try {
    const harness = createHarness(dir);
    const ports: LocalHostPorts = {
      ...harness.ports,
      autostart: {
        ...harness.ports.autostart,
        async enable() {
          throw new Error("autostart roto");
        },
      },
    };
    const runtime = await createLocalHost({ ports, autostartEnabled: true });
    await assert.rejects(runtime.start());
    assert.ok(harness.calls.items.includes("supervisor:stop"));
    assert.ok(harness.calls.items.includes("status:stop"));
    assert.ok(harness.calls.items.includes("scheduler:stop"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("si supervisor.stop lanza, stop igualmente baja estado y respaldo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-stop-fail-"));
  try {
    const harness = createHarness(dir);
    const ports: LocalHostPorts = {
      ...harness.ports,
      supervisor: {
        ...harness.ports.supervisor,
        async stop() {
          harness.calls.items.push("supervisor:stop");
          throw new Error("supervisor roto");
        },
      },
    };
    const runtime = await createLocalHost({ ports });
    await runtime.start();
    await assert.rejects(runtime.stop());
    assert.ok(harness.calls.items.includes("status:stop"));
    assert.ok(harness.calls.items.includes("scheduler:stop"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("update pasa por el controlador y devuelve el resultado del actualizador", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-update-"));
  try {
    const harness = createHarness(dir);
    const runtime = await createLocalHost({ ports: harness.ports });
    const result = await runtime.update("1.1.0");
    assert.equal(result.status, "updated");
    assert.deepEqual(harness.updated, ["1.1.0"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI backup crea un respaldo manual y reporta el archivo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-backup-cli-"));
  try {
    const harness = createHarness(dir);
    const lines: string[] = [];
    const runtime: LocalHostRuntime = {
      ports: harness.ports,
      start: async () => undefined,
      stop: async () => undefined,
      update: async (version) => updateResult(version),
    };
    const code = await main(["backup", "--data-dir", dir], {
      stdout: (line) => lines.push(line),
      stderr: () => undefined,
      createRuntime: async () => runtime,
    });
    assert.equal(code, 0);
    assert.ok(harness.calls.items.includes("backup:manual"));
    const payload = JSON.parse(lines.at(-1) ?? "{}") as { filename?: string; path?: string };
    assert.equal(payload.filename, "superrestaurant-20261203-030000-pre-migrate.dump");
    assert.equal(payload.path, "C:\\backups\\pre.dump");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildPgRestoreArgs restaura propiedad y privilegios para que GoTrue vea auth.users", () => {
  const args = buildPgRestoreArgs({
    port: 54322,
    database: "superrestaurant",
    backupPath: "C:\\backups\\pre.dump",
  });
  assert.deepEqual(args, [
    "--clean",
    "--if-exists",
    "--exit-on-error",
    "-h",
    "127.0.0.1",
    "-p",
    "54322",
    "-U",
    "postgres",
    "-d",
    "superrestaurant",
    "C:\\backups\\pre.dump",
  ]);
  assert.ok(!args.includes("--no-owner"), "--no-owner rompe la propiedad de auth para supabase_auth_admin");
  assert.ok(!args.includes("--no-privileges"), "--no-privileges rompe el USAGE de auth para supabase_auth_admin");
});

test("CLI restore exige archivo y restaura el respaldo indicado", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-restore-cli-"));
  try {
    const harness = createHarness(dir);
    const runtime: LocalHostRuntime = {
      ports: harness.ports,
      start: async () => undefined,
      stop: async () => undefined,
      update: async (version) => updateResult(version),
    };
    const missing = await main(["restore"], {
      stdout: () => undefined,
      stderr: () => undefined,
      createRuntime: async () => runtime,
    });
    assert.equal(missing, 2);

    const code = await main(["restore", "C:\\backups\\pre.dump", "--data-dir", dir], {
      stdout: () => undefined,
      stderr: () => undefined,
      createRuntime: async () => runtime,
    });
    assert.equal(code, 0);
    assert.deepEqual(harness.restored, ["C:\\backups\\pre.dump"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("la junction cambia la versión activa y rechaza una versión no descargada", async () => {
  const root = await mkdtemp(join(tmpdir(), "ol29-junction-"));
  try {
    const paths = buildLocalHostPaths(join(root, "data"), { installRoot: root });
    await mkdir(join(root, "app", "1.0.0"), { recursive: true });
    await mkdir(join(root, "app", "1.1.0"), { recursive: true });
    const junction = createVersionJunction(paths);
    await junction.switchCurrent("1.0.0");
    assert.equal(await junction.currentVersion(), "1.0.0");
    await junction.switchCurrent("1.1.0");
    assert.equal(await junction.currentVersion(), "1.1.0");
    await assert.rejects(junction.prepareVersion("9.9.9"), LocalHostError);
    await junction.prepareVersion("1.1.0");
    await rm(join(root, "app", "current"), { force: true });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("isDirectRun reconoce la ruta real y la ruta de la junction app\\current", async () => {
  const root = await mkdtemp(join(tmpdir(), "ol80-direct-run-"));
  try {
    const versionDir = join(root, "app", "1.0.0");
    await mkdir(join(versionDir, "local-host", "dist"), { recursive: true });
    const entry = join(versionDir, "local-host", "dist", "index.js");
    await writeFile(entry, "export {};\n", "utf8");
    const currentDir = join(root, "app", "current");
    await symlink(versionDir, currentDir, process.platform === "win32" ? "junction" : "dir");

    assert.equal(isDirectRun(entry, pathToFileURL(entry).href), true);
    assert.equal(
      isDirectRun(join(currentDir, "local-host", "dist", "index.js"), pathToFileURL(entry).href),
      true,
    );
    assert.equal(isDirectRun(undefined, pathToFileURL(entry).href), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CLI start escribe el pid y stop deja la solicitud de parada", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-cli-"));
  try {
    const lines: string[] = [];
    const errors: string[] = [];
    const harness = createHarness(dir);
    const runtime: LocalHostRuntime = {
      ports: harness.ports,
      start: async () => undefined,
      stop: async () => undefined,
      update: async (version) => updateResult(version),
    };
    const startCode = await main(["start", "--data-dir", dir], {
      stdout: (line) => lines.push(line),
      stderr: (line) => errors.push(line),
      createRuntime: async () => runtime,
      firstBoot: async () => undefined,
      waitForStop: false,
    });
    assert.equal(startCode, 0);
    assert.equal(await readFile(join(dir, "config", "local-host.pid"), "utf8"), `${process.pid}\n`);

    const stopCode = await main(["stop", "--data-dir", dir], {
      stdout: (line) => lines.push(line),
      stderr: (line) => errors.push(line),
      stopWaitTimeoutMs: 20,
      stopPollIntervalMs: 5,
    });
    assert.equal(stopCode, 1);
    const request = JSON.parse(await readFile(join(dir, "config", ".stop-request"), "utf8")) as {
      pid: number;
    };
    assert.equal(request.pid, process.pid);

    await rm(join(dir, "config", "local-host.pid"), { force: true });
    const idleCode = await main(["stop", "--data-dir", dir], {
      stdout: (line) => lines.push(line),
      stderr: (line) => errors.push(line),
    });
    assert.equal(idleCode, 0);
    assert.ok(lines.some((line) => line.includes("no está corriendo")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI reporta comando desconocido y ayuda", async () => {
  const lines: string[] = [];
  const errors: string[] = [];
  assert.equal(await main(["nada"], { stdout: (l) => lines.push(l), stderr: (e) => errors.push(e) }), 2);
  assert.equal(await main(["help"], { stdout: (l) => lines.push(l), stderr: (e) => errors.push(e) }), 0);
  assert.ok(lines.some((line) => line.includes("Uso: local-host")));
});

test("resolveDataDir toma la carpeta de datos del entorno y exige una", () => {
  const datos = resolve(tmpdir(), "datos");
  const explicito = resolve(tmpdir(), "explicito");
  assert.equal(resolveDataDir({ env: { SR_LOCAL_HOST_DATA_DIR: datos } }), datos);
  assert.equal(
    resolveDataDir({ env: { LOCAL_HOST_DATA_DIR: resolve(tmpdir(), "datos2") }, dataDir: explicito }),
    explicito,
  );
  assert.throws(() => resolveDataDir({ env: {} }), LocalHostError);
});

test("describeError redacta secretos", () => {
  const text = describeError(new Error("fallo password=hunter2 Authorization: Bearer abc123"));
  assert.ok(!text.includes("hunter2"));
  assert.ok(!text.includes("abc123"));
  assert.ok(text.includes("password="));
});

test("describeError agrega el diagnostico de la causa de un LocalInitError", () => {
  const cause = new MigrationError("MIGRATION_EXECUTION_FAILED", "Migration failed", {
    file: "20260830000100_create_tenancy_memberships.sql",
    cause: { code: "42501", severity: "ERROR" },
  });
  const error = new LocalInitError("INIT_APP_MIGRATIONS_FAILED", "app_migrations", cause);
  const text = describeError(error);
  assert.ok(text.includes("No se pudieron aplicar las actualizaciones iniciales"));
  assert.match(text, /codigo=MIGRATION_EXECUTION_FAILED/u);
  assert.match(text, /archivo=20260830000100_create_tenancy_memberships\.sql/u);
  assert.match(text, /postgres=42501\/ERROR/u);
});

test("buildServiceSpecs arma el orden canónico con sus puertos", () => {
  const dir = "C:\\superRestaurant\\data";
  const paths = buildLocalHostPaths(dir, { installRoot: "C:\\superRestaurant" });
  const specs = buildServiceSpecs({
    config: installConfig(dir),
    paths,
    binaries,
    secrets: { jwtSecret: "jwt", supabaseAuthAdminPassword: "auth" },
  });
  assert.deepEqual(
    specs.map((spec) => spec.name),
    ["postgres", "gotrue", "api", "web", "kds", "caddy"],
  );
  assert.ok(specs.every((spec) => typeof spec.health === "function"));
  assert.equal(specs[0]!.command, "C:\\runtime\\pgsql\\bin\\pg_ctl.exe");
  assert.equal(specs[0]!.daemon, true);
  assert.ok(specs[0]!.args?.includes("start"));
  assert.ok(specs[0]!.args?.includes(paths.pgDataDir));
  assert.ok(specs[1]!.env?.PORT === "18546");
  // Regresion: el supervisor debe arrancar GoTrue con el mismo contrato que
  // `init` (API_EXTERNAL_URL, base `superrestaurant` y TLS verificado).
  assert.equal(specs[1]!.env?.API_EXTERNAL_URL, "https://localhost:18544");
  assert.equal(specs[1]!.env?.GOTRUE_DB_NAMESPACE, "auth");
  assert.match(specs[1]!.env?.DATABASE_URL ?? "", /\/superrestaurant\?sslmode=verify-full/u);
  assert.ok(specs[3]!.env?.PORT === "3000");
  assert.ok(specs[2]!.env?.PORT === "3001");
  assert.ok(specs[4]!.env?.PORT === "3002");
  assert.equal(specs[2]!.env?.SUPABASE_URL, "https://localhost:18544");
  assert.equal(specs[2]!.env?.DATABASE_EXPECTED_HOST, "127.0.0.1");
  // Regresion: la API aborta con DATA_DIR_REQUIRED si no recibe la carpeta de datos.
  assert.equal(specs[2]!.env?.DATA_DIR, paths.dataDir);
  // La API exige un secreto HMAC de >= 32 caracteres para los cursores de sync.
  assert.ok((specs[2]!.env?.SYNC_CURSOR_SECRET ?? "").length >= 32);
  assert.notEqual(specs[2]!.env?.SYNC_CURSOR_SECRET, "jwt");
  assert.equal(specs[3]!.env?.API_BASE_URL, "https://localhost:18544");
  assert.equal(specs[4]!.env?.KDS_API_BASE_URL, "https://localhost:18544");
});

test("las rutas siguen el layout de instalaci�n", () => {
  const root = resolve(tmpdir(), "superRestaurant");
  const paths = buildLocalHostPaths(join(root, "data"));
  assert.equal(paths.installRoot, root);
  assert.equal(paths.currentDir, join(root, "app", "current"));
  assert.equal(paths.migrationsDir, join(root, "app", "current", "sql"));
  assert.equal(paths.pgDataDir, join(root, "data", "pgdata"));
  assert.equal(paths.installConfigPath, join(root, "data", "config", "install.json"));
});

test("el PID y la solicitud de parada viven en config", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol29-files-"));
  try {
    const paths = buildLocalHostPaths(dir);
    assert.equal(paths.pidFile, join(dir, "config", "local-host.pid"));
    await mkdir(paths.configDir, { recursive: true });
    await writeFile(paths.stopRequestFile, "x");
    assert.ok((await stat(paths.stopRequestFile)).isFile());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI start ejecuta el primer arranque antes de crear el runtime", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol80-boot-"));
  try {
    const order: string[] = [];
    const harness = createHarness(dir);
    const code = await main(["start", "--data-dir", dir], {
      stdout: () => undefined,
      stderr: () => undefined,
      firstBoot: async () => { order.push("firstBoot"); },
      createRuntime: async () => {
        order.push("runtime");
        return {
          ports: harness.ports,
          start: async () => undefined,
          stop: async () => undefined,
          update: async (version) => updateResult(version),
        };
      },
      waitForStop: false,
    });
    assert.equal(code, 0);
    assert.deepEqual(order, ["firstBoot", "runtime"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("las migraciones de primer arranque cierran la sesión antes de parar PostgreSQL", async () => {
  const root = await mkdtemp(join(tmpdir(), "ol80-migrate-"));
  try {
    const paths = buildLocalHostPaths(join(root, "data"), { installRoot: root });
    await mkdir(join(paths.currentDir, "sql"), { recursive: true });
    let closed = 0;
    await runFirstBootMigrations({
      paths,
      config: installConfig(root),
      secrets: {},
      createClient: async () => ({
        query: async (sql: string) => {
          if (sql.includes("pg_advisory_unlock")) return { rows: [{ pg_advisory_unlock: true }] };
          if (sql.startsWith("SELECT version, NULL::text AS checksum")) return { rows: [] };
          return { rows: [] };
        },
        end: async () => {
          closed += 1;
        },
      }),
    });
    assert.equal(closed, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("las migraciones de primer arranque cierran la sesión aunque fallen", async () => {
  const root = await mkdtemp(join(tmpdir(), "ol80-migrate-fail-"));
  try {
    const paths = buildLocalHostPaths(join(root, "data"), { installRoot: root });
    let closed = 0;
    await assert.rejects(
      runFirstBootMigrations({
        paths,
        config: installConfig(root),
        secrets: {},
        createClient: async () => ({
          query: async () => ({ rows: [] }),
          end: async () => {
            closed += 1;
          },
        }),
      }),
    );
    assert.equal(closed, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CLI init ejecuta el primer arranque y devuelve 0", async () => {  const dir = await mkdtemp(join(tmpdir(), "ol80-init-"));
  try {
    const lines: string[] = [];
    let calls = 0;
    const code = await main(["init", "--data-dir", dir], {
      stdout: (line) => lines.push(line),
      stderr: () => undefined,
      firstBoot: async () => { calls += 1; },
    });
    assert.equal(code, 0);
    assert.equal(calls, 1);
    assert.ok(lines.some((line) => line.includes("Instalaci")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
