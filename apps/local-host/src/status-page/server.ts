import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { HealthProbe } from "../health.js";
import type { ServiceStatus } from "../processes.js";
import {
  computeOverallStatus,
  mapServiceToDisplayItem,
  renderStatusPage,
} from "./render.js";
import type {
  BackupStatus,
  DiskSpaceStatus,
  NoticeKind,
  PairingInfo,
  ServiceDisplayItem,
  StatusPageServer,
  StatusPageServerOptions,
  StatusServiceSource,
  StatusSnapshot,
} from "./types.js";

export const DEFAULT_STATUS_HOST = "127.0.0.1";
export const DEFAULT_STATUS_PORT = 8440;
export const STATUS_PATH = "/estado";
export const RESTART_PATH = "/estado/reiniciar";

const CSRF_COOKIE_NAME = "sr_estado_csrf";
const MAX_POST_BODY_BYTES = 4_096;
const DEFAULT_PROBE_TIMEOUT_MS = 2_000;

const ALLOWED_NOTICES: ReadonlySet<string> = new Set<NoticeKind>([
  "reinicio-ok",
  "reinicio-en-curso",
  "reinicio-error",
  "solicitud-invalida",
]);

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

export type StatusPageErrorCode =
  | "STATUS_HOST_NOT_LOOPBACK"
  | "STATUS_PORT_INVALID"
  | "STATUS_ALREADY_STARTED";

export class StatusPageError extends Error {
  public readonly code: StatusPageErrorCode;

  public constructor(code: StatusPageErrorCode, message?: string) {
    super(message ?? code);
    this.name = "StatusPageError";
    this.code = code;
  }
}

export function isLoopbackHost(host: string): boolean {
  return host.trim() === DEFAULT_STATUS_HOST;
}

export function isLoopbackAddress(address: string | undefined): boolean {
  if (address === undefined) return false;
  const normalized = address.trim().toLowerCase();
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "::ffff:127.0.0.1"
  );
}

export function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
  if (hostHeader === undefined) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.length === 0) return false;

  if (trimmed.startsWith("[")) {
    const match = /^\[(::1)\](?::(\d{1,5}))?$/u.exec(trimmed);
    return match !== null;
  }

  const match = /^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/u.exec(trimmed);
  return match !== null;
}

function isLoopbackOrigin(originHeader: string | undefined): boolean {
  if (originHeader === undefined) return true;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    const hostname = parsed.hostname.toLowerCase();
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]" || hostname === "::1";
  } catch {
    return false;
  }
}

function defaultGenerateCsrfToken(): string {
  return randomBytes(32).toString("base64url");
}

function tokensEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  if (leftBuf.length === 0 || leftBuf.length !== rightBuf.length) return false;
  return timingSafeEqual(leftBuf, rightBuf);
}

function parseCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (cookieHeader === undefined) return undefined;
  for (const part of cookieHeader.split(";")) {
    const equalsIndex = part.indexOf("=");
    if (equalsIndex === -1) continue;
    const key = part.slice(0, equalsIndex).trim();
    if (key === name) {
      return part.slice(equalsIndex + 1).trim();
    }
  }
  return undefined;
}

function readRequestBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    request.on("data", (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buffer.length;
      if (totalBytes > maxBytes) {
        request.resume();
        fail(new Error("BODY_TOO_LARGE"));
        return;
      }
      chunks.push(buffer);
    });
    request.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    request.on("error", (error) => fail(error));
  });
}

async function runProbeWithTimeout(
  probe: HealthProbe,
  timeoutMs: number,
): Promise<boolean> {
  const controller = new AbortController();
  const timer: NodeJS.Timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await probe({ signal: controller.signal });
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function collectSnapshot(
  source: StatusServiceSource,
  probeTimeoutMs: number,
  now: () => Date,
  notice?: NoticeKind,
): Promise<StatusSnapshot> {
  let dataWarning = false;

  let rawServices: readonly ServiceStatus[] = [];
  try {
    rawServices = await source.getServices();
  } catch {
    dataWarning = true;
  }

  const services: ServiceDisplayItem[] = await Promise.all(
    rawServices.map(async (service) => {
      const probe = source.healthProbes?.[service.name];
      if (probe !== undefined && service.state === "healthy") {
        const healthy = await runProbeWithTimeout(probe, probeTimeoutMs);
        return mapServiceToDisplayItem(service, healthy);
      }
      return mapServiceToDisplayItem(service);
    }),
  );

  let backup: BackupStatus | null = null;
  try {
    backup = await source.getLastBackup();
  } catch {
    dataWarning = true;
  }

  let disk: DiskSpaceStatus | null = null;
  try {
    disk = await source.getDiskSpace();
  } catch {
    dataWarning = true;
  }

  let pairing: PairingInfo | null = null;
  if (source.getPairingInfo !== undefined) {
    try {
      pairing = await source.getPairingInfo();
    } catch {
      dataWarning = true;
    }
  }

  const overall = computeOverallStatus(services);

  return {
    services,
    overallLight: overall.light,
    overallText: overall.text,
    backup,
    disk,
    pairing,
    checkedAt: now(),
    ...(notice === undefined ? {} : { notice }),
    ...(dataWarning ? { dataWarning: true } : {}),
  };
}

function sendPlainText(
  response: ServerResponse,
  statusCode: number,
  message: string,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  response.writeHead(statusCode, {
    "content-type": "text/plain; charset=utf-8",
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  response.end(message);
}

function sendHtml(
  response: ServerResponse,
  statusCode: number,
  html: string,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  response.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  response.end(html);
}

function sendRedirect(response: ServerResponse, location: string): void {
  response.writeHead(303, {
    location,
    ...SECURITY_HEADERS,
  });
  response.end();
}

export interface StatusPageHandlerOptions {
  readonly source: StatusServiceSource;
  readonly probeTimeoutMs?: number;
  readonly now?: () => Date;
  readonly generateCsrfToken?: () => string;
}

/**
 * Creates the HTTP request listener for `/estado` and `POST /estado/reiniciar`.
 * Exported separately so tests can verify non-loopback `remoteAddress` rejection
 * directly without needing a second network interface.
 */
export function createStatusPageHandler(
  options: StatusPageHandlerOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const now = options.now ?? (() => new Date());
  const generateCsrfToken = options.generateCsrfToken ?? defaultGenerateCsrfToken;
  const activeCsrfToken = generateCsrfToken();
  let restartingInFlight = false;

  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    if (!isLoopbackAddress(request.socket?.remoteAddress)) {
      sendPlainText(
        response,
        403,
        "Acceso permitido únicamente desde este mismo equipo.",
      );
      return;
    }

    if (
      request.headers["x-forwarded-for"] !== undefined ||
      request.headers.forwarded !== undefined
    ) {
      sendPlainText(
        response,
        403,
        "Acceso permitido únicamente desde este mismo equipo.",
      );
      return;
    }

    if (!isLoopbackHostHeader(request.headers.host)) {
      sendPlainText(
        response,
        403,
        "Dirección de equipo no autorizada.",
      );
      return;
    }

    const parsedUrl = new URL(request.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;
    const method = (request.method ?? "GET").toUpperCase();

    if (pathname === STATUS_PATH) {
      if (method !== "GET" && method !== "HEAD") {
        sendPlainText(response, 405, "Método no permitido.", { allow: "GET, HEAD" });
        return;
      }

      const rawNotice = parsedUrl.searchParams.get("aviso");
      const notice =
        rawNotice !== null && ALLOWED_NOTICES.has(rawNotice)
          ? (rawNotice as NoticeKind)
          : undefined;

      const snapshot = await collectSnapshot(options.source, probeTimeoutMs, now, notice);
      const html = renderStatusPage({ snapshot, csrfToken: activeCsrfToken });
      const cookie = `${CSRF_COOKIE_NAME}=${activeCsrfToken}; HttpOnly; SameSite=Strict; Path=${STATUS_PATH}`;

      if (method === "HEAD") {
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "set-cookie": cookie,
          ...SECURITY_HEADERS,
        });
        response.end();
        return;
      }

      sendHtml(response, 200, html, { "set-cookie": cookie });
      return;
    }

    if (pathname === RESTART_PATH) {
      if (method !== "POST") {
        sendPlainText(response, 405, "Método no permitido.", { allow: "POST" });
        return;
      }

      if (!isLoopbackOrigin(request.headers.origin)) {
        sendPlainText(response, 403, "Origen no autorizado.");
        return;
      }

      const cookieToken = parseCookie(request.headers.cookie, CSRF_COOKIE_NAME);
      if (cookieToken === undefined || !tokensEqual(cookieToken, activeCsrfToken)) {
        sendPlainText(
          response,
          403,
          "La solicitud de reinicio no pudo verificarse. Recarga la página e intenta de nuevo.",
        );
        return;
      }

      let rawBody: string;
      try {
        rawBody = await readRequestBody(request, MAX_POST_BODY_BYTES);
      } catch {
        sendPlainText(response, 400, "No se pudo leer la solicitud.");
        return;
      }

      const formParams = new URLSearchParams(rawBody);
      const headerToken =
        typeof request.headers["x-csrf-token"] === "string"
          ? request.headers["x-csrf-token"]
          : undefined;
      const submittedToken = formParams.get("csrfToken") ?? headerToken ?? "";

      if (!tokensEqual(submittedToken, activeCsrfToken)) {
        sendPlainText(
          response,
          403,
          "La solicitud de reinicio no pudo verificarse. Recarga la página e intenta de nuevo.",
        );
        return;
      }

      if (restartingInFlight) {
        sendRedirect(response, `${STATUS_PATH}?aviso=reinicio-en-curso`);
        return;
      }

      restartingInFlight = true;
      try {
        await options.source.restartServices();
        sendRedirect(response, `${STATUS_PATH}?aviso=reinicio-ok`);
      } catch {
        sendRedirect(response, `${STATUS_PATH}?aviso=reinicio-error`);
      } finally {
        restartingInFlight = false;
      }
      return;
    }

    sendPlainText(response, 404, "Página no encontrada.");
  };
}

export function createStatusPageServer(options: StatusPageServerOptions): StatusPageServer {
  const host = (options.host ?? DEFAULT_STATUS_HOST).trim();
  const requestedPort = options.port ?? DEFAULT_STATUS_PORT;

  if (!isLoopbackHost(host)) {
    throw new StatusPageError(
      "STATUS_HOST_NOT_LOOPBACK",
      "Status page server must bind only to 127.0.0.1",
    );
  }
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65_535) {
    throw new StatusPageError("STATUS_PORT_INVALID", "Invalid port number");
  }

  const handler = createStatusPageHandler({
    source: options.source,
    ...(options.probeTimeoutMs === undefined ? {} : { probeTimeoutMs: options.probeTimeoutMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.generateCsrfToken === undefined
      ? {}
      : { generateCsrfToken: options.generateCsrfToken }),
  });

  let httpServer: Server | undefined;
  let startPromise: Promise<void> | undefined;
  let boundPort = requestedPort;

  return {
    get host(): string {
      return host;
    },
    get port(): number {
      return boundPort;
    },
    get url(): string {
      return `http://${host}:${boundPort}${STATUS_PATH}`;
    },
    start(): Promise<void> {
      if (httpServer !== undefined) {
        return Promise.reject(new StatusPageError("STATUS_ALREADY_STARTED"));
      }
      if (startPromise !== undefined) {
        return startPromise;
      }

      const server = createServer((req, res) => {
        void handler(req, res).catch(() => {
          if (!res.headersSent) {
            sendPlainText(res, 500, "Ocurrió un problema inesperado.");
          } else {
            res.end();
          }
        });
      });

      const pending = new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
          server.off("listening", onListening);
          startPromise = undefined;
          reject(error);
        };
        const onListening = (): void => {
          server.off("error", onError);
          const address = server.address() as AddressInfo | null;
          if (address !== null) boundPort = address.port;
          httpServer = server;
          startPromise = undefined;
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(requestedPort, host);
      });

      startPromise = pending;
      return pending;
    },
    async stop(): Promise<void> {
      if (startPromise !== undefined) {
        try {
          await startPromise;
        } catch {
          return;
        }
      }
      const server = httpServer;
      if (server === undefined) return;
      httpServer = undefined;
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error !== undefined) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}
