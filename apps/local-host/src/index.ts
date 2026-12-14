/**
 * Cableado del supervisor local (OL-29).
 *
 * Une los modulos ya fusionados (`compose` de procesos, runner de migraciones,
 * respaldos, `/estado`, autoarranque y actualizador) detras de una sola API y
 * de una CLI (`start` / `stop` / `update` / `autostart` / `status`).
 *
 * Todo el estado externo se concentra en puertos inyectables (`LocalHostPorts`),
 * de modo que las pruebas ejercitan el ciclo completo sin PostgreSQL real.
 */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import {
  mkdir,
  readFile,
  readdir,
  readlink,
  rm,
  rmdir,
  stat,
  statfs,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { readInstallConfig, type InstallConfig } from "./config.js";
import {
  DEFAULT_INSTALL_PORTS,
  buildGotrueEnvironment,
  describeInitCause,
  initializeLocalHost,
  resolveSyncCursorSecret,
} from "./init.js";
import { readSecrets, type SecretValues } from "./secrets.js";
import { runMigrations, type MigrationClient } from "./migrate.js";
import {
  BackupError,
  createDailyBackupScheduler,
  createMigrationBackupPort,
  createNodeBackupProcessRunner,
  parseBackupFilename,
  runBackup,
  type BackupProcessRunner,
  type BackupReason,
  type BackupResult,
  type DailyBackupScheduler,
  type RunBackupOptions,
} from "./backup.js";
import {
  ServiceSupervisor,
  redactSecrets,
  type ServiceSpec,
  type ServiceStatus,
} from "./processes.js";
import {
  delay,
  httpHealthProbe,
  tcpHealthProbe,
  waitForHealth,
  type HealthProbe,
} from "./health.js";
import {
  DEFAULT_STATUS_PORT,
  createStatusPageServer,
  type BackupStatus,
  type StatusPageServer,
  type StatusServiceSource,
} from "./status-page/index.js";
import {
  createAutostartManager,
  resolveDefaultLauncherPath,
  type AutostartManager,
  type AutostartStatus,
} from "./autostart.js";
import { runUpdate, type UpdatePorts, type UpdateResult } from "./update.js";

export const DATA_DIR_ENV = "SR_LOCAL_HOST_DATA_DIR";
export const INSTALL_DIR_ENV = "SR_LOCAL_HOST_INSTALL_DIR";
const DATA_DIR_ENV_FALLBACK = "LOCAL_HOST_DATA_DIR";
const PID_FILENAME = "local-host.pid";
const STOP_REQUEST_FILENAME = ".stop-request";

export class LocalHostError extends Error {
  public readonly code: string;

  public constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "LocalHostError";
    this.code = code;
  }
}

const ERROR_MESSAGES: Record<string, string> = {
  LOCAL_HOST_DATA_DIR_MISSING:
    "No se indicó la carpeta de datos. Usa --data-dir o la variable SR_LOCAL_HOST_DATA_DIR.",
  LOCAL_HOST_ALREADY_STARTED: "El supervisor local ya está iniciado en este proceso.",
  LOCAL_HOST_CURRENT_VERSION_MISSING: "No se encontró la versión activa en app\\current.",
  LOCAL_HOST_VERSION_MISSING: "La versión indicada no está descargada.",
  LOCAL_HOST_COMMAND_UNKNOWN: "Comando no reconocido.",
  LOCAL_HOST_MIGRATION_CLIENT_MISSING:
    "No hay controlador de PostgreSQL disponible para aplicar migraciones.",
  LOCAL_HOST_START_FAILED: "No se pudo iniciar el supervisor local.",
};

function userMessage(code: string): string {
  return ERROR_MESSAGES[code] ?? code;
}

export function describeError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const record = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : undefined;
  const cause = record?.cause;
  const suffix = cause === undefined ? "" : ` [${describeInitCause(cause)}]`;
  return redactSecrets(`${text}${suffix}`).slice(0, 500);
}

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

export interface LocalHostPaths {
  readonly dataDir: string;
  readonly installRoot: string;
  readonly configDir: string;
  readonly installConfigPath: string;
  readonly secretsPath: string;
  readonly caCertPath: string;
  readonly backupsDir: string;
  readonly logsDir: string;
  readonly pgDataDir: string;
  readonly appDir: string;
  readonly currentDir: string;
  readonly migrationsDir: string;
  readonly pidFile: string;
  readonly stopRequestFile: string;
}

export interface LocalHostPathOptions {
  readonly installRoot?: string;
  readonly migrationsDir?: string;
}

/** Layout de `docs/plans/operable-local/PLAN.md` §2.2. */
export function buildLocalHostPaths(
  dataDir: string,
  options: LocalHostPathOptions = {},
): LocalHostPaths {
  const dataDirAbsolute = resolve(dataDir);
  const installRoot = resolve(
    options.installRoot ??
      (basename(dataDirAbsolute) === "data" ? dirname(dataDirAbsolute) : dataDirAbsolute),
  );
  const configDir = join(dataDirAbsolute, "config");
  const appDir = join(installRoot, "app");
  const currentDir = join(appDir, "current");
  return {
    dataDir: dataDirAbsolute,
    installRoot,
    configDir,
    installConfigPath: join(configDir, "install.json"),
    secretsPath: join(configDir, "secrets.dat"),
    caCertPath: join(dataDirAbsolute, "ca", "root.crt"),
    backupsDir: join(dataDirAbsolute, "backups"),
    logsDir: join(dataDirAbsolute, "logs"),
    pgDataDir: join(dataDirAbsolute, "pgdata"),
    appDir,
    currentDir,
    migrationsDir: options.migrationsDir ?? join(currentDir, "sql"),
    pidFile: join(configDir, PID_FILENAME),
    stopRequestFile: join(configDir, STOP_REQUEST_FILENAME),
  };
}

// ---------------------------------------------------------------------------
// Puertos del supervisor
// ---------------------------------------------------------------------------

export interface SupervisorController {
  start(): Promise<void>;
  stop(): Promise<void>;
  restart(): Promise<void>;
  getStatus(): readonly ServiceStatus[];
  waitForHealth(): Promise<void>;
}

export interface BackupController {
  readonly scheduler: Pick<DailyBackupScheduler, "start" | "stop">;
  run(reason: BackupReason): Promise<BackupResult>;
  backupBeforeMigrate(): Promise<void>;
  restore(backupPath: string): Promise<void>;
  lastBackup(): Promise<BackupStatus | null>;
}

export interface MigrationController {
  run(): Promise<readonly string[]>;
}

export interface StatusController {
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly url: string;
}

export interface UpdaterController {
  run(version: string): Promise<UpdateResult>;
}

export interface AutostartController {
  enable(): Promise<AutostartStatus>;
  disable(): Promise<AutostartStatus>;
  status(): Promise<AutostartStatus>;
}

export interface LocalHostPorts {
  readonly paths: LocalHostPaths;
  readonly config: InstallConfig;
  readonly supervisor: SupervisorController;
  readonly backup: BackupController;
  readonly migration: MigrationController;
  readonly status: StatusController;
  readonly updater: UpdaterController;
  readonly autostart: AutostartController;
}

export interface LocalHostRuntime {
  readonly ports: LocalHostPorts;
  start(): Promise<void>;
  stop(): Promise<void>;
  update(version: string): Promise<UpdateResult>;
}

// ---------------------------------------------------------------------------
// Binarios y servicios
// ---------------------------------------------------------------------------

export interface LocalHostBinaries {
  readonly node: string;
  readonly initdb: string;
  readonly postgres: string;
  readonly pgCtl: string;
  readonly pgDump: string;
  readonly pgRestore: string;
  readonly psql: string;
  readonly gotrue: string;
  readonly caddy: string;
}

export interface ServiceBuildContext {
  readonly config: InstallConfig;
  readonly paths: LocalHostPaths;
  readonly binaries: LocalHostBinaries;
  readonly secrets: SecretValues;
}

function runtimeBinaries(installRoot: string, overrides: Partial<LocalHostBinaries>): LocalHostBinaries {
  const runtime = join(installRoot, "runtime");
  const windows = process.platform === "win32";
  const exe = (name: string): string => (windows ? `${name}.exe` : name);
  const pgBin = join(runtime, "pgsql", "bin");
  return {
    node: overrides.node ?? process.execPath,
    initdb: overrides.initdb ?? join(pgBin, exe("initdb")),
    postgres: overrides.postgres ?? join(pgBin, exe("postgres")),
    pgCtl: overrides.pgCtl ?? join(pgBin, exe("pg_ctl")),
    pgDump: overrides.pgDump ?? join(pgBin, exe("pg_dump")),
    pgRestore: overrides.pgRestore ?? join(pgBin, exe("pg_restore")),
    psql: overrides.psql ?? join(pgBin, exe("psql")),
    gotrue: overrides.gotrue ?? join(runtime, "gotrue", exe("gotrue")),
    caddy: overrides.caddy ?? join(runtime, "caddy", exe("caddy")),
  };
}

function loopbackUrl(port: number, path = "/"): string {
  return `http://127.0.0.1:${port}${path}`;
}

/**
 * Internal ports of the services behind Caddy. The Caddyfile template proxies
 * the public gateway ports (install.json `ports`) to these upstreams.
 */
export const SERVICE_PORTS = Object.freeze({ web: 3000, api: 3001, kds: 3002 });

/** Servicios del supervisor en el orden de `SERVICE_ORDER`. */
export function buildServiceSpecs(context: ServiceBuildContext): readonly ServiceSpec[] {
  const { config, paths, binaries, secrets } = context;
  const ports = config.ports;
  const node = binaries.node;
  const app = paths.currentDir;

  return [
    {
      name: "postgres",
      // Windows refuses to run postgres.exe directly under an administrator;
      // pg_ctl launches it with a restricted token, exactly like `init` does.
      command: binaries.pgCtl,
      args: ["start", "-D", paths.pgDataDir, "-l", join(paths.logsDir, "postgres.log"), "-w"],
      cwd: paths.dataDir,
      daemon: true,
      health: tcpHealthProbe({ host: "127.0.0.1", port: ports.postgres }),
      stop: async () => {
        const runner = createNodeBackupProcessRunner();
        const result = await runner.run(
          binaries.pgCtl,
          ["stop", "-D", paths.pgDataDir, "-m", "fast", "-w"],
          { timeoutMs: 60_000 },
        );
        if (result.exitCode !== 0) throw new LocalHostError("LOCAL_HOST_PG_STOP_FAILED");
      },
    },
    {
      name: "gotrue",
      command: binaries.gotrue,
      args: ["serve"],
      cwd: app,
      env: buildGotrueEnvironment({
        ports,
        jwtSecret: secrets.jwtSecret ?? "",
        supabaseAuthAdminPassword: secrets.supabaseAuthAdminPassword ?? "",
        caCertPath: paths.caCertPath,
      }),
      health: httpHealthProbe({ url: loopbackUrl(ports.auth, "/health") }),
    },
    {
      name: "api",
      command: node,
      args: [join(app, "api", "dist", "main.js")],
      cwd: join(app, "api"),
      env: {
        NODE_ENV: "production",
        DEPLOYMENT_MODE: "local",
        HOST: "127.0.0.1",
        PORT: String(SERVICE_PORTS.api),
        // The API reads DATA_DIR for local catalog images; SR_DATA_DIR stays as
        // the local-host convention for other launch paths.
        DATA_DIR: paths.dataDir,
        SR_DATA_DIR: paths.dataDir,
        // El gateway TLS local usa la CA propia; sin esto la API no puede verificar los tokens
        // contra GoTrue ni consultar los archivos servidos por Caddy.
        NODE_EXTRA_CA_CERTS: paths.caCertPath,
        SUPABASE_URL: `https://localhost:${ports.api}`,
        SUPABASE_PUBLISHABLE_KEY: secrets.publishableKey ?? "sb_publishable_local",
        DATABASE_URL: `postgresql://app_api:${encodeURIComponent(secrets.appApiPassword ?? "")}@127.0.0.1:${ports.postgres}/superrestaurant?sslmode=verify-full`,
        DATABASE_CA_CERT_PATH: paths.caCertPath,
        DATABASE_EXPECTED_HOST: "127.0.0.1",
        SYNC_CURSOR_SECRET: resolveSyncCursorSecret(secrets),
        CORS_ORIGINS: `https://localhost:${ports.web},https://localhost:${ports.api},https://localhost:${ports.kds}`,
      },
      health: httpHealthProbe({ url: loopbackUrl(SERVICE_PORTS.api, "/health") }),
    },
    {
      name: "web",
      command: node,
      args: [join(app, "web", "server.js")],
      cwd: join(app, "web"),
      env: {
        NODE_ENV: "production",
        HOSTNAME: "127.0.0.1",
        PORT: String(SERVICE_PORTS.web),
        NODE_EXTRA_CA_CERTS: paths.caCertPath,
        SUPABASE_URL: `https://localhost:${ports.api}`,
        SUPABASE_PUBLISHABLE_KEY: secrets.publishableKey ?? "sb_publishable_local",
        API_BASE_URL: `https://localhost:${ports.api}`,
        WEB_ORIGIN: `https://localhost:${ports.web}`,
        RECEIPT_COOKIE_SECRET: secrets.jwtSecret ?? "",
      },
      health: httpHealthProbe({ url: loopbackUrl(SERVICE_PORTS.web) }),
    },
    {
      name: "kds",
      command: node,
      args: [join(app, "kds", "server.js")],
      cwd: join(app, "kds"),
      env: {
        NODE_ENV: "production",
        HOSTNAME: "127.0.0.1",
        PORT: String(SERVICE_PORTS.kds),
        NODE_EXTRA_CA_CERTS: paths.caCertPath,
        KDS_API_BASE_URL: `https://localhost:${ports.api}`,
        KDS_SUPABASE_URL: `https://localhost:${ports.api}`,
        KDS_SUPABASE_PUBLISHABLE_KEY: secrets.publishableKey ?? "sb_publishable_local",
      },
      health: httpHealthProbe({ url: loopbackUrl(SERVICE_PORTS.kds, "/health") }),
    },
    {
      name: "caddy",
      command: binaries.caddy,
      args: ["run", "--config", join(paths.configDir, "Caddyfile"), "--adapter", "caddyfile"],
      cwd: paths.installRoot,
      health: tcpHealthProbe({ host: "127.0.0.1", port: ports.gateway }),
    },
  ];
}

// ---------------------------------------------------------------------------
// Primer arranque (OL-80): init + Caddyfile antes de levantar el supervisor
// ---------------------------------------------------------------------------

/** Renders `data\config\Caddyfile` from the installed renderer when present. */
export async function renderInstalledCaddyfile(paths: LocalHostPaths): Promise<boolean> {
  const renderer = join(paths.currentDir, "local-host", "caddy", "render-caddyfile.mjs");
  if (!(await fileExists(renderer))) return false;
  const template = join(paths.currentDir, "local-host", "Caddyfile.tmpl");
  const module = (await import(pathToFileURL(renderer).href)) as {
    generateCaddyfile(options: {
      installConfigPath: string;
      templatePath?: string;
      outputPath?: string;
    }): Promise<{ outputPath: string }>;
  };
  await module.generateCaddyfile({
    installConfigPath: paths.installConfigPath,
    ...(await fileExists(template) ? { templatePath: template } : {}),
    outputPath: join(paths.configDir, "Caddyfile"),
  });
  return true;
}

/**
 * Runs the first-boot migrations with a short-lived session. The session is
 * always closed before returning: `init` stops its temporary PostgreSQL right
 * after this, and a still-open client would receive a fatal `57P01` shutdown
 * notice that Node reports as an unhandled error, crashing first boot.
 */
export async function runFirstBootMigrations(options: {
  readonly paths: LocalHostPaths;
  readonly config: InstallConfig;
  readonly secrets: SecretValues;
  readonly createClient?: MigrationClientFactory;
}): Promise<void> {
  const factory = options.createClient ?? createPgMigrationClient;
  const client = await factory({ paths: options.paths, config: options.config, secrets: options.secrets });
  try {
    await runMigrations(client, join(options.paths.currentDir, "sql"), {
      backupBeforeMigrate: async () => undefined,
    });
  } finally {
    try {
      if (typeof client.release === "function") await client.release();
      else if (typeof client.end === "function") await client.end();
    } catch {
      // The runner may have destroyed the session already; nothing else to do.
    }
  }
}

/**
 * First boot: when `data\config\install.json` is missing, runs the full local
 * initialization (PostgreSQL, GoTrue, bootstrap SQL, migrations) and renders the
 * Caddyfile. Idempotent: later starts only refresh the Caddyfile.
 */
export async function ensureFirstBoot(options: LocalHostOptions, paths: LocalHostPaths): Promise<void> {
  const logger = options.logger ?? ((message: string) => console.log(redactSecrets(message)));
  const binaries = runtimeBinaries(paths.installRoot, options.binaries ?? {});
  if (!(await fileExists(paths.installConfigPath))) {
    logger("Primer arranque: preparando la instalaci?n local...");
    const installConfig = {
      deploymentMode: "local" as const,
      ports: DEFAULT_INSTALL_PORTS,
      dataDir: paths.dataDir,
      corsOrigins: [
        `https://localhost:${DEFAULT_INSTALL_PORTS.web}`,
        `https://localhost:${DEFAULT_INSTALL_PORTS.kds}`,
      ],
    };
    await initializeLocalHost({
      dataDir: paths.dataDir,
      bootstrapSqlDir: join(paths.currentDir, "sql", "bootstrap"),
      binaries: {
        initdb: binaries.initdb,
        pgCtl: binaries.pgCtl,
        psql: binaries.psql,
        gotrue: binaries.gotrue,
      },
      migrationRunner: {
        async migrate(): Promise<void> {
          const secrets = await readSecrets(paths.secretsPath);
          await runFirstBootMigrations({ paths, config: installConfig, secrets });
        },
      },
      logger,
    });
    logger("Primer arranque completado.");
  }
  await renderInstalledCaddyfile(paths);
}

// ---------------------------------------------------------------------------
// Adaptadores por defecto
// ---------------------------------------------------------------------------

export interface MigrationClientContext {
  readonly paths: LocalHostPaths;
  readonly config: InstallConfig;
  readonly secrets: SecretValues;
}

export type MigrationClientFactory = (context: MigrationClientContext) => Promise<MigrationClient>;

interface PgClientLike {
  connect(): Promise<void>;
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  end(): Promise<void>;
}

interface PgModuleLike {
  Client: new (config: Record<string, unknown>) => PgClientLike;
}

/**
 * Cliente PostgreSQL real para el runner de migraciones. `pg` viaja en el
 * paquete desplegado (OL-61); si no está, el error se traduce a un código
 * claro en lugar de filtrar una ruta o credencial.
 */
export function createPgMigrationClient(context: MigrationClientContext): Promise<MigrationClient> {
  return (async () => {
    const require = createRequire(import.meta.url);
    let module: PgModuleLike;
    try {
      module = require("pg") as PgModuleLike;
    } catch {
      throw new LocalHostError("LOCAL_HOST_MIGRATION_CLIENT_MISSING");
    }
    const ca = await readFile(context.paths.caCertPath, "utf8").catch(() => undefined);
    const client = new module.Client({
      host: "127.0.0.1",
      port: context.config.ports.postgres,
      user: "postgres",
      password: context.secrets.postgresPassword ?? "",
      database: "superrestaurant",
      ...(ca === undefined ? {} : { ssl: { ca, rejectUnauthorized: true } }),
    });
    await client.connect();
    return {
      query: (sql: string, values?: unknown[]) => client.query(sql, values),
      end: () => client.end(),
    };
  })();
}

function createSupervisorController(
  specs: readonly ServiceSpec[],
  dataDir: string,
  logger: (message: string) => void,
): SupervisorController {
  let supervisor: ServiceSupervisor | undefined;
  const probes = specs.map((spec) => spec.health);
  const build = (): ServiceSupervisor =>
    new ServiceSupervisor({
      services: specs,
      dataDir,
      onEvent: (event) => logger(`servicio: ${event.type} ${event.name}`),
    });

  return {
    async start(): Promise<void> {
      if (supervisor !== undefined) throw new LocalHostError("LOCAL_HOST_ALREADY_STARTED");
      const next = build();
      supervisor = next;
      try {
        await next.start();
      } catch (error) {
        supervisor = undefined;
        throw error;
      }
    },
    async stop(): Promise<void> {
      const current = supervisor;
      supervisor = undefined;
      if (current !== undefined) await current.stop();
    },
    async restart(): Promise<void> {
      await this.stop();
      await this.start();
    },
    getStatus(): readonly ServiceStatus[] {
      return supervisor?.getStatus() ?? specs.map((spec) => ({ name: spec.name, state: "stopped", pid: undefined, restarts: 0 }));
    },
    async waitForHealth(): Promise<void> {
      await Promise.all(probes.map((probe) => waitForHealth({ probe, timeoutMs: 60_000 })));
    },
  };
}

interface BackupControllerOptions {
  readonly config: InstallConfig;
  readonly paths: LocalHostPaths;
  readonly binaries: LocalHostBinaries;
  readonly runner: BackupProcessRunner;
  readonly logger: (message: string) => void;
}

/**
 * Arguments for restoring a manual backup into the local database.
 *
 * Ownership and privileges MUST be part of the restore: the dump is taken as
 * the `postgres` superuser from this same cluster, and GoTrue connects as
 * `supabase_auth_admin` with `search_path = auth`. Restoring with
 * `--no-owner --no-privileges` leaves the `auth` schema owned by `postgres`
 * without a USAGE grant, so Postgres silently skips it in `search_path` and
 * unqualified GoTrue queries fail with `relation "users" does not exist`.
 * Verified against PostgreSQL 17: plain `--clean --if-exists` restores the
 * owner roles and grants and keeps `auth.users` visible to GoTrue.
 */
export function buildPgRestoreArgs(input: {
  readonly port: number;
  readonly database: string;
  readonly backupPath: string;
}): string[] {
  return [
    "--clean",
    "--if-exists",
    "--exit-on-error",
    "-h",
    "127.0.0.1",
    "-p",
    String(input.port),
    "-U",
    "postgres",
    "-d",
    input.database,
    input.backupPath,
  ];
}

function createBackupController(options: BackupControllerOptions): BackupController {
  const { config, paths, binaries, runner, logger } = options;
  const verifyBackup = async (backupPath: string): Promise<void> => {
    const result = await runner.run(binaries.pgRestore, ["--list", backupPath], {
      timeoutMs: 120_000,
    });
    if (result.exitCode !== 0) {
      throw new BackupError("BACKUP_PG_RESTORE_FAILED", `pg_restore --list exit ${result.exitCode}`);
    }
  };
  const backupOptions: RunBackupOptions = {
    config,
    installConfigPath: paths.installConfigPath,
    secretsPath: paths.secretsPath,
    caCertPath: paths.caCertPath,
    backupsDir: paths.backupsDir,
    binaries: {
      pgDump: binaries.pgDump,
      pgRestore: binaries.pgRestore,
      psql: binaries.psql,
    },
    processRunner: runner,
    verifyBackup,
    logger,
  };
  const migrationPort = createMigrationBackupPort(backupOptions);
  let lastResult: BackupResult | undefined;
  const scheduler = createDailyBackupScheduler({
    ...backupOptions,
    onBackupSuccess: (result) => {
      lastResult = result;
      logger(`respaldo diario completado: ${result.filename}`);
    },
    onBackupError: (error) => logger(`respaldo diario falló: ${describeError(error)}`),
  });

  return {
    scheduler,
    run: (reason) => runBackup(reason, backupOptions),
    backupBeforeMigrate: () => migrationPort.backupBeforeMigrate(),
    async restore(backupPath: string): Promise<void> {
      let password: string;
      try {
        password = (await readSecrets(paths.secretsPath)).postgresPassword ?? "";
      } catch {
        throw new BackupError("BACKUP_SECRETS_READ_FAILED");
      }
      const result = await runner.run(
        binaries.pgRestore,
        buildPgRestoreArgs({
          port: config.ports.postgres,
          database: "superrestaurant",
          backupPath,
        }),
        {
          env: {
            PGPASSWORD: password,
            PGSSLMODE: "verify-full",
            PGSSLROOTCERT: paths.caCertPath,
          },
          timeoutMs: 600_000,
        },
      );
      if (result.exitCode !== 0) {
        throw new BackupError("BACKUP_PG_RESTORE_FAILED", `pg_restore exit ${result.exitCode}`);
      }
    },
    async lastBackup(): Promise<BackupStatus | null> {
      if (lastResult !== undefined) {
        return { lastBackupAt: lastResult.createdAt, ok: true };
      }
      try {
        const entries = await readdir(paths.backupsDir);
        let newest: Date | null = null;
        for (const entry of entries) {
          const parsed = parseBackupFilename(entry);
          if (parsed === null) continue;
          if (newest === null || parsed.timestamp > newest) newest = parsed.timestamp;
        }
        return newest === null ? null : { lastBackupAt: newest, ok: true };
      } catch {
        return null;
      }
    },
  };
}

export function createVersionJunction(paths: LocalHostPaths): {
  currentVersion(): Promise<string>;
  prepareVersion(version: string): Promise<void>;
  switchCurrent(version: string): Promise<void>;
} {
  return {
    async currentVersion(): Promise<string> {
      try {
        const target = await readlink(paths.currentDir);
        return basename(target);
      } catch {
        throw new LocalHostError("LOCAL_HOST_CURRENT_VERSION_MISSING");
      }
    },
    async prepareVersion(version: string): Promise<void> {
      const target = join(paths.appDir, version);
      const info = await stat(target).catch(() => null);
      if (info === null || !info.isDirectory()) {
        throw new LocalHostError("LOCAL_HOST_VERSION_MISSING");
      }
    },
    async switchCurrent(version: string): Promise<void> {
      await mkdir(paths.appDir, { recursive: true });
      const target = join(paths.appDir, version);
      await removeJunction(paths.currentDir);
      await symlink(target, paths.currentDir, "junction");
    },
  };
}

async function removeJunction(path: string): Promise<void> {
  try {
    await unlink(path);
    return;
  } catch (error) {
    if (!isNodeError(error, "EPERM") && !isNodeError(error, "EISDIR")) {
      if (isNodeError(error, "ENOENT")) return;
      throw error;
    }
  }
  try {
    await rmdir(path);
  } catch (error) {
    if (!isNodeError(error, "ENOENT")) throw error;
  }
}

function isNodeError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}

interface UpdateControllerOptions {
  readonly config: InstallConfig;
  readonly paths: LocalHostPaths;
  readonly supervisor: SupervisorController;
  readonly backup: BackupController;
  readonly migration: MigrationController;
  readonly logger: (message: string) => void;
}

function createUpdateController(options: UpdateControllerOptions): UpdaterController {
  const { paths, supervisor, backup, migration, logger } = options;
  const junction = createVersionJunction(paths);
  const ports: UpdatePorts = {
    backup: async () => {
      const result = await backup.run("pre-update");
      return { path: result.path };
    },
    stopServices: () => supervisor.stop(),
    startServices: () => supervisor.start(),
    currentVersion: () => junction.currentVersion(),
    prepareVersion: (version) => junction.prepareVersion(version),
    switchCurrent: (version) => junction.switchCurrent(version),
    migrate: () => migration.run(),
    waitForHealth: () => supervisor.waitForHealth(),
    restoreBackup: (path) => backup.restore(path),
    logger,
  };
  return { run: (version) => runUpdate(version, ports) };
}

async function readDiskSpace(path: string): Promise<{ freeBytes: number; totalBytes: number } | null> {
  try {
    const stats = await statfs(path);
    return {
      freeBytes: stats.bavail * stats.bsize,
      totalBytes: stats.blocks * stats.bsize,
    };
  } catch {
    return null;
  }
}

interface StatusControllerOptions {
  readonly dataDir: string;
  readonly supervisor: SupervisorController;
  readonly backup: BackupController;
  readonly specs: readonly ServiceSpec[];
  readonly port?: number;
}

function createStatusController(options: StatusControllerOptions): StatusController {
  const { dataDir, supervisor, backup, specs } = options;
  const probes: Record<string, HealthProbe> = {};
  for (const spec of specs) probes[spec.name] = spec.health;
  const source: StatusServiceSource = {
    getServices: () => supervisor.getStatus(),
    healthProbes: probes,
    getLastBackup: () => backup.lastBackup(),
    getDiskSpace: () => readDiskSpace(dataDir),
    getPairingInfo: () => null,
    restartServices: () => supervisor.restart(),
  };
  const server: StatusPageServer = createStatusPageServer({
    source,
    host: "127.0.0.1",
    port: options.port ?? DEFAULT_STATUS_PORT,
  });
  return { start: () => server.start(), stop: () => server.stop(), url: server.url };
}

function createAutostartController(
  installRoot: string,
  configDir: string,
): AutostartController {
  const manager: AutostartManager = createAutostartManager({
    launcherPath: resolveDefaultLauncherPath(installRoot),
    stateFilePath: join(configDir, "autostart-state.json"),
  });
  return {
    enable: () => manager.enable(),
    disable: () => manager.disable(),
    status: () => manager.status(),
  };
}

// ---------------------------------------------------------------------------
// Composicion
// ---------------------------------------------------------------------------

export interface LocalHostOptions {
  readonly dataDir?: string;
  readonly installRoot?: string;
  readonly migrationsDir?: string;
  readonly config?: InstallConfig;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly logger?: (message: string) => void;
  readonly binaries?: Partial<LocalHostBinaries>;
  readonly statusPort?: number;
  readonly autostartEnabled?: boolean;
  readonly createMigrationClient?: MigrationClientFactory;
  readonly buildServices?: (context: ServiceBuildContext) => readonly ServiceSpec[];
  /** Sustituye todos los adaptadores; las pruebas lo usan para no tocar el sistema. */
  readonly ports?: LocalHostPorts;
}

export function resolveDataDir(
  options: Pick<LocalHostOptions, "dataDir" | "env"> = {},
): string {
  const env = options.env ?? process.env;
  const fromEnv = env[DATA_DIR_ENV] ?? env[DATA_DIR_ENV_FALLBACK];
  const value = options.dataDir ?? fromEnv;
  if (value === undefined || value.trim() === "") {
    throw new LocalHostError("LOCAL_HOST_DATA_DIR_MISSING", userMessage("LOCAL_HOST_DATA_DIR_MISSING"));
  }
  return resolve(value);
}

async function createDefaultPorts(options: LocalHostOptions): Promise<LocalHostPorts> {
  const env = options.env ?? process.env;
  const dataDir = resolveDataDir(options);
  const installRoot = options.installRoot ?? env[INSTALL_DIR_ENV];
  const paths = buildLocalHostPaths(dataDir, {
    ...(installRoot === undefined ? {} : { installRoot }),
    ...(options.migrationsDir === undefined ? {} : { migrationsDir: options.migrationsDir }),
  });
  const logger = options.logger ?? ((message: string) => console.log(redactSecrets(message)));
  const config = options.config ?? (await readInstallConfig(paths.installConfigPath));
  let secrets: SecretValues = {};
  try {
    secrets = await readSecrets(paths.secretsPath);
  } catch {
    logger("No se pudieron leer las credenciales locales; los servicios que las usan no arrancarán.");
  }
  const binaries = runtimeBinaries(paths.installRoot, options.binaries ?? {});
  const runner = createNodeBackupProcessRunner();
  const backup = createBackupController({ config, paths, binaries, runner, logger });
  const migrationClientFactory = options.createMigrationClient ?? createPgMigrationClient;
  const migration: MigrationController = {
    run: async () => {
      const client = await migrationClientFactory({ paths, config, secrets });
      try {
        return await runMigrations(client, paths.migrationsDir, {
          backupBeforeMigrate: backup.backupBeforeMigrate,
        });
      } finally {
        // Never leave the session open: `pg_ctl stop` during first boot would
        // otherwise have to terminate an idle connection on every run.
        try {
          if (typeof client.release === "function") await client.release();
          else if (typeof client.end === "function") await client.end();
        } catch {
          // Session already destroyed by the runner; nothing else to do.
        }
      }
    },
  };
  const specs = (options.buildServices ?? buildServiceSpecs)({
    config,
    paths,
    binaries,
    secrets,
  });
  const supervisor = createSupervisorController(specs, paths.dataDir, logger);
  const status = createStatusController({
    dataDir: paths.dataDir,
    supervisor,
    backup,
    specs,
    ...(options.statusPort === undefined ? {} : { port: options.statusPort }),
  });
  const updater = createUpdateController({ config, paths, supervisor, backup, migration, logger });
  const autostart = createAutostartController(paths.installRoot, paths.configDir);
  return { paths, config, supervisor, backup, migration, status, updater, autostart };
}

export async function createLocalHost(options: LocalHostOptions = {}): Promise<LocalHostRuntime> {
  const ports = options.ports ?? (await createDefaultPorts(options));
  const logger = options.logger ?? ((message: string) => console.log(redactSecrets(message)));
  let started = false;
  let stopped = false;

  return {
    ports,
    async start(): Promise<void> {
      if (started) throw new LocalHostError("LOCAL_HOST_ALREADY_STARTED");
      started = true;
      await mkdir(ports.paths.configDir, { recursive: true });
      await mkdir(ports.paths.logsDir, { recursive: true });
      try {
        await ports.backup.scheduler.start();
        await ports.status.start();
        await ports.supervisor.start();
        if (options.autostartEnabled === true) {
          await ports.autostart.enable();
        }
      } catch (error) {
        await ports.supervisor.stop().catch(() => undefined);
        await ports.status.stop().catch(() => undefined);
        ports.backup.scheduler.stop();
        started = false;
        throw new LocalHostError(
          "LOCAL_HOST_START_FAILED",
          `${userMessage("LOCAL_HOST_START_FAILED")} ${describeError(error)}`,
        );
      }
      stopped = false;
      logger(`supervisor local iniciado; estado en ${ports.status.url}`);
    },
    async stop(): Promise<void> {
      if (!started || stopped) return;
      stopped = true;
      try {
        await ports.supervisor.stop();
      } finally {
        await ports.status.stop().catch(() => undefined);
        ports.backup.scheduler.stop();
        started = false;
      }
    },
    update(version: string): Promise<UpdateResult> {
      return ports.updater.run(version);
    },
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface CliDependencies {
  readonly env?: NodeJS.ProcessEnv;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly createRuntime?: (options: LocalHostOptions) => Promise<LocalHostRuntime>;
  /** First-boot hook; tests inject a fake. Defaults to `ensureFirstBoot`. */
  readonly firstBoot?: (options: LocalHostOptions, paths: LocalHostPaths) => Promise<void>;
  /** Para pruebas: arranca y devuelve el control sin esperar la señal de parada. */
  readonly waitForStop?: boolean;
  readonly stopWaitTimeoutMs?: number;
  readonly stopPollIntervalMs?: number;
}

function flagValue(args: readonly string[], name: string): string | undefined {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === name) return args[index + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}

const VALUE_FLAGS = new Set(["--data-dir", "--install-root"]);

function positionalArgs(args: readonly string[]): string[] {
  const positionals: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (VALUE_FLAGS.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("--")) continue;
    positionals.push(arg);
  }
  return positionals;
}

async function fileExists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null)) !== null;
}

async function writePidFile(paths: LocalHostPaths): Promise<void> {
  await mkdir(paths.configDir, { recursive: true });
  await writeFile(paths.pidFile, `${process.pid}\n`, { encoding: "utf8", mode: 0o600 });
  await rm(paths.stopRequestFile, { force: true }).catch(() => undefined);
}

async function removeControlFiles(paths: LocalHostPaths): Promise<void> {
  await rm(paths.pidFile, { force: true }).catch(() => undefined);
  await rm(paths.stopRequestFile, { force: true }).catch(() => undefined);
}

async function waitForStopRequest(
  paths: LocalHostPaths,
  options: { readonly intervalMs: number; readonly signal?: AbortSignal },
): Promise<void> {
  while (options.signal?.aborted !== true) {
    if (await fileExists(paths.stopRequestFile)) return;
    await delay(options.intervalMs, options.signal);
  }
}

async function runStart(
  options: LocalHostOptions,
  paths: LocalHostPaths,
  deps: Required<Pick<CliDependencies, "stdout">> & CliDependencies,
): Promise<number> {
  await (deps.firstBoot ?? ensureFirstBoot)(options, paths);
  const runtime = await (deps.createRuntime ?? createLocalHost)(options);
  await runtime.start();
  await writePidFile(paths);
  deps.stdout(`superRestaurant iniciado (${paths.dataDir}).`);
  if (deps.waitForStop === false) return 0;

  const controller = new AbortController();
  const onSignal = (): void => controller.abort();
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    await waitForStopRequest(paths, { intervalMs: 1_000, signal: controller.signal });
  } finally {
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    await runtime.stop();
    await removeControlFiles(paths);
  }
  deps.stdout("superRestaurant detenido.");
  return 0;
}

async function runStop(
  paths: LocalHostPaths,
  deps: Required<Pick<CliDependencies, "stdout" | "stderr">> & CliDependencies,
): Promise<number> {
  if (!(await fileExists(paths.pidFile))) {
    deps.stdout("superRestaurant no está corriendo.");
    return 0;
  }
  await mkdir(paths.configDir, { recursive: true });
  await writeFile(
    paths.stopRequestFile,
    `${JSON.stringify({ requestedAt: new Date().toISOString(), pid: process.pid })}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  const timeoutMs = deps.stopWaitTimeoutMs ?? 30_000;
  const intervalMs = deps.stopPollIntervalMs ?? 250;
  const deadline = Date.now() + timeoutMs;
  while ((await fileExists(paths.pidFile)) && Date.now() < deadline) {
    await delay(intervalMs);
  }
  if (await fileExists(paths.pidFile)) {
    deps.stderr("superRestaurant no terminó de detenerse; revisa los servicios en /estado.");
    return 1;
  }
  deps.stdout("superRestaurant detenido.");
  return 0;
}

export async function main(argv: readonly string[], deps: CliDependencies = {}): Promise<number> {
  const stdout = deps.stdout ?? ((line: string) => console.log(line));
  const stderr = deps.stderr ?? ((line: string) => console.error(line));
  const [command = "help", ...args] = argv;
  const dataDirFlag = flagValue(args, "--data-dir");
  const installRootFlag = flagValue(args, "--install-root");
  const options: LocalHostOptions = {
    ...(dataDirFlag === undefined ? {} : { dataDir: dataDirFlag }),
    ...(installRootFlag === undefined ? {} : { installRoot: installRootFlag }),
    ...(deps.env === undefined ? {} : { env: deps.env }),
  };

  try {
    switch (command) {
      case "start": {
        const paths = buildLocalHostPaths(resolveDataDir(options), options);
        return await runStart(options, paths, { ...deps, stdout });
      }
      case "stop": {
        const paths = buildLocalHostPaths(resolveDataDir(options), options);
        return await runStop(paths, { ...deps, stdout, stderr });
      }
      case "init": {
        const paths = buildLocalHostPaths(resolveDataDir(options), options);
        await (deps.firstBoot ?? ensureFirstBoot)(options, paths);
        stdout("Instalaci?n local preparada.");
        return 0;
      }
      case "backup": {
        const runtime = await (deps.createRuntime ?? createLocalHost)(options);
        const result = await runtime.ports.backup.run("manual");
        stdout(
          JSON.stringify({ filename: result.filename, path: result.path, sizeBytes: result.sizeBytes }),
        );
        return 0;
      }
      case "restore": {
        const backupPath = positionalArgs(args)[0];
        if (backupPath === undefined) {
          stderr("Uso: local-host restore <archivo.dump>");
          return 2;
        }
        const runtime = await (deps.createRuntime ?? createLocalHost)(options);
        await runtime.ports.backup.restore(backupPath);
        stdout("Restauracion completada.");
        return 0;
      }
      case "update": {
        const version = positionalArgs(args)[0];
        if (version === undefined) {
          stderr("Uso: local-host update <version>");
          return 2;
        }
        const runtime = await (deps.createRuntime ?? createLocalHost)(options);
        const result = await runtime.update(version);
        stdout(
          `actualización ${version}: ${result.status} (activa ${result.activeVersion})` +
            (result.error === undefined ? "" : ` — ${redactSecrets(result.error)}`),
        );
        return result.status === "updated" ? 0 : 1;
      }
      case "autostart": {
        const paths = buildLocalHostPaths(resolveDataDir(options), options);
        const action = positionalArgs(args)[0] ?? "status";
        const manager = createAutostartController(paths.installRoot, paths.configDir);
        const status =
          action === "on"
            ? await manager.enable()
            : action === "off"
              ? await manager.disable()
              : await manager.status();
        stdout(`arranque automático: ${status.enabled ? "activado" : "desactivado"}`);
        return 0;
      }
      case "status": {
        const paths = buildLocalHostPaths(resolveDataDir(options), options);
        const running = await fileExists(paths.pidFile);
        let version = "desconocida";
        try {
          version = basename(await readlink(paths.currentDir));
        } catch {
          // Sin junction todavia: se informa como desconocida.
        }
        stdout(JSON.stringify({ dataDir: paths.dataDir, running, version }));
        return 0;
      }
      case "help":
        stdout(
          "Uso: local-host <init|start|stop|backup|restore <archivo>|update <version>|autostart <on|off|status>|status>",
        );
        return 0;
      default:
        stderr(userMessage("LOCAL_HOST_COMMAND_UNKNOWN"));
        return 2;
    }
  } catch (error) {
    stderr(describeError(error));
    return 1;
  }
}

// ---------------------------------------------------------------------------
// Entrada directa
// ---------------------------------------------------------------------------

const entry = process.argv[1];

/** Compares real paths so `app\current` (junction) also starts the CLI. */
export function isDirectRun(entryPath: string | undefined, moduleUrl: string): boolean {
  if (entryPath === undefined) return false;
  const fallback = moduleUrl === pathToFileURL(resolve(entryPath)).href;
  try {
    return realpathSync(resolve(entryPath)) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return fallback;
  }
}

if (isDirectRun(entry, import.meta.url)) {
  void main(process.argv.slice(2)).then((code) => {
    if (code !== 0) process.exitCode = code;
  });
}
