import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, win32 } from "node:path";

export const DEFAULT_LAUNCHER_FILENAME = "Iniciar superRestaurant.bat";
export const DEFAULT_STARTUP_ENTRY_NAME = "superRestaurant-autostart.bat";
export const DEFAULT_POWERCFG_COMMAND = "powercfg";

const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;
const MAX_STANDBY_TIMEOUT_MINUTES = 525_600; // 1 year

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;
const FORBIDDEN_PATH_CHAR_PATTERN = /["'`%&|<>^!;]/;
const PATH_TRAVERSAL_PATTERN = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
const WINDOWS_DRIVE_ABS_PATTERN = /^[A-Za-z]:[\\/]/;
const POSIX_ABS_PATTERN = /^\/(?!\/)/;
const BATCH_EXTENSION_PATTERN = /\.(?:bat|cmd)$/i;
const SAFE_ENTRY_BAT_EXTENSION_PATTERN = /\.bat$/i;
const POWERCFG_AC_INDEX_PATTERN =
  /^(?:[^\r\n]*(?:AC\s+Power\s+Setting\s+Index|energ[ií]a\s+de\s+CA\s+actual))[^\r\n]*?(0x[0-9a-fA-F]{1,8})\s*$/im;

export type AutostartErrorCode =
  | "AUTOSTART_INVALID_PATH"
  | "AUTOSTART_INVALID_ENTRY_NAME"
  | "AUTOSTART_INVALID_LAUNCHER"
  | "AUTOSTART_LAUNCHER_NOT_FOUND"
  | "AUTOSTART_STARTUP_DIR_UNAVAILABLE"
  | "AUTOSTART_POWERCFG_QUERY_FAILED"
  | "AUTOSTART_POWERCFG_PARSE_FAILED"
  | "AUTOSTART_POWERCFG_CHANGE_FAILED"
  | "AUTOSTART_STATE_CORRUPTED"
  | "AUTOSTART_SHORTCUT_WRITE_FAILED"
  | "AUTOSTART_SHORTCUT_REMOVE_FAILED";

const USER_ERROR_MESSAGES: Record<AutostartErrorCode, string> = {
  AUTOSTART_INVALID_PATH: "La ruta indicada para el arranque automático contiene caracteres no permitidos o no es válida.",
  AUTOSTART_INVALID_ENTRY_NAME: "El nombre del acceso directo de inicio automático no es válido.",
  AUTOSTART_INVALID_LAUNCHER: "El lanzador de inicio debe ser un archivo .bat o .cmd con una ruta válida.",
  AUTOSTART_LAUNCHER_NOT_FOUND: "No se encontró el archivo lanzador de inicio de superRestaurant.",
  AUTOSTART_STARTUP_DIR_UNAVAILABLE: "No se pudo determinar la carpeta de inicio automático del usuario (shell:startup).",
  AUTOSTART_POWERCFG_QUERY_FAILED: "No se pudo consultar la configuración actual de suspensión de energía.",
  AUTOSTART_POWERCFG_PARSE_FAILED: "No se pudo interpretar la configuración actual de suspensión de energía.",
  AUTOSTART_POWERCFG_CHANGE_FAILED: "No se pudo actualizar la configuración de suspensión de energía.",
  AUTOSTART_STATE_CORRUPTED: "El archivo de estado previo de energía está dañado y no se puede restaurar automáticamente.",
  AUTOSTART_SHORTCUT_WRITE_FAILED: "No se pudo crear el acceso directo de inicio automático.",
  AUTOSTART_SHORTCUT_REMOVE_FAILED: "No se pudo eliminar el acceso directo de inicio automático.",
};

export class AutostartError extends Error {
  public readonly code: AutostartErrorCode;

  public constructor(code: AutostartErrorCode, detail?: string) {
    const baseMessage = USER_ERROR_MESSAGES[code];
    super(detail !== undefined && detail !== "" ? `${baseMessage} (${detail})` : baseMessage);
    this.name = "AutostartError";
    this.code = code;
  }
}

export interface AutostartFileSystemPort {
  exists(path: string): Promise<boolean>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface CommandRunOptions {
  readonly timeoutMs?: number;
}

export interface CommandRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface AutostartCommandRunnerPort {
  run(command: string, args: readonly string[], options?: CommandRunOptions): Promise<CommandRunResult>;
}

export interface StartupDirResolverPort {
  resolve(): Promise<string>;
}

export interface AutostartClockPort {
  now(): Date;
}

export interface AutostartPowerState {
  readonly schemaVersion: 1;
  readonly previousStandbyTimeoutAcMinutes: number;
  readonly updatedAt: string;
}

export interface AutostartPowerStatus {
  readonly currentStandbyTimeoutAcMinutes: number | null;
  readonly sleepPrevented: boolean;
  readonly previousStandbyTimeoutAcMinutes: number | null;
}

export interface AutostartStatus {
  readonly enabled: boolean;
  readonly shortcutInstalled: boolean;
  readonly shortcutPath: string;
  readonly launcherPath: string;
  readonly power: AutostartPowerStatus;
}

export interface ApplyPowerPolicyResult {
  readonly previousStandbyTimeoutAcMinutes: number;
  readonly currentStandbyTimeoutAcMinutes: 0;
}

export interface RestorePowerPolicyResult {
  readonly restoredStandbyTimeoutAcMinutes: number | null;
}

export interface AutostartManagerOptions {
  readonly launcherPath: string;
  readonly stateFilePath: string;
  readonly startupDir?: string;
  readonly startupDirResolver?: StartupDirResolverPort;
  readonly entryName?: string;
  readonly powercfgCommand?: string;
  readonly fs?: AutostartFileSystemPort;
  readonly commandRunner?: AutostartCommandRunnerPort;
  readonly clock?: AutostartClockPort;
}

export interface AutostartManager {
  enable(): Promise<AutostartStatus>;
  disable(): Promise<AutostartStatus>;
  status(): Promise<AutostartStatus>;
  installShortcut(): Promise<string>;
  removeShortcut(): Promise<boolean>;
  applyPowerPolicy(): Promise<ApplyPowerPolicyResult>;
  restorePowerPolicy(): Promise<RestorePowerPolicyResult>;
}

function isAbsoluteSupportedPath(pathValue: string): boolean {
  return WINDOWS_DRIVE_ABS_PATTERN.test(pathValue) || POSIX_ABS_PATTERN.test(pathValue);
}

function joinPlatformPath(baseDir: string, ...segments: readonly string[]): string {
  if (WINDOWS_DRIVE_ABS_PATTERN.test(baseDir)) {
    return win32.join(baseDir, ...segments);
  }
  return join(baseDir, ...segments);
}

function dirnamePlatformPath(filePath: string): string {
  if (WINDOWS_DRIVE_ABS_PATTERN.test(filePath)) {
    return win32.dirname(filePath);
  }
  return dirname(filePath);
}

/**
 * Validates that `pathValue` is an absolute path free of quotes, newlines,
 * control characters, `%` (batch variable expansion), shell metacharacters,
 * and `..` traversal segments.
 */
export function validateSafePath(pathValue: string, label = "path"): string {
  if (typeof pathValue !== "string" || pathValue.length === 0 || pathValue !== pathValue.trim()) {
    throw new AutostartError("AUTOSTART_INVALID_PATH", label);
  }
  if (CONTROL_CHAR_PATTERN.test(pathValue) || FORBIDDEN_PATH_CHAR_PATTERN.test(pathValue)) {
    throw new AutostartError("AUTOSTART_INVALID_PATH", label);
  }
  if (PATH_TRAVERSAL_PATTERN.test(pathValue)) {
    throw new AutostartError("AUTOSTART_INVALID_PATH", label);
  }
  if (!isAbsoluteSupportedPath(pathValue)) {
    throw new AutostartError("AUTOSTART_INVALID_PATH", label);
  }
  return pathValue;
}

/**
 * Validates the launcher script path (must be a safe absolute `.bat` or `.cmd` path).
 */
export function validateLauncherPath(launcherPath: string): string {
  const safe = validateSafePath(launcherPath, "launcherPath");
  if (!BATCH_EXTENSION_PATTERN.test(safe)) {
    throw new AutostartError("AUTOSTART_INVALID_LAUNCHER");
  }
  return safe;
}

/**
 * Validates the startup entry filename inside `shell:startup` (plain `.bat` filename, no separators).
 */
export function validateEntryName(entryName: string): string {
  if (typeof entryName !== "string" || entryName.length === 0 || entryName !== entryName.trim()) {
    throw new AutostartError("AUTOSTART_INVALID_ENTRY_NAME");
  }
  if (
    CONTROL_CHAR_PATTERN.test(entryName) ||
    FORBIDDEN_PATH_CHAR_PATTERN.test(entryName) ||
    entryName.includes("/") ||
    entryName.includes("\\") ||
    entryName.includes(":") ||
    entryName.includes("..")
  ) {
    throw new AutostartError("AUTOSTART_INVALID_ENTRY_NAME");
  }
  if (!SAFE_ENTRY_BAT_EXTENSION_PATTERN.test(entryName)) {
    throw new AutostartError("AUTOSTART_INVALID_ENTRY_NAME");
  }
  return entryName;
}

/**
 * Resolves the default launcher file (`Iniciar superRestaurant.bat`) inside `infra/local/bat`.
 */
export function resolveDefaultLauncherPath(batDir: string): string {
  const safeDir = validateSafePath(batDir, "batDir");
  return validateLauncherPath(joinPlatformPath(safeDir, DEFAULT_LAUNCHER_FILENAME));
}

/**
 * Resolves the current user's Windows `shell:startup` folder from `APPDATA`
 * without requiring administrator privileges or COM/PowerShell calls.
 */
export function resolveDefaultStartupDir(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const appData = env.APPDATA;
  if (typeof appData !== "string" || appData.trim() === "") {
    throw new AutostartError("AUTOSTART_STARTUP_DIR_UNAVAILABLE");
  }
  const safeAppData = validateSafePath(appData, "APPDATA");
  const startupDir = joinPlatformPath(
    safeAppData,
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Startup",
  );
  return validateSafePath(startupDir, "startupDir");
}

/**
 * Builds the contents of the `.bat` launcher placed inside `shell:startup`.
 */
export function buildStartupBatchContent(launcherPath: string): string {
  const safeLauncher = validateLauncherPath(launcherPath);
  return [
    "@echo off",
    "rem superRestaurant autostart launcher",
    "chcp 65001 >nul",
    `call "${safeLauncher}"`,
    "",
  ].join("\r\n");
}

/**
 * Parses the current AC standby timeout (in minutes) from `powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE`.
 * `powercfg /query` reports the setting index in seconds as a 32-bit hex value;
 * `powercfg /change standby-timeout-ac <minutes>` expects whole minutes.
 */
export function parsePowerCfgStandbyAcMinutes(stdout: string): number | null {
  const match = POWERCFG_AC_INDEX_PATTERN.exec(stdout);
  if (match === null || match[1] === undefined) {
    return null;
  }
  const seconds = Number.parseInt(match[1], 16);
  if (!Number.isSafeInteger(seconds) || seconds < 0) {
    return null;
  }
  if (seconds === 0) {
    return 0;
  }
  if (seconds < 60) {
    return 1;
  }
  return Math.round(seconds / 60);
}

function validateStandbyMinutes(minutes: unknown): number {
  if (
    typeof minutes !== "number" ||
    !Number.isInteger(minutes) ||
    minutes < 0 ||
    minutes > MAX_STANDBY_TIMEOUT_MINUTES
  ) {
    throw new AutostartError("AUTOSTART_STATE_CORRUPTED");
  }
  return minutes;
}

function parsePowerState(raw: string): AutostartPowerState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AutostartError("AUTOSTART_STATE_CORRUPTED");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AutostartError("AUTOSTART_STATE_CORRUPTED");
  }
  const record = parsed as Record<string, unknown>;
  if (record.schemaVersion !== 1 || typeof record.updatedAt !== "string") {
    throw new AutostartError("AUTOSTART_STATE_CORRUPTED");
  }
  const previousStandbyTimeoutAcMinutes = validateStandbyMinutes(
    record.previousStandbyTimeoutAcMinutes,
  );
  return {
    schemaVersion: 1,
    previousStandbyTimeoutAcMinutes,
    updatedAt: record.updatedAt,
  };
}

function validatePowercfgCommand(command: string): string {
  if (command === DEFAULT_POWERCFG_COMMAND) {
    return command;
  }
  return validateSafePath(command, "powercfgCommand");
}

async function writeTextAtomically(path: string, content: string): Promise<void> {
  const tempPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(tempPath, "w", 0o600);
    await handle.writeFile(content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tempPath, path);
  } catch (error) {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export const nodeAutostartFileSystem: AutostartFileSystemPort = Object.freeze({
  async exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  },
  async readFile(path: string): Promise<string> {
    return readFile(path, "utf8");
  },
  async writeFile(path: string, content: string): Promise<void> {
    await mkdir(dirname(path), { recursive: true });
    await writeTextAtomically(path, content);
  },
  async mkdir(path: string): Promise<void> {
    await mkdir(path, { recursive: true });
  },
  async remove(path: string): Promise<void> {
    await rm(path, { force: true });
  },
});

export const nodeAutostartCommandRunner: AutostartCommandRunnerPort = Object.freeze({
  run(
    command: string,
    args: readonly string[],
    options: CommandRunOptions = {},
  ): Promise<CommandRunResult> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    return new Promise<CommandRunResult>((resolve, reject) => {
      let settled = false;
      let child: ChildProcess;
      const stdoutChunks: Buffer[] = [];
      const stderrChunks: Buffer[] = [];

      const timer: NodeJS.Timeout = setTimeout(() => {
        child.kill();
        finish(() => reject(new Error(`Command timed out after ${timeoutMs}ms: ${command}`)));
      }, timeoutMs);

      const finish = (settle: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        settle();
      };

      try {
        child = spawn(command, [...args], {
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        finish(() => reject(error instanceof Error ? error : new Error(String(error))));
        return;
      }

      child.stdout?.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
      child.on("error", (error: Error) => {
        finish(() => reject(error));
      });
      child.on("close", (code: number | null) => {
        finish(() =>
          resolve({
            exitCode: code ?? 1,
            stdout: Buffer.concat(stdoutChunks).toString("utf8"),
            stderr: Buffer.concat(stderrChunks).toString("utf8"),
          }),
        );
      });
    });
  },
});

const defaultClock: AutostartClockPort = Object.freeze({
  now: () => new Date(),
});

const defaultStartupDirResolver: StartupDirResolverPort = Object.freeze({
  async resolve(): Promise<string> {
    return resolveDefaultStartupDir();
  },
});

/**
 * Creates a manager for Windows per-user autostart (`shell:startup`) and AC
 * sleep prevention (`powercfg /change standby-timeout-ac 0`) with restoration
 * of the previous timeout on `disable()`. Requires no administrator privileges
 * and creates no system scheduled tasks.
 */
export function createAutostartManager(options: AutostartManagerOptions): AutostartManager {
  const launcherPath = validateLauncherPath(options.launcherPath);
  const stateFilePath = validateSafePath(options.stateFilePath, "stateFilePath");
  const entryName = validateEntryName(options.entryName ?? DEFAULT_STARTUP_ENTRY_NAME);
  const powercfgCommand = validatePowercfgCommand(
    options.powercfgCommand ?? DEFAULT_POWERCFG_COMMAND,
  );
  const fixedStartupDir =
    options.startupDir !== undefined
      ? validateSafePath(options.startupDir, "startupDir")
      : undefined;
  const startupDirResolver = options.startupDirResolver ?? defaultStartupDirResolver;
  const fs = options.fs ?? nodeAutostartFileSystem;
  const commandRunner = options.commandRunner ?? nodeAutostartCommandRunner;
  const clock = options.clock ?? defaultClock;

  async function getStartupDir(): Promise<string> {
    if (fixedStartupDir !== undefined) {
      return fixedStartupDir;
    }
    const resolved = await startupDirResolver.resolve();
    return validateSafePath(resolved, "startupDir");
  }

  async function getShortcutPath(): Promise<string> {
    const dir = await getStartupDir();
    return validateSafePath(joinPlatformPath(dir, entryName), "shortcutPath");
  }

  async function queryCurrentStandbyAcMinutes(): Promise<number> {
    let result: CommandRunResult;
    try {
      result = await commandRunner.run(powercfgCommand, [
        "/query",
        "SCHEME_CURRENT",
        "SUB_SLEEP",
        "STANDBYIDLE",
      ]);
    } catch {
      throw new AutostartError("AUTOSTART_POWERCFG_QUERY_FAILED");
    }
    if (result.exitCode !== 0) {
      throw new AutostartError("AUTOSTART_POWERCFG_QUERY_FAILED");
    }
    const parsed = parsePowerCfgStandbyAcMinutes(result.stdout);
    if (parsed === null) {
      throw new AutostartError("AUTOSTART_POWERCFG_PARSE_FAILED");
    }
    return parsed;
  }

  async function setStandbyAcMinutes(minutes: number): Promise<void> {
    const safeMinutes = validateStandbyMinutes(minutes);
    let result: CommandRunResult;
    try {
      result = await commandRunner.run(powercfgCommand, [
        "/change",
        "standby-timeout-ac",
        String(safeMinutes),
      ]);
    } catch {
      throw new AutostartError("AUTOSTART_POWERCFG_CHANGE_FAILED");
    }
    if (result.exitCode !== 0) {
      throw new AutostartError("AUTOSTART_POWERCFG_CHANGE_FAILED");
    }
  }

  async function readSavedPowerState(): Promise<AutostartPowerState | null> {
    if (!(await fs.exists(stateFilePath))) {
      return null;
    }
    const raw = await fs.readFile(stateFilePath);
    return parsePowerState(raw);
  }

  async function readSavedPowerStateSafe(): Promise<AutostartPowerState | null> {
    try {
      return await readSavedPowerState();
    } catch {
      return null;
    }
  }

  async function installShortcut(): Promise<string> {
    if (!(await fs.exists(launcherPath))) {
      throw new AutostartError("AUTOSTART_LAUNCHER_NOT_FOUND");
    }
    const startupDir = await getStartupDir();
    const shortcutPath = validateSafePath(joinPlatformPath(startupDir, entryName), "shortcutPath");
    const content = buildStartupBatchContent(launcherPath);
    try {
      await fs.mkdir(startupDir);
      await fs.writeFile(shortcutPath, content);
    } catch (error) {
      if (error instanceof AutostartError) {
        throw error;
      }
      throw new AutostartError("AUTOSTART_SHORTCUT_WRITE_FAILED");
    }
    return shortcutPath;
  }

  async function removeShortcut(): Promise<boolean> {
    const shortcutPath = await getShortcutPath();
    const existed = await fs.exists(shortcutPath);
    if (!existed) {
      return false;
    }
    try {
      await fs.remove(shortcutPath);
    } catch {
      throw new AutostartError("AUTOSTART_SHORTCUT_REMOVE_FAILED");
    }
    return true;
  }

  async function applyPowerPolicy(): Promise<ApplyPowerPolicyResult> {
    const existingState = await readSavedPowerState();
    let previousMinutes: number;
    let savedNewState = false;

    if (existingState !== null) {
      previousMinutes = existingState.previousStandbyTimeoutAcMinutes;
    } else {
      previousMinutes = await queryCurrentStandbyAcMinutes();
      const state: AutostartPowerState = {
        schemaVersion: 1,
        previousStandbyTimeoutAcMinutes: previousMinutes,
        updatedAt: clock.now().toISOString(),
      };
      await fs.mkdir(dirnamePlatformPath(stateFilePath));
      await fs.writeFile(stateFilePath, `${JSON.stringify(state, null, 2)}\n`);
      savedNewState = true;
    }

    try {
      await setStandbyAcMinutes(0);
    } catch (error) {
      if (savedNewState) {
        await fs.remove(stateFilePath).catch(() => undefined);
      }
      throw error;
    }

    return {
      previousStandbyTimeoutAcMinutes: previousMinutes,
      currentStandbyTimeoutAcMinutes: 0,
    };
  }

  async function restorePowerPolicy(): Promise<RestorePowerPolicyResult> {
    const savedState = await readSavedPowerState();
    if (savedState === null) {
      return { restoredStandbyTimeoutAcMinutes: null };
    }
    await setStandbyAcMinutes(savedState.previousStandbyTimeoutAcMinutes);
    await fs.remove(stateFilePath);
    return {
      restoredStandbyTimeoutAcMinutes: savedState.previousStandbyTimeoutAcMinutes,
    };
  }

  async function status(): Promise<AutostartStatus> {
    const shortcutPath = await getShortcutPath();
    const shortcutInstalled = await fs.exists(shortcutPath);
    const savedState = await readSavedPowerStateSafe();
    let currentStandbyTimeoutAcMinutes: number | null = null;
    try {
      currentStandbyTimeoutAcMinutes = await queryCurrentStandbyAcMinutes();
    } catch {
      currentStandbyTimeoutAcMinutes = null;
    }

    return {
      enabled: shortcutInstalled,
      shortcutInstalled,
      shortcutPath,
      launcherPath,
      power: {
        currentStandbyTimeoutAcMinutes,
        sleepPrevented: currentStandbyTimeoutAcMinutes === 0,
        previousStandbyTimeoutAcMinutes: savedState?.previousStandbyTimeoutAcMinutes ?? null,
      },
    };
  }

  async function enable(): Promise<AutostartStatus> {
    if (!(await fs.exists(launcherPath))) {
      throw new AutostartError("AUTOSTART_LAUNCHER_NOT_FOUND");
    }
    const hadPreviousState = (await readSavedPowerStateSafe()) !== null;
    await applyPowerPolicy();
    try {
      await installShortcut();
    } catch (error) {
      if (!hadPreviousState) {
        await restorePowerPolicy().catch(() => undefined);
      }
      throw error;
    }
    return status();
  }

  async function disable(): Promise<AutostartStatus> {
    await removeShortcut();
    await restorePowerPolicy();
    return status();
  }

  return {
    enable,
    disable,
    status,
    installShortcut,
    removeShortcut,
    applyPowerPolicy,
    restorePowerPolicy,
  };
}
