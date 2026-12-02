import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BackupError,
  computeNextBackupDelayMs,
  createDailyBackupScheduler,
  createMigrationBackupPort,
  formatBackupFilename,
  parseBackupFilename,
  restoreVerify,
  rotateBackups,
  runBackup,
  type BackupProcessRunOptions,
  type BackupProcessRunResult,
  type BackupProcessRunner,
  type BackupTimerPort,
} from "./backup.js";
import { writeInstallConfig, type InstallConfig } from "./config.js";
import { writeSecrets, type Protector } from "./secrets.js";

const SECRET_PASSWORD = "pg-super-secret-password-987654321!";

const fakeProtector: Protector = {
  async protect(plain: Uint8Array): Promise<Uint8Array> {
    return Buffer.from(Buffer.from(plain).map((byte) => byte ^ 0x5a));
  },
  async unprotect(blob: Uint8Array): Promise<Uint8Array> {
    return Buffer.from(Buffer.from(blob).map((byte) => byte ^ 0x5a));
  },
};

interface RecordedCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: BackupProcessRunOptions | undefined;
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "ol25-backup-"));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function setupFixture(
  rootDir: string,
  options: { externalDir?: string; backupHour?: number; password?: string } = {},
): Promise<{
  config: InstallConfig;
  installConfigPath: string;
  secretsPath: string;
  backupsDir: string;
  caCertPath: string;
}> {
  const dataDir = join(rootDir, "data");
  const configDir = join(dataDir, "config");
  const backupsDir = join(dataDir, "backups");
  const caDir = join(dataDir, "ca");
  const installConfigPath = join(configDir, "install.json");
  const secretsPath = join(configDir, "secrets.dat");
  const caCertPath = join(caDir, "root.crt");

  await mkdir(configDir, { recursive: true });
  await mkdir(backupsDir, { recursive: true });
  await mkdir(caDir, { recursive: true });
  await writeFile(caCertPath, "FAKE-CA-CERT\n", "utf8");

  const config: InstallConfig = {
    deploymentMode: "local",
    ports: { web: 8443, api: 8444, kds: 8445, auth: 9999, postgres: 54322, gateway: 8440 },
    dataDir,
    corsOrigins: ["https://localhost:8443"],
    backup: {
      hour: options.backupHour ?? 3,
      ...(options.externalDir === undefined ? {} : { externalDir: options.externalDir }),
    },
  };

  await writeInstallConfig(installConfigPath, config);
  await writeSecrets(
    secretsPath,
    { postgresPassword: options.password ?? SECRET_PASSWORD },
    fakeProtector,
  );

  return { config, installConfigPath, secretsPath, backupsDir, caCertPath };
}

function getFlagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1 || index + 1 >= args.length) return undefined;
  return args[index + 1];
}

const BIN = { pgDump: "/bin/pg_dump", pgRestore: "/bin/pg_restore" } as const;

/** Fake pg_dump (writes -f) plus fake `pg_restore --list` (configurable exit code). */
function dumpRunner(
  content: string,
  options: { calls?: RecordedCall[]; listExit?: number; onDump?: () => Promise<void> } = {},
): BackupProcessRunner {
  return {
    async run(command, args, runOptions): Promise<BackupProcessRunResult> {
      options.calls?.push({ command, args, options: runOptions });
      if (command === "/bin/pg_restore") {
        assert.equal(args[0], "--list");
        return { exitCode: options.listExit ?? 0, stdout: "", stderr: options.listExit ? "corrupt archive" : "" };
      }
      const outPath = getFlagValue(args, "-f");
      assert.ok(outPath, "expected -f output path");
      await options.onDump?.();
      await writeFile(outPath, content, "utf8");
      return { exitCode: 0, stdout: "", stderr: "" };
    },
  };
}

test("formats and parses backup filenames deterministically and rejects invalid names", () => {
  const timestamp = new Date(2026, 11, 2, 3, 5, 9);
  const dailyName = formatBackupFilename(timestamp, "daily");
  assert.equal(dailyName, "superrestaurant-20261202-030509-daily.dump");

  const preMigrateName = formatBackupFilename(timestamp, "pre-migrate", 2);
  assert.equal(preMigrateName, "superrestaurant-20261202-030509-pre-migrate-2.dump");

  const parsed = parseBackupFilename(dailyName);
  assert.ok(parsed !== null);
  assert.equal(parsed.reason, "daily");
  assert.equal(parsed.dateKey, "2026-12-02");
  assert.equal(parsed.isoWeekKey, "2026-W49");
  assert.equal(parsed.sequence, 0);

  const parsedSeq = parseBackupFilename(preMigrateName);
  assert.ok(parsedSeq !== null);
  assert.equal(parsedSeq.reason, "pre-migrate");
  assert.equal(parsedSeq.sequence, 2);

  assert.equal(parseBackupFilename("not-a-backup.dump"), null);
  assert.equal(parseBackupFilename(".tmp-123-abc.dump"), null);
  assert.equal(parseBackupFilename("superrestaurant-20260230-030000-daily.dump"), null);
  assert.equal(parseBackupFilename("superrestaurant-20261202-030000-unknown.dump"), null);
});

test("rotates backups keeping 14 daily + 8 weekly and ignoring unrelated files", async () => {
  await withTempDir(async (dir) => {
    const now = new Date(2026, 11, 2, 3, 0, 0);

    // Create 100 consecutive daily backups (days 0..99 before `now`)
    for (let daysAgo = 0; daysAgo < 100; daysAgo += 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 3, 0, 0);
      await writeFile(join(dir, formatBackupFilename(date, "daily")), `dump-${daysAgo}`, "utf8");
    }
    // Unrelated file must never be deleted
    await writeFile(join(dir, "notes.txt"), "keep me", "utf8");

    const result = await rotateBackups(dir, now);

    assert.equal(result.keptDaily.length, 14);
    assert.equal(result.keptWeekly.length, 8);
    assert.equal(result.deleted.length, 78);

    const remaining = await readdir(dir);
    assert.equal(remaining.length, 23); // 14 daily + 8 weekly + notes.txt
    assert.ok(remaining.includes("notes.txt"));

    // Verify all 14 most recent days are present
    for (let daysAgo = 0; daysAgo < 14; daysAgo += 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 3, 0, 0);
      assert.ok(remaining.includes(formatBackupFilename(date, "daily")));
    }

    // Verify weekly backups are distinct ISO weeks older than 14 days
    const weeklyWeeks = new Set(result.keptWeekly.map((name) => parseBackupFilename(name)?.isoWeekKey));
    assert.equal(weeklyWeeks.size, 8);
  });
});

test("runBackup runs pg_dump -Fc with PGPASSWORD only in env, copies to externalDir, and rotates", async () => {
  await withTempDir(async (dir) => {
    const externalDir = join(dir, "usb-backups");
    await mkdir(externalDir, { recursive: true });
    const fixture = await setupFixture(dir, { externalDir });
    const now = new Date(2026, 11, 2, 3, 0, 0);

    // Seed 16 older daily backups (days 1..16 ago)
    for (let daysAgo = 1; daysAgo <= 16; daysAgo += 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 3, 0, 0);
      await writeFile(join(fixture.backupsDir, formatBackupFilename(date, "daily")), "old", "utf8");
    }

    const calls: RecordedCall[] = [];
    const runner = dumpRunner("PGDMP-custom-format-payload", { calls });

    const logs: string[] = [];
    const result = await runBackup("daily", {
      installConfigPath: fixture.installConfigPath,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => now },
      logger: (line) => logs.push(line),
    });

    assert.equal(result.reason, "daily");
    assert.equal(result.filename, "superrestaurant-20261202-030000-daily.dump");
    assert.equal(result.sizeBytes, Buffer.byteLength("PGDMP-custom-format-payload", "utf8"));
    assert.equal(result.externalCopy.copied, true);
    assert.equal(result.externalCopy.path, join(externalDir, result.filename));
    assert.equal(await readFile(result.path, "utf8"), "PGDMP-custom-format-payload");
    assert.equal(await readFile(result.externalCopy.path!, "utf8"), "PGDMP-custom-format-payload");

    // Verify pg_dump invocation contract & security
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.command, "/bin/pg_restore");
    assert.deepEqual(calls[1]!.args, ["--list", result.path]);
    assert.equal(result.verification, "list");
    const call = calls[0]!;
    assert.equal(call.command, "/bin/pg_dump");
    assert.ok(call.args.includes("-Fc"));
    assert.equal(getFlagValue(call.args, "-h"), "127.0.0.1");
    assert.equal(getFlagValue(call.args, "-p"), "54322");
    assert.equal(getFlagValue(call.args, "-U"), "postgres");
    assert.equal(getFlagValue(call.args, "-d"), "superrestaurant");
    assert.equal(call.options?.env?.PGPASSWORD, SECRET_PASSWORD);
    assert.equal(call.options?.env?.PGSSLMODE, "verify-full");
    assert.equal(call.options?.env?.PGSSLROOTCERT, fixture.caCertPath);

    // Password must never appear in argv or logs
    assert.equal(call.args.join(" ").includes(SECRET_PASSWORD), false);
    assert.equal(logs.join("\n").includes(SECRET_PASSWORD), false);

    // Rotation ran after success: 14 daily kept, older 3 days (14,15,16 ago) collapsed to weekly
    assert.equal(result.rotation.keptDaily.length, 14);
    assert.ok(result.rotation.deleted.length >= 1);
  });
});

test("runBackup skips external copy gracefully when externalDir does not exist", async () => {
  await withTempDir(async (dir) => {
    const missingExternal = join(dir, "unplugged-usb");
    const fixture = await setupFixture(dir, { externalDir: missingExternal });
    const now = new Date(2026, 11, 2, 10, 15, 0);

    const runner = dumpRunner("PGDMP-ok");

    const port = createMigrationBackupPort({
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => now },
    });

    await port.backupBeforeMigrate();

    const files = await readdir(fixture.backupsDir);
    assert.deepEqual(files, ["superrestaurant-20261202-101500-pre-migrate.dump"]);

    const manual = await runBackup("manual", {
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => now },
    });
    assert.equal(manual.externalCopy.copied, false);
    assert.equal(manual.externalCopy.skippedReason, "external_dir_missing");
  });
});

test("pg_dump failure never deletes previous backups, cleans temp file, and never leaks secrets", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const now = new Date(2026, 11, 2, 3, 0, 0);

    // Seed 25 existing backups (normally rotation would delete some)
    const seeded: string[] = [];
    for (let daysAgo = 1; daysAgo <= 25; daysAgo += 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 3, 0, 0);
      const name = formatBackupFilename(date, "daily");
      seeded.push(name);
      await writeFile(join(fixture.backupsDir, name), `existing-${daysAgo}`, "utf8");
    }

    const runner: BackupProcessRunner = {
      async run(_command, args): Promise<BackupProcessRunResult> {
        const outPath = getFlagValue(args, "-f")!;
        await writeFile(outPath, "partial-corrupt-data", "utf8");
        return {
          exitCode: 1,
          stdout: "",
          stderr: `pg_dump: error: password=${SECRET_PASSWORD} raw ${SECRET_PASSWORD} Bearer tok_abc123`,
        };
      },
    };

    const logs: string[] = [];
    let thrown: unknown;
    try {
      await runBackup("daily", {
        config: fixture.config,
        binaries: BIN,
        protector: fakeProtector,
        processRunner: runner,
        clock: { now: () => now },
        logger: (line) => logs.push(line),
      });
    } catch (error) {
      thrown = error;
    }

    assert.ok(thrown instanceof BackupError);
    assert.equal(thrown.code, "BACKUP_PG_DUMP_FAILED");
    assert.equal(thrown.message.includes(SECRET_PASSWORD), false);
    assert.equal(thrown.message.includes("tok_abc123"), false);

    // Logs must redact both raw password and key=value / Bearer tokens
    const joinedLogs = logs.join("\n");
    assert.ok(joinedLogs.length > 0);
    assert.equal(joinedLogs.includes(SECRET_PASSWORD), false);
    assert.equal(joinedLogs.includes("tok_abc123"), false);
    assert.ok(joinedLogs.includes("[REDACTED]"));

    // Every single pre-existing backup must still be intact, and no .tmp files left behind
    const remaining = (await readdir(fixture.backupsDir)).sort();
    assert.deepEqual(remaining, [...seeded].sort());
  });
});

test("restoreVerify restores into temporary database, compares table counts, and always drops temp DB", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const dumpPath = join(fixture.backupsDir, "superrestaurant-20261202-030000-daily.dump");
    await writeFile(dumpPath, "PGDMP-valid", "utf8");

    const calls: RecordedCall[] = [];
    const runner: BackupProcessRunner = {
      async run(command, args, options): Promise<BackupProcessRunResult> {
        calls.push({ command, args, options });
        if (command === "/bin/psql") {
          const db = getFlagValue(args, "-d");
          const sql = options?.stdin ?? "";
          if (sql.includes("CREATE DATABASE") || sql.includes("DROP DATABASE")) {
            return { exitCode: 0, stdout: "", stderr: "" };
          }
          if (db === "superrestaurant") {
            return { exitCode: 0, stdout: "public.orders|42\npublic.payments|40\n", stderr: "" };
          }
          return { exitCode: 0, stdout: "public.orders|42\npublic.payments|40\n", stderr: "" };
        }
        if (command === "/bin/pg_restore") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        throw new Error(`Unexpected command ${command}`);
      },
    };

    const result = await restoreVerify(dumpPath, {
      config: fixture.config,
      binaries: { pgDump: "/bin/pg_dump", pgRestore: "/bin/pg_restore", psql: "/bin/psql" },
      protector: fakeProtector,
      processRunner: runner,
      expectedCounts: { "public.orders": 42, "public.payments": 40 },
    });

    assert.equal(result.valid, true);
    assert.equal(result.tablesChecked, 2);
    assert.deepEqual(result.mismatches, []);
    assert.deepEqual(result.expectedCounts, { "public.orders": 42, "public.payments": 40 });
    assert.deepEqual(result.actualCounts, { "public.orders": 42, "public.payments": 40 });
    assert.match(result.tempDatabase, /^sr_verify_[a-f0-9]{16}$/u);

    // Lifecycle (expected counts come from the dump, never from the live DB):
    // CREATE DATABASE -> pg_restore -> temp counts -> DROP DATABASE
    assert.equal(calls.length, 4);
    assert.ok(calls.every((call) => getFlagValue(call.args, "-d") !== "superrestaurant"));
    assert.ok(calls[0]!.options?.stdin?.includes(`CREATE DATABASE ${result.tempDatabase};`));
    assert.equal(calls[1]!.command, "/bin/pg_restore");
    assert.equal(getFlagValue(calls[1]!.args, "-d"), result.tempDatabase);
    assert.ok(calls[1]!.args.includes("--exit-on-error"));
    assert.ok(calls[3]!.options?.stdin?.includes(`DROP DATABASE IF EXISTS ${result.tempDatabase} WITH (FORCE);`));

    // Password only in env, never in argv
    for (const call of calls) {
      assert.equal(call.options?.env?.PGPASSWORD, SECRET_PASSWORD);
      assert.equal(call.args.join(" ").includes(SECRET_PASSWORD), false);
    }
  });
});

test("restoreVerify reports mismatches as invalid and still drops temp DB on mismatch or pg_restore failure", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const dumpPath = join(fixture.backupsDir, "superrestaurant-20261202-030000-daily.dump");
    await writeFile(dumpPath, "PGDMP-mismatch", "utf8");

    // Case 1: count mismatch -> valid = false and temp DB dropped
    const dropSqls: string[] = [];
    const mismatchRunner: BackupProcessRunner = {
      async run(command, args, options): Promise<BackupProcessRunResult> {
        if (command === "/bin/psql") {
          const sql = options?.stdin ?? "";
          if (sql.includes("DROP DATABASE")) {
            dropSqls.push(sql);
            return { exitCode: 0, stdout: "", stderr: "" };
          }
          if (sql.includes("CREATE DATABASE")) {
            return { exitCode: 0, stdout: "", stderr: "" };
          }
          const db = getFlagValue(args, "-d");
          if (db === "superrestaurant") {
            return { exitCode: 0, stdout: "public.orders|42\npublic.payments|40\n", stderr: "" };
          }
          return { exitCode: 0, stdout: "public.orders|41\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const mismatchResult = await restoreVerify(dumpPath, {
      config: fixture.config,
      binaries: { pgDump: "/bin/pg_dump", pgRestore: "/bin/pg_restore", psql: "/bin/psql" },
      protector: fakeProtector,
      processRunner: mismatchRunner,
      expectedCounts: { "public.orders": 42, "public.payments": 40 },
    });

    assert.equal(mismatchResult.valid, false);
    assert.deepEqual(mismatchResult.mismatches, [
      { table: "public.orders", expected: 42, actual: 41 },
      { table: "public.payments", expected: 40, actual: null },
    ]);
    assert.equal(dropSqls.length, 1);

    // Case 2: pg_restore fails -> throws sanitized BackupError AND still drops temp DB
    const logs: string[] = [];
    const failingRunner: BackupProcessRunner = {
      async run(command, _args, options): Promise<BackupProcessRunResult> {
        if (command === "/bin/pg_restore") {
          return {
            exitCode: 2,
            stdout: "",
            stderr: `pg_restore: error: bad password ${SECRET_PASSWORD}`,
          };
        }
        const sql = options?.stdin ?? "";
        if (sql.includes("DROP DATABASE")) {
          dropSqls.push(sql);
        }
        if (sql.includes("information_schema.tables")) {
          return { exitCode: 0, stdout: "public.orders|1\n", stderr: "" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    await assert.rejects(
      () =>
        restoreVerify(dumpPath, {
          config: fixture.config,
          binaries: { pgDump: "/bin/pg_dump", pgRestore: "/bin/pg_restore", psql: "/bin/psql" },
          protector: fakeProtector,
          processRunner: failingRunner,
          expectedCounts: { "public.orders": 1 },
          logger: (line) => logs.push(line),
        }),
      (error: unknown) => {
        assert.ok(error instanceof BackupError);
        assert.equal(error.code, "BACKUP_PG_RESTORE_FAILED");
        assert.equal(error.message.includes(SECRET_PASSWORD), false);
        return true;
      },
    );
    assert.equal(dropSqls.length, 2);
    assert.equal(logs.join("\n").includes(SECRET_PASSWORD), false);
  });
});

test("DailyBackupScheduler computes next run delay and triggers daily backup at configured hour", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir, { backupHour: 3 });

    // Before 03:00 -> same day at 03:00 (45 minutes away)
    assert.equal(computeNextBackupDelayMs(new Date(2026, 11, 2, 2, 15, 0), 3), 45 * 60 * 1000);
    // At or after 03:00 -> next day at 03:00 (24 hours away)
    assert.equal(computeNextBackupDelayMs(new Date(2026, 11, 2, 3, 0, 0), 3), 24 * 60 * 60 * 1000);

    let scheduledCallback: (() => void) | null = null;
    let scheduledDelay = -1;
    let clearedCount = 0;

    const fakeTimers: BackupTimerPort = {
      setTimeout(cb, ms) {
        scheduledCallback = cb;
        scheduledDelay = ms;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout() {
        clearedCount += 1;
        scheduledCallback = null;
      },
    };

    let currentNow = new Date(2026, 11, 2, 2, 30, 0);
    const completed: string[] = [];
    const runner = dumpRunner("PGDMP-scheduled");

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const scheduler = createDailyBackupScheduler({
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => currentNow },
      timers: fakeTimers,
      onBackupSuccess(result) {
        completed.push(result.filename);
        resolveDone();
      },
    });

    await scheduler.start();
    assert.equal(scheduler.isRunning(), true);
    assert.equal(scheduledDelay, 30 * 60 * 1000);
    assert.ok(scheduledCallback !== null);

    // Advance clock to 03:00 and fire timer
    currentNow = new Date(2026, 11, 2, 3, 0, 0);
    const cb = scheduledCallback as () => void;
    cb();
    await donePromise;

    assert.deepEqual(completed, ["superrestaurant-20261202-030000-daily.dump"]);
    // Rescheduled for next day (24h)
    assert.equal(scheduledDelay, 24 * 60 * 60 * 1000);

    scheduler.stop();
    assert.equal(scheduler.isRunning(), false);
    assert.equal(clearedCount, 1);
  });
});

test("runBackup quarantines an invalid dump (pg_restore --list fails): no rotation, no external copy", async () => {
  await withTempDir(async (dir) => {
    const externalDir = join(dir, "usb");
    await mkdir(externalDir, { recursive: true });
    const fixture = await setupFixture(dir, { externalDir });
    const now = new Date(2026, 11, 2, 3, 0, 0);

    const seeded: string[] = [];
    for (let daysAgo = 1; daysAgo <= 25; daysAgo += 1) {
      const name = formatBackupFilename(new Date(2026, 11, 2 - daysAgo, 3, 0, 0), "daily");
      seeded.push(name);
      await writeFile(join(fixture.backupsDir, name), "old", "utf8");
    }

    const logs: string[] = [];
    await assert.rejects(
      () =>
        runBackup("daily", {
          config: fixture.config,
          binaries: BIN,
          protector: fakeProtector,
          processRunner: dumpRunner("truncated", { listExit: 1 }),
          clock: { now: () => now },
          externalDir,
          logger: (line) => logs.push(line),
        }),
      (error: unknown) => {
        assert.ok(error instanceof BackupError);
        assert.equal(error.code, "BACKUP_PG_RESTORE_FAILED");
        return true;
      },
    );

    const remaining = (await readdir(fixture.backupsDir)).sort();
    assert.deepEqual(remaining, [...seeded, "superrestaurant-20261202-030000-daily.dump.invalid"].sort());
    assert.deepEqual(await readdir(externalDir), []);
    assert.equal(logs.join("\n").includes(SECRET_PASSWORD), false);

    // Injected verifier is honored (and its failure also blocks rotation).
    await assert.rejects(() =>
      runBackup("manual", {
        config: fixture.config,
        binaries: { pgDump: "/bin/pg_dump" },
        protector: fakeProtector,
        processRunner: dumpRunner("x"),
        clock: { now: () => now },
        verifyBackup: async () => {
          throw new BackupError("BACKUP_PG_RESTORE_FAILED");
        },
      }),
    );
    assert.equal((await readdir(fixture.backupsDir)).filter((n) => n.endsWith("-manual.dump")).length, 0);
  });
});

test("runBackup fails closed without pg_restore and verifyBackup, before running pg_dump", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const calls: RecordedCall[] = [];
    await assert.rejects(
      () =>
        runBackup("daily", {
          config: fixture.config,
          binaries: { pgDump: "/bin/pg_dump" },
          protector: fakeProtector,
          processRunner: dumpRunner("x", { calls }),
        }),
      (error: unknown) => error instanceof BackupError && error.code === "BACKUP_INVALID_OPTIONS",
    );
    assert.equal(calls.length, 0);
  });
});

test("runBackup with verifyRestore compares counts captured before the dump, not the live DB", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const now = new Date(2026, 11, 2, 3, 0, 0);
    const order: string[] = [];
    let liveCountsQueries = 0;

    const runner: BackupProcessRunner = {
      async run(command, args, options): Promise<BackupProcessRunResult> {
        if (command === "/bin/pg_dump") {
          order.push("dump");
          await writeFile(getFlagValue(args, "-f")!, "PGDMP", "utf8");
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (command === "/bin/pg_restore") {
          order.push(args[0] === "--list" ? "list" : "restore");
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        const sql = options?.stdin ?? "";
        if (sql.includes("CREATE DATABASE") || sql.includes("DROP DATABASE")) {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        if (getFlagValue(args, "-d") === "superrestaurant") {
          liveCountsQueries += 1;
          order.push("live-counts");
          return { exitCode: 0, stdout: "public.orders|10\n", stderr: "" };
        }
        order.push("temp-counts");
        return { exitCode: 0, stdout: "public.orders|10\n", stderr: "" };
      },
    };

    const result = await runBackup("manual", {
      config: fixture.config,
      binaries: { ...BIN, psql: "/bin/psql" },
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => now },
      verifyRestore: true,
    });

    assert.equal(result.verification, "restore");
    assert.equal(liveCountsQueries, 1);
    assert.deepEqual(order, ["live-counts", "dump", "list", "restore", "temp-counts"]);
  });
});

test("rotation always keeps the latest pre-migrate and pre-update even when later daily/manual backups exist", async () => {
  await withTempDir(async (dir) => {
    const now = new Date(2026, 11, 2, 3, 0, 0);
    const keepMigrate = formatBackupFilename(new Date(2026, 5, 1, 3, 0, 0), "pre-migrate");
    const dropMigrate = formatBackupFilename(new Date(2026, 4, 1, 3, 0, 0), "pre-migrate");
    const keepUpdate = formatBackupFilename(new Date(2026, 5, 10, 3, 0, 0), "pre-update");
    const dropUpdate = formatBackupFilename(new Date(2026, 4, 10, 3, 0, 0), "pre-update");
    for (const name of [keepMigrate, dropMigrate, keepUpdate, dropUpdate]) {
      await writeFile(join(dir, name), "x", "utf8");
    }
    // A same-day manual backup that would otherwise displace the pre-migrate for that day.
    const sameDayManual = formatBackupFilename(new Date(2026, 5, 1, 23, 0, 0), "manual");
    await writeFile(join(dir, sameDayManual), "x", "utf8");
    // Recent dailies fill the daily window; many weekly slots are consumed by newer files.
    for (let daysAgo = 0; daysAgo < 100; daysAgo += 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, 3, 0, 0);
      await writeFile(join(dir, formatBackupFilename(date, "daily")), "x", "utf8");
    }

    const result = await rotateBackups(dir, now);
    const remaining = await readdir(dir);
    assert.ok(remaining.includes(keepMigrate));
    assert.ok(remaining.includes(keepUpdate));
    assert.equal(remaining.includes(dropMigrate), false);
    assert.equal(remaining.includes(dropUpdate), false);
    assert.ok(result.keptProtected.includes(keepMigrate) || result.keptWeekly.includes(keepMigrate));
  });
});

test("concurrent runBackup calls are serialized and never overwrite an existing backup name", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const now = new Date(2026, 11, 2, 3, 0, 0);

    const existing = join(fixture.backupsDir, formatBackupFilename(now, "manual"));
    await writeFile(existing, "ORIGINAL", "utf8");

    let active = 0;
    let maxActive = 0;
    let counter = 0;
    const runner: BackupProcessRunner = {
      async run(command, args): Promise<BackupProcessRunResult> {
        if (command === "/bin/pg_restore") return { exitCode: 0, stdout: "", stderr: "" };
        active += 1;
        maxActive = Math.max(maxActive, active);
        counter += 1;
        const payload = `payload-${counter}`;
        await new Promise((resolve) => setTimeout(resolve, 20));
        await writeFile(getFlagValue(args, "-f")!, payload, "utf8");
        active -= 1;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const common = {
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => now },
      // Rotation keeps one backup per day, so contents are checked at verification time.
      verifyBackup: async (path: string) => {
        original ??= await readFile(existing, "utf8");
        seen.set(path, await readFile(path, "utf8"));
      },
    };
    const seen = new Map<string, string>();
    let original: string | undefined;
    const [a, b] = await Promise.all([runBackup("manual", common), runBackup("manual", common)]);

    assert.equal(maxActive, 1);
    assert.notEqual(a.filename, b.filename);
    assert.notEqual(a.path, existing);
    assert.equal(seen.get(a.path), "payload-1");
    assert.equal(seen.get(b.path), "payload-2");
    assert.equal(original, "ORIGINAL");
    const names = await readdir(fixture.backupsDir);
    assert.equal(names.some((n) => n.startsWith(".tmp-")), false);
  });
});

test("rotateBackups sweeps orphan .tmp-*.dump older than 6 h (local and external) and keeps fresh ones", async () => {
  await withTempDir(async (dir) => {
    const externalDir = join(dir, "usb");
    await mkdir(externalDir, { recursive: true });
    const fixture = await setupFixture(dir, { externalDir });
    const now = new Date(2026, 11, 2, 12, 0, 0);

    const stale = new Date(now.getTime() - 7 * 3_600_000);
    const fresh = new Date(now.getTime() - 1 * 3_600_000);
    for (const base of [fixture.backupsDir, externalDir]) {
      await writeFile(join(base, ".tmp-1-stale.dump"), "x", "utf8");
      await utimes(join(base, ".tmp-1-stale.dump"), stale, stale);
      await writeFile(join(base, ".tmp-2-fresh.dump"), "x", "utf8");
      await utimes(join(base, ".tmp-2-fresh.dump"), fresh, fresh);
    }
    await writeFile(join(fixture.backupsDir, "notes.txt"), "keep", "utf8");

    await runBackup("daily", {
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: dumpRunner("PGDMP"),
      clock: { now: () => now },
      externalDir,
    });

    for (const base of [fixture.backupsDir, externalDir]) {
      const names = await readdir(base);
      assert.equal(names.includes(".tmp-1-stale.dump"), false);
      assert.equal(names.includes(".tmp-2-fresh.dump"), true);
    }
    assert.ok((await readdir(fixture.backupsDir)).includes("notes.txt"));
  });
});

test("databaseName must be a plain identifier: DSNs are rejected without echoing them or running pg_dump", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir);
    const dsn = "postgres://admin:hunter2pw@127.0.0.1/superrestaurant";
    const calls: RecordedCall[] = [];

    for (const databaseName of [dsn, "db name", "db;drop", "", "a".repeat(64)]) {
      await assert.rejects(
        () =>
          runBackup("manual", {
            config: fixture.config,
            binaries: BIN,
            protector: fakeProtector,
            processRunner: dumpRunner("x", { calls }),
            databaseName,
          }),
        (error: unknown) => {
          assert.ok(error instanceof BackupError);
          assert.equal(error.code, "BACKUP_INVALID_OPTIONS");
          assert.equal(error.message.includes("hunter2pw"), false);
          return true;
        },
      );
    }
    assert.equal(calls.length, 0);

    const ok = await runBackup("manual", {
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: dumpRunner("x", { calls }),
      databaseName: "my_db_1",
    });
    assert.ok(ok.path.length > 0);
    assert.equal(getFlagValue(calls[0]!.args, "-d"), "my_db_1");
  });
});

test("DailyBackupScheduler reads the configured hour from installConfigPath when config is not passed", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir, { backupHour: 5 });
    let scheduledDelay = -1;
    const timers: BackupTimerPort = {
      setTimeout(_cb, ms) {
        scheduledDelay = ms;
        return 1 as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout() {},
    };

    const scheduler = createDailyBackupScheduler({
      installConfigPath: fixture.installConfigPath,
      binaries: BIN,
      protector: fakeProtector,
      clock: { now: () => new Date(2026, 11, 2, 2, 0, 0) },
      timers,
    });
    await scheduler.start();
    assert.equal(scheduledDelay, 3 * 60 * 60 * 1000);
    scheduler.stop();
  });
});

test("DailyBackupScheduler stop()+start() while a trigger is in flight never leaves two armed timers", async () => {
  await withTempDir(async (dir) => {
    const fixture = await setupFixture(dir, { backupHour: 3 });
    const active = new Set<number>();
    const callbacks = new Map<number, () => void>();
    let nextId = 1;
    const timers: BackupTimerPort = {
      setTimeout(cb) {
        const id = nextId++;
        active.add(id);
        callbacks.set(id, cb);
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout(handle) {
        active.delete(handle as unknown as number);
      },
    };

    let releaseDump!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseDump = resolve;
    });
    let dumpStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      dumpStarted = resolve;
    });
    const runner = dumpRunner("PGDMP", {
      onDump: async () => {
        dumpStarted();
        await gate;
      },
    });

    let done!: () => void;
    const finished = new Promise<void>((resolve) => {
      done = resolve;
    });
    const scheduler = createDailyBackupScheduler({
      config: fixture.config,
      binaries: BIN,
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => new Date(2026, 11, 2, 3, 0, 0) },
      timers,
      onBackupSuccess: () => done(),
    });

    await scheduler.start();
    const firstId = [...active][0]!;
    active.delete(firstId); // the timer fired; its handle is spent
    callbacks.get(firstId)!();
    await started; // trigger is in flight

    scheduler.stop();
    await scheduler.start(); // arms a second timer
    assert.equal(active.size, 1);

    releaseDump();
    await finished;
    await new Promise((resolve) => setImmediate(resolve)); // let trigger's finally run
    assert.equal(active.size, 1);
    scheduler.stop();
    assert.equal(active.size, 0);
  });
});
