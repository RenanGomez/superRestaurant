import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { copyFile, link, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { basename, join } from "node:path";

import { readInstallConfig, type InstallConfig } from "./config.js";
import { type BackupPort } from "./migrate.js";
import { redactSecrets } from "./processes.js";
import { dpapiProtector, readSecrets, type Protector } from "./secrets.js";

export type BackupReason = "daily" | "pre-migrate" | "manual" | "pre-update";

export interface BackupBinaries {
  readonly pgDump: string;
  readonly pgRestore?: string;
  readonly psql?: string;
}

export interface BackupProcessRunOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly stdin?: string;
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

export interface BackupProcessRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface BackupProcessRunner {
  run(
    command: string,
    args: readonly string[],
    options?: BackupProcessRunOptions,
  ): Promise<BackupProcessRunResult>;
}

export interface BackupClock {
  now(): Date;
}

export interface BackupTimerPort {
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

export interface BackupRetentionPolicy {
  readonly daily: number;
  readonly weekly: number;
}

export interface BackupCommonOptions {
  readonly config?: InstallConfig;
  readonly installConfigPath?: string;
  readonly secretsPath?: string;
  readonly caCertPath?: string;
  readonly backupsDir?: string;
  readonly databaseName?: string;
  readonly postgresUser?: string;
  readonly binaries: BackupBinaries;
  readonly protector?: Protector;
  readonly processRunner?: BackupProcessRunner;
  readonly timeoutMs?: number;
  readonly logger?: (message: string) => void;
}

export interface RunBackupOptions extends BackupCommonOptions {
  readonly clock?: BackupClock;
  readonly retention?: Partial<BackupRetentionPolicy>;
  readonly externalDir?: string;
  /**
   * Verificacion inyectable del respaldo ya colocado. Debe lanzar si el archivo no es valido.
   * Por defecto se ejecuta `pg_restore --list` (requiere `binaries.pgRestore`).
   */
  readonly verifyBackup?: (backupPath: string) => Promise<void>;
  /**
   * Si es true, ademas del listado se restaura en una base temporal y se comparan los conteos
   * capturados justo antes del dump (requiere `binaries.pgRestore` y `binaries.psql`).
   */
  readonly verifyRestore?: boolean;
}

export type BackupVerificationMode = "list" | "restore" | "custom";

export interface ExternalCopyResult {
  readonly copied: boolean;
  readonly path?: string;
  readonly skippedReason?: "not_configured" | "external_dir_missing";
  readonly errorCode?: "EXTERNAL_COPY_FAILED";
  readonly deletedExternalFiles?: readonly string[];
}

export interface RotationResult {
  readonly keptDaily: readonly string[];
  readonly keptWeekly: readonly string[];
  readonly keptProtected: readonly string[];
  readonly deleted: readonly string[];
}

export interface BackupResult {
  readonly reason: BackupReason;
  readonly filename: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly createdAt: Date;
  readonly verification: BackupVerificationMode;
  readonly rotation: RotationResult;
  readonly externalCopy: ExternalCopyResult;
}

export interface RestoreVerifyOptions extends BackupCommonOptions {
  readonly expectedCounts?: Readonly<Record<string, number>>;
  readonly tempDatabasePrefix?: string;
}

export interface TableCountMismatch {
  readonly table: string;
  readonly expected: number | null;
  readonly actual: number | null;
}

export interface RestoreVerifyResult {
  readonly valid: boolean;
  readonly backupPath: string;
  readonly tempDatabase: string;
  readonly tablesChecked: number;
  readonly expectedCounts: Readonly<Record<string, number>>;
  readonly actualCounts: Readonly<Record<string, number>>;
  readonly mismatches: readonly TableCountMismatch[];
}

export interface ParsedBackupFilename {
  readonly filename: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly reason: BackupReason;
  readonly sequence: number;
  readonly timestamp: Date;
  readonly dateKey: string;
  readonly isoWeekKey: string;
}

export interface DailyBackupSchedulerOptions extends RunBackupOptions {
  readonly timers?: BackupTimerPort;
  readonly onBackupSuccess?: (result: BackupResult) => void;
  readonly onBackupError?: (error: unknown) => void;
}

export type BackupErrorCode =
  | "BACKUP_INVALID_OPTIONS"
  | "BACKUP_CONFIG_READ_FAILED"
  | "BACKUP_SECRETS_READ_FAILED"
  | "BACKUP_MISSING_PASSWORD"
  | "BACKUP_PG_DUMP_FAILED"
  | "BACKUP_EMPTY_OUTPUT"
  | "BACKUP_FILE_NOT_FOUND"
  | "BACKUP_PG_RESTORE_FAILED"
  | "BACKUP_PSQL_FAILED"
  | "BACKUP_COUNT_PARSE_FAILED"
  | "BACKUP_PROCESS_TIMEOUT"
  | "BACKUP_PROCESS_SPAWN_FAILED";

const USER_ERROR_MESSAGES: Record<BackupErrorCode, string> = {
  BACKUP_INVALID_OPTIONS: "Falta información para ejecutar el respaldo de la base de datos.",
  BACKUP_CONFIG_READ_FAILED: "No se pudo leer la configuración local para ejecutar el respaldo.",
  BACKUP_SECRETS_READ_FAILED: "No se pudieron leer las credenciales locales para el respaldo.",
  BACKUP_MISSING_PASSWORD: "Falta la credencial de la base de datos para ejecutar el respaldo.",
  BACKUP_PG_DUMP_FAILED: "No se pudo crear el respaldo de la base de datos.",
  BACKUP_EMPTY_OUTPUT: "El archivo de respaldo resultó vacío y se descartó.",
  BACKUP_FILE_NOT_FOUND: "No se encontró el archivo de respaldo indicado.",
  BACKUP_PG_RESTORE_FAILED: "No se pudo restaurar el respaldo en la base temporal de verificación.",
  BACKUP_PSQL_FAILED: "No se pudo consultar la base de datos durante la verificación del respaldo.",
  BACKUP_COUNT_PARSE_FAILED: "No se pudieron interpretar los conteos de tablas al verificar el respaldo.",
  BACKUP_PROCESS_TIMEOUT: "El proceso de respaldo excedió el tiempo máximo de espera.",
  BACKUP_PROCESS_SPAWN_FAILED: "No se pudo iniciar la herramienta de PostgreSQL para el respaldo.",
};

export class BackupError extends Error {
  public readonly code: BackupErrorCode;

  public constructor(code: BackupErrorCode, detail?: string) {
    const base = USER_ERROR_MESSAGES[code];
    super(detail ? `${base} (${detail})` : base);
    this.name = "BackupError";
    this.code = code;
  }
}

export const DEFAULT_BACKUP_HOUR = 3;
export const DEFAULT_DAILY_RETENTION = 14;
export const DEFAULT_WEEKLY_RETENTION = 8;

const DEFAULT_DATABASE_NAME = "superrestaurant";
const DEFAULT_POSTGRES_USER = "postgres";
const DEFAULT_MAINTENANCE_DATABASE = "postgres";
const DEFAULT_PROCESS_TIMEOUT_MS = 300_000;
const MS_PER_DAY = 86_400_000;
const REDACTED = "[REDACTED]";

const BACKUP_FILENAME_RE =
  /^superrestaurant-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(daily|pre-migrate|manual|pre-update)(?:-(\d+))?\.dump$/u;

const VALID_TEMP_DB_PREFIX_RE = /^[a-z][a-z0-9_]{0,30}$/u;
const VALID_DATABASE_NAME_RE = /^[A-Za-z0-9_]{1,63}$/u;
const STALE_TMP_DUMP_RE = /^\.tmp-.*\.dump$/u;
const STALE_TMP_MAX_AGE_MS = 6 * 3_600_000;
const PROTECTED_LATEST_REASONS: readonly BackupReason[] = ["pre-migrate", "pre-update"];
const MAX_FILENAME_SEQUENCE = 1000;

const TABLE_ROW_COUNTS_SQL = [
  "SELECT table_schema || '.' || table_name || '|' ||",
  "  (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text",
  "FROM information_schema.tables",
  "WHERE table_type = 'BASE TABLE'",
  "  AND table_schema NOT IN ('pg_catalog', 'information_schema')",
  "ORDER BY table_schema, table_name;",
].join("\n");

const systemClock: BackupClock = Object.freeze({
  now(): Date {
    return new Date();
  },
});

const systemTimers: BackupTimerPort = Object.freeze({
  setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout> {
    return setTimeout(callback, ms);
  },
  clearTimeout(handle: ReturnType<typeof setTimeout>): void {
    clearTimeout(handle);
  },
});

export function sanitizeBackupText(text: string, secrets: readonly string[] = []): string {
  let sanitized = text;
  for (const secret of secrets) {
    if (secret.length > 0 && sanitized.includes(secret)) {
      sanitized = sanitized.split(secret).join(REDACTED);
    }
  }
  return redactSecrets(sanitized);
}

export function createNodeBackupProcessRunner(): BackupProcessRunner {
  return {
    run(
      command: string,
      args: readonly string[],
      options: BackupProcessRunOptions = {},
    ): Promise<BackupProcessRunResult> {
      const timeoutMs = options.timeoutMs ?? DEFAULT_PROCESS_TIMEOUT_MS;
      return new Promise<BackupProcessRunResult>((resolvePromise, rejectPromise) => {
        let settled = false;
        const child = spawn(command, [...args], {
          cwd: options.cwd,
          env: options.env ? { ...process.env, ...options.env } : process.env,
          windowsHide: true,
          shell: false,
          stdio: ["pipe", "pipe", "pipe"],
        });

        const stdoutChunks: Buffer[] = [];
        const stderrChunks: Buffer[] = [];

        const timer = setTimeout(() => {
          child.kill();
          finish(() => rejectPromise(new BackupError("BACKUP_PROCESS_TIMEOUT")));
        }, timeoutMs);

        const finish = (settle: () => void): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          settle();
        };

        child.stdout?.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
        child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
        child.stdin?.on("error", () => {
          // Ignore EPIPE when child exits before consuming stdin.
        });
        child.on("error", () => {
          finish(() => rejectPromise(new BackupError("BACKUP_PROCESS_SPAWN_FAILED")));
        });
        child.on("close", (code) => {
          finish(() =>
            resolvePromise({
              exitCode: code ?? 1,
              stdout: Buffer.concat(stdoutChunks).toString("utf8"),
              stderr: Buffer.concat(stderrChunks).toString("utf8"),
            }),
          );
        });

        if (options.stdin !== undefined) {
          child.stdin?.end(options.stdin, "utf8");
        } else {
          child.stdin?.end();
        }
      });
    },
  };
}

export function getIsoWeekKey(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((date.getTime() - yearStart.getTime()) / MS_PER_DAY + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function formatBackupFilename(timestamp: Date, reason: BackupReason, sequence?: number): string {
  const yyyy = String(timestamp.getFullYear()).padStart(4, "0");
  const mm = String(timestamp.getMonth() + 1).padStart(2, "0");
  const dd = String(timestamp.getDate()).padStart(2, "0");
  const hh = String(timestamp.getHours()).padStart(2, "0");
  const mi = String(timestamp.getMinutes()).padStart(2, "0");
  const ss = String(timestamp.getSeconds()).padStart(2, "0");
  const suffix = sequence !== undefined && sequence > 0 ? `-${sequence}` : "";
  return `superrestaurant-${yyyy}${mm}${dd}-${hh}${mi}${ss}-${reason}${suffix}.dump`;
}

export function parseBackupFilename(filename: string): ParsedBackupFilename | null {
  const match = BACKUP_FILENAME_RE.exec(filename);
  if (!match) return null;

  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const hour = Number.parseInt(match[4]!, 10);
  const minute = Number.parseInt(match[5]!, 10);
  const second = Number.parseInt(match[6]!, 10);
  const reason = match[7] as BackupReason;
  const sequence = match[8] ? Number.parseInt(match[8], 10) : 0;

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  const timestamp = new Date(year, month - 1, day, hour, minute, second, 0);
  if (
    timestamp.getFullYear() !== year ||
    timestamp.getMonth() !== month - 1 ||
    timestamp.getDate() !== day ||
    timestamp.getHours() !== hour ||
    timestamp.getMinutes() !== minute ||
    timestamp.getSeconds() !== second
  ) {
    return null;
  }

  const dateKey = `${match[1]}-${match[2]}-${match[3]}`;
  return {
    filename,
    year,
    month,
    day,
    hour,
    minute,
    second,
    reason,
    sequence,
    timestamp,
    dateKey,
    isoWeekKey: getIsoWeekKey(year, month, day),
  };
}

export function selectBackupsToKeep(
  entries: readonly ParsedBackupFilename[],
  now: Date,
  policy: BackupRetentionPolicy = { daily: DEFAULT_DAILY_RETENTION, weekly: DEFAULT_WEEKLY_RETENTION },
  protectedFilenames: ReadonlySet<string> = new Set(),
): RotationResult {
  const sorted = [...entries].sort((a, b) => {
    const timeDiff = b.timestamp.getTime() - a.timestamp.getTime();
    if (timeDiff !== 0) return timeDiff;
    if (b.sequence !== a.sequence) return b.sequence - a.sequence;
    return b.filename.localeCompare(a.filename);
  });

  const nowDayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const keptDaily: string[] = [];
  const keptWeekly: string[] = [];
  const keptProtected: string[] = [];
  const deleted: string[] = [];

  const seenDailyDays = new Set<string>();
  const seenWeeklyWeeks = new Set<string>();
  const keptSet = new Set<string>();

  // Pass 1: keep latest backup per calendar day within the last `policy.daily` days.
  for (const entry of sorted) {
    const entryDayMs = Date.UTC(entry.year, entry.month - 1, entry.day);
    const ageDays = Math.floor((nowDayMs - entryDayMs) / MS_PER_DAY);
    if (ageDays < policy.daily && !seenDailyDays.has(entry.dateKey) && seenDailyDays.size < policy.daily) {
      seenDailyDays.add(entry.dateKey);
      keptDaily.push(entry.filename);
      keptSet.add(entry.filename);
    }
  }

  // Pass 2: among backups older than the daily window, keep latest per ISO week up to `policy.weekly` weeks.
  for (const entry of sorted) {
    if (keptSet.has(entry.filename)) continue;
    const entryDayMs = Date.UTC(entry.year, entry.month - 1, entry.day);
    const ageDays = Math.floor((nowDayMs - entryDayMs) / MS_PER_DAY);
    if (ageDays >= policy.daily && !seenWeeklyWeeks.has(entry.isoWeekKey) && seenWeeklyWeeks.size < policy.weekly) {
      seenWeeklyWeeks.add(entry.isoWeekKey);
      keptWeekly.push(entry.filename);
      keptSet.add(entry.filename);
    }
  }

  // Pass 3: always protect explicitly protected filenames (e.g., the backup just created) and the
  // latest pre-migrate / pre-update backup, which a later manual/daily one must never displace.
  const latestPerProtectedReason = new Set<string>();
  for (const reason of PROTECTED_LATEST_REASONS) {
    const latest = sorted.find((entry) => entry.reason === reason);
    if (latest !== undefined) latestPerProtectedReason.add(latest.filename);
  }
  for (const entry of sorted) {
    if (keptSet.has(entry.filename)) continue;
    if (protectedFilenames.has(entry.filename) || latestPerProtectedReason.has(entry.filename)) {
      keptProtected.push(entry.filename);
      keptSet.add(entry.filename);
    } else {
      deleted.push(entry.filename);
    }
  }

  return { keptDaily, keptWeekly, keptProtected, deleted };
}

export async function rotateBackups(
  directory: string,
  now: Date,
  policy: BackupRetentionPolicy = { daily: DEFAULT_DAILY_RETENTION, weekly: DEFAULT_WEEKLY_RETENTION },
  protectedFilenames: ReadonlySet<string> = new Set(),
): Promise<RotationResult> {
  const names = await readdir(directory);
  await sweepStaleTempDumps(directory, names, now);
  const parsed: ParsedBackupFilename[] = [];
  for (const name of names) {
    const entry = parseBackupFilename(name);
    if (entry !== null) {
      parsed.push(entry);
    }
  }

  const plan = selectBackupsToKeep(parsed, now, policy, protectedFilenames);
  for (const filename of plan.deleted) {
    await rm(join(directory, filename), { force: true });
  }
  return plan;
}

// In-process queue: concurrent backups (daily timer vs pre-migrate/manual) run one at a time.
let backupQueue: Promise<unknown> = Promise.resolve();

function withBackupLock<T>(task: () => Promise<T>): Promise<T> {
  const run = backupQueue.then(task);
  backupQueue = run.catch(() => undefined);
  return run;
}

export function runBackup(reason: BackupReason, options: RunBackupOptions): Promise<BackupResult> {
  return withBackupLock(() => runBackupLocked(reason, options));
}

async function runBackupLocked(reason: BackupReason, options: RunBackupOptions): Promise<BackupResult> {
  const clock = options.clock ?? systemClock;
  const runner = options.processRunner ?? createNodeBackupProcessRunner();
  const context = await resolveBackupContext(options);
  const policy: BackupRetentionPolicy = {
    daily: options.retention?.daily ?? DEFAULT_DAILY_RETENTION,
    weekly: options.retention?.weekly ?? DEFAULT_WEEKLY_RETENTION,
  };

  if (!Number.isInteger(policy.daily) || policy.daily < 1 || !Number.isInteger(policy.weekly) || policy.weekly < 0) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }

  const verifyMode: BackupVerificationMode =
    options.verifyBackup !== undefined ? "custom" : options.verifyRestore === true ? "restore" : "list";
  if (options.verifyBackup === undefined) {
    if (!options.binaries.pgRestore) throw new BackupError("BACKUP_INVALID_OPTIONS");
    if (options.verifyRestore === true && !options.binaries.psql) {
      throw new BackupError("BACKUP_INVALID_OPTIONS");
    }
  }

  await mkdir(context.backupsDir, { recursive: true });

  const createdAt = clock.now();
  const tempPath = join(context.backupsDir, `.tmp-${process.pid}-${randomUUID()}.dump`);

  const args = [
    "-h",
    "127.0.0.1",
    "-p",
    String(context.config.ports.postgres),
    "-U",
    context.postgresUser,
    "-d",
    context.databaseName,
    "-Fc",
    "-f",
    tempPath,
  ];

  let sizeBytes = 0;
  let filename = "";
  let finalPath = "";
  try {
    // Expected counts are captured with the dump, never from the live database at verify time.
    const expectedCounts =
      verifyMode === "restore"
        ? await queryTableRowCounts({
            psqlBin: options.binaries.psql!,
            port: context.config.ports.postgres,
            user: context.postgresUser,
            database: context.databaseName,
            pgEnv: buildPgEnv(context.postgresPassword, context.caCertPath),
            runner,
            timeoutMs: options.timeoutMs,
            logger: options.logger,
            secretsToRedact: [context.postgresPassword],
          })
        : undefined;

    const result = await runner.run(options.binaries.pgDump, args, {
      env: buildPgEnv(context.postgresPassword, context.caCertPath),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });

    if (result.exitCode !== 0) {
      logSanitized(
        options.logger,
        `pg_dump fallo (codigo ${result.exitCode}): ${result.stderr.trim() || "sin detalle"}`,
        [context.postgresPassword],
      );
      throw new BackupError("BACKUP_PG_DUMP_FAILED", `exit ${result.exitCode}`);
    }

    const dumpStat = await stat(tempPath).catch(() => null);
    if (dumpStat === null || !dumpStat.isFile() || dumpStat.size === 0) {
      throw new BackupError("BACKUP_EMPTY_OUTPUT");
    }
    sizeBytes = dumpStat.size;

    // Exclusive placement: never overwrites an existing backup of the same second/reason.
    filename = await placeBackupExclusive(context.backupsDir, tempPath, createdAt, reason);
    finalPath = join(context.backupsDir, filename);

    try {
      if (options.verifyBackup !== undefined) {
        await options.verifyBackup(finalPath);
      } else {
        await verifyBackupWithList(finalPath, options, runner, context);
        if (expectedCounts !== undefined) {
          const restored = await restoreVerify(finalPath, { ...options, expectedCounts });
          if (!restored.valid) {
            throw new BackupError("BACKUP_PG_RESTORE_FAILED", "conteos distintos tras restaurar");
          }
        }
      }
    } catch (verifyError) {
      // Invalid backup: quarantine it, never rotate, never copy externally.
      await rename(finalPath, `${finalPath}.invalid`).catch(() =>
        rm(finalPath, { force: true }).catch(() => undefined),
      );
      throw verifyError;
    }
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    if (error instanceof BackupError) {
      throw error;
    }
    logSanitized(options.logger, `Error inesperado durante respaldo: ${toErrorMessage(error)}`, [
      context.postgresPassword,
    ]);
    throw new BackupError("BACKUP_PG_DUMP_FAILED");
  }

  // Rotation only runs after the new backup is atomically committed to disk.
  const protectedFiles = new Set<string>([filename]);
  const rotation = await rotateBackups(context.backupsDir, createdAt, policy, protectedFiles);

  const externalDir = options.externalDir ?? context.config.backup?.externalDir;
  const externalCopy = await copyBackupToExternalDir({
    localPath: finalPath,
    filename,
    externalDir,
    now: createdAt,
    policy,
    protectedFiles,
    logger: options.logger,
    secretsToRedact: [context.postgresPassword],
  });

  logSanitized(
    options.logger,
    `Respaldo completado (${reason}): ${filename} (${sizeBytes} bytes)`,
    [context.postgresPassword],
  );

  return {
    reason,
    filename,
    path: finalPath,
    sizeBytes,
    createdAt,
    verification: verifyMode,
    rotation,
    externalCopy,
  };
}

export function createMigrationBackupPort(options: RunBackupOptions): BackupPort {
  return {
    async backupBeforeMigrate(): Promise<void> {
      await runBackup("pre-migrate", options);
    },
  };
}

function assertValidBackupHour(hour: number): void {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }
}

export function computeNextBackupDelayMs(now: Date, hour: number): number {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, 0, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime() - now.getTime();
}

export class DailyBackupScheduler {
  private readonly options: DailyBackupSchedulerOptions;
  private readonly clock: BackupClock;
  private readonly timers: BackupTimerPort;
  private hour: number | null;
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private generation = 0;
  private nextRunDate: Date | null = null;

  public constructor(options: DailyBackupSchedulerOptions) {
    // With only `installConfigPath` the hour is read from disk on start().
    const hour =
      options.config !== undefined || options.installConfigPath === undefined
        ? (options.config?.backup?.hour ?? DEFAULT_BACKUP_HOUR)
        : null;
    if (hour !== null) assertValidBackupHour(hour);
    this.options = options;
    this.clock = options.clock ?? systemClock;
    this.timers = options.timers ?? systemTimers;
    this.hour = hour;
  }

  /** Resolves once the timer is armed (immediate when the hour is already known). */
  public start(): Promise<void> {
    if (this.running) return Promise.resolve();
    this.running = true;
    this.generation += 1;
    const generation = this.generation;
    if (this.hour !== null) {
      this.scheduleNext();
      return Promise.resolve();
    }
    return this.loadHourFromInstallConfig().then(() => {
      if (this.running && this.generation === generation) this.scheduleNext();
    });
  }

  private async loadHourFromInstallConfig(): Promise<void> {
    let hour = DEFAULT_BACKUP_HOUR;
    try {
      const config = await readInstallConfig(this.options.installConfigPath!);
      hour = config.backup?.hour ?? DEFAULT_BACKUP_HOUR;
      assertValidBackupHour(hour);
    } catch {
      logSanitized(this.options.logger, "No se pudo leer la hora de respaldo; se usa la hora por defecto.");
      hour = DEFAULT_BACKUP_HOUR;
    }
    this.hour = hour;
  }

  public stop(): void {
    this.running = false;
    this.generation += 1;
    this.nextRunDate = null;
    if (this.timerHandle !== null) {
      this.timers.clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public nextRunAt(): Date | null {
    return this.nextRunDate;
  }

  private scheduleNext(): void {
    if (!this.running || this.hour === null) return;
    // A trigger still in flight after stop()+start() must not leave a second timer armed.
    if (this.timerHandle !== null) {
      this.timers.clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    const now = this.clock.now();
    const delayMs = computeNextBackupDelayMs(now, this.hour);
    this.nextRunDate = new Date(now.getTime() + delayMs);
    this.timerHandle = this.timers.setTimeout(() => {
      this.timerHandle = null;
      void this.trigger();
    }, delayMs);
  }

  private async trigger(): Promise<void> {
    if (!this.running) return;
    try {
      const result = await runBackup("daily", this.options);
      this.options.onBackupSuccess?.(result);
    } catch (error) {
      logSanitized(this.options.logger, `Respaldo diario fallo: ${toErrorMessage(error)}`);
      this.options.onBackupError?.(error);
    } finally {
      if (this.running) {
        this.scheduleNext();
      }
    }
  }
}

export function createDailyBackupScheduler(options: DailyBackupSchedulerOptions): DailyBackupScheduler {
  return new DailyBackupScheduler(options);
}

export async function restoreVerify(
  backupFilePath: string,
  options: RestoreVerifyOptions,
): Promise<RestoreVerifyResult> {
  const pgRestoreBin = options.binaries.pgRestore;
  const psqlBin = options.binaries.psql;
  if (!pgRestoreBin || !psqlBin) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }

  const fileInfo = await stat(backupFilePath).catch(() => null);
  if (fileInfo === null || !fileInfo.isFile() || fileInfo.size === 0) {
    throw new BackupError("BACKUP_FILE_NOT_FOUND");
  }

  const prefix = options.tempDatabasePrefix ?? "sr_verify_";
  if (!VALID_TEMP_DB_PREFIX_RE.test(prefix)) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }

  const runner = options.processRunner ?? createNodeBackupProcessRunner();
  const context = await resolveBackupContext(options);
  const pgEnv = buildPgEnv(context.postgresPassword, context.caCertPath);
  const tempDatabase = `${prefix}${randomUUID().replaceAll("-", "").slice(0, 16)}`;

  // Counts must come from the moment of the dump; comparing against the live database would
  // report false mismatches (or hide real ones) as soon as the data changes.
  const expectedCounts = options.expectedCounts;
  if (expectedCounts === undefined) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }

  await runPsqlCommand({
    psqlBin,
    port: context.config.ports.postgres,
    user: context.postgresUser,
    database: DEFAULT_MAINTENANCE_DATABASE,
    sql: `CREATE DATABASE ${tempDatabase};`,
    pgEnv,
    runner,
    timeoutMs: options.timeoutMs,
    logger: options.logger,
    secretsToRedact: [context.postgresPassword],
  });

  let primaryError: unknown;
  let result: RestoreVerifyResult | undefined;

  try {
    const restoreArgs = [
      "-h",
      "127.0.0.1",
      "-p",
      String(context.config.ports.postgres),
      "-U",
      context.postgresUser,
      "-d",
      tempDatabase,
      "--exit-on-error",
      backupFilePath,
    ];

    const restoreRun = await runner.run(pgRestoreBin, restoreArgs, {
      env: pgEnv,
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });

    if (restoreRun.exitCode !== 0) {
      logSanitized(
        options.logger,
        `pg_restore fallo (codigo ${restoreRun.exitCode}): ${restoreRun.stderr.trim() || "sin detalle"}`,
        [context.postgresPassword],
      );
      throw new BackupError("BACKUP_PG_RESTORE_FAILED", `exit ${restoreRun.exitCode}`);
    }

    const actualCounts = await queryTableRowCounts({
      psqlBin,
      port: context.config.ports.postgres,
      user: context.postgresUser,
      database: tempDatabase,
      pgEnv,
      runner,
      timeoutMs: options.timeoutMs,
      logger: options.logger,
      secretsToRedact: [context.postgresPassword],
    });

    const mismatches = compareTableCounts(expectedCounts, actualCounts);
    const tablesChecked = new Set([...Object.keys(expectedCounts), ...Object.keys(actualCounts)]).size;

    result = {
      valid: mismatches.length === 0,
      backupPath: backupFilePath,
      tempDatabase,
      tablesChecked,
      expectedCounts: { ...expectedCounts },
      actualCounts,
      mismatches,
    };
  } catch (error) {
    primaryError = error;
  } finally {
    try {
      await runPsqlCommand({
        psqlBin,
        port: context.config.ports.postgres,
        user: context.postgresUser,
        database: DEFAULT_MAINTENANCE_DATABASE,
        sql: `DROP DATABASE IF EXISTS ${tempDatabase} WITH (FORCE);`,
        pgEnv,
        runner,
        timeoutMs: options.timeoutMs,
        logger: options.logger,
        secretsToRedact: [context.postgresPassword],
      });
    } catch (dropError) {
      logSanitized(
        options.logger,
        `No se pudo eliminar la base temporal ${tempDatabase}: ${toErrorMessage(dropError)}`,
        [context.postgresPassword],
      );
      if (primaryError === undefined) {
        primaryError = dropError;
      }
    }
  }

  if (primaryError !== undefined) {
    throw primaryError;
  }

  return result!;
}

export function parseTableRowCountsOutput(stdout: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const lines = stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of lines) {
    const separator = line.lastIndexOf("|");
    if (separator <= 0 || separator === line.length - 1) {
      throw new BackupError("BACKUP_COUNT_PARSE_FAILED");
    }
    const table = line.slice(0, separator).trim();
    const rawCount = line.slice(separator + 1).trim();
    if (!/^\d+$/u.test(rawCount) || table.length === 0) {
      throw new BackupError("BACKUP_COUNT_PARSE_FAILED");
    }
    counts[table] = Number.parseInt(rawCount, 10);
  }
  return counts;
}

export function compareTableCounts(
  expected: Readonly<Record<string, number>>,
  actual: Readonly<Record<string, number>>,
): TableCountMismatch[] {
  const allTables = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  const mismatches: TableCountMismatch[] = [];
  for (const table of allTables) {
    const expectedCount = Object.prototype.hasOwnProperty.call(expected, table) ? expected[table]! : null;
    const actualCount = Object.prototype.hasOwnProperty.call(actual, table) ? actual[table]! : null;
    if (expectedCount !== actualCount) {
      mismatches.push({ table, expected: expectedCount, actual: actualCount });
    }
  }
  return mismatches;
}

interface ResolvedBackupContext {
  readonly config: InstallConfig;
  readonly backupsDir: string;
  readonly caCertPath: string;
  readonly databaseName: string;
  readonly postgresUser: string;
  readonly postgresPassword: string;
}

async function resolveBackupContext(options: BackupCommonOptions): Promise<ResolvedBackupContext> {
  let config: InstallConfig;
  if (options.config !== undefined) {
    config = options.config;
  } else if (options.installConfigPath !== undefined) {
    try {
      config = await readInstallConfig(options.installConfigPath);
    } catch {
      throw new BackupError("BACKUP_CONFIG_READ_FAILED");
    }
  } else {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }

  // Identifier only: a DSN/URL with a password would otherwise end up in argv (-d). Never echoed.
  const databaseName = options.databaseName ?? DEFAULT_DATABASE_NAME;
  if (!VALID_DATABASE_NAME_RE.test(databaseName)) {
    throw new BackupError("BACKUP_INVALID_OPTIONS");
  }

  const secretsPath = options.secretsPath ?? join(config.dataDir, "config", "secrets.dat");
  const protector = options.protector ?? dpapiProtector;

  let secrets: Record<string, string>;
  try {
    secrets = await readSecrets(secretsPath, protector);
  } catch {
    throw new BackupError("BACKUP_SECRETS_READ_FAILED");
  }

  const postgresPassword = secrets.postgresPassword;
  if (typeof postgresPassword !== "string" || postgresPassword.length === 0) {
    throw new BackupError("BACKUP_MISSING_PASSWORD");
  }

  return {
    config,
    backupsDir: options.backupsDir ?? join(config.dataDir, "backups"),
    caCertPath: options.caCertPath ?? join(config.dataDir, "ca", "root.crt"),
    databaseName,
    postgresUser: options.postgresUser ?? DEFAULT_POSTGRES_USER,
    postgresPassword,
  };
}

function buildPgEnv(postgresPassword: string, caCertPath: string): Record<string, string> {
  return {
    PGPASSWORD: postgresPassword,
    PGSSLMODE: "verify-full",
    PGSSLROOTCERT: caCertPath,
  };
}

async function placeBackupExclusive(
  directory: string,
  tempPath: string,
  timestamp: Date,
  reason: BackupReason,
): Promise<string> {
  for (let sequence = 0; sequence < MAX_FILENAME_SEQUENCE; sequence += 1) {
    const name = formatBackupFilename(timestamp, reason, sequence);
    const target = join(directory, name);
    try {
      await link(tempPath, target);
      await rm(tempPath, { force: true });
      return name;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") continue;
      if (code === "EPERM" || code === "ENOSYS" || code === "EXDEV" || code === "ENOTSUP") {
        // Filesystem without hard links: exclusive copy instead.
        try {
          await copyFile(tempPath, target, fsConstants.COPYFILE_EXCL);
          await rm(tempPath, { force: true });
          return name;
        } catch (copyError) {
          if ((copyError as NodeJS.ErrnoException).code === "EEXIST") continue;
          await rm(target, { force: true }).catch(() => undefined);
          throw copyError;
        }
      }
      throw error;
    }
  }
  throw new BackupError("BACKUP_PG_DUMP_FAILED", "sin nombre de respaldo disponible");
}

async function verifyBackupWithList(
  backupPath: string,
  options: RunBackupOptions,
  runner: BackupProcessRunner,
  context: ResolvedBackupContext,
): Promise<void> {
  const listRun = await runner.run(options.binaries.pgRestore!, ["--list", backupPath], {
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  if (listRun.exitCode !== 0) {
    logSanitized(
      options.logger,
      `pg_restore --list fallo (codigo ${listRun.exitCode}): ${listRun.stderr.trim() || "sin detalle"}`,
      [context.postgresPassword],
    );
    throw new BackupError("BACKUP_PG_RESTORE_FAILED", `list exit ${listRun.exitCode}`);
  }
}

async function sweepStaleTempDumps(directory: string, names: readonly string[], now: Date): Promise<void> {
  for (const name of names) {
    if (!STALE_TMP_DUMP_RE.test(name)) continue;
    const path = join(directory, name);
    try {
      const info = await stat(path);
      if (info.isFile() && now.getTime() - info.mtimeMs > STALE_TMP_MAX_AGE_MS) {
        await rm(path, { force: true });
      }
    } catch {
      // Best effort: a temp file that cannot be inspected is left alone.
    }
  }
}

async function copyBackupToExternalDir(params: {
  readonly localPath: string;
  readonly filename: string;
  readonly externalDir: string | undefined;
  readonly now: Date;
  readonly policy: BackupRetentionPolicy;
  readonly protectedFiles: ReadonlySet<string>;
  readonly logger: ((message: string) => void) | undefined;
  readonly secretsToRedact: readonly string[];
}): Promise<ExternalCopyResult> {
  if (!params.externalDir) {
    return { copied: false, skippedReason: "not_configured" };
  }

  const dirStat = await stat(params.externalDir).catch(() => null);
  if (dirStat === null || !dirStat.isDirectory()) {
    return { copied: false, skippedReason: "external_dir_missing" };
  }

  const targetPath = join(params.externalDir, basename(params.filename));
  const tempPath = join(params.externalDir, `.tmp-${process.pid}-${randomUUID()}.dump`);
  try {
    await copyFile(params.localPath, tempPath);
    await rename(tempPath, targetPath);
    const externalRotation = await rotateBackups(
      params.externalDir,
      params.now,
      params.policy,
      params.protectedFiles,
    );
    return {
      copied: true,
      path: targetPath,
      deletedExternalFiles: externalRotation.deleted,
    };
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    logSanitized(
      params.logger,
      `No se pudo copiar respaldo a carpeta externa: ${toErrorMessage(error)}`,
      params.secretsToRedact,
    );
    return { copied: false, errorCode: "EXTERNAL_COPY_FAILED" };
  }
}

async function queryTableRowCounts(params: {
  readonly psqlBin: string;
  readonly port: number;
  readonly user: string;
  readonly database: string;
  readonly pgEnv: Readonly<Record<string, string>>;
  readonly runner: BackupProcessRunner;
  readonly timeoutMs: number | undefined;
  readonly logger: ((message: string) => void) | undefined;
  readonly secretsToRedact: readonly string[];
}): Promise<Record<string, number>> {
  const result = await runPsqlCommand({
    psqlBin: params.psqlBin,
    port: params.port,
    user: params.user,
    database: params.database,
    sql: TABLE_ROW_COUNTS_SQL,
    tuplesOnly: true,
    pgEnv: params.pgEnv,
    runner: params.runner,
    timeoutMs: params.timeoutMs,
    logger: params.logger,
    secretsToRedact: params.secretsToRedact,
  });
  return parseTableRowCountsOutput(result.stdout);
}

async function runPsqlCommand(params: {
  readonly psqlBin: string;
  readonly port: number;
  readonly user: string;
  readonly database: string;
  readonly sql: string;
  readonly tuplesOnly?: boolean;
  readonly pgEnv: Readonly<Record<string, string>>;
  readonly runner: BackupProcessRunner;
  readonly timeoutMs: number | undefined;
  readonly logger: ((message: string) => void) | undefined;
  readonly secretsToRedact: readonly string[];
}): Promise<BackupProcessRunResult> {
  const args = [
    "-h",
    "127.0.0.1",
    "-p",
    String(params.port),
    "-U",
    params.user,
    "-d",
    params.database,
    "-v",
    "ON_ERROR_STOP=1",
    "-X",
  ];
  if (params.tuplesOnly) {
    args.push("-t", "-A");
  }

  const runResult = await params.runner.run(params.psqlBin, args, {
    env: params.pgEnv,
    stdin: params.sql,
    ...(params.timeoutMs === undefined ? {} : { timeoutMs: params.timeoutMs }),
  });

  if (runResult.exitCode !== 0) {
    logSanitized(
      params.logger,
      `psql fallo (codigo ${runResult.exitCode}): ${runResult.stderr.trim() || "sin detalle"}`,
      params.secretsToRedact,
    );
    throw new BackupError("BACKUP_PSQL_FAILED", `exit ${runResult.exitCode}`);
  }
  return runResult;
}

function logSanitized(
  logger: ((message: string) => void) | undefined,
  message: string,
  secrets: readonly string[] = [],
): void {
  if (!logger) return;
  logger(sanitizeBackupText(message, secrets));
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
