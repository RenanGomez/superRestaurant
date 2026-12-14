import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";

import { readInstallConfig } from "./config.js";
import {
  acquireInitLock,
  DEFAULT_INSTALL_PORTS,
  generateLocalCaAndServerCerts,
  initializeLocalHost,
  LocalInitError,
  type ClockPort,
  type HttpHealthCheckPort,
  type LocalInitOptions,
  type MigrationRunnerPort,
  type ProcessRunOptions,
  type ProcessRunner,
  type ProcessRunResult,
  type SpawnedProcess,
} from "./init.js";
import { readSecrets, type Protector } from "./secrets.js";
import { MigrationError } from "./migrate.js";

/**
 * Deterministic XOR protector for unit tests (never stores plaintext on disk).
 */
function createFakeProtector(): Protector {
  const mask = 0x5a;
  const xor = (input: Uint8Array): Uint8Array => {
    const out = new Uint8Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = input[i]! ^ mask;
    }
    return out;
  };
  return {
    async protect(plain: Uint8Array): Promise<Uint8Array> {
      return xor(plain);
    },
    async unprotect(blob: Uint8Array): Promise<Uint8Array> {
      return xor(blob);
    },
  };
}

interface RecordedCommand {
  readonly kind: "run" | "spawn";
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Record<string, string | undefined>;
  readonly stdin?: string;
}

class FakeClock implements ClockPort {
  private currentMs: number;

  public constructor(initialIso = "2026-12-02T12:00:00.000Z") {
    this.currentMs = Date.parse(initialIso);
  }

  public now(): Date {
    return new Date(this.currentMs);
  }

  public async sleep(ms: number): Promise<void> {
    this.currentMs += ms;
  }
}

interface FakeRunnerBehavior {
  failInitdbOnce?: boolean;
  failPostGotrueOnce?: boolean;
  gotrueExitsEarlyOnce?: boolean;
  createRoleStaysEnabled?: boolean;
}

class FakeProcessRunner implements ProcessRunner {
  public readonly commands: RecordedCommand[] = [];
  public readonly events: string[] = [];
  public gotrueStoppedCount = 0;
  public pgRunning = false;
  public dbCreated = false;
  private readonly behavior: FakeRunnerBehavior;

  public constructor(behavior: FakeRunnerBehavior = {}) {
    this.behavior = behavior;
  }

  public async run(
    command: string,
    args: readonly string[],
    options: ProcessRunOptions = {},
  ): Promise<ProcessRunResult> {
    this.commands.push({
      kind: "run",
      command,
      args: [...args],
      ...(options.env === undefined ? {} : { env: { ...options.env } }),
      ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
    });

    if (command === "fake-initdb") {
      const dataIdx = args.indexOf("-D");
      const pgDataDir = dataIdx >= 0 ? args[dataIdx + 1]! : "";
      await mkdir(pgDataDir, { recursive: true });
      if (this.behavior.failInitdbOnce) {
        this.behavior.failInitdbOnce = false;
        await writeFile(join(pgDataDir, "partial.tmp"), "incomplete", "utf8");
        this.events.push("initdb:fail");
        return { exitCode: 1, stdout: "", stderr: "simulated initdb failure" };
      }
      await writeFile(join(pgDataDir, "PG_VERSION"), "17\n", "utf8");
      this.events.push("initdb:ok");
      return { exitCode: 0, stdout: "", stderr: "" };
    }

    if (command === "fake-pg_ctl") {
      const action = args[args.length - 1];
      if (action === "status") {
        return { exitCode: this.pgRunning ? 0 : 3, stdout: "", stderr: "" };
      }
      if (action === "start") {
        this.pgRunning = true;
        this.events.push("pg:start");
      } else if (action === "stop") {
        this.pgRunning = false;
        this.events.push("pg:stop");
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    }

    if (command === "fake-psql") {
      const fileIdx = args.indexOf("-f");
      if (fileIdx >= 0) {
        const sqlFile = basename(args[fileIdx + 1]!);
        if (sqlFile === "00b-post-gotrue.sql" && this.behavior.failPostGotrueOnce) {
          this.behavior.failPostGotrueOnce = false;
          this.events.push(`psql:${sqlFile}:fail`);
          return { exitCode: 1, stdout: "", stderr: "simulated 00b failure" };
        }
        this.events.push(`psql:${sqlFile}`);
        return { exitCode: 0, stdout: "", stderr: "" };
      }

      const sql = options.stdin ?? "";
      if (sql.includes("SELECT rolcreaterole FROM")) {
        if (this.behavior.createRoleStaysEnabled) {
          this.events.push("psql:createrole-still-enabled");
          return { exitCode: 0, stdout: "t\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "f\n", stderr: "" };
      }
      if (sql.includes("SELECT 1 FROM pg_database")) {
        this.events.push("psql:check-db");
        return { exitCode: 0, stdout: this.dbCreated ? "1\n" : "\n", stderr: "" };
      }
      if (sql.includes("CREATE DATABASE")) {
        this.dbCreated = true;
        this.events.push("psql:create-db");
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (sql.includes("ALTER ROLE sr_api WITH PASSWORD")) {
        this.events.push("psql:set-passwords");
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (sql.includes("ALTER ROLE app_api WITH LOGIN PASSWORD")) {
        this.events.push("psql:app-api-login");
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (sql.includes("ALTER ROLE supabase_auth_admin NOCREATEROLE")) {
        this.events.push("psql:restore-nocreaterole");
        return { exitCode: 0, stdout: "", stderr: "" };
      }

      this.events.push("psql:other");
      return { exitCode: 0, stdout: "", stderr: "" };
    }

    return { exitCode: 0, stdout: "", stderr: "" };
  }

  public spawnBackground(
    command: string,
    args: readonly string[],
    options: ProcessRunOptions = {},
  ): SpawnedProcess {
    this.commands.push({
      kind: "spawn",
      command,
      args: [...args],
      ...(options.env === undefined ? {} : { env: { ...options.env } }),
    });
    this.events.push("gotrue:start");

    let exited = false;
    let code: number | null = null;
    if (this.behavior.gotrueExitsEarlyOnce) {
      this.behavior.gotrueExitsEarlyOnce = false;
      exited = true;
      code = 2;
      this.events.push("gotrue:exit-early");
    }

    return {
      pid: 42_424,
      hasExited: () => exited,
      exitCode: () => code,
      stop: async (): Promise<void> => {
        exited = true;
        code = code ?? 0;
        this.gotrueStoppedCount += 1;
        this.events.push("gotrue:stop");
      },
    };
  }
}

async function withWorkspace(
  run: (dirs: { rootDir: string; dataDir: string; bootstrapSqlDir: string }) => Promise<void>,
): Promise<void> {
  const rootDir = await mkdtemp(join(tmpdir(), "ol21-init-"));
  const dataDir = join(rootDir, "data");
  const bootstrapSqlDir = join(rootDir, "sql");
  await mkdir(bootstrapSqlDir, { recursive: true });
  await writeFile(join(bootstrapSqlDir, "00a-pre-gotrue.sql"), "-- 00a\n", "utf8");
  await writeFile(join(bootstrapSqlDir, "00b-post-gotrue.sql"), "-- 00b\n", "utf8");
  await writeFile(join(bootstrapSqlDir, "01-storage-shim.sql"), "-- 01\n", "utf8");
  try {
    await run({ rootDir, dataDir, bootstrapSqlDir });
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
}

function createOptions(
  dirs: { dataDir: string; bootstrapSqlDir: string },
  overrides: Partial<LocalInitOptions> & {
    runner?: FakeProcessRunner;
    clock?: FakeClock;
    protector?: Protector;
    migrationRunner?: MigrationRunnerPort;
    httpHealthCheck?: HttpHealthCheckPort;
    restrictedKeys?: string[];
    logs?: string[];
  } = {},
): LocalInitOptions {
  const runner = overrides.runner ?? new FakeProcessRunner();
  const clock = overrides.clock ?? new FakeClock();
  const protector = overrides.protector ?? createFakeProtector();
  const restrictedKeys = overrides.restrictedKeys ?? [];
  const logs = overrides.logs ?? [];
  const migrationRunner =
    overrides.migrationRunner ??
    {
      async migrate(): Promise<void> {
        runner.events.push("app:migrate");
      },
    };
  const httpHealthCheck =
    overrides.httpHealthCheck ??
    {
      async check(): Promise<boolean> {
        return true;
      },
    };

  return {
    dataDir: dirs.dataDir,
    bootstrapSqlDir: dirs.bootstrapSqlDir,
    binaries: {
      initdb: "fake-initdb",
      pgCtl: "fake-pg_ctl",
      psql: "fake-psql",
      gotrue: "fake-gotrue",
    },
    migrationRunner,
    protector,
    processRunner: runner,
    clock,
    httpHealthCheck,
    restrictKeyPermissions: async (keyPath: string): Promise<void> => {
      restrictedKeys.push(keyPath);
    },
    logger: (message: string): void => {
      logs.push(message);
    },
    ...overrides,
  };
}

test("generates a valid local X.509 v3 CA and localhost server certificate chain", () => {
  const now = new Date("2026-12-02T12:00:00.000Z");
  const certs = generateLocalCaAndServerCerts(now);

  const caCert = new X509Certificate(certs.caCertPem);
  const serverCert = new X509Certificate(certs.serverCertPem);

  assert.equal(caCert.ca, true);
  assert.equal(serverCert.ca, false);
  assert.equal(serverCert.verify(caCert.publicKey), true);
  assert.equal(serverCert.issuer, caCert.subject);
  assert.equal(serverCert.checkHost("localhost"), "localhost");
  assert.equal(serverCert.checkIP("127.0.0.1"), "127.0.0.1");
  assert.equal(serverCert.checkHost("example.com"), undefined);
});

test("runs full two-phase init in strict order, encrypts secrets, restricts keys, and leaves no secrets in plaintext", async () => {
  await withWorkspace(async (dirs) => {
    const runner = new FakeProcessRunner();
    const protector = createFakeProtector();
    const restrictedKeys: string[] = [];
    const logs: string[] = [];
    let healthPolls = 0;

    const options = createOptions(dirs, {
      runner,
      protector,
      restrictedKeys,
      logs,
      httpHealthCheck: {
        async check(url: string): Promise<boolean> {
          assert.equal(url, `http://127.0.0.1:${DEFAULT_INSTALL_PORTS.auth}/health`);
          healthPolls += 1;
          return healthPolls >= 2;
        },
      },
    });

    const result = await initializeLocalHost(options);

    assert.equal(result.alreadyInitialized, false);
    assert.equal(result.resumedFromPhase, undefined);
    assert.deepEqual(result.config.ports, DEFAULT_INSTALL_PORTS);
    assert.equal(result.config.deploymentMode, "local");
    assert.equal(healthPolls, 2);
    assert.equal(runner.pgRunning, false);
    assert.equal(runner.gotrueStoppedCount, 1);

    // Exact execution sequence: initdb -> pg start -> 00a -> passwords -> GoTrue -> 00b -> 01-storage-shim -> app migrate -> pg stop
    assert.deepEqual(runner.events, [
      "initdb:ok",
      "pg:start",
      "psql:check-db",
      "psql:create-db",
      "psql:00a-pre-gotrue.sql",
      "psql:set-passwords",
      "gotrue:start",
      "gotrue:stop",
      "psql:00b-post-gotrue.sql",
      "psql:01-storage-shim.sql",
      "app:migrate",
      "psql:app-api-login",
      "pg:stop",
    ]);

    // Both CA and server private keys got restrictive permissions
    assert.deepEqual(restrictedKeys, [result.paths.caKeyPath, result.paths.serverKeyPath]);

    // pg_hba.conf is loopback-only + hostssl + scram-sha-256
    const pgHba = await readFile(join(result.paths.pgDataDir, "pg_hba.conf"), "utf8");
    assert.match(pgHba, /hostssl all all 127\.0\.0\.1\/32 scram-sha-256/u);
    assert.match(pgHba, /hostssl all all ::1\/128 scram-sha-256/u);
    assert.equal(pgHba.includes("0.0.0.0"), false);
    assert.equal(pgHba.includes("trust"), false);
    assert.equal(pgHba.includes("md5"), false);

    // postgresql.auto.conf enables TLS and loopback listener
    const pgAutoConf = await readFile(join(result.paths.pgDataDir, "postgresql.auto.conf"), "utf8");
    assert.match(pgAutoConf, /listen_addresses = '127\.0\.0\.1'/u);
    assert.match(pgAutoConf, /ssl = on/u);
    assert.match(pgAutoConf, /password_encryption = 'scram-sha-256'/u);

    // Temporary pwfile was removed
    const configEntries = await readdir(result.paths.configDir);
    assert.equal(
      configEntries.some((entry) => entry.includes(".pgpass")),
      false,
    );

    // Secrets are stored encrypted in secrets.dat and decrypt cleanly
    const secrets = await readSecrets(result.paths.secretsPath, protector);
    const secretValues = [
      secrets.jwtSecret!,
      secrets.postgresPassword!,
      secrets.srApiPassword!,
      secrets.supabaseAuthAdminPassword!,
      secrets.syncCursorSecret!,
    ];
    for (const secret of secretValues) {
      assert.ok(secret.length >= 32, "CSPRNG secret must have >= 32 chars");
    }

    const rawSecretsFile = await readFile(result.paths.secretsPath);
    const rawInstallConfig = await readFile(result.paths.installConfigPath, "utf8");
    const rawStateFile = await readFile(result.paths.statePath, "utf8");
    const allLogs = logs.join("\n");
    const allCliArgs = runner.commands.flatMap((c) => c.args).join("\n");

    for (const secret of secretValues) {
      assert.equal(rawSecretsFile.includes(Buffer.from(secret, "utf8")), false, "secrets.dat must not contain plaintext");
      assert.equal(rawInstallConfig.includes(secret), false, "install.json must not contain secrets");
      assert.equal(rawStateFile.includes(secret), false, ".init-state.json must not contain secrets");
      assert.equal(allLogs.includes(secret), false, "logs must not contain secrets");
      assert.equal(allCliArgs.includes(secret), false, "CLI arguments must not contain secrets");
    }

    // Verify LOGIN passwords were passed via psql stdin and GoTrue received its env secret
    const passwordCmd = runner.commands.find((c) => c.stdin?.includes("ALTER ROLE sr_api WITH PASSWORD"));
    assert.ok(passwordCmd);
    assert.ok(passwordCmd.stdin!.includes(secrets.srApiPassword!));
    assert.ok(passwordCmd.stdin!.includes(secrets.supabaseAuthAdminPassword!));

    const gotrueCmd = runner.commands.find((c) => c.kind === "spawn" && c.command === "fake-gotrue");
    assert.ok(gotrueCmd);
    assert.equal(gotrueCmd.env?.GOTRUE_JWT_SECRET, secrets.jwtSecret);
    assert.ok(gotrueCmd.env?.DATABASE_URL?.includes("supabase_auth_admin:"));
    assert.ok(gotrueCmd.env?.DATABASE_URL?.includes("sslmode=verify-full"));

    // install.json validates via readInstallConfig
    const diskConfig = await readInstallConfig(result.paths.installConfigPath);
    assert.deepEqual(diskConfig, result.config);

    // Second run is a clean idempotent no-op
    const secondRunner = new FakeProcessRunner();
    const secondResult = await initializeLocalHost(
      createOptions(dirs, {
        runner: secondRunner,
        protector,
      }),
    );
    assert.equal(secondResult.alreadyInitialized, true);
    assert.deepEqual(secondRunner.commands, []);
    assert.deepEqual(secondRunner.events, []);
  });
});

test("restores NOCREATEROLE on GoTrue failure and resumes cleanly on next init", async () => {
  await withWorkspace(async (dirs) => {
    const protector = createFakeProtector();
    const firstRunner = new FakeProcessRunner({ gotrueExitsEarlyOnce: true });

    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner: firstRunner, protector })),
      (error: unknown) => {
        assert.ok(error instanceof LocalInitError);
        assert.equal(error.code, "INIT_GOTRUE_MIGRATE_FAILED");
        assert.equal(error.phase, "gotrue_migrate");
        assert.match(error.message, /cuentas de usuario/u);
        return true;
      },
    );

    // Safety guard: NOCREATEROLE restored and PG stopped cleanly
    assert.ok(firstRunner.events.includes("psql:restore-nocreaterole"));
    assert.equal(firstRunner.pgRunning, false);
    assert.equal(firstRunner.gotrueStoppedCount, 1);

    const secretsBeforeRetry = await readSecrets(join(dirs.dataDir, "config", "secrets.dat"), protector);

    // Retry resumes from bootstrap_pre_gotrue without re-running initdb or regenerating secrets
    const retryRunner = new FakeProcessRunner();
    retryRunner.dbCreated = true;

    const retryResult = await initializeLocalHost(
      createOptions(dirs, { runner: retryRunner, protector }),
    );

    assert.equal(retryResult.alreadyInitialized, false);
    assert.equal(retryResult.resumedFromPhase, "bootstrap_pre_gotrue");
    assert.equal(retryRunner.events.includes("initdb:ok"), false);
    assert.deepEqual(retryRunner.events, [
      "pg:start",
      "psql:check-db",
      "psql:00a-pre-gotrue.sql",
      "psql:set-passwords",
      "gotrue:start",
      "gotrue:stop",
      "psql:00b-post-gotrue.sql",
      "psql:01-storage-shim.sql",
      "app:migrate",
      "psql:app-api-login",
      "pg:stop",
    ]);

    const secretsAfterRetry = await readSecrets(retryResult.paths.secretsPath, protector);
    assert.deepEqual(secretsAfterRetry, secretsBeforeRetry);
  });
});

test("cleans partial pgdata and recovers if initdb fails midway", async () => {
  await withWorkspace(async (dirs) => {
    const protector = createFakeProtector();
    const runner = new FakeProcessRunner({ failInitdbOnce: true });

    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner, protector })),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_POSTGRES_INIT_FAILED" &&
        error.phase === "postgres_init",
    );

    // Partial file and valid in-progress marker exist before retry
    const partialBefore = await readdir(join(dirs.dataDir, "pgdata"));
    assert.ok(partialBefore.includes("partial.tmp"));
    const stateBeforeRetry = JSON.parse(
      await readFile(join(dirs.dataDir, "config", ".init-state.json"), "utf8"),
    ) as { version: number; completedPhase: string; inProgressPhase?: string };
    assert.equal(stateBeforeRetry.version, 1);
    assert.equal(stateBeforeRetry.completedPhase, "secrets");
    assert.equal(stateBeforeRetry.inProgressPhase, "postgres_init");

    // Next init cleans partial pgdata and completes
    const result = await initializeLocalHost(createOptions(dirs, { runner, protector }));
    assert.equal(result.alreadyInitialized, false);
    assert.equal(result.resumedFromPhase, "secrets");

    const pgDataEntries = await readdir(result.paths.pgDataDir);
    assert.equal(pgDataEntries.includes("partial.tmp"), false);
    assert.ok(pgDataEntries.includes("PG_VERSION"));
    assert.ok(pgDataEntries.includes("pg_hba.conf"));

    const stateAfterRetry = JSON.parse(
      await readFile(result.paths.statePath, "utf8"),
    ) as { version: number; completedPhase: string; inProgressPhase?: string };
    assert.equal(stateAfterRetry.completedPhase, "completed");
    assert.equal(stateAfterRetry.inProgressPhase, undefined);
  });
});

test("resumes cleanly from app_migrations failure without repeating GoTrue or bootstrap", async () => {
  await withWorkspace(async (dirs) => {
    const protector = createFakeProtector();
    const firstRunner = new FakeProcessRunner();
    const logs: string[] = [];
    let migrateAttempts = 0;

    const flakyMigrator: MigrationRunnerPort = {
      async migrate(): Promise<void> {
        migrateAttempts += 1;
        if (migrateAttempts === 1) {
          throw new MigrationError("MIGRATION_EXECUTION_FAILED", "Migration failed", {
            file: "20260830000100_create_tenancy_memberships.sql",
            cause: { code: "42501", severity: "ERROR" },
          });
        }
        secondRunner.events.push("app:migrate");
      },
    };

    await assert.rejects(
      initializeLocalHost(
        createOptions(dirs, {
          runner: firstRunner,
          protector,
          logs,
          migrationRunner: flakyMigrator,
        }),
      ),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_APP_MIGRATIONS_FAILED" &&
        error.phase === "app_migrations" &&
        error.cause instanceof MigrationError &&
        (error.cause as MigrationError).file === "20260830000100_create_tenancy_memberships.sql",
    );

    const diagnostic = logs.find((line) => line.startsWith("Diagnostico de preparacion (app_migrations)"));
    assert.ok(diagnostic !== undefined);
    assert.match(diagnostic, /codigo=MIGRATION_EXECUTION_FAILED/u);
    assert.match(diagnostic, /archivo=20260830000100_create_tenancy_memberships\.sql/u);
    assert.match(diagnostic, /postgres=42501\/ERROR/u);
    assert.ok(!diagnostic.includes("super-secret"));

    assert.equal(firstRunner.pgRunning, false);

    const secondRunner = new FakeProcessRunner();
    const result = await initializeLocalHost(
      createOptions(dirs, {
        runner: secondRunner,
        protector,
        migrationRunner: flakyMigrator,
      }),
    );

    assert.equal(result.alreadyInitialized, false);
    assert.equal(result.resumedFromPhase, "bootstrap_post_gotrue");
    assert.deepEqual(secondRunner.events, ["pg:start", "app:migrate", "psql:app-api-login", "pg:stop"]);
  });
});

test("fails cleanly in Mexican Spanish when bootstrap SQL files are missing or state is corrupted with existing install.json", async () => {
  await withWorkspace(async (dirs) => {
    await rm(join(dirs.bootstrapSqlDir, "00b-post-gotrue.sql"));
    await assert.rejects(
      initializeLocalHost(createOptions(dirs)),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_MISSING_BOOTSTRAP_SQL" &&
        error.message.includes("instalador"),
    );
  });

  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    await mkdir(configDir, { recursive: true });
    await writeFile(join(configDir, "install.json"), "{}\n", "utf8");
    await writeFile(join(configDir, ".init-state.json"), "not-valid-json", "utf8");

    await assert.rejects(
      initializeLocalHost(createOptions(dirs)),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_STATE_CORRUPTED" &&
        error.message.includes("Respalda tus datos"),
    );
  });

  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    const pgDataDir = join(dirs.dataDir, "pgdata");
    await mkdir(configDir, { recursive: true });
    await mkdir(pgDataDir, { recursive: true });
    await writeFile(join(configDir, "install.json"), "{}\n", "utf8");
    await writeFile(join(pgDataDir, "sentinel.txt"), "keep", "utf8");

    await assert.rejects(
      initializeLocalHost(createOptions(dirs)),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_STATE_CORRUPTED" &&
        error.message.includes("Respalda tus datos"),
    );

    const pgDataEntries = await readdir(pgDataDir);
    assert.ok(pgDataEntries.includes("sentinel.txt"));
  });
});

test("fails closed and preserves non-empty pgdata when state marker is missing and install.json does not exist", async () => {
  await withWorkspace(async (dirs) => {
    const pgDataDir = join(dirs.dataDir, "pgdata");
    await mkdir(pgDataDir, { recursive: true });
    await writeFile(join(pgDataDir, "PG_VERSION"), "17\n", "utf8");
    await writeFile(join(pgDataDir, "existing-data.txt"), "do-not-delete", "utf8");

    const runner = new FakeProcessRunner();
    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner })),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_STATE_CORRUPTED" &&
        error.message.includes("no se borró") &&
        error.message.includes("Respalda tus datos"),
    );

    assert.deepEqual(runner.commands, []);
    const pgDataEntries = await readdir(pgDataDir);
    assert.ok(pgDataEntries.includes("PG_VERSION"));
    assert.ok(pgDataEntries.includes("existing-data.txt"));
    assert.equal(await readFile(join(pgDataDir, "existing-data.txt"), "utf8"), "do-not-delete");
  });
});

test("fails closed and preserves non-empty pgdata when state marker is corrupted or lacks in-progress proof (without install.json)", async () => {
  // Case 1: Invalid JSON in .init-state.json without install.json
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    const pgDataDir = join(dirs.dataDir, "pgdata");
    await mkdir(configDir, { recursive: true });
    await mkdir(pgDataDir, { recursive: true });
    await writeFile(join(configDir, ".init-state.json"), "{corrupt-json", "utf8");
    await writeFile(join(pgDataDir, "PG_VERSION"), "17\n", "utf8");
    await writeFile(join(pgDataDir, "existing-data.txt"), "keep-me", "utf8");

    const runner = new FakeProcessRunner();
    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner })),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_STATE_CORRUPTED" &&
        error.message.includes("no se borró") &&
        error.message.includes("Respalda tus datos"),
    );

    assert.deepEqual(runner.commands, []);
    const pgDataEntries = await readdir(pgDataDir);
    assert.ok(pgDataEntries.includes("PG_VERSION"));
    assert.ok(pgDataEntries.includes("existing-data.txt"));
    assert.equal(await readFile(join(pgDataDir, "existing-data.txt"), "utf8"), "keep-me");
  });

  // Case 2: Valid JSON with invalid schema in .init-state.json without install.json
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    const pgDataDir = join(dirs.dataDir, "pgdata");
    await mkdir(configDir, { recursive: true });
    await mkdir(pgDataDir, { recursive: true });
    await writeFile(
      join(configDir, ".init-state.json"),
      JSON.stringify({
        version: 1,
        completedPhase: "secrets",
        inProgressPhase: "invalid_phase",
        updatedAt: "2026-12-02T12:00:00.000Z",
      }),
      "utf8",
    );
    await writeFile(join(pgDataDir, "PG_VERSION"), "17\n", "utf8");

    const runner = new FakeProcessRunner();
    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner })),
      (error: unknown) => error instanceof LocalInitError && error.code === "INIT_STATE_CORRUPTED",
    );

    assert.deepEqual(runner.commands, []);
    const pgDataEntries = await readdir(pgDataDir);
    assert.ok(pgDataEntries.includes("PG_VERSION"));
  });

  // Case 3: Valid marker at completedPhase=secrets WITHOUT inProgressPhase=postgres_init and non-empty pgdata
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    const pgDataDir = join(dirs.dataDir, "pgdata");
    await mkdir(configDir, { recursive: true });
    await mkdir(pgDataDir, { recursive: true });
    await writeFile(
      join(configDir, ".init-state.json"),
      JSON.stringify({
        version: 1,
        completedPhase: "secrets",
        updatedAt: "2026-12-02T12:00:00.000Z",
      }),
      "utf8",
    );
    await writeFile(join(pgDataDir, "PG_VERSION"), "17\n", "utf8");

    const runner = new FakeProcessRunner();
    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner })),
      (error: unknown) => error instanceof LocalInitError && error.code === "INIT_STATE_CORRUPTED",
    );

    assert.deepEqual(runner.commands, []);
    const pgDataEntries = await readdir(pgDataDir);
    assert.ok(pgDataEntries.includes("PG_VERSION"));
  });
});

test("cleans pgdata and retries initdb only when a valid in-progress postgres_init marker is present", async () => {
  await withWorkspace(async (dirs) => {
    const protector = createFakeProtector();
    const failRunner = new FakeProcessRunner({ failInitdbOnce: true });

    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner: failRunner, protector })),
      (error: unknown) =>
        error instanceof LocalInitError &&
        error.code === "INIT_POSTGRES_INIT_FAILED" &&
        error.phase === "postgres_init",
    );

    const statePath = join(dirs.dataDir, "config", ".init-state.json");
    const pgDataDir = join(dirs.dataDir, "pgdata");

    const marker = JSON.parse(await readFile(statePath, "utf8")) as {
      version: number;
      completedPhase: string;
      inProgressPhase?: string;
    };
    assert.equal(marker.version, 1);
    assert.equal(marker.completedPhase, "secrets");
    assert.equal(marker.inProgressPhase, "postgres_init");
    assert.ok((await readdir(pgDataDir)).includes("partial.tmp"));

    const retryRunner = new FakeProcessRunner();
    const result = await initializeLocalHost(createOptions(dirs, { runner: retryRunner, protector }));

    assert.equal(result.alreadyInitialized, false);
    assert.equal(result.resumedFromPhase, "secrets");
    assert.ok(retryRunner.events.includes("initdb:ok"));
    const entriesAfter = await readdir(pgDataDir);
    assert.equal(entriesAfter.includes("partial.tmp"), false);
    assert.ok(entriesAfter.includes("PG_VERSION"));
    assert.ok(entriesAfter.includes("pg_hba.conf"));
  });
});

test("disables statement logging in the same session before sending LOGIN role passwords", async () => {
  await withWorkspace(async (dirs) => {
    const runner = new FakeProcessRunner();
    await initializeLocalHost(createOptions(dirs, { runner }));

    const passwordCmd = runner.commands.find((c) => c.stdin?.includes("ALTER ROLE sr_api WITH PASSWORD"));
    assert.ok(passwordCmd);
    const sql = passwordCmd.stdin!;
    const minErrorIdx = sql.indexOf("SET log_min_error_statement = panic;");
    const logStatementIdx = sql.indexOf("SET log_statement = 'none';");
    const firstAlterIdx = sql.indexOf("ALTER ROLE");
    assert.ok(minErrorIdx >= 0, "log_min_error_statement must be silenced");
    assert.ok(logStatementIdx >= 0, "log_statement must be disabled");
    assert.ok(minErrorIdx < firstAlterIdx, "SET log_min_error_statement must precede the first password statement");
    assert.ok(logStatementIdx < firstAlterIdx, "SET log_statement must precede the first password statement");
  });
});

test("instance lock: fails closed when a live process holds .init.lock and keeps the lock untouched", async () => {
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    await mkdir(configDir, { recursive: true });
    const lockPath = join(configDir, ".init.lock");
    await writeFile(lockPath, JSON.stringify({ pid: 4242 }), "utf8");

    const runner = new FakeProcessRunner();
    const checkedPids: number[] = [];
    await assert.rejects(
      initializeLocalHost(
        createOptions(dirs, {
          runner,
          isProcessAlive: (pid: number) => {
            checkedPids.push(pid);
            return true;
          },
        }),
      ),
      (error: unknown) => {
        assert.ok(error instanceof LocalInitError);
        assert.equal(error.code, "INIT_ALREADY_RUNNING");
        assert.match(error.message, /otra preparación/u);
        return true;
      },
    );
    assert.deepEqual(checkedPids, [4242]);
    assert.deepEqual(runner.commands, []);
    const kept = JSON.parse(await readFile(lockPath, "utf8")) as { pid: number };
    assert.equal(kept.pid, 4242);
  });
});

test("instance lock: fails closed on unreadable lock content", async () => {
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    await mkdir(configDir, { recursive: true });
    await writeFile(join(configDir, ".init.lock"), "not-json", "utf8");

    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { isProcessAlive: () => false })),
      (error: unknown) => error instanceof LocalInitError && error.code === "INIT_ALREADY_RUNNING",
    );
  });
});

test("instance lock: replaces a stale lock from a dead pid and releases it on failure and on success", async () => {
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    await mkdir(configDir, { recursive: true });
    const lockPath = join(configDir, ".init.lock");
    await writeFile(lockPath, JSON.stringify({ pid: 4242 }), "utf8");

    const protector = createFakeProtector();
    const firstRunner = new FakeProcessRunner({ gotrueExitsEarlyOnce: true });
    await assert.rejects(
      initializeLocalHost(
        createOptions(dirs, { runner: firstRunner, protector, isProcessAlive: () => false }),
      ),
      (error: unknown) => error instanceof LocalInitError && error.code === "INIT_GOTRUE_MIGRATE_FAILED",
    );
    assert.equal((await readdir(configDir)).includes(".init.lock"), false, "lock released after failure");

    const secondRunner = new FakeProcessRunner();
    secondRunner.dbCreated = true;
    let lockContent = "";
    await initializeLocalHost(
      createOptions(dirs, {
        runner: secondRunner,
        protector,
        isProcessAlive: () => false,
        httpHealthCheck: {
          async check(): Promise<boolean> {
            lockContent = await readFile(lockPath, "utf8");
            return true;
          },
        },
      }),
    );
    const held = JSON.parse(lockContent) as { pid: number };
    assert.equal(held.pid, process.pid, "lock holds the current pid while running");
    assert.equal((await readdir(configDir)).includes(".init.lock"), false, "lock released after success");
  });
});

test("instance lock: two claimants racing on the same stale lock yield exactly one owner", async () => {
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    await mkdir(configDir, { recursive: true });
    const lockPath = join(configDir, ".init.lock");
    // Dead holder is pid 4242; the current process counts as alive.
    const isAlive = (pid: number): boolean => pid === process.pid;

    for (let round = 0; round < 25; round += 1) {
      await writeFile(lockPath, JSON.stringify({ pid: 4242 }), "utf8");
      const results = await Promise.allSettled([
        acquireInitLock(configDir, isAlive),
        acquireInitLock(configDir, isAlive),
      ]);
      const winners = results.filter((r) => r.status === "fulfilled");
      const losers = results.filter((r) => r.status === "rejected");
      assert.equal(winners.length, 1, `round ${round}: exactly one owner`);
      assert.equal(losers.length, 1);
      const reason = (losers[0] as PromiseRejectedResult).reason as unknown;
      assert.ok(reason instanceof LocalInitError && reason.code === "INIT_ALREADY_RUNNING");
      assert.deepEqual(
        (await readdir(configDir)).filter((e) => e.startsWith(".init.lock")),
        [".init.lock"],
        "no stale leftovers",
      );
      await (winners[0] as PromiseFulfilledResult<() => Promise<void>>).value();
      assert.equal((await readdir(configDir)).includes(".init.lock"), false);
    }
  });
});

test("instance lock: release does not delete a lock owned by another pid", async () => {
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    const release = await acquireInitLock(configDir, () => false);
    const lockPath = join(configDir, ".init.lock");
    await writeFile(lockPath, JSON.stringify({ pid: 9999 }), "utf8");

    await release();
    const kept = JSON.parse(await readFile(lockPath, "utf8")) as { pid: number };
    assert.equal(kept.pid, 9999);
  });
});

test("fails with INIT_BOOTSTRAP_POST_FAILED and restores NOCREATEROLE if supabase_auth_admin keeps CREATEROLE after 00b", async () => {
  await withWorkspace(async (dirs) => {
    const runner = new FakeProcessRunner({ createRoleStaysEnabled: true });
    await assert.rejects(
      initializeLocalHost(createOptions(dirs, { runner })),
      (error: unknown) => {
        assert.ok(error instanceof LocalInitError);
        assert.equal(error.code, "INIT_BOOTSTRAP_POST_FAILED");
        assert.equal(error.phase, "bootstrap_post_gotrue");
        return true;
      },
    );
    const events = runner.events;
    assert.ok(events.indexOf("psql:createrole-still-enabled") > events.indexOf("psql:00b-post-gotrue.sql"));
    assert.equal(events.includes("psql:01-storage-shim.sql"), false);
    assert.equal(events.includes("app:migrate"), false);
    assert.ok(events.includes("psql:restore-nocreaterole"));
    assert.equal(runner.pgRunning, false);
  });
});

test("stops a stale PostgreSQL left running by a dead supervisor before starting the temporary server", async () => {
  await withWorkspace(async (dirs) => {
    const runner = new FakeProcessRunner();
    runner.pgRunning = true;
    await initializeLocalHost(createOptions(dirs, { runner }));

    const statusCalls = runner.commands.filter(
      (c) => c.command === "fake-pg_ctl" && c.args[c.args.length - 1] === "status",
    );
    assert.equal(statusCalls.length, 1);
    const events = runner.events;
    assert.ok(events.indexOf("pg:stop") >= 0 && events.indexOf("pg:stop") < events.indexOf("pg:start"));
    assert.equal(events.filter((e) => e === "pg:start").length, 1);
    assert.equal(runner.pgRunning, false);
  });
});

test("shreds orphaned pg password files in configDir at init start without touching other files", async () => {
  await withWorkspace(async (dirs) => {
    const configDir = join(dirs.dataDir, "config");
    await mkdir(configDir, { recursive: true });
    await writeFile(join(configDir, ".pgpass-1234-abcd.tmp"), "leaked-orphan-password", "utf8");
    await writeFile(join(configDir, ".pgpass-1234-abcd.tmp.1234.efgh.tmp"), "leaked-orphan-password", "utf8");
    await writeFile(join(configDir, "keep-me.txt"), "keep", "utf8");

    const result = await initializeLocalHost(createOptions(dirs));
    const entries = await readdir(result.paths.configDir);
    assert.equal(entries.some((entry) => entry.includes(".pgpass")), false);
    assert.ok(entries.includes("keep-me.txt"));
  });
});
