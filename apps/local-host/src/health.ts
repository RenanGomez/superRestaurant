import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createConnection } from "node:net";

/**
 * A probe returns true only when the service is ready to receive traffic.
 * Implementations must honour `signal` so a supervisor can abort promptly
 * during shutdown; they must not throw for an unhealthy service.
 */
export type HealthProbe = (context: HealthProbeContext) => Promise<boolean>;

export interface HealthProbeContext {
  readonly signal?: AbortSignal;
}

export type Sleep = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

export type HealthCheckErrorCode = "HEALTH_TIMEOUT" | "HEALTH_ABORTED";

export class HealthCheckError extends Error {
  public readonly code: HealthCheckErrorCode;

  public constructor(code: HealthCheckErrorCode, message?: string) {
    super(message ?? code);
    this.name = "HealthCheckError";
    this.code = code;
  }
}

export interface WaitForHealthOptions {
  readonly probe: HealthProbe;
  readonly timeoutMs?: number;
  readonly intervalMs?: number;
  readonly signal?: AbortSignal;
  readonly sleep?: Sleep;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_INTERVAL_MS = 500;

/**
 * Polls `probe` until it reports healthy, the timeout elapses or `signal`
 * aborts. Probe failures and rejected promises count as "not ready yet" and
 * are retried until the deadline.
 */
export async function waitForHealth(options: WaitForHealthOptions): Promise<void> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const sleep = options.sleep ?? delay;
  const deadline = Date.now() + timeoutMs;
  const timeoutController = new AbortController();

  const timer = setTimeout(() => {
    timeoutController.abort();
  }, timeoutMs);
  const abortFromCaller = (): void => {
    timeoutController.abort();
  };
  options.signal?.addEventListener("abort", abortFromCaller, { once: true });

  const probeSignal =
    options.signal === undefined
      ? timeoutController.signal
      : AbortSignal.any([timeoutController.signal, options.signal]);

  try {
    while (true) {
      if (isAborted(options.signal)) throw new HealthCheckError("HEALTH_ABORTED");
      if (timeoutController.signal.aborted) {
        throw new HealthCheckError("HEALTH_TIMEOUT", `service was not healthy within ${timeoutMs} ms`);
      }

      let healthy = false;
      try {
        healthy = await options.probe({ signal: probeSignal });
      } catch {
        healthy = false;
      }
      if (healthy) return;

      if (isAborted(options.signal)) throw new HealthCheckError("HEALTH_ABORTED");
      if (timeoutController.signal.aborted || Date.now() >= deadline) {
        throw new HealthCheckError("HEALTH_TIMEOUT", `service was not healthy within ${timeoutMs} ms`);
      }

      await sleep(intervalMs, probeSignal);
    }
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abortFromCaller);
  }
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer: NodeJS.Timeout = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

export interface HttpHealthProbeOptions {
  readonly url: string;
  readonly expectedStatus?: number | readonly number[];
  readonly timeoutMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly ca?: string | Buffer;
}

const DEFAULT_HTTP_TIMEOUT_MS = 5_000;

/** HTTP readiness: a GET whose status code matches `expectedStatus` (default 200). */
export function httpHealthProbe(options: HttpHealthProbeOptions): HealthProbe {
  const expected = options.expectedStatus ?? 200;
  const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  return async ({ signal }) => {
    try {
      const status = await requestStatus(options.url, {
        timeoutMs,
        ...(options.headers === undefined ? {} : { headers: options.headers }),
        ...(options.ca === undefined ? {} : { ca: options.ca }),
        ...(signal === undefined ? {} : { signal }),
      });
      return Array.isArray(expected) ? expected.includes(status) : status === expected;
    } catch {
      return false;
    }
  };
}

interface RequestStatusOptions {
  readonly timeoutMs: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly ca?: string | Buffer;
  readonly signal?: AbortSignal;
}

function requestStatus(url: string, options: RequestStatusOptions): Promise<number> {
  const parsed = new URL(url);
  const request = parsed.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<number>((resolve, reject) => {
    const clientRequest = request(
      parsed,
      {
        method: "GET",
        timeout: options.timeoutMs,
        agent: false,
        headers: { accept: "*/*", connection: "close", ...options.headers },
        ...(options.ca === undefined ? {} : { ca: options.ca }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (response) => {
        response.resume();
        response.once("end", () => resolve(response.statusCode ?? 0));
        response.once("error", reject);
      },
    );
    clientRequest.once("timeout", () => clientRequest.destroy(new Error("HEALTH_HTTP_TIMEOUT")));
    clientRequest.once("error", reject);
    clientRequest.end();
  });
}

export interface TcpHealthProbeOptions {
  readonly host: string;
  readonly port: number;
  readonly timeoutMs?: number;
}

const DEFAULT_TCP_TIMEOUT_MS = 2_000;

/**
 * TCP readiness, useful for PostgreSQL: a successful loopback connection means
 * the server finished recovery and is accepting connections.
 */
export function tcpHealthProbe(options: TcpHealthProbeOptions): HealthProbe {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TCP_TIMEOUT_MS;
  return ({ signal }) =>
    new Promise<boolean>((resolve) => {
      if (signal?.aborted === true) {
        resolve(false);
        return;
      }

      const socket = createConnection({ host: options.host, port: options.port });
      let settled = false;
      const finish = (healthy: boolean): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        socket.destroy();
        resolve(healthy);
      };
      const onAbort = (): void => finish(false);

      signal?.addEventListener("abort", onAbort, { once: true });
      socket.setTimeout(timeoutMs, () => finish(false));
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    });
}
