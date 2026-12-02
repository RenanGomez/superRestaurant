import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { appendFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { delay, waitForHealth, type HealthProbe, type Sleep } from "./health.js";

const REDACTED = "[REDACTED]";
const BEARER_PATTERN = /\bBearer\s+[^\s,;"']+/giu;
const SECRET_KEY_PATTERN =
  /((?:["']?)[\w.-]*(?:password|passwd|secret|token|apikey|api[_-]?key|authorization|bearer)[\w.-]*(?:["']?)\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|Bearer\s+[^\s,;]+|[^\s,;]+)/giu;

/** Masks secret-looking values in a single log line, keeping the key visible. */
export function redactSecrets(line: string): string {
  return line
    .replace(SECRET_KEY_PATTERN, (_match, prefix: string) => `${prefix}${REDACTED}`)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`);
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
        const exit = await record.exit;
        if (this.stopping) return;
        this.emit({
          type: "service-exited",
          name: record.spec.name,
          code: exit.code,
          signal: exit.signal,
        });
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
