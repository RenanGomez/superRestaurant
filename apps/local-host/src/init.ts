import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash, createHmac, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { access, chmod, link, mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  parseInstallConfig,
  readInstallConfig,
  writeInstallConfig,
  type BackupConfig,
  type InstallConfig,
  type InstallPorts,
} from "./config.js";
import {
  dpapiProtector,
  readSecrets,
  writeSecrets,
  type Protector,
  type SecretValues,
} from "./secrets.js";

export interface MigrationRunnerPort {
  migrate(): Promise<void>;
}

export interface ProcessRunOptions {
  readonly env?: Record<string, string | undefined>;
  readonly stdin?: string;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly ignoreStdio?: boolean;
}

export interface ProcessRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface SpawnedProcess {
  readonly pid?: number;
  hasExited(): boolean;
  exitCode(): number | null;
  stop(timeoutMs?: number): Promise<void>;
}

export interface ProcessRunner {
  run(command: string, args: readonly string[], options?: ProcessRunOptions): Promise<ProcessRunResult>;
  spawnBackground(command: string, args: readonly string[], options?: ProcessRunOptions): SpawnedProcess;
}

export interface ClockPort {
  now(): Date;
  sleep(ms: number): Promise<void>;
}

export interface HttpHealthCheckPort {
  check(url: string, timeoutMs: number): Promise<boolean>;
}

export interface InitBinaries {
  readonly initdb: string;
  readonly pgCtl: string;
  readonly psql: string;
  readonly gotrue: string;
  readonly icacls?: string;
}

export type InitPhase =
  | "directories"
  | "ca"
  | "secrets"
  | "postgres_init"
  | "bootstrap_pre_gotrue"
  | "gotrue_migrate"
  | "bootstrap_post_gotrue"
  | "app_migrations"
  | "install_config"
  | "completed";

export type LocalInitErrorCode =
  | "INIT_INVALID_OPTIONS"
  | "INIT_MISSING_BOOTSTRAP_SQL"
  | "INIT_STATE_CORRUPTED"
  | "INIT_ALREADY_RUNNING"
  | "INIT_DIRECTORIES_FAILED"
  | "INIT_CA_FAILED"
  | "INIT_SECRETS_FAILED"
  | "INIT_POSTGRES_INIT_FAILED"
  | "INIT_POSTGRES_START_FAILED"
  | "INIT_BOOTSTRAP_PRE_FAILED"
  | "INIT_GOTRUE_MIGRATE_FAILED"
  | "INIT_BOOTSTRAP_POST_FAILED"
  | "INIT_APP_MIGRATIONS_FAILED"
  | "INIT_CONFIG_WRITE_FAILED";

const USER_ERROR_MESSAGES: Record<LocalInitErrorCode, string> = {
  INIT_INVALID_OPTIONS: "Faltan datos necesarios para preparar la instalación de superRestaurant.",
  INIT_MISSING_BOOTSTRAP_SQL: "Faltan archivos del instalador para preparar la base de datos.",
  INIT_STATE_CORRUPTED:
    "Se encontró una instalación o datos previos en estado incompleto o dañado y no se borró ningún archivo. Respalda tus datos y revisa o limpia la carpeta manualmente antes de intentar de nuevo.",
  INIT_ALREADY_RUNNING:
    "Ya hay otra preparación de superRestaurant en curso en esta computadora. Espera a que termine o, si quedó detenida, elimina el archivo .init.lock de la carpeta de configuración y vuelve a intentar.",
  INIT_DIRECTORIES_FAILED:
    "No se pudieron crear las carpetas donde se guardan los datos de superRestaurant. Revisa los permisos de la carpeta elegida.",
  INIT_CA_FAILED: "No se pudieron crear los certificados de seguridad locales para proteger la conexión.",
  INIT_SECRETS_FAILED: "No se pudieron guardar las llaves de seguridad de esta computadora.",
  INIT_POSTGRES_INIT_FAILED: "No se pudo preparar la base de datos local de superRestaurant.",
  INIT_POSTGRES_START_FAILED: "La base de datos local no pudo encenderse durante la preparación inicial.",
  INIT_BOOTSTRAP_PRE_FAILED: "No se pudo preparar la estructura inicial de la base de datos.",
  INIT_GOTRUE_MIGRATE_FAILED: "El servicio de cuentas de usuario no terminó su preparación inicial.",
  INIT_BOOTSTRAP_POST_FAILED: "No se pudo completar el cierre de seguridad de la base de datos.",
  INIT_APP_MIGRATIONS_FAILED: "No se pudieron aplicar las actualizaciones iniciales de la base de datos.",
  INIT_CONFIG_WRITE_FAILED: "No se pudo guardar la configuración inicial de superRestaurant.",
};

export class LocalInitError extends Error {
  public readonly code: LocalInitErrorCode;
  public readonly phase?: InitPhase;

  public constructor(code: LocalInitErrorCode, phase?: InitPhase, cause?: unknown) {
    super(USER_ERROR_MESSAGES[code]);
    this.name = "LocalInitError";
    this.code = code;
    if (phase !== undefined) {
      this.phase = phase;
    }
    if (cause !== undefined) {
      // Non-enumerable so logs/serialization keep the friendly message.
      Object.defineProperty(this, "cause", {
        value: cause,
        enumerable: false,
        writable: true,
        configurable: true,
      });
    }
  }
}

/**
 * Redacted, structured description of a failed init phase for launcher logs.
 * Only exposes codes, file names and short (sanitized) messages.
 */
export function describeInitCause(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return `tipo=${typeof error}`;
  }
  const record = error as Record<string, unknown>;
  const code = typeof record.code === "string" ? record.code : undefined;
  const file = typeof record.file === "string" ? record.file : undefined;
  const cause = record.cause;
  const causeRecord =
    typeof cause === "object" && cause !== null ? (cause as Record<string, unknown>) : undefined;
  const pgCode = causeRecord !== undefined && typeof causeRecord.code === "string" ? causeRecord.code : undefined;
  const pgSeverity =
    causeRecord !== undefined && typeof causeRecord.severity === "string" ? causeRecord.severity : undefined;
  const message = error instanceof Error ? error.message.slice(0, 240) : undefined;
  const parts = [
    code === undefined ? undefined : `codigo=${code}`,
    file === undefined ? undefined : `archivo=${file}`,
    pgCode === undefined && pgSeverity === undefined
      ? undefined
      : `postgres=${[pgCode, pgSeverity].filter((part) => part !== undefined).join("/")}`,
    message === undefined ? undefined : `detalle=${message}`,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? `tipo=${typeof error}` : parts.join(" ");
}

export interface LocalInitOptions {
  readonly dataDir: string;
  readonly bootstrapSqlDir: string;
  readonly binaries: InitBinaries;
  readonly migrationRunner: MigrationRunnerPort;
  readonly ports?: Partial<InstallPorts>;
  readonly corsOrigins?: readonly string[];
  readonly backup?: BackupConfig;
  readonly databaseName?: string;
  readonly gotrueHealthTimeoutMs?: number;
  readonly gotrueHealthPollIntervalMs?: number;
  readonly protector?: Protector;
  readonly processRunner?: ProcessRunner;
  readonly clock?: ClockPort;
  readonly httpHealthCheck?: HttpHealthCheckPort;
  readonly isProcessAlive?: (pid: number) => boolean;
  readonly restrictKeyPermissions?: (keyPath: string) => Promise<void>;
  readonly logger?: (message: string) => void;
}

export interface LocalInitPaths {
  readonly dataDir: string;
  readonly pgDataDir: string;
  readonly storageDir: string;
  readonly configDir: string;
  readonly logsDir: string;
  readonly backupsDir: string;
  readonly caDir: string;
  readonly installConfigPath: string;
  readonly secretsPath: string;
  readonly statePath: string;
  readonly caCertPath: string;
  readonly caKeyPath: string;
  readonly serverCertPath: string;
  readonly serverKeyPath: string;
}

export interface LocalInitResult {
  readonly alreadyInitialized: boolean;
  readonly resumedFromPhase?: InitPhase;
  readonly config: InstallConfig;
  readonly paths: LocalInitPaths;
}

export interface GeneratedCertificates {
  readonly caCertPem: string;
  readonly caKeyPem: string;
  readonly serverCertPem: string;
  readonly serverKeyPem: string;
}

interface InitStateFile {
  readonly version: 1;
  readonly completedPhase: InitPhase;
  readonly inProgressPhase?: InitPhase;
  readonly updatedAt: string;
}

interface LocalSecretsBundle {
  readonly jwtSecret: string;
  readonly postgresPassword: string;
  readonly srApiPassword: string;
  readonly appApiPassword: string;
  readonly supabaseAuthAdminPassword: string;
  readonly publishableKey: string;
  readonly caPrivateKeyPem: string;
  readonly syncCursorSecret: string;
}

const SYNC_CURSOR_SECRET_MIN_LENGTH = 32;

/**
 * Secreto HMAC que firma los cursores de sincronizacion de la API. Las instalaciones
 * creadas antes de que existiera se derivan del `jwtSecret` de forma determinista, de
 * modo que el supervisor y una reanudacion de `init` obtienen el mismo valor sin migrar
 * el blob de secretos.
 */
export function resolveSyncCursorSecret(values: {
  readonly jwtSecret?: string | undefined;
  readonly syncCursorSecret?: string | undefined;
}): string {
  const explicit = values.syncCursorSecret;
  if (explicit !== undefined && explicit.trim().length > 0 && Array.from(explicit).length >= SYNC_CURSOR_SECRET_MIN_LENGTH) {
    return explicit;
  }
  return createHash("sha256").update(`superRestaurant.sync-cursor:${values.jwtSecret ?? ""}`).digest("base64url");
}

export const DEFAULT_INSTALL_PORTS: InstallPorts = Object.freeze({
  web: 8443,
  api: 8444,
  kds: 8445,
  auth: 9999,
  postgres: 54322,
  gateway: 8440,
});

const PHASE_ORDER: readonly InitPhase[] = [
  "directories",
  "ca",
  "secrets",
  "postgres_init",
  "bootstrap_pre_gotrue",
  "gotrue_migrate",
  "bootstrap_post_gotrue",
  "app_migrations",
  "install_config",
  "completed",
];

const DEFAULT_DATABASE_NAME = "superrestaurant";
const DEFAULT_GOTRUE_HEALTH_TIMEOUT_MS = 30_000;

/**
 * Entorno canonico de GoTrue. Lo usan tanto la preparacion inicial (migraciones
 * de `auth` durante `init`) como el supervisor de estado estable; compartir el
 * mapa evita que ambos arranques se desincronicen (API_EXTERNAL_URL, base de
 * datos o TLS distintos).
 */
export function buildGotrueEnvironment(params: {
  readonly ports: InstallPorts;
  readonly jwtSecret: string;
  readonly supabaseAuthAdminPassword: string;
  readonly caCertPath: string;
  readonly databaseName?: string;
}): Record<string, string> {
  const databaseName = params.databaseName ?? DEFAULT_DATABASE_NAME;
  const encodedPassword = encodeURIComponent(params.supabaseAuthAdminPassword);
  const encodedRootCert = encodeURIComponent(params.caCertPath);
  return {
    GOTRUE_DB_DRIVER: "postgres",
    DATABASE_URL: `postgres://supabase_auth_admin:${encodedPassword}@127.0.0.1:${params.ports.postgres}/${databaseName}?sslmode=verify-full&sslrootcert=${encodedRootCert}`,
    GOTRUE_DB_NAMESPACE: "auth",
    GOTRUE_API_HOST: "127.0.0.1",
    PORT: String(params.ports.auth),
    GOTRUE_SITE_URL: `https://localhost:${params.ports.web}`,
    API_EXTERNAL_URL: `https://localhost:${params.ports.api}`,
    GOTRUE_JWT_SECRET: params.jwtSecret,
    GOTRUE_JWT_EXP: "3600",
    GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
    GOTRUE_DISABLE_SIGNUP: "true",
    GOTRUE_MAILER_AUTOCONFIRM: "true",
    GOTRUE_EXTERNAL_EMAIL_ENABLED: "true",
    GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED: "true",
    GOTRUE_SECURITY_REFRESH_TOKEN_REUSE_INTERVAL: "0",
    GOTRUE_LOG_LEVEL: "warn",
  };
}

const DEFAULT_GOTRUE_HEALTH_POLL_MS = 250;
const DEFAULT_PROCESS_TIMEOUT_MS = 120_000;
const CA_VALIDITY_DAYS = 3650;
const SERVER_VALIDITY_DAYS = 825;

const PRE_GOTRUE_SQL_FILENAME = "00a-pre-gotrue.sql";
const POST_GOTRUE_SQL_FILENAME = "00b-post-gotrue.sql";
const STORAGE_SHIM_SQL_FILENAME = "01-storage-shim.sql";

const RESTORE_NOCREATEROLE_SQL = [
  "DO $$",
  "BEGIN",
  "  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin' AND rolcreaterole) THEN",
  "    ALTER ROLE supabase_auth_admin NOCREATEROLE;",
  "  END IF;",
  "END",
  "$$;",
].join("\n");

const systemClock: ClockPort = Object.freeze({
  now(): Date {
    return new Date();
  },
  sleep(ms: number): Promise<void> {
    return new Promise((resolveSleep) => {
      setTimeout(resolveSleep, ms);
    });
  },
});

const fetchHttpHealthCheck: HttpHealthCheckPort = Object.freeze({
  async check(url: string, timeoutMs: number): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { method: "GET", signal: controller.signal });
      return response.status === 200;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  },
});

const nodeProcessRunner: ProcessRunner = Object.freeze({
  run(command: string, args: readonly string[], options: ProcessRunOptions = {}): Promise<ProcessRunResult> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_PROCESS_TIMEOUT_MS;
    return new Promise<ProcessRunResult>((resolveRun, rejectRun) => {
      let settled = false;
      let child: ChildProcess;
      const timer = setTimeout(() => {
        child.kill();
        finish(() => rejectRun(new Error("PROCESS_TIMEOUT")));
      }, timeoutMs);

      const finish = (cb: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cb();
      };

      try {
        child = spawn(command, [...args], {
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          windowsHide: true,
          stdio: options.ignoreStdio ? ["ignore", "ignore", "ignore"] : ["pipe", "pipe", "pipe"],
        });
      } catch {
        finish(() => rejectRun(new Error("PROCESS_SPAWN_FAILED")));
        return;
      }

      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];
      child.stdout?.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
      child.stdin?.on("error", () => {
        // Ignore broken pipe; process exit code reports the failure.
      });
      child.on("error", () => finish(() => rejectRun(new Error("PROCESS_EXECUTION_FAILED"))));
      child.on("close", (code) => {
        finish(() =>
          resolveRun({
            exitCode: code ?? 1,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
          }),
        );
      });

      if (!options.ignoreStdio) {
        if (options.stdin !== undefined) {
          child.stdin?.end(options.stdin, "utf8");
        } else {
          child.stdin?.end();
        }
      }
    });
  },

  spawnBackground(command: string, args: readonly string[], options: ProcessRunOptions = {}): SpawnedProcess {
    let exited = false;
    let code: number | null = null;
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ? { ...process.env, ...options.env } : process.env,
      windowsHide: true,
      stdio: ["ignore", "ignore", "ignore"],
    });

    child.on("error", () => {
      exited = true;
      code = 1;
    });
    child.on("close", (exitCode) => {
      exited = true;
      code = exitCode ?? 1;
    });

    return {
      ...(child.pid === undefined ? {} : { pid: child.pid }),
      hasExited(): boolean {
        return exited;
      },
      exitCode(): number | null {
        return code;
      },
      stop(timeoutMs = 5_000): Promise<void> {
        if (exited) return Promise.resolve();
        return new Promise<void>((resolveStop) => {
          const timer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // Process may have already exited.
            }
            resolveStop();
          }, timeoutMs);
          child.once("close", () => {
            clearTimeout(timer);
            resolveStop();
          });
          try {
            child.kill("SIGTERM");
          } catch {
            clearTimeout(timer);
            resolveStop();
          }
        });
      },
    };
  },
});

export async function initializeLocalHost(options: LocalInitOptions): Promise<LocalInitResult> {
  validateOptions(options);

  const lockPaths = buildInitPaths(resolve(options.dataDir));
  const releaseLock = await acquireInitLock(lockPaths.configDir, options.isProcessAlive ?? defaultIsProcessAlive);
  try {
    await removeOrphanPgPasswordFiles(lockPaths.configDir);
    return await runLocalInitialization(options);
  } finally {
    await releaseLock();
  }
}

const INIT_LOCK_FILENAME = ".init.lock";
const ORPHAN_PWFILE_PATTERN = /^\.pgpass-.*\.tmp$/u;

function defaultIsProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user.
    return isNodeErrno(error, "EPERM");
  }
}

/** @internal exported for tests. */
export async function acquireInitLock(
  configDir: string,
  isProcessAlive: (pid: number) => boolean,
): Promise<() => Promise<void>> {
  try {
    await mkdir(configDir, { recursive: true });
  } catch {
    throw new LocalInitError("INIT_DIRECTORIES_FAILED", "directories");
  }
  const lockPath = join(configDir, INIT_LOCK_FILENAME);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let handle: Awaited<ReturnType<typeof open>>;
    try {
      handle = await open(lockPath, "wx", 0o600);
    } catch (error) {
      if (!isNodeErrno(error, "EEXIST")) {
        throw new LocalInitError("INIT_DIRECTORIES_FAILED", "directories");
      }
      const holderPid = await readLockPid(lockPath);
      if (holderPid === undefined && !(await fileExists(lockPath))) {
        continue; // lock vanished between open and read (released or claimed); retry
      }
      // Fail closed when the holder is alive or the lock content cannot be trusted.
      if (holderPid === undefined || isProcessAlive(holderPid)) {
        throw new LocalInitError("INIT_ALREADY_RUNNING");
      }
      // Stale lock from a dead process: claim it with an atomic rename to a unique name
      // (only one claimant can win the rename), then retry the exclusive create.
      const stalePath = join(configDir, `${INIT_LOCK_FILENAME}.stale-${process.pid}-${randomUUID()}`);
      try {
        await rename(lockPath, stalePath);
      } catch (renameError) {
        if (isNodeErrno(renameError, "ENOENT")) {
          continue; // another claimant already took the stale lock; retry
        }
        throw new LocalInitError("INIT_ALREADY_RUNNING");
      }
      const claimedPid = await readLockPid(stalePath);
      if (claimedPid !== holderPid) {
        // We renamed a lock that was replaced by a live claimant between our read and the
        // rename. Put it back without overwriting anything and fail closed.
        await link(stalePath, lockPath).catch(() => undefined);
        await rm(stalePath, { force: true }).catch(() => undefined);
        throw new LocalInitError("INIT_ALREADY_RUNNING");
      }
      await rm(stalePath, { force: true }).catch(() => undefined);
      continue;
    }

    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid }), { encoding: "utf8" });
      await handle.sync();
      await handle.close();
    } catch {
      await handle.close().catch(() => undefined);
      await rm(lockPath, { force: true }).catch(() => undefined);
      throw new LocalInitError("INIT_DIRECTORIES_FAILED", "directories");
    }
    return async (): Promise<void> => {
      // Only remove the lock if it is still ours.
      if ((await readLockPid(lockPath)) === process.pid) {
        await rm(lockPath, { force: true }).catch(() => undefined);
      }
    };
  }
  throw new LocalInitError("INIT_ALREADY_RUNNING");
}

async function readLockPid(lockPath: string): Promise<number | undefined> {
  try {
    const parsed = JSON.parse(await readFile(lockPath, "utf8")) as { pid?: unknown };
    if (typeof parsed.pid === "number" && Number.isSafeInteger(parsed.pid) && parsed.pid > 0) {
      return parsed.pid;
    }
  } catch {
    // unreadable, missing or malformed
  }
  return undefined;
}

/** Shreds any pg password file left behind by an init process that died mid-run. */
async function removeOrphanPgPasswordFiles(configDir: string): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(configDir);
  } catch {
    return;
  }
  for (const entry of entries) {
    if (ORPHAN_PWFILE_PATTERN.test(entry)) {
      await shredAndRemove(join(configDir, entry));
    }
  }
}

async function runLocalInitialization(options: LocalInitOptions): Promise<LocalInitResult> {
  validateOptions(options);

  const dataDir = resolve(options.dataDir);
  const bootstrapSqlDir = resolve(options.bootstrapSqlDir);
  const paths = buildInitPaths(dataDir);
  const preGotruePath = join(bootstrapSqlDir, PRE_GOTRUE_SQL_FILENAME);
  const postGotruePath = join(bootstrapSqlDir, POST_GOTRUE_SQL_FILENAME);
  const storageShimPath = join(bootstrapSqlDir, STORAGE_SHIM_SQL_FILENAME);

  const ports = resolvePorts(options.ports);
  const databaseName = (options.databaseName ?? DEFAULT_DATABASE_NAME).trim();
  if (!/^[a-z_][a-z0-9_]*$/u.test(databaseName)) {
    throw new LocalInitError("INIT_INVALID_OPTIONS");
  }

  const corsOrigins =
    options.corsOrigins !== undefined
      ? [...options.corsOrigins]
      : [`https://localhost:${ports.web}`, `https://localhost:${ports.kds}`];

  const installConfig = parseInstallConfig({
    deploymentMode: "local",
    ports,
    dataDir,
    corsOrigins,
    ...(options.backup === undefined ? {} : { backup: options.backup }),
  });

  const protector = options.protector ?? dpapiProtector;
  const runner = options.processRunner ?? nodeProcessRunner;
  const clock = options.clock ?? systemClock;
  const httpHealth = options.httpHealthCheck ?? fetchHttpHealthCheck;
  const log = options.logger ?? (() => undefined);
  const restrictKey =
    options.restrictKeyPermissions ??
    ((keyPath: string) => defaultRestrictKeyPermissions(keyPath, runner, options.binaries.icacls));

  const state = await readInitState(paths.statePath, paths.installConfigPath, paths.pgDataDir);

  if (state?.completedPhase === "completed") {
    const existingConfig = await tryVerifyCompletedInstallation(paths, protector);
    if (existingConfig !== null) {
      log("La instalación local ya estaba lista.");
      return {
        alreadyInitialized: true,
        config: existingConfig,
        paths,
      };
    }
    throw new LocalInitError("INIT_STATE_CORRUPTED", "completed");
  }

  await ensureBootstrapSqlFilesExist([preGotruePath, postGotruePath, storageShimPath]);

  const resumedFromPhase = state?.completedPhase;
  let completedPhase: InitPhase | undefined = state?.completedPhase;

  const markPhase = async (phase: InitPhase): Promise<void> => {
    await writeInitState(paths.statePath, phase, clock.now());
    completedPhase = phase;
  };

  // Phase 1: directories
  if (!isPhaseDone(completedPhase, "directories")) {
    log("Preparando carpetas de datos...");
    try {
      await ensureDirectories(paths);
      await markPhase("directories");
    } catch {
      throw new LocalInitError("INIT_DIRECTORIES_FAILED", "directories");
    }
  } else {
    await ensureDirectories(paths).catch(() => {
      throw new LocalInitError("INIT_DIRECTORIES_FAILED", "directories");
    });
  }

  // Phase 2: Local CA + server certificate
  let generatedCaKeyPem: string | undefined;
  if (!isPhaseDone(completedPhase, "ca")) {
    log("Creando certificados de seguridad locales...");
    try {
      const certs = generateLocalCaAndServerCerts(clock.now());
      await writeFileAtomically(paths.caCertPath, certs.caCertPem, 0o644);
      await writeFileAtomically(paths.caKeyPath, certs.caKeyPem, 0o600);
      await restrictKey(paths.caKeyPath);
      await writeFileAtomically(paths.serverCertPath, certs.serverCertPem, 0o644);
      await writeFileAtomically(paths.serverKeyPath, certs.serverKeyPem, 0o600);
      await restrictKey(paths.serverKeyPath);
      generatedCaKeyPem = certs.caKeyPem;
      await markPhase("ca");
    } catch {
      throw new LocalInitError("INIT_CA_FAILED", "ca");
    }
  }

  // Phase 3: Secrets (CSPRNG + DPAPI)
  let secrets: LocalSecretsBundle;
  if (!isPhaseDone(completedPhase, "secrets")) {
    log("Generando llaves de seguridad cifradas...");
    try {
      const caPrivateKeyPem = generatedCaKeyPem ?? (await readFile(paths.caKeyPath, "utf8"));
      secrets = {
        jwtSecret: generateSecretToken(48),
        postgresPassword: generateSecretToken(32),
        srApiPassword: generateSecretToken(32),
        appApiPassword: generateSecretToken(32),
        supabaseAuthAdminPassword: generateSecretToken(32),
        publishableKey: `sb_publishable_${generateSecretToken(32)}`,
        caPrivateKeyPem,
        syncCursorSecret: generateSecretToken(48),
      };
      await writeSecrets(paths.secretsPath, toSecretValues(secrets), protector);
      await markPhase("secrets");
    } catch {
      throw new LocalInitError("INIT_SECRETS_FAILED", "secrets");
    }
  } else {
    try {
      secrets = parseSecretsBundle(await readSecrets(paths.secretsPath, protector));
    } catch {
      throw new LocalInitError("INIT_SECRETS_FAILED", "secrets");
    }
  }

  // Phase 4: initdb + pg_hba (loopback-only scram-sha-256 + TLS) + postgresql.auto.conf
  if (!isPhaseDone(completedPhase, "postgres_init")) {
    log("Preparando la base de datos local...");
    const canCleanInProgressPgData = state?.inProgressPhase === "postgres_init";
    if (!canCleanInProgressPgData && (await isDirectoryNonEmpty(paths.pgDataDir))) {
      throw new LocalInitError("INIT_STATE_CORRUPTED", "postgres_init");
    }
    try {
      await writeInitState(paths.statePath, completedPhase!, clock.now(), "postgres_init");
    } catch {
      throw new LocalInitError("INIT_POSTGRES_INIT_FAILED", "postgres_init");
    }
    await runPostgresInit(
      paths,
      options.binaries.initdb,
      secrets.postgresPassword,
      ports.postgres,
      runner,
      canCleanInProgressPgData,
    );
    await markPhase("postgres_init");
  }

  // Phases 5–8 require temporary PostgreSQL running
  const needsDatabaseWork =
    !isPhaseDone(completedPhase, "bootstrap_pre_gotrue") ||
    !isPhaseDone(completedPhase, "gotrue_migrate") ||
    !isPhaseDone(completedPhase, "bootstrap_post_gotrue") ||
    !isPhaseDone(completedPhase, "app_migrations");

  if (needsDatabaseWork) {
    await stopStalePostgres(paths, options.binaries.pgCtl, runner);
    await startTemporaryPostgres(paths, options.binaries.pgCtl, runner);
    let preGotrueActiveWithoutPost =
      isPhaseDone(completedPhase, "bootstrap_pre_gotrue") && !isPhaseDone(completedPhase, "bootstrap_post_gotrue");

    try {
      // Phase 5: Create database + 00a-pre-gotrue.sql + set LOGIN role passwords
      // Note: if resuming after an interruption before bootstrap_post_gotrue completed,
      // re-run 00a-pre-gotrue.sql (idempotent) because a previous failure restores NOCREATEROLE.
      const needsPreGotrue =
        !isPhaseDone(completedPhase, "bootstrap_pre_gotrue") ||
        !isPhaseDone(completedPhase, "gotrue_migrate");

      if (needsPreGotrue) {
        log("Preparando estructura inicial de la base de datos...");
        try {
          await ensureDatabaseExists(paths, options.binaries.psql, ports.postgres, databaseName, secrets.postgresPassword, runner);
          preGotrueActiveWithoutPost = true;
          await runPsqlFile(paths, options.binaries.psql, ports.postgres, databaseName, secrets.postgresPassword, preGotruePath, runner);
          await assignLoginRolePasswords(
            paths,
            options.binaries.psql,
            ports.postgres,
            databaseName,
            secrets.postgresPassword,
            secrets.srApiPassword,
            secrets.supabaseAuthAdminPassword,
            runner,
          );
          await markPhase("bootstrap_pre_gotrue");
        } catch (error) {
          log(`Diagnostico de preparacion (bootstrap_pre_gotrue): ${describeInitCause(error)}`);
          throw new LocalInitError("INIT_BOOTSTRAP_PRE_FAILED", "bootstrap_pre_gotrue", error);
        }
      }

      // Phase 6: Start GoTrue temporarily and wait for its migrations (/health == 200)
      if (!isPhaseDone(completedPhase, "gotrue_migrate")) {
        log("Preparando el servicio de cuentas de usuario...");
        try {
          await runGotrueMigrations({
            gotrueBin: options.binaries.gotrue,
            paths,
            ports,
            databaseName,
            secrets,
            runner,
            clock,
            httpHealth,
            timeoutMs: options.gotrueHealthTimeoutMs ?? DEFAULT_GOTRUE_HEALTH_TIMEOUT_MS,
            pollIntervalMs: options.gotrueHealthPollIntervalMs ?? DEFAULT_GOTRUE_HEALTH_POLL_MS,
          });
          await markPhase("gotrue_migrate");
        } catch (error) {
          log(`Diagnostico de preparacion (gotrue_migrate): ${describeInitCause(error)}`);
          throw new LocalInitError("INIT_GOTRUE_MIGRATE_FAILED", "gotrue_migrate", error);
        }
      }

      // Phase 7: Mandatory 00b-post-gotrue.sql (revokes CREATEROLE) + 01-storage-shim.sql
      if (!isPhaseDone(completedPhase, "bootstrap_post_gotrue")) {
        log("Aplicando cierre de seguridad de la base de datos...");
        try {
          await runPsqlFile(paths, options.binaries.psql, ports.postgres, databaseName, secrets.postgresPassword, postGotruePath, runner);
          await assertAuthAdminNoCreateRole(
            paths,
            options.binaries.psql,
            ports.postgres,
            databaseName,
            secrets.postgresPassword,
            runner,
          );
          preGotrueActiveWithoutPost = false;
          await runPsqlFile(paths, options.binaries.psql, ports.postgres, databaseName, secrets.postgresPassword, storageShimPath, runner);
          await markPhase("bootstrap_post_gotrue");
        } catch (error) {
          log(`Diagnostico de preparacion (bootstrap_post_gotrue): ${describeInitCause(error)}`);
          throw new LocalInitError("INIT_BOOTSTRAP_POST_FAILED", "bootstrap_post_gotrue", error);
        }
      }

      // Phase 8: App migrations via injected MigrationRunnerPort (OL-22)
      if (!isPhaseDone(completedPhase, "app_migrations")) {
        log("Aplicando actualizaciones iniciales de la base de datos...");
        try {
          await options.migrationRunner.migrate();
          await markPhase("app_migrations");
        } catch (error) {
          log(`Diagnostico de preparacion (app_migrations): ${describeInitCause(error)}`);
          throw new LocalInitError("INIT_APP_MIGRATIONS_FAILED", "app_migrations", error);
        }
      }

      // `app_api` exists only after the app migrations; grant it LOGIN here so the
      // API can use the same capability role the Docker bootstrap uses.
      await assignApiRolePassword(
        paths,
        options.binaries.psql,
        ports.postgres,
        databaseName,
        secrets.postgresPassword,
        secrets.appApiPassword,
        runner,
      );
    } finally {
      if (preGotrueActiveWithoutPost) {
        await bestEffortRestoreNoCreaterole(
          paths,
          options.binaries.psql,
          ports.postgres,
          databaseName,
          secrets.postgresPassword,
          runner,
        );
      }
      await stopTemporaryPostgres(paths, options.binaries.pgCtl, runner);
    }
  }

  // Phase 9: Write install.json
  if (!isPhaseDone(completedPhase, "install_config")) {
    log("Guardando configuración inicial...");
    try {
      await writeInstallConfig(paths.installConfigPath, installConfig);
      await markPhase("install_config");
    } catch {
      throw new LocalInitError("INIT_CONFIG_WRITE_FAILED", "install_config");
    }
  }

  // Phase 10: Mark completed
  try {
    await markPhase("completed");
  } catch {
    throw new LocalInitError("INIT_CONFIG_WRITE_FAILED", "completed");
  }

  log("Preparación inicial completada.");
  return {
    alreadyInitialized: false,
    ...(resumedFromPhase === undefined ? {} : { resumedFromPhase }),
    config: installConfig,
    paths,
  };
}

function validateOptions(options: LocalInitOptions): void {
  if (
    !options.dataDir.trim() ||
    !options.bootstrapSqlDir.trim() ||
    !options.binaries.initdb.trim() ||
    !options.binaries.pgCtl.trim() ||
    !options.binaries.psql.trim() ||
    !options.binaries.gotrue.trim()
  ) {
    throw new LocalInitError("INIT_INVALID_OPTIONS");
  }
}

function resolvePorts(overrides?: Partial<InstallPorts>): InstallPorts {
  return {
    web: overrides?.web ?? DEFAULT_INSTALL_PORTS.web,
    api: overrides?.api ?? DEFAULT_INSTALL_PORTS.api,
    kds: overrides?.kds ?? DEFAULT_INSTALL_PORTS.kds,
    auth: overrides?.auth ?? DEFAULT_INSTALL_PORTS.auth,
    postgres: overrides?.postgres ?? DEFAULT_INSTALL_PORTS.postgres,
    gateway: overrides?.gateway ?? DEFAULT_INSTALL_PORTS.gateway,
  };
}

function buildInitPaths(dataDir: string): LocalInitPaths {
  const configDir = join(dataDir, "config");
  const caDir = join(dataDir, "ca");
  return {
    dataDir,
    pgDataDir: join(dataDir, "pgdata"),
    storageDir: join(dataDir, "storage"),
    configDir,
    logsDir: join(dataDir, "logs"),
    backupsDir: join(dataDir, "backups"),
    caDir,
    installConfigPath: join(configDir, "install.json"),
    secretsPath: join(configDir, "secrets.dat"),
    statePath: join(configDir, ".init-state.json"),
    caCertPath: join(caDir, "root.crt"),
    caKeyPath: join(caDir, "root.key"),
    serverCertPath: join(caDir, "server.crt"),
    serverKeyPath: join(caDir, "server.key"),
  };
}

async function ensureBootstrapSqlFilesExist(filePaths: readonly string[]): Promise<void> {
  for (const filePath of filePaths) {
    try {
      await access(filePath);
    } catch {
      throw new LocalInitError("INIT_MISSING_BOOTSTRAP_SQL");
    }
  }
}

async function ensureDirectories(paths: LocalInitPaths): Promise<void> {
  await mkdir(paths.dataDir, { recursive: true });
  await mkdir(paths.pgDataDir, { recursive: true });
  await mkdir(paths.storageDir, { recursive: true });
  await mkdir(paths.configDir, { recursive: true });
  await mkdir(paths.logsDir, { recursive: true });
  await mkdir(paths.backupsDir, { recursive: true });
  await mkdir(paths.caDir, { recursive: true });
}

function isPhaseDone(current: InitPhase | undefined, target: InitPhase): boolean {
  if (current === undefined) return false;
  return PHASE_ORDER.indexOf(current) >= PHASE_ORDER.indexOf(target);
}

async function readInitState(
  statePath: string,
  installConfigPath: string,
  pgDataDir: string,
): Promise<InitStateFile | null> {
  let raw: string;
  try {
    raw = await readFile(statePath, "utf8");
  } catch (error) {
    if (isNodeErrno(error, "ENOENT")) {
      if ((await fileExists(installConfigPath)) || (await isDirectoryNonEmpty(pgDataDir))) {
        throw new LocalInitError("INIT_STATE_CORRUPTED");
      }
      return null;
    }
    throw new LocalInitError("INIT_STATE_CORRUPTED");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new LocalInitError("INIT_STATE_CORRUPTED");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new LocalInitError("INIT_STATE_CORRUPTED");
  }

  const record = parsed as Record<string, unknown>;
  const completedPhase = record.completedPhase;
  const inProgressPhase = record.inProgressPhase;
  const updatedAt = record.updatedAt;

  if (
    record.version !== 1 ||
    typeof completedPhase !== "string" ||
    !PHASE_ORDER.includes(completedPhase as InitPhase) ||
    typeof updatedAt !== "string"
  ) {
    throw new LocalInitError("INIT_STATE_CORRUPTED");
  }

  const validCompletedPhase = completedPhase as InitPhase;
  let validInProgressPhase: InitPhase | undefined;
  if (inProgressPhase !== undefined) {
    if (
      typeof inProgressPhase !== "string" ||
      !PHASE_ORDER.includes(inProgressPhase as InitPhase) ||
      PHASE_ORDER.indexOf(inProgressPhase as InitPhase) <= PHASE_ORDER.indexOf(validCompletedPhase)
    ) {
      throw new LocalInitError("INIT_STATE_CORRUPTED");
    }
    if (inProgressPhase === "postgres_init" && validCompletedPhase !== "secrets") {
      throw new LocalInitError("INIT_STATE_CORRUPTED");
    }
    validInProgressPhase = inProgressPhase as InitPhase;
  }

  if (validInProgressPhase === "postgres_init" && (await fileExists(installConfigPath))) {
    throw new LocalInitError("INIT_STATE_CORRUPTED");
  }

  if (
    !isPhaseDone(validCompletedPhase, "postgres_init") &&
    validInProgressPhase !== "postgres_init" &&
    (await isDirectoryNonEmpty(pgDataDir))
  ) {
    throw new LocalInitError("INIT_STATE_CORRUPTED", "postgres_init");
  }

  return {
    version: 1,
    completedPhase: validCompletedPhase,
    ...(validInProgressPhase === undefined ? {} : { inProgressPhase: validInProgressPhase }),
    updatedAt,
  };
}

async function writeInitState(
  statePath: string,
  completedPhase: InitPhase,
  now: Date,
  inProgressPhase?: InitPhase,
): Promise<void> {
  const payload: InitStateFile = {
    version: 1,
    completedPhase,
    ...(inProgressPhase === undefined ? {} : { inProgressPhase }),
    updatedAt: now.toISOString(),
  };
  await writeFileAtomically(statePath, `${JSON.stringify(payload, null, 2)}\n`, 0o600);
}

async function tryVerifyCompletedInstallation(
  paths: LocalInitPaths,
  protector: Protector,
): Promise<InstallConfig | null> {
  try {
    const config = await readInstallConfig(paths.installConfigPath);
    parseSecretsBundle(await readSecrets(paths.secretsPath, protector));
    await access(paths.caCertPath);
    await access(paths.serverCertPath);
    return config;
  } catch {
    return null;
  }
}

async function isDirectoryNonEmpty(dirPath: string): Promise<boolean> {
  try {
    const entries = await readdir(dirPath);
    return entries.length > 0;
  } catch (error) {
    if (isNodeErrno(error, "ENOENT")) {
      return false;
    }
    // Fail closed if pgdata exists as a non-directory or cannot be inspected.
    return true;
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function isNodeErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as NodeJS.ErrnoException).code === code;
}

function generateSecretToken(byteLength: number): string {
  return randomBytes(byteLength).toString("base64url");
}

function toSecretValues(bundle: LocalSecretsBundle): SecretValues {
  return {
    jwtSecret: bundle.jwtSecret,
    postgresPassword: bundle.postgresPassword,
    srApiPassword: bundle.srApiPassword,
    appApiPassword: bundle.appApiPassword,
    supabaseAuthAdminPassword: bundle.supabaseAuthAdminPassword,
    publishableKey: bundle.publishableKey,
    caPrivateKeyPem: bundle.caPrivateKeyPem,
    syncCursorSecret: bundle.syncCursorSecret,
  };
}

function parseSecretsBundle(values: SecretValues): LocalSecretsBundle {
  const jwtSecret = values.jwtSecret;
  const postgresPassword = values.postgresPassword;
  const srApiPassword = values.srApiPassword;
  const supabaseAuthAdminPassword = values.supabaseAuthAdminPassword;
  const publishableKey = values.publishableKey;
  const caPrivateKeyPem = values.caPrivateKeyPem;

  if (
    !jwtSecret ||
    !postgresPassword ||
    !srApiPassword ||
    !supabaseAuthAdminPassword ||
    !publishableKey ||
    !caPrivateKeyPem
  ) {
    throw new Error("INCOMPLETE_SECRETS_BUNDLE");
  }

  return {
    jwtSecret,
    postgresPassword,
    srApiPassword,
    appApiPassword: resolveAppApiPassword({ jwtSecret, appApiPassword: values.appApiPassword }),
    supabaseAuthAdminPassword,
    publishableKey,
    caPrivateKeyPem,
    syncCursorSecret: resolveSyncCursorSecret({ jwtSecret, syncCursorSecret: values.syncCursorSecret }),
  };
}

/**
 * `app_api` is the capability role the API uses for critical writes. Migration
 * 20260830000100 creates it NOLOGIN and the Docker bootstrap adds LOGIN after
 * the migrations; the installed package must do the same or every DB-backed
 * route fails closed with 403. Bundles written before this change have no
 * `appApiPassword`, so one is derived deterministically from the JWT secret to
 * keep resumed initialisations stable.
 */
function resolveAppApiPassword(input: { readonly jwtSecret: string; readonly appApiPassword?: string | undefined }): string {
  const provided = input.appApiPassword?.trim();
  if (provided !== undefined && provided !== "") return provided;
  return createHmac("sha256", input.jwtSecret).update("app-api-password-v1").digest("base64url");
}

async function runPostgresInit(
  paths: LocalInitPaths,
  initdbBin: string,
  postgresPassword: string,
  pgPort: number,
  runner: ProcessRunner,
  canCleanInProgressPgData: boolean,
): Promise<void> {
  const pwFilePath = join(paths.configDir, `.pgpass-${process.pid}-${randomUUID()}.tmp`);
  try {
    if (canCleanInProgressPgData) {
      // Clean only a half-initialized pgdata explicitly marked as in-progress by this init.
      await rm(paths.pgDataDir, { recursive: true, force: true });
    } else if (await isDirectoryNonEmpty(paths.pgDataDir)) {
      throw new LocalInitError("INIT_STATE_CORRUPTED", "postgres_init");
    }
    await writeFileAtomically(pwFilePath, postgresPassword, 0o600);

    const initResult = await runner.run(initdbBin, [
      "-D",
      paths.pgDataDir,
      "-U",
      "postgres",
      "--auth-host=scram-sha-256",
      "--auth-local=scram-sha-256",
      `--pwfile=${pwFilePath}`,
      "--encoding=UTF8",
      "--locale=C",
    ]);
    if (initResult.exitCode !== 0) {
      throw new LocalInitError("INIT_POSTGRES_INIT_FAILED", "postgres_init");
    }

    const pgHba = [
      "# superRestaurant local PostgreSQL host-based authentication",
      "# Solo loopback con scram-sha-256 y TLS obligatorio",
      "hostssl all all 127.0.0.1/32 scram-sha-256",
      "hostssl all all ::1/128 scram-sha-256",
      "",
    ].join("\n");
    await writeFileAtomically(join(paths.pgDataDir, "pg_hba.conf"), pgHba, 0o600);

    const pgAutoConf = [
      "listen_addresses = '127.0.0.1'",
      `port = ${pgPort}`,
      "password_encryption = 'scram-sha-256'",
      "ssl = on",
      `ssl_cert_file = '${escapePgConfigPath(paths.serverCertPath)}'`,
      `ssl_key_file = '${escapePgConfigPath(paths.serverKeyPath)}'`,
      `ssl_ca_file = '${escapePgConfigPath(paths.caCertPath)}'`,
      "",
    ].join("\n");
    await writeFileAtomically(join(paths.pgDataDir, "postgresql.auto.conf"), pgAutoConf, 0o600);
  } catch (error) {
    if (error instanceof LocalInitError) throw error;
    throw new LocalInitError("INIT_POSTGRES_INIT_FAILED", "postgres_init");
  } finally {
    await shredAndRemove(pwFilePath);
  }
}

/**
 * If a previous init died leaving our own PostgreSQL running on this data
 * directory, stop it cleanly so `pg_ctl start` can proceed. `pg_ctl status`
 * is scoped to pgdata (postmaster.pid), so it only ever sees our own server.
 */
async function stopStalePostgres(paths: LocalInitPaths, pgCtlBin: string, runner: ProcessRunner): Promise<void> {
  try {
    const status = await runner.run(pgCtlBin, ["-D", paths.pgDataDir, "status"], { ignoreStdio: true });
    if (status.exitCode !== 0) {
      return;
    }
    const stop = await runner.run(pgCtlBin, ["-D", paths.pgDataDir, "-m", "fast", "-w", "stop"], {
      ignoreStdio: true,
    });
    if (stop.exitCode !== 0) {
      throw new LocalInitError("INIT_POSTGRES_START_FAILED", "bootstrap_pre_gotrue");
    }
  } catch (error) {
    if (error instanceof LocalInitError) throw error;
    throw new LocalInitError("INIT_POSTGRES_START_FAILED", "bootstrap_pre_gotrue");
  }
}

async function startTemporaryPostgres(
  paths: LocalInitPaths,
  pgCtlBin: string,
  runner: ProcessRunner,
): Promise<void> {
  try {
    const pgLogPath = join(paths.logsDir, "postgres-init.log");
    const result = await runner.run(pgCtlBin, ["-D", paths.pgDataDir, "-l", pgLogPath, "-w", "start"], {
      ignoreStdio: true,
    });
    if (result.exitCode !== 0) {
      throw new LocalInitError("INIT_POSTGRES_START_FAILED", "bootstrap_pre_gotrue");
    }
  } catch (error) {
    if (error instanceof LocalInitError) throw error;
    throw new LocalInitError("INIT_POSTGRES_START_FAILED", "bootstrap_pre_gotrue");
  }
}

async function stopTemporaryPostgres(
  paths: LocalInitPaths,
  pgCtlBin: string,
  runner: ProcessRunner,
): Promise<void> {
  try {
    await runner.run(pgCtlBin, ["-D", paths.pgDataDir, "-m", "fast", "-w", "stop"]);
  } catch {
    // Best-effort stop during cleanup.
  }
}

async function ensureDatabaseExists(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  runner: ProcessRunner,
): Promise<void> {
  const checkResult = await runPsql(
    paths,
    psqlBin,
    pgPort,
    "postgres",
    postgresPassword,
    {
      sql: `SELECT 1 FROM pg_database WHERE datname = '${databaseName}';`,
      tuplesOnly: true,
    },
    runner,
  );
  if (checkResult.stdout.trim() === "1") {
    return;
  }

  await runPsql(
    paths,
    psqlBin,
    pgPort,
    "postgres",
    postgresPassword,
    {
      sql: `CREATE DATABASE "${databaseName}";`,
    },
    runner,
  );
}

async function runPsqlFile(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  sqlFilePath: string,
  runner: ProcessRunner,
): Promise<void> {
  await runPsql(paths, psqlBin, pgPort, databaseName, postgresPassword, { file: sqlFilePath }, runner);
}

async function assignApiRolePassword(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  appApiPassword: string,
  runner: ProcessRunner,
): Promise<void> {
  // Passwords must never reach the server log; disable statement logging first.
  const sql = [
    "SET log_min_error_statement = panic;",
    "SET log_statement = 'none';",
    `ALTER ROLE app_api WITH LOGIN PASSWORD '${escapeSqlLiteral(appApiPassword)}';`,
    "ALTER ROLE app_api VALID UNTIL 'infinity';",
    "",
  ].join("\n");
  await runPsql(paths, psqlBin, pgPort, databaseName, postgresPassword, { sql }, runner);
}

async function assignLoginRolePasswords(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  srApiPassword: string,
  supabaseAuthAdminPassword: string,
  runner: ProcessRunner,
): Promise<void> {
  // PostgreSQL logs the failing statement (including the password literal) on error;
  // disable statement logging for this session before sending any password.
  const sql = [
    "SET log_min_error_statement = panic;",
    "SET log_statement = 'none';",
    `ALTER ROLE sr_api WITH PASSWORD '${escapeSqlLiteral(srApiPassword)}';`,
    `ALTER ROLE supabase_auth_admin WITH PASSWORD '${escapeSqlLiteral(supabaseAuthAdminPassword)}';`,
    "",
  ].join("\n");

  await runPsql(paths, psqlBin, pgPort, databaseName, postgresPassword, { sql }, runner);
}

async function assertAuthAdminNoCreateRole(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  runner: ProcessRunner,
): Promise<void> {
  const result = await runPsql(
    paths,
    psqlBin,
    pgPort,
    databaseName,
    postgresPassword,
    {
      sql: "SELECT rolcreaterole FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin';",
      tuplesOnly: true,
    },
    runner,
  );
  // Fail closed: anything other than an explicit false means CREATEROLE may still be granted.
  if (result.stdout.trim() !== "f") {
    throw new Error("AUTH_ADMIN_CREATEROLE_ACTIVE");
  }
}

async function bestEffortRestoreNoCreaterole(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  runner: ProcessRunner,
): Promise<void> {
  try {
    await runPsql(
      paths,
      psqlBin,
      pgPort,
      databaseName,
      postgresPassword,
      { sql: RESTORE_NOCREATEROLE_SQL },
      runner,
    );
  } catch {
    // Best-effort hardening rollback on failure.
  }
}

async function runPsql(
  paths: LocalInitPaths,
  psqlBin: string,
  pgPort: number,
  databaseName: string,
  postgresPassword: string,
  input: { sql?: string; file?: string; tuplesOnly?: boolean },
  runner: ProcessRunner,
): Promise<ProcessRunResult> {
  const args = [
    "-h",
    "127.0.0.1",
    "-p",
    String(pgPort),
    "-U",
    "postgres",
    "-d",
    databaseName,
    "-v",
    "ON_ERROR_STOP=1",
    "-X",
  ];
  if (input.tuplesOnly) {
    args.push("-t", "-A");
  }
  if (input.file !== undefined) {
    args.push("-f", input.file);
  }

  const result = await runner.run(psqlBin, args, {
    env: {
      PGPASSWORD: postgresPassword,
      PGSSLMODE: "verify-full",
      PGSSLROOTCERT: paths.caCertPath,
    },
    ...(input.sql === undefined ? {} : { stdin: input.sql }),
  });

  if (result.exitCode !== 0) {
    throw new Error("PSQL_FAILED");
  }
  return result;
}

async function runGotrueMigrations(params: {
  readonly gotrueBin: string;
  readonly paths: LocalInitPaths;
  readonly ports: InstallPorts;
  readonly databaseName: string;
  readonly secrets: LocalSecretsBundle;
  readonly runner: ProcessRunner;
  readonly clock: ClockPort;
  readonly httpHealth: HttpHealthCheckPort;
  readonly timeoutMs: number;
  readonly pollIntervalMs: number;
}): Promise<void> {
  const proc = params.runner.spawnBackground(params.gotrueBin, [], {
    cwd: params.paths.dataDir,
    env: buildGotrueEnvironment({
      ports: params.ports,
      jwtSecret: params.secrets.jwtSecret,
      supabaseAuthAdminPassword: params.secrets.supabaseAuthAdminPassword,
      caCertPath: params.paths.caCertPath,
      databaseName: params.databaseName,
    }),
  });

  const healthUrl = `http://127.0.0.1:${params.ports.auth}/health`;
  const deadline = params.clock.now().getTime() + params.timeoutMs;

  try {
    while (params.clock.now().getTime() <= deadline) {
      if (proc.hasExited()) {
        throw new Error("GOTRUE_EXITED_EARLY");
      }
      const healthy = await params.httpHealth.check(healthUrl, Math.min(2_000, params.timeoutMs));
      if (healthy) {
        return;
      }
      await params.clock.sleep(params.pollIntervalMs);
    }
    throw new Error("GOTRUE_HEALTH_TIMEOUT");
  } finally {
    await proc.stop();
  }
}

async function defaultRestrictKeyPermissions(
  keyPath: string,
  runner: ProcessRunner,
  icaclsBin?: string,
): Promise<void> {
  await chmod(keyPath, 0o600);
  if (process.platform === "win32") {
    const username = userInfo().username;
    const result = await runner.run(icaclsBin ?? "icacls", [
      keyPath,
      "/inheritance:r",
      "/grant:r",
      `${username}:(R,W)`,
    ]);
    if (result.exitCode !== 0) {
      throw new Error("KEY_ACL_RESTRICT_FAILED");
    }
  }
}

async function writeFileAtomically(path: string, contents: string, mode: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporaryPath, "w", mode);
    await handle.writeFile(contents, { encoding: "utf8" });
    await handle.sync();
    await handle.close();
    handle = undefined;
    await chmod(temporaryPath, mode);
    await rename(temporaryPath, path);
  } catch (error) {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function shredAndRemove(path: string): Promise<void> {
  try {
    const handle = await open(path, "r+");
    try {
      const stat = await handle.stat();
      if (stat.size > 0) {
        await handle.write(Buffer.alloc(stat.size, 0), 0, stat.size, 0);
        await handle.sync();
      }
    } finally {
      await handle.close();
    }
  } catch {
    // File may not exist or already removed.
  }
  await rm(path, { force: true }).catch(() => undefined);
}

function escapeSqlLiteral(value: string): string {
  return value.replaceAll("'", "''");
}

function escapePgConfigPath(value: string): string {
  return value.replaceAll("\\", "/").replaceAll("'", "''");
}

/**
 * Generates a self-signed X.509 v3 local CA certificate and a server
 * certificate signed by that CA for `localhost` / `127.0.0.1` using pure
 * `node:crypto` (no external OpenSSL binary required).
 */
export function generateLocalCaAndServerCerts(now: Date = new Date()): GeneratedCertificates {
  const caKeys = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const serverKeys = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  const notBefore = new Date(now.getTime() - 5 * 60 * 1000);
  const caNotAfter = new Date(now.getTime() + CA_VALIDITY_DAYS * 86_400_000);
  const serverNotAfter = new Date(now.getTime() + SERVER_VALIDITY_DAYS * 86_400_000);

  const caName = derCommonName("superRestaurant Local CA");
  const serverName = derCommonName("localhost");
  const caSki = createHash("sha1").update(caKeys.publicKey).digest();

  const caExtensions = [
    // basicConstraints (2.5.29.19), critical: cA=TRUE, pathLenConstraint=0
    derExtension("2.5.29.19", true, derSequence(derBoolean(true), derInteger(Buffer.from([0x00])))),
    // keyUsage (2.5.29.15), critical: keyCertSign (bit 5) + cRLSign (bit 6)
    derExtension("2.5.29.15", true, derBitString(Buffer.from([0x06]), 1)),
    // subjectKeyIdentifier (2.5.29.14)
    derExtension("2.5.29.14", false, derOctetString(caSki)),
  ];

  const caCertDer = buildSignedCertificate({
    issuer: caName,
    subject: caName,
    notBefore,
    notAfter: caNotAfter,
    subjectPublicKeyInfo: caKeys.publicKey,
    extensions: caExtensions,
    signingPrivateKeyPem: caKeys.privateKey,
  });

  const serverExtensions = [
    // basicConstraints (2.5.29.19), critical: cA=FALSE
    derExtension("2.5.29.19", true, derSequence()),
    // keyUsage (2.5.29.15), critical: digitalSignature (bit 0) + keyEncipherment (bit 2)
    derExtension("2.5.29.15", true, derBitString(Buffer.from([0xa0]), 5)),
    // extKeyUsage (2.5.29.37): serverAuth (1.3.6.1.5.5.7.3.1)
    derExtension("2.5.29.37", false, derSequence(derOid("1.3.6.1.5.5.7.3.1"))),
    // subjectAltName (2.5.29.17): DNS:localhost, IP:127.0.0.1
    derExtension(
      "2.5.29.17",
      false,
      derSequence(
        derTag(0x82, Buffer.from("localhost", "ascii")),
        derTag(0x87, Buffer.from([127, 0, 0, 1])),
      ),
    ),
    // authorityKeyIdentifier (2.5.29.35): keyIdentifier [0]
    derExtension("2.5.29.35", false, derSequence(derTag(0x80, caSki))),
  ];

  const serverCertDer = buildSignedCertificate({
    issuer: caName,
    subject: serverName,
    notBefore,
    notAfter: serverNotAfter,
    subjectPublicKeyInfo: serverKeys.publicKey,
    extensions: serverExtensions,
    signingPrivateKeyPem: caKeys.privateKey,
  });

  return {
    caCertPem: toPem("CERTIFICATE", caCertDer),
    caKeyPem: caKeys.privateKey,
    serverCertPem: toPem("CERTIFICATE", serverCertDer),
    serverKeyPem: serverKeys.privateKey,
  };
}

function buildSignedCertificate(params: {
  readonly issuer: Buffer;
  readonly subject: Buffer;
  readonly notBefore: Date;
  readonly notAfter: Date;
  readonly subjectPublicKeyInfo: Buffer;
  readonly extensions: readonly Buffer[];
  readonly signingPrivateKeyPem: string;
}): Buffer {
  const serialBytes = randomBytes(16);
  serialBytes[0] = (serialBytes[0]! & 0x7f) | 0x01; // Ensure positive, non-zero MSB

  const sha256WithRsaAlg = derSequence(derOid("1.2.840.113549.1.1.11"), derNull());

  const tbsCertificate = derSequence(
    derTag(0xa0, derInteger(Buffer.from([0x02]))), // version v3 (2)
    derInteger(serialBytes),
    sha256WithRsaAlg,
    params.issuer,
    derSequence(derTime(params.notBefore), derTime(params.notAfter)),
    params.subject,
    params.subjectPublicKeyInfo,
    derTag(0xa3, derSequence(...params.extensions)),
  );

  const signature = sign("sha256", tbsCertificate, params.signingPrivateKeyPem);
  return derSequence(tbsCertificate, sha256WithRsaAlg, derBitString(signature, 0));
}

function derCommonName(name: string): Buffer {
  return derSequence(derSet(derSequence(derOid("2.5.4.3"), derTag(0x0c, Buffer.from(name, "utf8")))));
}

function derExtension(oid: string, critical: boolean, value: Buffer): Buffer {
  const parts: Buffer[] = [derOid(oid)];
  if (critical) {
    parts.push(derBoolean(true));
  }
  parts.push(derOctetString(value));
  return derSequence(...parts);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derLength(length: number): Buffer {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derSequence(...items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(...items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derBoolean(value: boolean): Buffer {
  return derTag(0x01, Buffer.from([value ? 0xff : 0x00]));
}

function derInteger(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0 && (bytes[start + 1]! & 0x80) === 0) {
    start++;
  }
  const sliced = bytes.subarray(start);
  const content = (sliced[0]! & 0x80) !== 0 ? Buffer.concat([Buffer.from([0x00]), sliced]) : sliced;
  return derTag(0x02, content);
}

function derBitString(bytes: Buffer, unusedBits: number): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

function derOctetString(bytes: Buffer): Buffer {
  return derTag(0x04, bytes);
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derOid(dotted: string): Buffer {
  const arcs = dotted.split(".").map((part) => Number.parseInt(part, 10));
  const encoded: number[] = [arcs[0]! * 40 + arcs[1]!];
  for (let i = 2; i < arcs.length; i++) {
    let value = arcs[i]!;
    const stack: number[] = [value & 0x7f];
    value >>>= 7;
    while (value > 0) {
      stack.unshift((value & 0x7f) | 0x80);
      value >>>= 7;
    }
    encoded.push(...stack);
  }
  return derTag(0x06, Buffer.from(encoded));
}

function derTime(date: Date): Buffer {
  const year = date.getUTCFullYear();
  const pad2 = (n: number): string => String(n).padStart(2, "0");
  const rest =
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    "Z";
  if (year >= 1950 && year <= 2049) {
    return derTag(0x17, Buffer.from(`${pad2(year % 100)}${rest}`, "ascii"));
  }
  return derTag(0x18, Buffer.from(`${String(year).padStart(4, "0")}${rest}`, "ascii"));
}

function toPem(label: string, der: Buffer): string {
  const b64 = der.toString("base64");
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 64) {
    lines.push(b64.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}
