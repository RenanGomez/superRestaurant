import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runMigrations, type MigrationClient } from "./migrate.js";

class FakeClient implements MigrationClient {
  rows: Record<string, unknown>[] = [];
  calls: string[] = [];
  async query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    this.calls.push(sql);
    if (sql.includes("to_regclass")) return { rows: [{ present: this.rows.length > 0 }] };
    if (sql.startsWith("SELECT m.version") || sql.startsWith("SELECT version")) return { rows: this.rows.map((row) => ({ ...row })) };
    if (sql.startsWith("INSERT INTO supabase_migrations.schema_migrations")) this.rows.push({ version: values![0] });
    if (sql.startsWith("INSERT INTO supabase_migrations.migration_checksums")) this.rows[this.rows.length - 1]!.checksum = values![1];
    return { rows: [] };
  }
}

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

test("backup failure prevents any migration writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol22-"));
  try {
    await writeFile(join(dir, "20260101000001_first.sql"), "SELECT 1;");
    const client = new FakeClient();
    await assert.rejects(runMigrations(client, dir, { backupBeforeMigrate: async () => { throw new Error("backup failed"); } }), /backup failed/u);
    assert.equal(client.calls.includes("BEGIN"), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
