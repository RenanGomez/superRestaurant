import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runMigrations, type MigrationClient } from "./migrate.js";

class FakeClient implements MigrationClient {
  rows: Record<string, unknown>[] = [];
  calls: string[] = [];
  private txSnapshot: Record<string, unknown>[] | null = null;
  onQuery?: (sql: string, values?: unknown[]) => void;

  async query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    this.calls.push(sql);
    this.onQuery?.(sql, values);
    if (sql === "BEGIN") this.txSnapshot = this.rows.map((row) => ({ ...row }));
    if (sql === "COMMIT") this.txSnapshot = null;
    if (sql === "ROLLBACK" && this.txSnapshot) {
      this.rows = this.txSnapshot;
      this.txSnapshot = null;
    }
    if (sql.includes("to_regclass")) return { rows: [{ present: this.rows.length > 0 }] };
    if (sql.startsWith("SELECT m.version") || sql.startsWith("SELECT version")) return { rows: this.rows.map((row) => ({ ...row })) };
    if (sql.startsWith("INSERT INTO supabase_migrations.schema_migrations")) this.rows.push({ version: values![0] });
    if (sql.startsWith("INSERT INTO supabase_migrations.migration_checksums")) this.rows[this.rows.length - 1]!.checksum = values![1];
    return { rows: [] };
  }
}

const noopBackup = { backupBeforeMigrate: async () => {} };

test("applies in order, no-ops on replay, and rejects modified history", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    const first = join(dir, "20260101000001_first.sql");
    await writeFile(first, "BEGIN;\nSELECT 1;\nCOMMIT;\n");
    await writeFile(join(dir, "20260101000002_second.sql"), "SELECT 2;\n");
    const client = new FakeClient();
    let backups = 0;
    const backup = { backupBeforeMigrate: async () => { backups++; } };
    assert.deepEqual(await runMigrations(client, dir, backup), ["20260101000001", "20260101000002"]);
    assert.equal(backups, 1);
    assert.equal(client.calls.filter((sql) => sql === "BEGIN").length, 2);
    assert.ok(client.calls.includes("SELECT 1;\n"));
    assert.deepEqual(await runMigrations(client, dir, backup), []);
    assert.equal(backups, 1);
    await writeFile(first, "SELECT 99;\n");
    await assert.rejects(runMigrations(client, dir, backup), /checksum mismatch.*20260101000001/u);
    assert.equal(backups, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("backup failure prevents any migration writes and releases advisory lock", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;");
    const client = new FakeClient();
    await assert.rejects(
      runMigrations(client, dir, { backupBeforeMigrate: async () => { throw new Error("backup failed"); } }),
      /backup failed/u
    );
    assert.equal(client.calls.includes("BEGIN"), false);
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rolls back a failing migration, stops before later migrations, and releases advisory lock", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    await writeFile(join(dir, "20260101000002_second.sql"), "SELECT fail;\n");
    await writeFile(join(dir, "20260101000003_third.sql"), "SELECT 3;\n");
    const client = new FakeClient();
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") throw new Error("syntax error in second migration");
    };
    await assert.rejects(runMigrations(client, dir, noopBackup), /syntax error in second migration/u);
    assert.deepEqual(client.rows.map((row) => row.version), ["20260101000001"]);
    assert.equal(client.calls.includes("ROLLBACK"), true);
    assert.equal(client.calls.includes("SELECT 3;\n"), false);
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("preserves original migration and rollback error even when advisory unlock fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
    const client = new FakeClient();
    const migrationError = new Error("connection lost during migration");
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") throw migrationError;
      if (sql === "ROLLBACK") throw new Error("rollback failed on dead socket");
      if (sql.includes("pg_advisory_unlock")) throw new Error("unlock failed on dead socket");
    };
    await assert.rejects(
      runMigrations(client, dir, noopBackup),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /Migration failed and rollback failed; discard the database session/u);
        assert.equal(error.cause, migrationError);
        return true;
      }
    );
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("preserves original migration error when rollback succeeds but advisory unlock fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT fail;\n");
    const client = new FakeClient();
    const migrationError = new Error("constraint violation");
    client.onQuery = (sql) => {
      if (sql === "SELECT fail;\n") throw migrationError;
      if (sql.includes("pg_advisory_unlock")) throw new Error("unlock failed");
    };
    await assert.rejects(
      runMigrations(client, dir, noopBackup),
      (error: unknown) => {
        assert.equal(error, migrationError);
        return true;
      }
    );
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("signals session discard when migrations succeed but advisory unlock fails", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    const unlockError = new Error("unlock connection dropped");
    client.onQuery = (sql) => {
      if (sql.includes("pg_advisory_unlock")) throw unlockError;
    };
    await assert.rejects(
      runMigrations(client, dir, noopBackup),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /advisory unlock failed; discard the database session/u);
        assert.equal(error.cause, unlockError);
        return true;
      }
    );
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rejects history that is not an exact prefix of the migration directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    client.rows.push({ version: "20260101000099", checksum: "abc" });
    let backups = 0;
    await assert.rejects(
      runMigrations(client, dir, { backupBeforeMigrate: async () => { backups++; } }),
      /not an exact prefix.*20260101000099/u
    );
    assert.equal(backups, 0);
    assert.equal(client.calls.includes("BEGIN"), false);
    assert.equal(client.calls.at(-1), "SELECT pg_advisory_unlock(1936876914, 22)");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("rejects invalid migration filenames and duplicate versions", async () => {
  const invalidDir = await mkdtemp(join(tmpdir(), "ol22-invalid-"));
  const dupDir = await mkdtemp(join(tmpdir(), "ol22-dup-"));
  try {
    await writeFile(join(invalidDir, "bad-name.sql"), "SELECT 1;\n");
    const client = new FakeClient();
    await assert.rejects(runMigrations(client, invalidDir, noopBackup), /Invalid migration filename or duplicate version/u);
    assert.equal(client.calls.length, 0);

    await writeFile(join(dupDir, "20260101000001_first.sql"), "SELECT 1;\n");
    await writeFile(join(dupDir, "20260101000001_second.sql"), "SELECT 2;\n");
    await assert.rejects(runMigrations(client, dupDir, noopBackup), /Invalid migration filename or duplicate version/u);
    assert.equal(client.calls.length, 0);
  } finally {
    await rm(invalidDir, { recursive: true, force: true });
    await rm(dupDir, { recursive: true, force: true });
  }
});

test("rejects invalid BEGIN/COMMIT transaction wrappers", async () => {
  const cases = [
    ["two begins one commit", "BEGIN;\nBEGIN;\nSELECT 1;\nCOMMIT;\n"],
    ["commit before begin", "COMMIT;\nSELECT 1;\nBEGIN;\n"],
    ["begin without commit", "BEGIN;\nSELECT 1;\n"],
    ["commit without begin", "SELECT 1;\nCOMMIT;\n"],
    ["two begin-commit pairs", "BEGIN;\nSELECT 1;\nCOMMIT;\nBEGIN;\nSELECT 2;\nCOMMIT;\n"]
  ] as const;

  for (const [label, sql] of cases) {
    const dir = await mkdtemp(join(tmpdir(), "ol22-wrap-"));
    try {
      await writeFile(join(dir, "20260101000001_wrapper.sql"), sql);
      const client = new FakeClient();
      await assert.rejects(
        runMigrations(client, dir, noopBackup),
        /Unsupported transaction wrapper/u,
        `expected rejection for case: ${label}`
      );
      assert.equal(client.calls.length, 0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
});
