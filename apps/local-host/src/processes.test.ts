import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { HealthProbe } from "./health.js";
import {
  redactSecrets,
  RotatingLog,
  SERVICE_ORDER,
  ServiceSupervisor,
  SupervisorError,
  sortServiceSpecs,
  type ProcessHandle,
  type ProcessLauncher,
  type ServiceSpec,
  type SupervisorEvent,
} from "./processes.js";

class FakeHandle implements ProcessHandle {
  public readonly pid: number;
  public readonly name: string;
  public alive = true;
  private readonly killOrder: string[];
  private readonly stdoutListeners: Array<(chunk: Buffer) => void> = [];
  private readonly stderrListeners: Array<(chunk: Buffer) => void> = [];
  private readonly exitListeners: Array<(code: number | null, signal: NodeJS.Signals | null) => void> = [];

  public constructor(pid: number, name: string, killOrder: string[]) {
    this.pid = pid;
    this.name = name;
    this.killOrder = killOrder;
  }

  public onStdout(listener: (chunk: Buffer) => void): void {
    this.stdoutListeners.push(listener);
  }

  public onStderr(listener: (chunk: Buffer) => void): void {
    this.stderrListeners.push(listener);
  }

  public onExit(listener: (code: number | null, signal: NodeJS.Signals | null) => void): void {
    this.exitListeners.push(listener);
  }

  public writeStdout(text: string): void {
    for (const listener of this.stdoutListeners) listener(Buffer.from(text, "utf8"));
  }

  public writeStderr(text: string): void {
    for (const listener of this.stderrListeners) listener(Buffer.from(text, "utf8"));
  }

  public kill(signal: NodeJS.Signals = "SIGTERM"): void {
    if (!this.alive) return;
    this.alive = false;
    this.killOrder.push(this.name);
    queueMicrotask(() => this.finish(0, signal));
  }

  public crash(code = 1): void {
    if (!this.alive) return;
    this.alive = false;
    queueMicrotask(() => this.finish(code, null));
  }

  private finish(code: number | null, signal: NodeJS.Signals | null): void {
    for (const listener of this.exitListeners) listener(code, signal);
  }
}

class FakeLauncher implements ProcessLauncher {
  public readonly launches: ServiceSpec[] = [];
  public readonly handles: FakeHandle[] = [];
  public readonly killOrder: string[] = [];
  private nextPid = 1_000;

  public launch(spec: ServiceSpec): ProcessHandle {
    const handle = new FakeHandle(this.nextPid, spec.name, this.killOrder);
    this.nextPid += 1;
    this.launches.push(spec);
    this.handles.push(handle);
    return handle;
  }
}

function serviceSpec(name: string, health: HealthProbe, options: { stop?: () => Promise<void> } = {}): ServiceSpec {
  return {
    name,
    command: "fake-service",
    health,
    ...(options.stop === undefined ? {} : { stop: options.stop }),
  };
}

async function withTemporaryDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "ol23-processes-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function waitUntil(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error("condition was not met in time");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

test("starts services in the declared order and waits for each health check", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const observed: string[] = [];
    const supervisor = new ServiceSupervisor({
      services: [
        serviceSpec("postgres", async () => {
          observed.push("health:postgres");
          return true;
        }),
        serviceSpec("gotrue", async () => {
          observed.push("health:gotrue");
          return true;
        }),
      ],
      dataDir: directory,
      launcher,
      healthTimeoutMs: 500,
      healthIntervalMs: 1,
    });

    await supervisor.start();

    assert.deepEqual(
      launcher.launches.map((spec) => spec.name),
      ["postgres", "gotrue"],
    );
    assert.deepEqual(observed, ["health:postgres", "health:gotrue"]);

    await supervisor.stop();
  });
});

test("stops services in reverse order and leaves every service stopped", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("postgres", async () => true), serviceSpec("gotrue", async () => true)],
      dataDir: directory,
      launcher,
    });

    await supervisor.start();
    await supervisor.stop();

    assert.deepEqual(launcher.killOrder, ["gotrue", "postgres"]);
    assert.deepEqual(
      supervisor.getStatus().map((status) => status.state),
      ["stopped", "stopped"],
    );
  });
});

test("runs the graceful stop hook before terminating the process", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const hooks: string[] = [];
    const context: { handle: FakeHandle | undefined } = { handle: undefined };
    const supervisor = new ServiceSupervisor({
      services: [
        serviceSpec("postgres", async () => true, {
          stop: async () => {
            hooks.push("postgres");
            context.handle?.kill("SIGTERM");
          },
        }),
      ],
      dataDir: directory,
      launcher,
    });

    await supervisor.start();
    context.handle = launcher.handles[0];
    await supervisor.stop();

    assert.deepEqual(hooks, ["postgres"]);
    assert.deepEqual(launcher.killOrder, ["postgres"]);
  });
});

test("daemon services stay healthy after the controller exits and run the stop hook", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const hooks: string[] = [];
    const supervisor = new ServiceSupervisor({
      services: [
        {
          ...serviceSpec("postgres", async () => true, {
            stop: async () => {
              hooks.push("postgres");
            },
          }),
          daemon: true,
        },
      ],
      dataDir: directory,
      launcher,
      healthTimeoutMs: 500,
      healthIntervalMs: 1,
      sleep: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
    });

    await supervisor.start();
    launcher.handles[0]?.crash();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(launcher.launches.length, 1);
    assert.equal(supervisor.getStatus()[0]?.state, "healthy");

    await supervisor.stop();
    assert.deepEqual(hooks, ["postgres"]);
    assert.deepEqual(launcher.killOrder, []);
  });
});

test("daemon services restart when the probe starts failing", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const hooks: string[] = [];
    let failures = 0;
    const supervisor = new ServiceSupervisor({
      services: [
        {
          ...serviceSpec("postgres", async () => failures < 2, {
            stop: async () => {
              hooks.push("postgres");
            },
          }),
          daemon: true,
        },
      ],
      dataDir: directory,
      launcher,
      restartBackoffMs: [0],
      healthTimeoutMs: 500,
      healthIntervalMs: 1,
      sleep: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      },
    });

    await supervisor.start();
    launcher.handles[0]?.crash();
    failures = 5;
    await waitUntil(() => launcher.launches.length === 2);
    failures = 0;
    await waitUntil(() => supervisor.getStatus()[0]?.state === "healthy");

    await supervisor.stop();
    assert.ok(hooks.length >= 1);
  });
});

test("restarts a crashed service with the configured backoff", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const sleeps: number[] = [];
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => true)],
      dataDir: directory,
      launcher,
      restartBackoffMs: [20],
      healthTimeoutMs: 500,
      healthIntervalMs: 1,
      sleep: async (milliseconds) => {
        sleeps.push(milliseconds);
      },
    });

    await supervisor.start();
    assert.equal(launcher.launches.length, 1);

    launcher.handles[0]?.crash();
    await waitUntil(() => launcher.launches.length === 2);

    assert.equal(launcher.launches.length, 2);
    assert.ok(sleeps.includes(20));
    assert.equal(supervisor.getStatus()[0]?.restarts, 1);

    await supervisor.stop();
  });
});

test("gives up after the restart limit inside the window", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => false)],
      dataDir: directory,
      launcher,
      maxRestarts: 2,
      restartBackoffMs: [1],
      restartWindowMs: 60_000,
      healthTimeoutMs: 10,
      healthIntervalMs: 1,
      sleep: async () => undefined,
      stopTimeoutMs: 10,
    });

    await assert.rejects(
      supervisor.start(),
      (error: unknown) => error instanceof SupervisorError && error.code === "SERVICE_RESTART_LIMIT",
    );
    assert.equal(launcher.launches.length, 3);
    assert.equal(supervisor.getStatus()[0]?.state, "failed");
  });
});

test("does not start later services when an earlier one exhausts its restarts", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => false), serviceSpec("web", async () => true)],
      dataDir: directory,
      launcher,
      maxRestarts: 0,
      restartBackoffMs: [1],
      healthTimeoutMs: 10,
      healthIntervalMs: 1,
      sleep: async () => undefined,
      stopTimeoutMs: 10,
    });

    await assert.rejects(
      supervisor.start(),
      (error: unknown) => error instanceof SupervisorError && error.code === "SERVICE_RESTART_LIMIT",
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.deepEqual(
      launcher.launches.map((spec) => spec.name),
      ["api"],
    );
    assert.deepEqual(
      supervisor.getStatus().map((status) => status.state),
      ["failed", "stopped"],
    );
  });
});

test("rejects start when the launcher itself fails", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher: ProcessLauncher = {
      launch(): ProcessHandle {
        throw new Error("spawn failed");
      },
    };
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => true)],
      dataDir: directory,
      launcher,
    });

    const error = await supervisor.start().then(
      () => undefined,
      (failure: unknown) => failure,
    );
    assert.ok(error instanceof SupervisorError);
    assert.equal(error.code, "SERVICE_FAILED");
    assert.equal(error.message, "SERVICE_FAILED");
    assert.equal(error.message.includes("spawn failed"), false);
    assert.equal(supervisor.getStatus()[0]?.state, "failed");
  });
});

test("redactSecrets masks secret values while keeping the key visible", () => {
  assert.equal(redactSecrets("password=hunter2"), "password=[REDACTED]");
  assert.equal(redactSecrets("secret: abc123"), "secret: [REDACTED]");
  assert.equal(redactSecrets("Authorization: Bearer abc.def"), "Authorization: [REDACTED]");
  assert.equal(redactSecrets("call Bearer abc.def now"), "call Bearer [REDACTED] now");
  assert.equal(redactSecrets("token=abc, other=keep"), "token=[REDACTED], other=keep");
});

test("redactSecrets handles quoted JSON keys and several secrets on one line", () => {
  assert.equal(redactSecrets('{"password":"hunter2"}'), '{"password":[REDACTED]}');
  assert.equal(redactSecrets("{'token': 'x'}"), "{'token': [REDACTED]}");
  assert.equal(
    redactSecrets('{"user":"ana","password":"p1","api_key":"k2"}'),
    '{"user":"ana","password":[REDACTED],"api_key":[REDACTED]}',
  );
  assert.equal(redactSecrets('{"authorization":"Bearer a.b","secret":"s3"}'), '{"authorization":[REDACTED],"secret":[REDACTED]}');
});

test("redactSecrets consumes escaped quotes, backslashes, unicode and mixed-case keys", () => {
  assert.equal(redactSecrets('{"password":"ab\\"cd"}'), '{"password":[REDACTED]}');
  assert.equal(redactSecrets('{"password":"a\\"b\\"c","user":"ana"}'), '{"password":[REDACTED],"user":"ana"}');
  assert.equal(redactSecrets("{'token':'ab\\'cd','user':'ana'}"), "{'token':[REDACTED],'user':'ana'}");

  assert.equal(redactSecrets('{"password":"ab\\\\","user":"ana"}'), '{"password":[REDACTED],"user":"ana"}');
  assert.equal(redactSecrets('{"secret":"a\\\\b\\\\\\"c","ok":true}'), '{"secret":[REDACTED],"ok":true}');
  assert.equal(redactSecrets("{'secret':'ab\\\\','ok':true}"), "{'secret':[REDACTED],'ok':true}");

  assert.equal(redactSecrets('{"password":"contraseÃ±a_Ã±_ðŸ”’","user":"ana"}'), '{"password":[REDACTED],"user":"ana"}');
  assert.equal(redactSecrets('{"token":"ab\\u0022cd\\u00f1","ok":1}'), '{"token":[REDACTED],"ok":1}');

  assert.equal(
    redactSecrets('{"PASSWORD":"p1","Token":"t2","SeCrEt":"s3","API_KEY":"k4","apiKey":"k5","api-key":"k6"}'),
    '{"PASSWORD":[REDACTED],"Token":[REDACTED],"SeCrEt":[REDACTED],"API_KEY":[REDACTED],"apiKey":[REDACTED],"api-key":[REDACTED]}',
  );
  assert.equal(
    redactSecrets('{"Authorization":"Bearer ab\\"cd","ok":true}'),
    '{"Authorization":[REDACTED],"ok":true}',
  );
});

test("redactSecrets decodes Unicode escapes in key names without hiding non-sensitive keys", () => {
  assert.equal(redactSecrets('{"pass\\u0077ord":"LEAK"}'), '{"pass\\u0077ord":[REDACTED]}');
  assert.equal(
    redactSecrets('{"\\u0074\\u006f\\u006b\\u0065\\u006e":"LEAK","ok":1}'),
    '{"\\u0074\\u006f\\u006b\\u0065\\u006e":[REDACTED],"ok":1}',
  );
  assert.equal(
    redactSecrets('{"api_\\u006bey":"k1","PASS\\u0057ORD":"p2"}'),
    '{"api_\\u006bey":[REDACTED],"PASS\\u0057ORD":[REDACTED]}',
  );
  assert.equal(
    redactSecrets("{'pass\\u0077ord':'ab\\'cd','user':'ana'}"),
    "{'pass\\u0077ord':[REDACTED],'user':'ana'}",
  );
  assert.equal(redactSecrets("pass\\u0077ord=LEAK"), "pass\\u0077ord=[REDACTED]");
  assert.equal(redactSecrets('{"caf\\u00e9":"latte"}'), '{"caf\\u00e9":"latte"}');
});

test("redactSecrets stays linear on 200k-char non-matching lines", () => {
  const inputs = [
    `${"x".repeat(200_000)}!`,
    `{"${"x".repeat(200_000)}":"val"}`,
    '\\"'.repeat(100_000),
  ];

  for (const input of inputs) {
    const startedAt = performance.now();
    const output = redactSecrets(input);
    const elapsedMs = performance.now() - startedAt;

    assert.equal(output, input);
    assert.ok(elapsedMs < 500, `expected <500 ms, took ${elapsedMs.toFixed(1)} ms`);
  }
});

test("redacts secrets from stdout and stderr before writing logs", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => true)],
      dataDir: directory,
      launcher,
    });

    await supervisor.start();
    launcher.handles[0]?.writeStdout("password=hunter2 token: abc123 Authorization: Bearer xyz.789\n");
    launcher.handles[0]?.writeStderr("db_secret=s3cr3t apikey=key-1\n");
    await supervisor.stop();

    const contents = await readFile(join(directory, "logs", "api.log"), "utf8");
    assert.match(contents, /password=\[REDACTED\]/);
    assert.match(contents, /token: \[REDACTED\]/);
    assert.match(contents, /Authorization: \[REDACTED\]/);
    assert.match(contents, /db_secret=\[REDACTED\]/);
    assert.match(contents, /apikey=\[REDACTED\]/);
    for (const secret of ["hunter2", "abc123", "xyz.789", "s3cr3t", "key-1"]) {
      assert.equal(contents.includes(secret), false);
    }
  });
});

test("times out a stuck stop hook, emits an event and force-kills the process", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const events: SupervisorEvent[] = [];
    let release: (() => void) | undefined;
    const supervisor = new ServiceSupervisor({
      services: [
        serviceSpec("api", async () => true, {
          stop: () =>
            new Promise<void>((resolve) => {
              release = resolve;
            }),
        }),
      ],
      dataDir: directory,
      launcher,
      stopHookTimeoutMs: 20,
      stopTimeoutMs: 200,
      onEvent: (event) => events.push(event),
    });

    await supervisor.start();
    const startedAt = Date.now();
    await supervisor.stop();

    assert.ok(Date.now() - startedAt < 1_000);
    assert.ok(events.some((event) => event.type === "service-stop-timeout" && event.name === "api"));
    assert.deepEqual(launcher.killOrder, ["api"]);
    release?.();
  });
});

test("a stop hook that throws synchronously still terminates the process and emits an event", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const events: SupervisorEvent[] = [];
    const supervisor = new ServiceSupervisor({
      services: [
        serviceSpec("api", async () => true, {
          stop: () => {
            throw new Error("boom");
          },
        }),
      ],
      dataDir: directory,
      launcher,
      stopTimeoutMs: 200,
      onEvent: (event) => events.push(event),
    });

    await supervisor.start();
    await supervisor.stop();

    assert.deepEqual(launcher.killOrder, ["api"]);
    assert.ok(events.some((event) => event.type === "service-stop-hook-failed" && event.name === "api"));
    assert.deepEqual(
      supervisor.getStatus().map((status) => status.state),
      ["stopped"],
    );
  });
});

test("a stop hook that rejects asynchronously still terminates the process and emits an event", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const events: SupervisorEvent[] = [];
    const supervisor = new ServiceSupervisor({
      services: [
        serviceSpec("api", async () => true, {
          stop: async () => {
            throw new Error("boom");
          },
        }),
      ],
      dataDir: directory,
      launcher,
      stopTimeoutMs: 200,
      onEvent: (event) => events.push(event),
    });

    await supervisor.start();
    await supervisor.stop();

    assert.deepEqual(launcher.killOrder, ["api"]);
    assert.ok(events.some((event) => event.type === "service-stop-hook-failed" && event.name === "api"));
  });
});

test("aborts the health wait as soon as the process exits before it is healthy", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const signals: AbortSignal[] = [];
    const probe: HealthProbe = ({ signal }) =>
      new Promise<boolean>((resolve) => {
        if (signal !== undefined) {
          signals.push(signal);
          signal.addEventListener("abort", () => resolve(false), { once: true });
        }
      });
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", probe)],
      dataDir: directory,
      launcher,
      healthTimeoutMs: 5_000,
      healthIntervalMs: 1,
      restartBackoffMs: [1],
      maxRestarts: 3,
      stopTimeoutMs: 20,
      sleep: async () => undefined,
    });

    const startResult = supervisor.start().then(
      () => undefined,
      (error: unknown) => error,
    );
    await waitUntil(() => launcher.launches.length === 1);
    launcher.handles[0]?.crash();
    await waitUntil(() => launcher.launches.length === 2, 2_000);

    assert.equal(signals[0]?.aborted, true);

    await supervisor.stop();
    const error = await startResult;
    assert.ok(error instanceof SupervisorError);
  });
});

test("applies the canonical startup order to an unordered service list", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const supervisor = new ServiceSupervisor({
      services: [
        serviceSpec("web", async () => true),
        serviceSpec("postgres", async () => true),
        serviceSpec("api", async () => true),
      ],
      dataDir: directory,
      launcher,
    });

    await supervisor.start();
    assert.deepEqual(
      launcher.launches.map((spec) => spec.name),
      ["postgres", "api", "web"],
    );
    await supervisor.stop();
  });
});

test("emits log-error without log content when the log cannot be written", async () => {
  await withTemporaryDirectory(async (directory) => {
    const dataDir = join(directory, "not-a-directory");
    await writeFile(dataDir, "blocker");
    const launcher = new FakeLauncher();
    const events: SupervisorEvent[] = [];
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => true)],
      dataDir,
      launcher,
      onEvent: (event) => events.push(event),
    });

    await supervisor.start();
    launcher.handles[0]?.writeStdout("hola\n");
    await waitUntil(() => events.some((event) => event.type === "log-error"));

    const logError = events.find((event) => event.type === "log-error");
    assert.deepEqual(logError, { type: "log-error", name: "api" });
    await supervisor.stop();
  });
});

test("writes every service stream to data/logs and flushes on stop", async () => {
  await withTemporaryDirectory(async (directory) => {
    const launcher = new FakeLauncher();
    const supervisor = new ServiceSupervisor({
      services: [serviceSpec("api", async () => true)],
      dataDir: directory,
      launcher,
    });

    await supervisor.start();
    launcher.handles[0]?.writeStdout("listo\n");
    launcher.handles[0]?.writeStderr("aviso\n");
    await supervisor.stop();

    assert.equal(await readFile(join(directory, "logs", "api.log"), "utf8"), "listo\naviso\n");
  });
});

test("rotates service logs at the byte limit and keeps the configured file count", async () => {
  await withTemporaryDirectory(async (directory) => {
    const log = new RotatingLog({ directory, name: "api", maxBytes: 10, maxFiles: 3 });

    for (const chunk of ["1234567890", "abcde", "fghij", "klmno", "pqrst", "uvwxy"]) log.write(chunk);
    await log.flush();

    assert.deepEqual((await readdir(directory)).sort(), ["api.1.log", "api.2.log", "api.log"]);
    assert.equal(await readFile(join(directory, "api.log"), "utf8"), "uvwxy");
    assert.equal(await readFile(join(directory, "api.1.log"), "utf8"), "klmnopqrst");
    assert.equal(await readFile(join(directory, "api.2.log"), "utf8"), "abcdefghij");
  });
});

test("sortServiceSpecs follows the canonical order and keeps optional services last", () => {
  const specs = [
    serviceSpec("caddy", async () => true),
    serviceSpec("postgres", async () => true),
    serviceSpec("api", async () => true),
    serviceSpec("custom-extra", async () => true),
  ];

  const sorted = sortServiceSpecs(specs).map((spec) => spec.name);

  assert.deepEqual(sorted, ["postgres", "api", "caddy", "custom-extra"]);
  assert.equal(SERVICE_ORDER[SERVICE_ORDER.length - 1], "cloudflared");
});
