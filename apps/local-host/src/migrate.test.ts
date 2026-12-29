import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { inspect } from "node:util";
import { MigrationError, runMigrations, stageMigrationSql, type MigrationClient } from "./migrate.js";

class BaseFakeClient {
  rows: Record<string, unknown>[] = [];
  calls: string[] = [];
  private txSnapshot: Record<string, unknown>[] | null = null;
  private txSeq = 0;
  private currentTxId: string | null = null;
  onQuery?: (sql: string, values?: unknown[]) => { rows: Record<string, unknown>[] } | void;

  async query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    this.calls.push(sql);
    const override = this.onQuery?.(sql, values);
    if (override) return override;
    if (sql === "BEGIN") {
      this.txSnapshot = this.rows.map((row) => ({ ...row }));
      this.txSeq += 1;
      this.currentTxId = String(this.txSeq);
    }
    if (sql === "COMMIT") {
      this.txSnapshot = null;
      this.currentTxId = null;
    }
    if (sql === "ROLLBACK") {
      if (this.txSnapshot) {
        this.rows = this.txSnapshot;
        this.txSnapshot = null;
      }
      this.currentTxId = null;
    }
    if (sql.includes("pg_advisory_unlock")) {
      return { rows: [{ pg_advisory_unlock: true }] };
    }
    if (sql.includes("txid_current_if_assigned")) {
      return { rows: [{ txid: this.currentTxId }] };
    }
    if (sql.includes("txid_current()")) {
      return { rows: [{ txid: this.currentTxId ?? String(++this.txSeq) }] };
    }
    if (sql.includes("to_regclass")) return { rows: [{ present: this.rows.length > 0 }] };
    if (sql.startsWith("SELECT m.version") || sql.startsWith("SELECT version")) {
      return { rows: this.rows.map((row) => ({ ...row })) };
    }
    if (sql.startsWith("INSERT INTO supabase_migrations.schema_migrations")) {
      this.rows.push({ version: values![0] });
    }
    if (sql.startsWith("INSERT INTO supabase_migrations.migration_checksums")) {
      this.rows[this.rows.length - 1]!.checksum = values![1];
    }
    return { rows: [] };
  }
}

class FakeClient extends BaseFakeClient {
  releaseCalls: Array<boolean | undefined> = [];
  endCalls = 0;
  onRelease?: (destroy?: boolean) => void | Promise<void>;
  onEnd?: () => void | Promise<void>;

  release(destroy?: boolean): void | Promise<void> {
    this.releaseCalls.push(destroy);
    return this.onRelease?.(destroy);
  }

  end(): void | Promise<void> {
    this.endCalls += 1;
    return this.onEnd?.();
  }
}

class ReleaseOnlyFakeClient extends BaseFakeClient {
  releaseCalls: Array<boolean | undefined> = [];
  onRelease?: (destroy?: boolean) => void | Promise<void>;

  release(destroy?: boolean): void | Promise<void> {
    this.releaseCalls.push(destroy);
    return this.onRelease?.(destroy);
  }
}

class EndOnlyFakeClient extends BaseFakeClient {
  endCalls = 0;
  onEnd?: () => void | Promise<void>;

  end(): void | Promise<void> {
    this.endCalls += 1;
    return this.onEnd?.();
  }
}

class NoDestroyFakeClient extends BaseFakeClient {}

function createRawPgError(message: string, code: string, severity = "ERROR"): Error & {
  code: string;
  severity: string;
  detail: string;
} {
  return Object.assign(new Error(message), {
    code,
    severity,
    detail: "Key (secret)=(sensitive-pg-detail) already exists"
  });
}

const noopBackup = { backupBeforeMigrate: async () => {} };

test("bootstraps supabase_migrations schema and table after advisory lock and before reading history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-init-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    assert.deepEqual(await runMigrations(client, dir, noopBackup), ["20260101000001"]);

    const lockIdx = client.calls.indexOf("SELECT pg_advisory_lock(1936876914, 22)");
    const createSchemaIdx = client.calls.indexOf("CREATE SCHEMA IF NOT EXISTS supabase_migrations");
    const createTableIdx = client.calls.indexOf(
      "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text)"
    );
    const toRegclassIdx = client.calls.findIndex((sql) => sql.includes("to_regclass"));
    const historyReadIdx = client.calls.findIndex(
      (sql) => sql.startsWith("SELECT m.version") || sql.startsWith("SELECT version")
    );

    assert.equal(lockIdx, 0);
    assert.equal(createSchemaIdx, 1);
    assert.equal(createTableIdx, 2);
    assert.ok(toRegclassIdx > createTableIdx, "to_regclass must run after schema/table bootstrap");
    assert.ok(historyReadIdx > toRegclassIdx, "history read must run after to_regclass");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fails with HISTORY_INIT_FAILED without SQL in message when schema/table bootstrap fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-init-fail-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    client.onQuery = (sql) => {
      if (sql.startsWith("CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations")) {
        throw createRawPgError(
          "permission denied for schema supabase_migrations: CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations",
          "42501",
          "ERROR"
        );
      }
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "HISTORY_INIT_FAILED");
      assert.equal(error.discardSession, false);
      assert.equal(error.message.includes("CREATE TABLE"), false);
      assert.equal(error.message.includes("supabase_migrations"), false);
      assert.deepEqual(error.cause, { code: "42501", severity: "ERROR" });
      assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
      assert.equal(inspect(error).includes("CREATE TABLE"), false);
      return true;
    });
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("applies in order, no-ops on replay, and rejects modified history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    const first = join(dir, "20260101000001_first.sql");
    await writeFile(first, "SELECT 1;\n");
    await writeFile(join(dir, "20260101000002_second.sql"), "SELECT 2;\n");
    const client = new FakeClient();
    let backups = 0;
    const backup = {
      backupBeforeMigrate: async () => {
        backups++;
      }
    };
    assert.deepEqual(await runMigrations(client, dir, backup), ["20260101000001", "20260101000002"]);
    assert.equal(backups, 1);
    assert.equal(client.calls.filter((sql) => sql === "BEGIN").length, 2);
    assert.ok(client.calls.includes("SELECT 1;\n"));
    assert.deepEqual(await runMigrations(client, dir, backup), []);
    assert.equal(backups, 1);
    await writeFile(first, "SELECT 99;\n");
    await assert.rejects(runMigrations(client, dir, backup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "CHECKSUM_MISMATCH");
      assert.equal(error.file, "20260101000001_first.sql");
      assert.equal(error.discardSession, false);
      return true;
    });
    assert.equal(backups, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("destroys client and marks discardSession when pg_advisory_lock fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-lock-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    client.onQuery = (sql) => {
      if (sql.includes("pg_advisory_lock")) {
        throw createRawPgError("canceling statement due to lock timeout: SELECT pg_advisory_lock", "55P03", "ERROR");
      }
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "LOCK_FAILED");
      assert.equal(error.discardSession, true);
      assert.equal(error.message.includes("pg_advisory_lock"), false);
      assert.deepEqual(error.cause, { code: "55P03", severity: "ERROR" });
      assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
      assert.equal(inspect(error).includes("SELECT pg_advisory_lock"), false);
      return true;
    });
    assert.deepEqual(client.releaseCalls, [true]);
    assert.equal(client.calls.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("backup failure prevents migration writes, releases lock, and never attaches raw error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;");
    const client = new FakeClient();
    const rawBackupError = new Error("pg_dump failed: SELECT secret_token FROM vault WHERE id = 42");
    await assert.rejects(
      runMigrations(client, dir, {
        backupBeforeMigrate: async () => {
          throw rawBackupError;
        }
      }),
      (error: unknown) => {
        assert.ok(error instanceof MigrationError);
        assert.equal(error.code, "BACKUP_FAILED");
        assert.equal(error.discardSession, false);
        assert.equal(error.message.includes("secret_token"), false);
        assert.equal(error.message.includes("SELECT"), false);
        assert.equal(error.cause, undefined);
        assert.equal(inspect(error).includes("secret_token"), false);
        return true;
      }
    );
    assert.equal(client.calls.includes("BEGIN"), false);
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rolls back failing migration, stops before later ones, and attaches only sanitized {code, severity} cause", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    await writeFile(join(dir, "20260101000002_second.sql"), "INSERT INTO secrets VALUES ('top-secret-value');\n");
    await writeFile(join(dir, "20260101000003_third.sql"), "SELECT 3;\n");
    const client = new FakeClient();
    const rawPgError = createRawPgError(
      "duplicate key value violates unique constraint: INSERT INTO secrets VALUES ('top-secret-value')",
      "23505",
      "ERROR"
    );
    client.onQuery = (sql) => {
      if (sql.includes("top-secret-value")) throw rawPgError;
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "MIGRATION_EXECUTION_FAILED");
      assert.equal(error.file, "20260101000002_second.sql");
      assert.equal(error.discardSession, false);
      assert.equal(error.message.includes("top-secret-value"), false);
      assert.equal(error.message.includes("INSERT INTO"), false);
      assert.notEqual(error.cause, rawPgError);
      assert.deepEqual(error.cause, { code: "23505", severity: "ERROR" });
      assert.equal(Object.getOwnPropertyDescriptor(error, "cause")?.enumerable, false);
      assert.equal(Object.keys(error).includes("cause"), false);
      assert.equal(inspect(error).includes("top-secret-value"), false);
      assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
      return true;
    });
    assert.deepEqual(
      client.rows.map((row) => row.version),
      ["20260101000001"]
    );
    assert.equal(client.calls.includes("ROLLBACK"), true);
    assert.equal(client.calls.includes("SELECT 3;\n"), false);
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
    assert.deepEqual(client.releaseCalls, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("drops arbitrary code/severity values and keeps only valid PostgreSQL values", async () => {
  const cases: Array<{
    code: unknown;
    severity: unknown;
    expected: { code?: string; severity?: string } | undefined;
  }> = [
    { code: "sensitive-code-secret", severity: "sensitive-severity-secret", expected: undefined },
    { code: "23505", severity: "sensitive-severity-secret", expected: { code: "23505" } },
    { code: "sensitive-code-secret", severity: "WARNING", expected: { severity: "WARNING" } },
    { code: "55P03", severity: "FATAL", expected: { code: "55P03", severity: "FATAL" } },
    { code: "2350", severity: "ERROR", expected: { severity: "ERROR" } },
    { code: "235055", severity: "ERROR", expected: { severity: "ERROR" } },
    { code: "2350a", severity: "error", expected: undefined }
  ];
  for (const item of cases) {
    const dir = await mkdtemp(join(tmpdir(), "ol22-sanitize-"));
    try {
      await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
      const client = new FakeClient();
      const rawError = Object.assign(new Error("connection failure with sensitive-marker"), {
        code: item.code,
        severity: item.severity,
        detail: "sensitive-pg-detail"
      });
      client.onQuery = (sql) => {
        if (sql === "SELECT fail;\n") throw rawError;
      };
      await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
        assert.ok(error instanceof MigrationError);
        assert.equal(error.code, "MIGRATION_EXECUTION_FAILED");
        if (item.expected === undefined) {
          assert.equal(error.cause, undefined);
        } else {
          assert.deepEqual(error.cause, item.expected);
        }
        assert.equal(inspect(error).includes("sensitive-marker"), false);
        assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
        return true;
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("reads error code and severity getters only once in sanitizePgError", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-getter-once-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
    const client = new FakeClient();
    let codeReads = 0;
    let severityReads = 0;
    const rawError = new Error("connection failure");
    Object.defineProperty(rawError, "code", {
      enumerable: true,
      get() {
        codeReads += 1;
        return codeReads === 1 ? "23505" : "secret-code-leak";
      }
    });
    Object.defineProperty(rawError, "severity", {
      enumerable: true,
      get() {
        severityReads += 1;
        return severityReads === 1 ? "ERROR" : "secret-severity-leak";
      }
    });
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") throw rawError;
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "MIGRATION_EXECUTION_FAILED");
      assert.deepEqual(error.cause, { code: "23505", severity: "ERROR" });
      assert.equal(inspect(error).includes("secret-code-leak"), false);
      assert.equal(inspect(error).includes("secret-severity-leak"), false);
      return true;
    });
    assert.equal(codeReads, 1);
    assert.equal(severityReads, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("does not mask MigrationError when error code or severity getter throws", async () => {
  for (const prop of ["code", "severity"] as const) {
    const dir = await mkdtemp(join(tmpdir(), "ol22-getter-throw-"));
    try {
      await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
      const client = new FakeClient();
      const rawError = new Error("connection failure");
      Object.defineProperty(rawError, prop, {
        enumerable: true,
        get() {
          throw new Error("getter-boom-secret");
        }
      });
      client.onQuery = (sql) => {
        if (sql === "SELECT fail;\n") throw rawError;
      };
      await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
        assert.ok(error instanceof MigrationError);
        assert.equal(error.code, "MIGRATION_EXECUTION_FAILED");
        assert.equal(error.file, "20260101000001_first.sql");
        assert.equal(error.cause, undefined);
        assert.equal(inspect(error).includes("getter-boom-secret"), false);
        return true;
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("destroys session and marks discardSession when migration and rollback both fail", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
    const client = new FakeClient();
    const migrationError = createRawPgError("connection lost during SELECT fail", "08006", "FATAL");
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") throw migrationError;
      if (sql === "ROLLBACK") throw new Error("rollback failed on dead socket");
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "ROLLBACK_FAILED");
      assert.equal(error.file, "20260101000001_first.sql");
      assert.equal(error.discardSession, true);
      assert.equal(error.message.includes("SELECT fail"), false);
      assert.deepEqual(error.cause, { code: "08006", severity: "FATAL" });
      assert.equal(inspect(error).includes("SELECT fail"), false);
      assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
      return true;
    });
    assert.equal(client.calls.some((sql) => sql.includes("pg_advisory_unlock")), false);
    assert.deepEqual(client.releaseCalls, [true]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("marks discardSession and destroys client when migration fails, rollback succeeds, and unlock fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
    const client = new FakeClient();
    const migrationError = createRawPgError("constraint violation on SELECT fail", "23514", "ERROR");
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") throw migrationError;
      if (sql.includes("pg_advisory_unlock")) throw new Error("unlock failed");
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "MIGRATION_AND_UNLOCK_FAILED");
      assert.equal(error.file, "20260101000001_first.sql");
      assert.equal(error.discardSession, true);
      assert.equal(error.message.includes("SELECT fail"), false);
      assert.ok(error.cause instanceof MigrationError);
      assert.equal(error.cause.code, "MIGRATION_EXECUTION_FAILED");
      assert.deepEqual(error.cause.cause, { code: "23514", severity: "ERROR" });
      assert.equal(inspect(error).includes("SELECT fail"), false);
      assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
      return true;
    });
    assert.deepEqual(client.releaseCalls, [true]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("calls end() when release() is absent at runtime and advisory unlock fails after success", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new EndOnlyFakeClient();
    const unlockError = createRawPgError("unlock connection dropped", "08003", "FATAL");
    client.onQuery = (sql) => {
      if (sql.includes("pg_advisory_unlock")) throw unlockError;
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "UNLOCK_FAILED");
      assert.equal(error.discardSession, true);
      assert.deepEqual(error.cause, { code: "08003", severity: "FATAL" });
      assert.equal(inspect(error).includes("unlock connection dropped"), false);
      return true;
    });
    assert.equal(client.endCalls, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("throws SESSION_DESTROY_FAILED with discardSession=true when release(true) throws", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-destroy-release-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    client.onQuery = (sql) => {
      if (sql.includes("pg_advisory_unlock")) throw createRawPgError("unlock failed", "08006", "FATAL");
    };
    client.onRelease = () => {
      throw createRawPgError("release socket failure: SECRET", "08000", "FATAL");
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "SESSION_DESTROY_FAILED");
      assert.equal(error.discardSession, true);
      assert.deepEqual(error.cause, { code: "08000", severity: "FATAL" });
      assert.equal(inspect(error).includes("SECRET"), false);
      return true;
    });
    assert.deepEqual(client.releaseCalls, [true]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("throws SESSION_DESTROY_FAILED with discardSession=true when end() throws or destroy methods are missing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-destroy-missing-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");

    const endFailClient = new EndOnlyFakeClient();
    endFailClient.onQuery = (sql) => {
      if (sql.includes("pg_advisory_unlock")) throw new Error("unlock failed");
    };
    endFailClient.onEnd = () => {
      throw createRawPgError("end socket failure: SECRET", "08006", "FATAL");
    };
    await assert.rejects(runMigrations(endFailClient, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "SESSION_DESTROY_FAILED");
      assert.equal(error.discardSession, true);
      assert.deepEqual(error.cause, { code: "08006", severity: "FATAL" });
      assert.equal(inspect(error).includes("SECRET"), false);
      return true;
    });
    assert.equal(endFailClient.endCalls, 1);

    const noDestroyClient = new NoDestroyFakeClient();
    noDestroyClient.onQuery = (sql) => {
      if (sql.includes("pg_advisory_lock")) throw new Error("lock failed");
    };
    await assert.rejects(
      runMigrations(noDestroyClient as unknown as MigrationClient, dir, noopBackup),
      (error: unknown) => {
        assert.ok(error instanceof MigrationError);
        assert.equal(error.code, "SESSION_DESTROY_FAILED");
        assert.equal(error.discardSession, true);
        return true;
      }
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rejects history that is not an exact prefix of the migration directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    client.rows.push({ version: "20260101000099", checksum: "abc" });
    let backups = 0;
    await assert.rejects(
      runMigrations(client, dir, {
        backupBeforeMigrate: async () => {
          backups++;
        }
      }),
      (error: unknown) => {
        assert.ok(error instanceof MigrationError);
        assert.equal(error.code, "HISTORY_PREFIX_MISMATCH");
        return true;
      }
    );
    assert.equal(backups, 0);
    assert.equal(client.calls.includes("BEGIN"), false);
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rejects invalid migration filenames and duplicate versions", async () => {
  const invalidDir = await mkdtemp(join(tmpdir(), "ol22-invalid-"));
  const dupDir = await mkdtemp(join(tmpdir(), "ol22-dup-"));
  try {
    await writeFile(join(invalidDir, "bad-name.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    await assert.rejects(runMigrations(client, invalidDir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "INVALID_FILENAME");
      assert.equal(error.file, "bad-name.sql");
      return true;
    });
    assert.equal(client.calls.length, 0);

    await writeFile(join(dupDir, "20260101000001_first.sql"), "SELECT 1;\n");
    await writeFile(join(dupDir, "20260101000001_second.sql"), "SELECT 2;\n");
    await assert.rejects(runMigrations(client, dupDir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "DUPLICATE_VERSION");
      assert.equal(error.file, "20260101000001_second.sql");
      return true;
    });
    assert.equal(client.calls.length, 0);
  } finally {
    await rm(invalidDir, { recursive: true, force: true });
    await rm(dupDir, { recursive: true, force: true });
  }
});

test("rejects top-level transaction control statements before execution", async () => {
  const cases = [
    ["embedded COMMIT", "SELECT 1; COMMIT;\nSELECT 2;\n"],
    ["embedded ROLLBACK", "SELECT 1;\nROLLBACK;\nSELECT 2;\n"],
    ["ROLLBACK TO", "SELECT 1;\nROLLBACK TO sp1;\n"],
    ["ROLLBACK TO SAVEPOINT", "SELECT 1;\nROLLBACK TO SAVEPOINT sp1;\n"],
    ["ROLLBACK at EOF without semicolon", "SELECT 1;\nROLLBACK"],
    ["SAVEPOINT", "SELECT 1;\nSAVEPOINT sp1;\n"],
    ["SAVEPOINT at EOF without semicolon", "SELECT 1;\nSAVEPOINT sp1"],
    ["RELEASE", "SELECT 1;\nRELEASE sp1;\n"],
    ["RELEASE SAVEPOINT", "SELECT 1;\nRELEASE SAVEPOINT sp1;\n"],
    ["RELEASE with inline comment SAVEPOINT", "SELECT 1;\nRELEASE /* ok */ SAVEPOINT sp1;\n"],
    ["START TRANSACTION", "START TRANSACTION;\nSELECT 1;\n"],
    ["START with inline comment TRANSACTION", "START /* ok */ TRANSACTION;\nSELECT 1;\n"],
    ["END statement", "SELECT 1;\nEND;\n"],
    ["END WORK", "SELECT 1;\nEND WORK;\n"],
    ["ABORT", "SELECT 1;\nABORT;\n"],
    ["PREPARE TRANSACTION", "SELECT 1;\nPREPARE TRANSACTION 'tx1';\n"]
  ] as const;

  for (const [label, sql] of cases) {
    const dir = await mkdtemp(join(tmpdir(), "ol22-tx-"));
    try {
      await writeFile(join(dir, "20260101000001_tx.sql"), sql);
      const client = new FakeClient();
      await assert.rejects(
        runMigrations(client, dir, noopBackup),
        (error: unknown) => {
          assert.ok(error instanceof MigrationError, `expected MigrationError for ${label}`);
          assert.equal(error.code, "FORBIDDEN_TRANSACTION_CONTROL", `wrong code for ${label}`);
          assert.equal(error.file, "20260101000001_tx.sql");
          assert.equal(error.message.includes("SELECT 1"), false);
          return true;
        },
        `expected rejection for case: ${label}`
      );
      assert.equal(client.calls.length, 0, `expected no DB calls for case: ${label}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("strips a single outer BEGIN/COMMIT wrapper and runs it inside the runner transaction", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-wrapper-"));
  try {
    await writeFile(join(dir, "20260101000001_wrapper.sql"), "begin;\nSELECT 1;\ncommit;\n");
    const client = new FakeClient();
    assert.deepEqual(await runMigrations(client, dir, noopBackup), ["20260101000001"]);

    const migrationCall = client.calls.find((sql) => sql.includes("SELECT 1"));
    assert.ok(migrationCall !== undefined, "expected the migration body to run");
    assert.equal(/\bbegin\b/iu.test(migrationCall), false, "outer BEGIN must not run");
    assert.equal(/\bcommit\b/iu.test(migrationCall), false, "outer COMMIT must not run");
    assert.equal(client.calls.filter((sql) => sql === "BEGIN").length, 1);
    assert.equal(client.calls.filter((sql) => sql === "COMMIT").length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("strips only the outer wrapper and still rejects embedded transaction control", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-wrapper-embedded-"));
  try {
    await writeFile(
      join(dir, "20260101000001_wrapper.sql"),
      "BEGIN;\nSELECT 1;\nCOMMIT;\nSELECT 2;\nCOMMIT;\n"
    );
    const client = new FakeClient();
    await assert.rejects(runMigrations(client, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "FORBIDDEN_TRANSACTION_CONTROL");
      assert.equal(error.file, "20260101000001_wrapper.sql");
      return true;
    });
    assert.equal(client.calls.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("applies every repository migration after normalizing its outer wrapper", async () => {
  const migrationsDir = fileURLToPath(new URL("../../../supabase/migrations", import.meta.url));
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql"));
  const client = new FakeClient();
  const applied = await runMigrations(client, migrationsDir, noopBackup);
  assert.equal(applied.length, files.length);
  assert.ok(applied.length >= 90);
});

const COMMENT_PREFIXES = [
  ["line comment", "-- a comment; with 'quotes', \"idents\" and don't; begin; commit;\n\n"],
  ["dollar in line comment", "-- costs $$ and $tag$; begin;\n"],
  ["block comment", "/* a; 'b; \"c; $$ /* nested; commit; */ rollback; */\n"],
  ["mixed comments with CRLF", "-- it's one;\r\n/* two; */\r\n-- three\r\n"]
] as const;

test("strips the outer wrapper when comments precede BEGIN", async () => {
  for (const [label, prefix] of COMMENT_PREFIXES) {
    for (const stage of [(sql: string) => sql, stageMigrationSql]) {
      const dir = await mkdtemp(join(tmpdir(), "ol22-comment-wrapper-"));
      try {
        await writeFile(
          join(dir, "20260101000001_wrapper.sql"),
          stage(`${prefix}begin;\nSELECT 1;\ncommit;\n-- trailing; note\n`)
        );
        await writeFile(join(dir, "20260101000002_wrapper.sql"), stage(`${prefix}begin;\nSELECT 2;\ncommit;\n`));
        const client = new FakeClient();
        assert.deepEqual(await runMigrations(client, dir, noopBackup), ["20260101000001", "20260101000002"], label);
        assert.ok(client.calls.includes("SELECT 1;"), label);
        assert.ok(client.calls.includes("SELECT 2;"), label);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }
});

test("still rejects real transaction control after leading comments", async () => {
  const bodies = [
    "begin;\nSELECT 1;\n",
    "SELECT 1;\ncommit;\n",
    "begin;\nbegin;\nSELECT 1;\ncommit;\n",
    "begin;\nSELECT 1;\ncommit;\nbegin;\nSELECT 2;\ncommit;\n",
    "begin;\nSELECT 1;\nrollback;\n",
    "begin;\nSAVEPOINT sp1;\ncommit;\n"
  ];
  for (const [label, prefix] of COMMENT_PREFIXES) {
    for (const body of bodies) {
      for (const stage of [(sql: string) => sql, stageMigrationSql]) {
        const dir = await mkdtemp(join(tmpdir(), "ol22-comment-tx-"));
        try {
          await writeFile(join(dir, "20260101000001_tx.sql"), stage(prefix + body));
          const client = new FakeClient();
          await assert.rejects(
            runMigrations(client, dir, noopBackup),
            (error: unknown) => error instanceof MigrationError && error.code === "FORBIDDEN_TRANSACTION_CONTROL",
            `${label}: ${body}`
          );
          assert.equal(client.calls.length, 0);
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
    }
  }
});

test("stageMigrationSql removes the wrapper only as a pair", () => {
  assert.equal(stageMigrationSql("\uFEFFbegin;\n\nSELECT 1;\n\ncommit;\n"), "SELECT 1;");
  for (const sql of ["SELECT 1;\n", "begin;\nSELECT 1;\n", "SELECT 1;\ncommit;\n", "-- note\nbegin;\nSELECT 1;\ncommit;\n"]) {
    assert.equal(stageMigrationSql(sql), sql);
  }
});

test("applies every repository migration as staged by the self-host init", async () => {
  const migrationsDir = fileURLToPath(new URL("../../../supabase/migrations", import.meta.url));
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith(".sql"));
  const dir = await mkdtemp(join(tmpdir(), "ol22-staged-"));
  try {
    for (const file of files) {
      await writeFile(join(dir, file), stageMigrationSql(await readFile(join(migrationsDir, file), "utf8")));
    }
    assert.equal((await runMigrations(new FakeClient(), dir, noopBackup)).length, files.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("allows transaction control keywords in comments, literals, dollar-quoting, CASE END, and PREPARE", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-safe-"));
  try {
    const sql = [
      "-- BEGIN; ROLLBACK; ROLLBACK TO sp1; SAVEPOINT sp1; RELEASE SAVEPOINT sp1; COMMIT; END; ABORT; START TRANSACTION; PREPARE TRANSACTION 'x';",
      "/* ROLLBACK; /* nested COMMIT; SAVEPOINT sp1; RELEASE sp1; BEGIN; */ END; */",
      "SELECT 'BEGIN; ROLLBACK; ROLLBACK TO sp1; SAVEPOINT sp1; RELEASE sp1; COMMIT; END; ABORT;';",
      "SELECT E'escaped \\' ; ROLLBACK; SAVEPOINT sp1; RELEASE sp1; COMMIT;';",
      "SELECT \"begin\", \"commit\", \"rollback\", \"savepoint\", \"release\", CASE WHEN 1 = 1 THEN 'ok' ELSE 'no' END;",
      "DO $$ BEGIN PERFORM 1; COMMIT; ROLLBACK; END $$;",
      "DO $owner$ BEGIN PERFORM 2; END $owner$;",
      "PREPARE my_stmt (int) AS SELECT $1;"
    ].join("\n");
    await writeFile(join(dir, "20260101000001_safe.sql"), sql);
    const client = new FakeClient();
    assert.deepEqual(await runMigrations(client, dir, noopBackup), ["20260101000001"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("aborts before recording version and checksum if transaction is closed or replaced during migration", async () => {
  for (const [label, returnedTxId] of [
    ["closed transaction (null)", null],
    ["replaced transaction (different txid)", "999"]
  ] as const) {
    const dir = await mkdtemp(join(tmpdir(), "ol22-txcheck-"));
    try {
      await writeFile(join(dir, "20260101000001_sneaky.sql"), "SELECT 1;\n");
      const client = new FakeClient();
      client.onQuery = (sql) => {
        if (sql.includes("txid_current_if_assigned")) {
          return { rows: [{ txid: returnedTxId }] };
        }
        return undefined;
      };
      await assert.rejects(
        runMigrations(client, dir, noopBackup),
        (error: unknown) => {
          assert.ok(error instanceof MigrationError, `expected MigrationError for ${label}`);
          assert.equal(error.code, "TRANSACTION_CLOSED_BY_MIGRATION");
          assert.equal(error.file, "20260101000001_sneaky.sql");
          return true;
        },
        `expected rejection for ${label}`
      );
      assert.equal(client.rows.length, 0);
      assert.equal(client.calls.some((sql) => sql.startsWith("INSERT INTO supabase_migrations.")), false);
      assert.equal(client.calls.includes("COMMIT"), false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("succeeds without destroying session when pg_advisory_unlock returns true", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-unlock-true-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const releaseOnlyClient: MigrationClient = new ReleaseOnlyFakeClient();
    const typedReleaseOnly = releaseOnlyClient as ReleaseOnlyFakeClient;
    assert.deepEqual(await runMigrations(releaseOnlyClient, dir, noopBackup), ["20260101000001"]);
    assert.deepEqual(typedReleaseOnly.releaseCalls, []);
    assert.equal(typedReleaseOnly.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("destroys session and throws UNLOCK_FAILED when pg_advisory_unlock returns false or non-true", async () => {
  for (const [label, unlockRows] of [
    ["false boolean", [{ pg_advisory_unlock: false }]],
    ["null value", [{ pg_advisory_unlock: null }]],
    ["empty rows", []]
  ] as const) {
    const dir = await mkdtemp(join(tmpdir(), "ol22-unlock-false-"));
    try {
      await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
      const client = new ReleaseOnlyFakeClient();
      const migrationClient: MigrationClient = client;
      client.onQuery = (sql) => {
        if (sql.includes("pg_advisory_unlock")) {
          return { rows: [...unlockRows] };
        }
        return undefined;
      };
      await assert.rejects(
        runMigrations(migrationClient, dir, noopBackup),
        (error: unknown) => {
          assert.ok(error instanceof MigrationError, `expected MigrationError for ${label}`);
          assert.equal(error.code, "UNLOCK_FAILED", `wrong code for ${label}`);
          assert.equal(error.discardSession, true, `expected discardSession=true for ${label}`);
          assert.equal(error.cause, undefined, `expected undefined cause for ${label}`);
          assert.equal(error.message.includes("pg_advisory_unlock"), false);
          assert.equal(inspect(error).includes("pg_advisory_unlock"), false);
          return true;
        },
        `expected UNLOCK_FAILED for ${label}`
      );
      assert.deepEqual(client.releaseCalls, [true], `expected release(true) for ${label}`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("destroys session and throws MIGRATION_AND_UNLOCK_FAILED when migration fails and unlock returns false", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-mig-unlock-false-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
    const client = new EndOnlyFakeClient();
    const migrationClient: MigrationClient = client;
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") {
        throw createRawPgError("constraint violation on SELECT fail", "23514", "ERROR");
      }
      if (sql.includes("pg_advisory_unlock")) {
        return { rows: [{ pg_advisory_unlock: false }] };
      }
      return undefined;
    };
    await assert.rejects(runMigrations(migrationClient, dir, noopBackup), (error: unknown) => {
      assert.ok(error instanceof MigrationError);
      assert.equal(error.code, "MIGRATION_AND_UNLOCK_FAILED");
      assert.equal(error.file, "20260101000001_first.sql");
      assert.equal(error.discardSession, true);
      assert.ok(error.cause instanceof MigrationError);
      assert.equal(error.cause.code, "MIGRATION_EXECUTION_FAILED");
      assert.deepEqual(error.cause.cause, { code: "23514", severity: "ERROR" });
      assert.equal(inspect(error).includes("SELECT fail"), false);
      assert.equal(inspect(error).includes("sensitive-pg-detail"), false);
      return true;
    });
    assert.equal(client.endCalls, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
