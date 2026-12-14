import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { delay, waitForHealth, type HealthProbe, type Sleep } from "./health.js";

const REDACTED = "[REDACTED]";
const BEARER_PATTERN = /\bBearer\s+[^\s,;"']+/giu;
const VALID_KEY_NAME_PATTERN = /^[\w.-]+$/u;
const SENSITIVE_KEY_SUBSTRING_PATTERN =
  /(?:password|passwd|secret|token|apikey|api[_-]?key|authorization|bearer)/iu;

function isWhitespace(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    code === 0x0c ||
    code === 0x0b
  );
}

function isKeyChar(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x5f ||
    code === 0x2e ||
    code === 0x2d
  );
}

function isHexDigit(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}

function isUnicodeEscapeAt(text: string, index: number): boolean {
  return (
    index + 5 < text.length &&
    text.charCodeAt(index) === 0x5c &&
    text.charCodeAt(index + 1) === 0x75 &&
    isHexDigit(text.charCodeAt(index + 2)) &&
    isHexDigit(text.charCodeAt(index + 3)) &&
    isHexDigit(text.charCodeAt(index + 4)) &&
    isHexDigit(text.charCodeAt(index + 5))
  );
}

function decodeKeyName(raw: string): string {
  if (!raw.includes("\\")) return raw;
  let decoded = "";
  for (let index = 0; index < raw.length; index += 1) {
    if (raw.charCodeAt(index) !== 0x5c || index + 1 >= raw.length) {
      decoded += raw.charAt(index);
      continue;
    }
    if (isUnicodeEscapeAt(raw, index)) {
      decoded += String.fromCharCode(Number.parseInt(raw.slice(index + 2, index + 6), 16));
      index += 5;
      continue;
    }
    const next = raw.charAt(index + 1);
    switch (next) {
      case '"':
      case "'":
      case "\\":
      case "/":
        decoded += next;
        break;
      case "b":
        decoded += "\b";
        break;
      case "f":
        decoded += "\f";
        break;
      case "n":
        decoded += "\n";
        break;
      case "r":
        decoded += "\r";
        break;
      case "t":
        decoded += "\t";
        break;
      default:
        decoded += next;
        break;
    }
    index += 1;
  }
  return decoded;
}

function isSensitiveKey(rawKey: string): boolean {
  const decoded = decodeKeyName(rawKey);
  return VALID_KEY_NAME_PATTERN.test(decoded) && SENSITIVE_KEY_SUBSTRING_PATTERN.test(decoded);
}

function findClosingQuote(line: string, openIndex: number): number {
  const quote = line.charCodeAt(openIndex);
  for (let index = openIndex + 1; index < line.length; index += 1) {
    const code = line.charCodeAt(index);
    if (code === 0x5c) {
      index += 1;
      continue;
    }
    if (code === quote) return index;
  }
  return -1;
}

function skipWhitespace(line: string, start: number): number {
  let index = start;
  while (index < line.length && isWhitespace(line.charCodeAt(index))) index += 1;
  return index;
}

function scanUnquotedValueEnd(line: string, start: number): number {
  let index = start;
  while (index < line.length) {
    const code = line.charCodeAt(index);
    if (isWhitespace(code) || code === 0x2c || code === 0x3b) break;
    index += 1;
  }
  return index;
}

function scanSecretValueEnd(line: string, start: number): number {
  if (start >= line.length) return start;
  const first = line.charCodeAt(start);
  if (first === 0x22 || first === 0x27) {
    const closeIndex = findClosingQuote(line, start);
    if (closeIndex !== -1) return closeIndex + 1;
  }
  if (
    start + 6 < line.length &&
    line.slice(start, start + 6).toLowerCase() === "bearer" &&
    isWhitespace(line.charCodeAt(start + 6))
  ) {
    const tokenStart = skipWhitespace(line, start + 6);
    const tokenEnd = scanUnquotedValueEnd(line, tokenStart);
    if (tokenEnd > tokenStart) return tokenEnd;
  }
  return scanUnquotedValueEnd(line, start);
}

function redactKeyValues(line: string): string {
  const parts: string[] = [];
  let lastCopied = 0;
  let index = 0;

  while (index < line.length) {
    const code = line.charCodeAt(index);

    if ((code === 0x22 || code === 0x27) && (index === 0 || line.charCodeAt(index - 1) !== 0x5c)) {
      const closeIndex = findClosingQuote(line, index);
      if (closeIndex !== -1) {
        const separatorIndex = skipWhitespace(line, closeIndex + 1);
        const separator = separatorIndex < line.length ? line.charCodeAt(separatorIndex) : -1;
        if (separator === 0x3a || separator === 0x3d) {
          const rawKey = line.slice(index + 1, closeIndex);
          if (isSensitiveKey(rawKey)) {
            const valueStart = skipWhitespace(line, separatorIndex + 1);
            const valueEnd = scanSecretValueEnd(line, valueStart);
            if (valueEnd > valueStart) {
              parts.push(line.slice(lastCopied, valueStart), REDACTED);
              lastCopied = valueEnd;
              index = valueEnd;
              continue;
            }
          }
          index = separatorIndex + 1;
          continue;
        }
      }
      index += 1;
      continue;
    }

    if (isKeyChar(code) || isUnicodeEscapeAt(line, index)) {
      let keyEnd = index;
      while (keyEnd < line.length) {
        if (isKeyChar(line.charCodeAt(keyEnd))) {
          keyEnd += 1;
        } else if (isUnicodeEscapeAt(line, keyEnd)) {
          keyEnd += 6;
        } else {
          break;
        }
      }
      const separatorIndex = skipWhitespace(line, keyEnd);
      const separator = separatorIndex < line.length ? line.charCodeAt(separatorIndex) : -1;
      if (separator === 0x3a || separator === 0x3d) {
        const rawKey = line.slice(index, keyEnd);
        if (isSensitiveKey(rawKey)) {
          const valueStart = skipWhitespace(line, separatorIndex + 1);
          const valueEnd = scanSecretValueEnd(line, valueStart);
          if (valueEnd > valueStart) {
            parts.push(line.slice(lastCopied, valueStart), REDACTED);
            lastCopied = valueEnd;
            index = valueEnd;
            continue;
          }
        }
        index = separatorIndex + 1;
        continue;
      }
      index = separatorIndex;
      continue;
    }

    index += 1;
  }

  if (parts.length === 0) return line;
  parts.push(line.slice(lastCopied));
  return parts.join("");
}

/** Masks secret-looking values in a single log line, keeping the key visible. */
export function redactSecrets(line: string): string {
  return redactKeyValues(line).replace(BEARER_PATTERN, `Bearer ${REDACTED}`);
}

/**
 * Buffers a service stream per line so a secret split across chunks is still
 * redacted as a whole before it reaches disk. `flush` emits any trailing text.
 */
class RedactingLineBuffer {
  private readonly decoder = new StringDecoder("utf8");
  private buffer = "";

  public push(chunk: Buffer): string | undefined {
    this.buffer += this.decoder.write(chunk);
    return this.drain(false);
  }

  public flush(): string | undefined {
    this.buffer += this.decoder.end();
    return this.drain(true);
  }

  private drain(final: boolean): string | undefined {
    const lastNewline = this.buffer.lastIndexOf("\n");
    if (lastNewline === -1) {
      if (!final) return undefined;
      const remainder = this.buffer;
      this.buffer = "";
      return remainder.length === 0 ? undefined : redactSecrets(remainder);
    }
    let output = redactSecrets(this.buffer.slice(0, lastNewline + 1));
    this.buffer = this.buffer.slice(lastNewline + 1);
    if (final && this.buffer.length > 0) {
      output += redactSecrets(this.buffer);
      this.buffer = "";
    }
    return output.length === 0 ? undefined : output;
  }
}

/**
 * Canonical startup order. The caller builds a `ServiceSpec` per installed
 * piece and lets `sortServiceSpecs` (or this order) decide what starts first;
 * shutdown always walks the reverse of the order actually started.
 */
export type ServiceName = "postgres" | "gotrue" | "api" | "web" | "kds" | "caddy" | "cloudflared";

export const SERVICE_ORDER = [
  "postgres",
  "gotrue",
  "api",
  "web",
  "kds",
  "caddy",
  "cloudflared",
] as const satisfies readonly ServiceName[];

export interface ServiceSpec {
  readonly name: string;
  readonly command: string;
  readonly args?: readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly health: HealthProbe;
  readonly healthTimeoutMs?: number;
  readonly stopSignal?: NodeJS.Signals;
  readonly stopTimeoutMs?: number;
  /** Upper bound for the graceful `stop` hook; on expiry the process is killed. */
  readonly stopHookTimeoutMs?: number;
  /** Optional graceful shutdown (e.g. `pg_ctl stop -m fast`) run before killing. */
  readonly stop?: () => Promise<void>;
  /**
   * The command starts the service in the background and exits (`pg_ctl start`).
   * The process lifecycle is then driven by the health probe instead of by the
   * controller's exit: PostgreSQL refuses to run as an administrator, and only
   * `pg_ctl` launches the server with a restricted token on Windows.
   */
  readonly daemon?: boolean;
}

/** Sorts known services into `SERVICE_ORDER`; unknown names keep their relative order at the end. */
export function sortServiceSpecs(specs: readonly ServiceSpec[]): ServiceSpec[] {
  const rank = new Map<string, number>(SERVICE_ORDER.map((name, index) => [name, index]));
  return specs
    .map((spec, index) => ({ spec, index }))
    .sort((left, right) => {
      const leftRank = rank.get(left.spec.name) ?? SERVICE_ORDER.length;
      const rightRank = rank.get(right.spec.name) ?? SERVICE_ORDER.length;
      return leftRank === rightRank ? left.index - right.index : leftRank - rightRank;
    })
    .map((entry) => entry.spec);
}

export interface ProcessHandle {
  readonly pid: number | undefined;
  onStdout(listener: (chunk: Buffer) => void): void;
  onStderr(listener: (chunk: Buffer) => void): void;
  onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void): void;
  kill(signal?: NodeJS.Signals): void;
}

export interface ProcessLauncher {
  launch(spec: ServiceSpec): ProcessHandle;
}

export const nodeProcessLauncher: ProcessLauncher = {
  launch(spec: ServiceSpec): ProcessHandle {
    const child = spawn(spec.command, [...(spec.args ?? [])], {
      ...(spec.cwd === undefined ? {} : { cwd: spec.cwd }),
      env: { ...process.env, ...spec.env },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return adaptChildProcess(child);
  },
};

function adaptChildProcess(child: ChildProcess): ProcessHandle {
  const stdoutListeners: Array<(chunk: Buffer) => void> = [];
  const stderrListeners: Array<(chunk: Buffer) => void> = [];
  const exitListeners: Array<(code: number | null, signal: NodeJS.Signals | null) => void> = [];

  child.stdout?.on("data", (chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    for (const listener of stdoutListeners) listener(buffer);
  });
  child.stderr?.on("data", (chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    for (const listener of stderrListeners) listener(buffer);
  });
  let exited = false;
  const notifyExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    if (exited) return;
    exited = true;
    for (const listener of exitListeners) listener(code, signal);
  };
  child.on("exit", notifyExit);
  child.on("error", () => {
    if (child.pid === undefined) notifyExit(null, null);
  });

  return {
    pid: child.pid,
    onStdout(listener: (chunk: Buffer) => void): void {
      stdoutListeners.push(listener);
    },
    onStderr(listener: (chunk: Buffer) => void): void {
      stderrListeners.push(listener);
    },
    onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void): void {
      exitListeners.push(listener);
    },
    kill(signal?: NodeJS.Signals): void {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    },
  };
}

export interface RotatingLogOptions {
  readonly directory: string;
  readonly name: string;
  readonly maxBytes?: number;
  readonly maxFiles?: number;
  readonly onError?: (error: unknown) => void;
}

const DEFAULT_LOG_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_LOG_MAX_FILES = 5;

/**
 * Append-only service log that rolls over at `maxBytes`, keeping `maxFiles`
 * files: `name.log`, `name.1.log` … `name.<maxFiles-1>.log` inside
 * `<dataDir>\logs`. Writes are serialized so rotations never lose a chunk.
 */
export class RotatingLog {
  private readonly directory: string;
  private readonly name: string;
  private readonly path: string;
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly onError: ((error: unknown) => void) | undefined;
  private readonly initialized: Promise<void>;
  private chain: Promise<void> = Promise.resolve();
  private size = 0;

  public constructor(options: RotatingLogOptions) {
    if (options.maxBytes !== undefined && (!Number.isInteger(options.maxBytes) || options.maxBytes < 1)) {
      throw new SupervisorError("LOG_CONFIG_INVALID");
    }
    if (options.maxFiles !== undefined && (!Number.isInteger(options.maxFiles) || options.maxFiles < 1)) {
      throw new SupervisorError("LOG_CONFIG_INVALID");
    }
    this.directory = options.directory;
    this.name = options.name;
    this.path = join(this.directory, `${this.name}.log`);
    this.maxBytes = options.maxBytes ?? DEFAULT_LOG_MAX_BYTES;
    this.maxFiles = options.maxFiles ?? DEFAULT_LOG_MAX_FILES;
    this.onError = options.onError;
    this.initialized = this.initialize();
    void this.initialized.catch((error: unknown) => this.reportError(error));
  }

  public write(chunk: string | Uint8Array): void {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : Buffer.from(chunk);
    this.chain = this.chain
      .then(() => this.append(buffer))
      .catch((error: unknown) => this.reportError(error));
  }

  public async flush(): Promise<void> {
    await this.initialized;
    await this.chain;
  }

  private reportError(error: unknown): void {
    this.onError?.(error);
  }

  private async initialize(): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    try {
      this.size = (await stat(this.path)).size;
    } catch {
      this.size = 0;
    }
    if (this.size >= this.maxBytes) await this.rotate();
  }

  private async append(buffer: Buffer): Promise<void> {
    await this.initialized;
    if (this.size > 0 && this.size + buffer.length > this.maxBytes) await this.rotate();
    await appendFile(this.path, buffer);
    this.size += buffer.length;
  }

  private async rotate(): Promise<void> {
    if (this.maxFiles <= 1) {
      await rm(this.path, { force: true });
      this.size = 0;
      return;
    }
    for (let index = this.maxFiles - 1; index >= 1; index -= 1) {
      const target = this.numberedPath(index);
      await rm(target, { force: true });
      const source = index === 1 ? this.path : this.numberedPath(index - 1);
      try {
        await rename(source, target);
      } catch (error) {
        if (!isMissingFile(error)) throw error;
      }
    }
    this.size = 0;
  }

  private numberedPath(index: number): string {
    return join(this.directory, `${this.name}.${index}.log`);
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "ENOENT"
  );
}

export type ServiceState = "pending" | "starting" | "healthy" | "restarting" | "stopped" | "failed";

export interface ServiceStatus {
  readonly name: string;
  readonly state: ServiceState;
  readonly pid: number | undefined;
  readonly restarts: number;
}

export type SupervisorEvent =
  | { readonly type: "service-starting"; readonly name: string }
  | { readonly type: "service-healthy"; readonly name: string; readonly pid: number | undefined }
  | {
      readonly type: "service-exited";
      readonly name: string;
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
    }
  | {
      readonly type: "service-restarting";
      readonly name: string;
      readonly delayMs: number;
      readonly restarts: number;
    }
  | {
      readonly type: "service-stop-timeout";
      readonly name: string;
      readonly timeoutMs: number;
    }
  | { readonly type: "service-stop-hook-failed"; readonly name: string }
  | { readonly type: "log-error"; readonly name: string }
  | { readonly type: "service-failed"; readonly name: string; readonly error: SupervisorError };

export class SupervisorError extends Error {
  public readonly code: string;

  public constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "SupervisorError";
    this.code = code;
  }
}

export interface SupervisorOptions {
  readonly services: readonly ServiceSpec[];
  readonly dataDir: string;
  readonly launcher?: ProcessLauncher;
  readonly onEvent?: (event: SupervisorEvent) => void;
  readonly sleep?: Sleep;
  readonly now?: () => number;
  readonly healthTimeoutMs?: number;
  readonly healthIntervalMs?: number;
  readonly stopTimeoutMs?: number;
  readonly stopHookTimeoutMs?: number;
  readonly restartBackoffMs?: readonly number[];
  readonly maxRestarts?: number;
  readonly restartWindowMs?: number;
  readonly logMaxBytes?: number;
  readonly logMaxFiles?: number;
}

const DEFAULT_HEALTH_TIMEOUT_MS = 60_000;
const DEFAULT_HEALTH_INTERVAL_MS = 500;
const DEFAULT_STOP_TIMEOUT_MS = 10_000;
const DEFAULT_STOP_HOOK_TIMEOUT_MS = 10_000;
const DEFAULT_RESTART_BACKOFF_MS = [1_000, 5_000, 30_000] as const;
const DEFAULT_MAX_RESTARTS = 5;
const DEFAULT_RESTART_WINDOW_MS = 10 * 60_000;

interface ExitInfo {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

interface ServiceRecord {
  readonly spec: ServiceSpec;
  readonly log: RotatingLog;
  readonly ready: Deferred<void>;
  state: ServiceState;
  pid: number | undefined;
  handle: ProcessHandle | undefined;
  exit: Promise<ExitInfo> | undefined;
  alive: boolean;
  healthy: boolean;
  restarts: number[];
  loop: Promise<void>;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/**
 * Starts services one at a time, waits for each to report healthy, restarts a
 * failed service with exponential backoff (1 s, 5 s, 30 s) up to five times in
 * a ten-minute window, and stops everything in reverse order.
 */
export class ServiceSupervisor {
  private readonly records = new Map<string, ServiceRecord>();
  private readonly order: string[] = [];
  private readonly launcher: ProcessLauncher;
  private readonly onEvent: ((event: SupervisorEvent) => void) | undefined;
  private readonly sleep: Sleep;
  private readonly now: () => number;
  private readonly healthTimeoutMs: number;
  private readonly healthIntervalMs: number;
  private readonly stopTimeoutMs: number;
  private readonly stopHookTimeoutMs: number;
  private readonly backoffMs: readonly number[];
  private readonly maxRestarts: number;
  private readonly restartWindowMs: number;
  private readonly stopController = new AbortController();
  private started = false;
  private stopping = false;
  private stopPromise: Promise<void> | undefined;

  public constructor(options: SupervisorOptions) {
    const backoff = options.restartBackoffMs ?? DEFAULT_RESTART_BACKOFF_MS;
    if (backoff.length === 0 || backoff.some((value) => !Number.isFinite(value) || value < 0)) {
      throw new SupervisorError("SUPERVISOR_BACKOFF_INVALID");
    }
    const maxRestarts = options.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    if (!Number.isInteger(maxRestarts) || maxRestarts < 0) {
      throw new SupervisorError("SUPERVISOR_RESTART_LIMIT_INVALID");
    }
    const stopHookTimeoutMs = options.stopHookTimeoutMs ?? DEFAULT_STOP_HOOK_TIMEOUT_MS;
    if (!Number.isFinite(stopHookTimeoutMs) || stopHookTimeoutMs < 0) {
      throw new SupervisorError("SUPERVISOR_STOP_TIMEOUT_INVALID");
    }

    this.launcher = options.launcher ?? nodeProcessLauncher;
    this.onEvent = options.onEvent;
    this.sleep = options.sleep ?? delay;
    this.now = options.now ?? Date.now;
    this.healthTimeoutMs = options.healthTimeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS;
    this.healthIntervalMs = options.healthIntervalMs ?? DEFAULT_HEALTH_INTERVAL_MS;
    this.stopTimeoutMs = options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS;
    this.stopHookTimeoutMs = stopHookTimeoutMs;
    this.backoffMs = backoff;
    this.maxRestarts = maxRestarts;
    this.restartWindowMs = options.restartWindowMs ?? DEFAULT_RESTART_WINDOW_MS;

    const logsDirectory = join(options.dataDir, "logs");
    for (const spec of sortServiceSpecs(options.services)) {
      if (!/^[a-z0-9][a-z0-9-]*$/u.test(spec.name)) throw new SupervisorError("SERVICE_NAME_INVALID");
      if (this.records.has(spec.name)) throw new SupervisorError("SERVICE_DUPLICATED", spec.name);
      const record: ServiceRecord = {
        spec,
        log: new RotatingLog({
          directory: logsDirectory,
          name: spec.name,
          ...(options.logMaxBytes === undefined ? {} : { maxBytes: options.logMaxBytes }),
          ...(options.logMaxFiles === undefined ? {} : { maxFiles: options.logMaxFiles }),
          onError: () => this.emit({ type: "log-error", name: spec.name }),
        }),
        ready: createDeferred<void>(),
        state: "pending",
        pid: undefined,
        handle: undefined,
        exit: undefined,
        alive: false,
        healthy: false,
        restarts: [],
        loop: Promise.resolve(),
      };
      this.records.set(spec.name, record);
      this.order.push(spec.name);
    }
  }

  public async start(): Promise<void> {
    if (this.started) throw new SupervisorError("SUPERVISOR_ALREADY_STARTED");
    if (this.stopping) throw new SupervisorError("SUPERVISOR_STOPPED");
    this.started = true;
    try {
      for (const name of this.order) {
        const record = this.getRecord(name);
        record.loop = this.runService(record).catch((error: unknown) => {
          const failure = error instanceof SupervisorError ? error : new SupervisorError("SERVICE_FAILED");
          record.state = "failed";
          record.healthy = false;
          record.ready.reject(failure);
          this.emit({ type: "service-failed", name: record.spec.name, error: failure });
        });
        await record.ready.promise;
      }
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  public async stop(): Promise<void> {
    if (this.stopPromise !== undefined) {
      await this.stopPromise;
      return;
    }
    this.stopPromise = this.stopServices();
    await this.stopPromise;
  }

  public getStatus(): readonly ServiceStatus[] {
    return this.order.map((name) => {
      const record = this.getRecord(name);
      return {
        name,
        state: record.state,
        pid: record.pid,
        restarts: record.restarts.length,
      };
    });
  }

  private async stopServices(): Promise<void> {
    this.stopping = true;
    this.stopController.abort();

    for (const name of [...this.order].reverse()) {
      const record = this.getRecord(name);
      if (record.state === "starting" || record.state === "restarting") {
        record.ready.reject(new SupervisorError("SUPERVISOR_STOPPED"));
      }
      await this.terminate(record);
      if (record.state !== "failed") record.state = "stopped";
      record.healthy = false;
    }

    await Promise.allSettled([...this.records.values()].map((record) => record.loop));
    await Promise.allSettled([...this.records.values()].map((record) => record.log.flush()));
  }

  private async runService(record: ServiceRecord): Promise<void> {
    while (!this.stopping) {
      record.state = "starting";
      record.healthy = false;
      this.emit({ type: "service-starting", name: record.spec.name });

      const handle = this.launcher.launch(record.spec);
      record.handle = handle;
      record.pid = handle.pid;
      record.alive = true;
      record.exit = this.trackExit(record, handle);
      const stdout = new RedactingLineBuffer();
      const stderr = new RedactingLineBuffer();
      handle.onStdout((chunk) => this.writeLog(record, stdout.push(chunk)));
      handle.onStderr((chunk) => this.writeLog(record, stderr.push(chunk)));
      handle.onExit(() => {
        this.writeLog(record, stdout.flush());
        this.writeLog(record, stderr.flush());
      });

      const attempt = new AbortController();
      const abortAttempt = (): void => attempt.abort();
      void record.exit.then(abortAttempt, abortAttempt);
      const healthSignal = AbortSignal.any([this.stopController.signal, attempt.signal]);

      const healthy = await Promise.race([
        this.waitHealthy(record, healthSignal).then(
          () => true,
          () => false,
        ),
        record.exit.then(() => false),
      ]);
      abortAttempt();

      if (this.stopping) return;

      if (healthy) {
        record.state = "healthy";
        record.healthy = true;
        record.ready.resolve();
        this.emit({ type: "service-healthy", name: record.spec.name, pid: record.pid });
        if (record.spec.daemon === true) {
          await this.waitWhileHealthy(record);
          if (this.stopping) return;
          record.healthy = false;
          await this.terminate(record);
          if (this.stopping) return;
        } else {
          const exit = await record.exit;
          if (this.stopping) return;
          this.emit({
            type: "service-exited",
            name: record.spec.name,
            code: exit.code,
            signal: exit.signal,
          });
        }
      } else if (record.alive) {
        await this.terminate(record);
      }

      if (this.stopping) return;

      const delayMs = this.nextRestartDelay(record);
      if (delayMs === undefined) {
        const error = new SupervisorError(
          "SERVICE_RESTART_LIMIT",
          `${record.spec.name} exceeded ${this.maxRestarts} restarts in ${this.restartWindowMs} ms`,
        );
        record.state = "failed";
        record.healthy = false;
        record.ready.reject(error);
        this.emit({ type: "service-failed", name: record.spec.name, error });
        return;
      }

      record.state = "restarting";
      this.emit({
        type: "service-restarting",
        name: record.spec.name,
        delayMs,
        restarts: record.restarts.length,
      });
      await this.sleep(delayMs, this.stopController.signal);
    }
  }

  private async waitHealthy(record: ServiceRecord, signal: AbortSignal): Promise<void> {
    await waitForHealth({
      probe: record.spec.health,
      timeoutMs: record.spec.healthTimeoutMs ?? this.healthTimeoutMs,
      intervalMs: this.healthIntervalMs,
      signal,
      sleep: this.sleep,
    });
  }

  /**
   * Keeps watching a daemon service (for example PostgreSQL started by
   * `pg_ctl`) after its controller exited: resolves when the probe stops
   * reporting healthy or the supervisor stops.
   */
  private async waitWhileHealthy(record: ServiceRecord): Promise<void> {
    const intervalMs = Math.max(this.healthIntervalMs, 1_000);
    while (!this.stopping) {
      await this.sleep(intervalMs, this.stopController.signal);
      if (this.stopping) return;
      let healthy = false;
      try {
        healthy = await record.spec.health({ signal: this.stopController.signal });
      } catch {
        healthy = false;
      }
      if (!healthy) return;
    }
  }

  private writeLog(record: ServiceRecord, text: string | undefined): void {
    if (text === undefined || text.length === 0) return;
    record.log.write(text);
  }

  private trackExit(record: ServiceRecord, handle: ProcessHandle): Promise<ExitInfo> {
    return new Promise<ExitInfo>((resolve) => {
      handle.onExit((code, signal) => {
        record.alive = false;
        resolve({ code, signal });
      });
    });
  }

  private async terminate(record: ServiceRecord): Promise<void> {
    const handle = record.handle;
    if (record.spec.daemon === true) {
      if (record.spec.stop !== undefined) {
        const timeoutMs = record.spec.stopHookTimeoutMs ?? this.stopHookTimeoutMs;
        const outcome = await this.runStopHook(record.spec.stop, timeoutMs);
        if (outcome === "timeout") {
          this.emit({ type: "service-stop-timeout", name: record.spec.name, timeoutMs });
        } else if (outcome === "failed") {
          this.emit({ type: "service-stop-hook-failed", name: record.spec.name });
        }
      }
      if (handle !== undefined && record.alive) handle.kill(record.spec.stopSignal ?? "SIGTERM");
      return;
    }
    if (handle === undefined || !record.alive) return;

    if (record.spec.stop !== undefined) {
      const timeoutMs = record.spec.stopHookTimeoutMs ?? this.stopHookTimeoutMs;
      const outcome = await this.runStopHook(record.spec.stop, timeoutMs);
      if (outcome === "timeout") {
        this.emit({ type: "service-stop-timeout", name: record.spec.name, timeoutMs });
      } else if (outcome === "failed") {
        this.emit({ type: "service-stop-hook-failed", name: record.spec.name });
      }
      if (outcome !== "done") handle.kill(record.spec.stopSignal ?? "SIGTERM");
    } else {
      handle.kill(record.spec.stopSignal ?? "SIGTERM");
    }

    if (await this.waitForExit(record)) return;
    if (record.alive) handle.kill("SIGKILL");
    await this.waitForExit(record);
  }

  private async runStopHook(hook: () => Promise<void>, timeoutMs: number): Promise<"done" | "failed" | "timeout"> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    try {
      const hookResult = Promise.resolve().then(() => hook());
      return await Promise.race([hookResult.then(() => "done" as const, () => "failed" as const), timeout]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async waitForExit(record: ServiceRecord): Promise<boolean> {
    if (!record.alive || record.exit === undefined) return true;
    const exit = record.exit;
    const timeoutMs = record.spec.stopTimeoutMs ?? this.stopTimeoutMs;
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (exited: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(exited);
      };
      const timer: NodeJS.Timeout = setTimeout(() => finish(false), timeoutMs);
      void exit.then(() => finish(true));
    });
  }

  private nextRestartDelay(record: ServiceRecord): number | undefined {
    const now = this.now();
    record.restarts = record.restarts.filter((timestamp) => now - timestamp < this.restartWindowMs);
    if (record.restarts.length >= this.maxRestarts) return undefined;
    record.restarts.push(now);
    const index = Math.min(record.restarts.length - 1, this.backoffMs.length - 1);
    return this.backoffMs[index];
  }

  private emit(event: SupervisorEvent): void {
    try {
      this.onEvent?.(event);
    } catch {
      // Observers must never break supervision.
    }
  }

  private getRecord(name: string): ServiceRecord {
    const record = this.records.get(name);
    if (record === undefined) throw new SupervisorError("SERVICE_UNKNOWN", name);
    return record;
  }
}
