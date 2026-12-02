import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import test from "node:test";

import {
  DEFAULT_STATUS_HOST,
  DEFAULT_STATUS_PORT,
  RESTART_PATH,
  STATUS_PATH,
  StatusPageError,
  createStatusPageHandler,
  createStatusPageServer,
  isLoopbackAddress,
  isLoopbackHostHeader,
} from "./server.js";
import type { StatusServiceSource } from "./types.js";

function makeSource(overrides: Partial<StatusServiceSource> = {}): StatusServiceSource {
  return {
    getServices: () => [
      { name: "postgres", state: "healthy", pid: 2001, restarts: 0 },
      { name: "api", state: "healthy", pid: 2002, restarts: 0 },
      { name: "kds", state: "starting", pid: 2003, restarts: 0 },
    ],
    getLastBackup: () => ({ lastBackupAt: "2026-12-01T20:00:00Z", ok: true }),
    getDiskSpace: () => ({ freeBytes: 25 * 1024 ** 3, totalBytes: 100 * 1024 ** 3 }),
    getPairingInfo: () => ({
      label: "Sucursal Norte",
      apkUrl: "/descargas/pos.apk",
    }),
    restartServices: async () => undefined,
    ...overrides,
  };
}

interface HttpResponseResult {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

function sendRawHttp(options: {
  readonly port: number;
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
}): Promise<HttpResponseResult> {
  return new Promise<HttpResponseResult>((resolve, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

function invokeHandlerDirectly(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  options: {
    readonly method?: string;
    readonly url?: string;
    readonly remoteAddress?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
  },
): Promise<{ readonly statusCode: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter() as IncomingMessage;
    req.method = options.method ?? "GET";
    req.url = options.url ?? STATUS_PATH;
    req.headers = { host: "127.0.0.1:8440", ...options.headers };
    Object.defineProperty(req, "socket", {
      value: { remoteAddress: options.remoteAddress },
      configurable: true,
    });

    let statusCode = 0;
    let body = "";
    const mockRes = {
      headersSent: false,
      writeHead(code: number): unknown {
        statusCode = code;
        mockRes.headersSent = true;
        return mockRes;
      },
      end(chunk?: string | Buffer): unknown {
        if (chunk !== undefined) {
          body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : chunk;
        }
        resolve({ statusCode, body });
        return mockRes;
      },
    };
    const res = mockRes as unknown as ServerResponse;

    void handler(req, res).catch(reject);
    if (options.body !== undefined) {
      req.emit("data", Buffer.from(options.body, "utf8"));
    }
    req.emit("end");
  });
}

test("defaults to 127.0.0.1:8440 and rejects non-loopback host configuration", () => {
  assert.equal(DEFAULT_STATUS_HOST, "127.0.0.1");
  assert.equal(DEFAULT_STATUS_PORT, 8440);

  assert.throws(
    () => createStatusPageServer({ source: makeSource(), host: "0.0.0.0" }),
    (error: unknown) =>
      error instanceof StatusPageError && error.code === "STATUS_HOST_NOT_LOOPBACK",
  );
  assert.throws(
    () => createStatusPageServer({ source: makeSource(), host: "192.168.1.10" }),
    (error: unknown) =>
      error instanceof StatusPageError && error.code === "STATUS_HOST_NOT_LOOPBACK",
  );
});

test("isLoopbackAddress and isLoopbackHostHeader allow only loopback values", () => {
  assert.equal(isLoopbackAddress("127.0.0.1"), true);
  assert.equal(isLoopbackAddress("::1"), true);
  assert.equal(isLoopbackAddress("::ffff:127.0.0.1"), true);
  assert.equal(isLoopbackAddress("192.168.1.50"), false);
  assert.equal(isLoopbackAddress("10.0.0.2"), false);
  assert.equal(isLoopbackAddress("0.0.0.0"), false);
  assert.equal(isLoopbackAddress(undefined), false);

  assert.equal(isLoopbackHostHeader("127.0.0.1:8440"), true);
  assert.equal(isLoopbackHostHeader("localhost:8440"), true);
  assert.equal(isLoopbackHostHeader("[::1]:8440"), true);
  assert.equal(isLoopbackHostHeader("evil.example:8440"), false);
  assert.equal(isLoopbackHostHeader("192.168.1.20:8440"), false);
  assert.equal(isLoopbackHostHeader(undefined), false);
});

test("handler rejects non-loopback remoteAddress with 403", async () => {
  const handler = createStatusPageHandler({
    source: makeSource(),
    generateCsrfToken: () => "token-fijo",
  });

  const lanGet = await invokeHandlerDirectly(handler, {
    method: "GET",
    url: STATUS_PATH,
    remoteAddress: "192.168.1.44",
  });
  assert.equal(lanGet.statusCode, 403);
  assert.match(lanGet.body, /mismo equipo/u);

  const lanPost = await invokeHandlerDirectly(handler, {
    method: "POST",
    url: RESTART_PATH,
    remoteAddress: "10.0.0.8",
    headers: { cookie: "sr_estado_csrf=token-fijo" },
    body: "csrfToken=token-fijo",
  });
  assert.equal(lanPost.statusCode, 403);
});

test("GET /estado renders HTML with traffic lights, health probe check, and security headers", async () => {
  const server = createStatusPageServer({
    source: makeSource({
      healthProbes: {
        api: async () => false,
      },
    }),
    port: 0,
    generateCsrfToken: () => "csrf-test-token",
    now: () => new Date("2026-12-02T12:00:00Z"),
  });

  await server.start();
  try {
    const res = await sendRawHttp({
      port: server.port,
      method: "GET",
      path: STATUS_PATH,
    });

    assert.equal(res.statusCode, 200);
    assert.match(String(res.headers["content-type"]), /^text\/html/u);
    assert.equal(res.headers["x-frame-options"], "DENY");
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.match(String(res.headers["set-cookie"]), /sr_estado_csrf=csrf-test-token/u);
    assert.match(res.body, /Base de datos del restaurante/u);
    assert.match(res.body, /Pedidos y cobros/u);
    assert.match(res.body, /Sin respuesta/u);
    assert.match(res.body, /Hay servicios que requieren atención/u);
  } finally {
    await server.stop();
  }
});

test("server rejects spoofed Host and X-Forwarded-For headers with 403", async () => {
  const server = createStatusPageServer({
    source: makeSource(),
    port: 0,
    generateCsrfToken: () => "csrf-test-token",
  });

  await server.start();
  try {
    const badHost = await sendRawHttp({
      port: server.port,
      method: "GET",
      path: STATUS_PATH,
      headers: { host: "atacante.example:8440" },
    });
    assert.equal(badHost.statusCode, 403);

    const forwarded = await sendRawHttp({
      port: server.port,
      method: "GET",
      path: STATUS_PATH,
      headers: { "x-forwarded-for": "203.0.113.5" },
    });
    assert.equal(forwarded.statusCode, 403);
  } finally {
    await server.stop();
  }
});

test("POST /estado/reiniciar requires valid CSRF token + cookie + loopback origin", async () => {
  let restartCalls = 0;
  const server = createStatusPageServer({
    source: makeSource({
      restartServices: async () => {
        restartCalls += 1;
      },
    }),
    port: 0,
    generateCsrfToken: () => "csrf-valido-999",
  });

  await server.start();
  try {
    const noToken = await sendRawHttp({
      port: server.port,
      method: "POST",
      path: RESTART_PATH,
    });
    assert.equal(noToken.statusCode, 403);
    assert.equal(restartCalls, 0);

    const wrongToken = await sendRawHttp({
      port: server.port,
      method: "POST",
      path: RESTART_PATH,
      headers: {
        cookie: "sr_estado_csrf=csrf-valido-999",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "csrfToken=otro-token",
    });
    assert.equal(wrongToken.statusCode, 403);
    assert.equal(restartCalls, 0);

    const badOrigin = await sendRawHttp({
      port: server.port,
      method: "POST",
      path: RESTART_PATH,
      headers: {
        cookie: "sr_estado_csrf=csrf-valido-999",
        origin: "https://sitio-externo.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "csrfToken=csrf-valido-999",
    });
    assert.equal(badOrigin.statusCode, 403);
    assert.equal(restartCalls, 0);

    const okRestart = await sendRawHttp({
      port: server.port,
      method: "POST",
      path: RESTART_PATH,
      headers: {
        cookie: "sr_estado_csrf=csrf-valido-999",
        origin: `http://127.0.0.1:${server.port}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "csrfToken=csrf-valido-999",
    });
    assert.equal(okRestart.statusCode, 303);
    assert.equal(okRestart.headers.location, "/estado?aviso=reinicio-ok");
    assert.equal(restartCalls, 1);
  } finally {
    await server.stop();
  }
});

test("provider errors do not crash GET /estado or leak internal error details", async () => {
  const server = createStatusPageServer({
    source: makeSource({
      getServices: async () => {
        throw new Error("SECRET_DB_PASSWORD=super-secret-value");
      },
      getLastBackup: async () => {
        throw new Error("internal stack detail");
      },
      restartServices: async () => {
        throw new Error("INTERNAL_KEY=secret");
      },
    }),
    port: 0,
    generateCsrfToken: () => "csrf-err-test",
  });

  await server.start();
  try {
    const getRes = await sendRawHttp({
      port: server.port,
      method: "GET",
      path: STATUS_PATH,
    });
    assert.equal(getRes.statusCode, 200);
    assert.match(getRes.body, /Parte de la información no pudo leerse/u);
    assert.doesNotMatch(getRes.body, /super-secret-value/u);
    assert.doesNotMatch(getRes.body, /internal stack detail/u);

    const postRes = await sendRawHttp({
      port: server.port,
      method: "POST",
      path: RESTART_PATH,
      headers: {
        cookie: "sr_estado_csrf=csrf-err-test",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "csrfToken=csrf-err-test",
    });
    assert.equal(postRes.statusCode, 303);
    assert.equal(postRes.headers.location, "/estado?aviso=reinicio-error");
    assert.doesNotMatch(postRes.body, /INTERNAL_KEY/u);
  } finally {
    await server.stop();
  }
});
