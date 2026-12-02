import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import type { AddressInfo } from "node:net";
import test from "node:test";

import {
  HealthCheckError,
  httpHealthProbe,
  tcpHealthProbe,
  waitForHealth,
} from "./health.js";

test("waitForHealth retries until the probe becomes healthy", async () => {
  let attempts = 0;

  await waitForHealth({
    probe: async () => {
      attempts += 1;
      return attempts >= 3;
    },
    timeoutMs: 1_000,
    intervalMs: 1,
  });

  assert.equal(attempts, 3);
});

test("waitForHealth treats a throwing probe as not ready", async () => {
  let attempts = 0;

  await assert.rejects(
    waitForHealth({
      probe: async () => {
        attempts += 1;
        throw new Error("connection refused");
      },
      timeoutMs: 25,
      intervalMs: 2,
    }),
    (error: unknown) => error instanceof HealthCheckError && error.code === "HEALTH_TIMEOUT",
  );
  assert.ok(attempts >= 1);
});

test("waitForHealth reports HEALTH_TIMEOUT when the service never answers", async () => {
  await assert.rejects(
    waitForHealth({ probe: async () => false, timeoutMs: 20, intervalMs: 2 }),
    (error: unknown) => error instanceof HealthCheckError && error.code === "HEALTH_TIMEOUT",
  );
});

test("waitForHealth reports HEALTH_ABORTED when shutdown cancels the wait", async () => {
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 5);

  await assert.rejects(
    waitForHealth({
      probe: async () => false,
      timeoutMs: 1_000,
      intervalMs: 2,
      signal: controller.signal,
    }),
    (error: unknown) => error instanceof HealthCheckError && error.code === "HEALTH_ABORTED",
  );
});

test("waitForHealth rejects on timeout even when the probe ignores the abort signal", async () => {
  await assert.rejects(
    waitForHealth({
      probe: () => new Promise<boolean>(() => undefined),
      timeoutMs: 20,
      intervalMs: 1,
    }),
    (error: unknown) => error instanceof HealthCheckError && error.code === "HEALTH_TIMEOUT",
  );
});

test("a probe that reports healthy after the deadline is not accepted", async () => {
  await assert.rejects(
    waitForHealth({
      probe: () =>
        new Promise<boolean>((resolve) => {
          const timer: NodeJS.Timeout = setTimeout(() => resolve(true), 60);
          timer.unref();
        }),
      timeoutMs: 20,
      intervalMs: 1,
    }),
    (error: unknown) => error instanceof HealthCheckError && error.code === "HEALTH_TIMEOUT",
  );
});

test("httpHealthProbe checks the response status", async () => {
  const server = createServer((request, response) => {
    response.statusCode = request.url === "/ok" ? 204 : 503;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const healthy = httpHealthProbe({ url: `http://127.0.0.1:${port}/ok`, expectedStatus: [200, 204] });
    const unhealthy = httpHealthProbe({ url: `http://127.0.0.1:${port}/down`, expectedStatus: 200 });
    const missing = httpHealthProbe({ url: `http://127.0.0.1:${port}/slow`, timeoutMs: 20 });

    assert.equal(await healthy({}), true);
    assert.equal(await unhealthy({}), false);
    assert.equal(await missing({ signal: AbortSignal.abort() }), false);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
});

test("tcpHealthProbe accepts a listening port and rejects a closed one", async () => {
  const server = createTcpServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const open = tcpHealthProbe({ host: "127.0.0.1", port, timeoutMs: 200 });
    assert.equal(await open({}), true);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }

  const closed = tcpHealthProbe({ host: "127.0.0.1", port, timeoutMs: 100 });
  assert.equal(await closed({}), false);
});
