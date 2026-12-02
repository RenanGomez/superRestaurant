import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
    const runner: BackupProcessRunner = {
      async run(command, args, options): Promise<BackupProcessRunResult> {
        calls.push({ command, args, options });
        const outPath = getFlagValue(args, "-f");
        assert.ok(outPath, "expected -f output path");
        await writeFile(outPath, "PGDMP-custom-format-payload", "utf8");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const logs: string[] = [];
    const result = await runBackup("daily", {
      installConfigPath: fixture.installConfigPath,
      binaries: { pgDump: "/bin/pg_dump" },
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
    assert.equal(calls.length, 1);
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

    const runner: BackupProcessRunner = {
      async run(_command, args): Promise<BackupProcessRunResult> {
        const outPath = getFlagValue(args, "-f")!;
        await writeFile(outPath, "PGDMP-ok", "utf8");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    const port = createMigrationBackupPort({
      config: fixture.config,
      binaries: { pgDump: "/bin/pg_dump" },
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => now },
    });

    await port.backupBeforeMigrate();

    const files = await readdir(fixture.backupsDir);
    assert.deepEqual(files, ["superrestaurant-20261202-101500-pre-migrate.dump"]);

    const manual = await runBackup("manual", {
      config: fixture.config,
      binaries: { pgDump: "/bin/pg_dump" },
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
        binaries: { pgDump: "/bin/pg_dump" },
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
    });

    assert.equal(result.valid, true);
    assert.equal(result.tablesChecked, 2);
    assert.deepEqual(result.mismatches, []);
    assert.deepEqual(result.expectedCounts, { "public.orders": 42, "public.payments": 40 });
    assert.deepEqual(result.actualCounts, { "public.orders": 42, "public.payments": 40 });
    assert.match(result.tempDatabase, /^sr_verify_[a-f0-9]{16}$/u);

    // Verify lifecycle: source counts -> CREATE DATABASE -> pg_restore -> temp counts -> DROP DATABASE
    assert.equal(calls.length, 5);
    assert.ok(calls[1]!.options?.stdin?.includes(`CREATE DATABASE ${result.tempDatabase};`));
    assert.equal(calls[2]!.command, "/bin/pg_restore");
    assert.equal(getFlagValue(calls[2]!.args, "-d"), result.tempDatabase);
    assert.ok(calls[2]!.args.includes("--exit-on-error"));
    assert.ok(calls[4]!.options?.stdin?.includes(`DROP DATABASE IF EXISTS ${result.tempDatabase} WITH (FORCE);`));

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
    const runner: BackupProcessRunner = {
      async run(_command, args): Promise<BackupProcessRunResult> {
        const outPath = getFlagValue(args, "-f")!;
        await writeFile(outPath, "PGDMP-scheduled", "utf8");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    };

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const scheduler = createDailyBackupScheduler({
      config: fixture.config,
      binaries: { pgDump: "/bin/pg_dump" },
      protector: fakeProtector,
      processRunner: runner,
      clock: { now: () => currentNow },
      timers: fakeTimers,
      onBackupSuccess(result) {
        completed.push(result.filename);
        resolveDone();
      },
    });

    scheduler.start();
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
