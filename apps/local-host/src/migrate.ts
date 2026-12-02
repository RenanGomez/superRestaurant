import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface BackupPort { backupBeforeMigrate(): Promise<void> }
// The client must be a dedicated PostgreSQL session for the entire call.
export interface MigrationClient {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

type Migration = { version: string; name: string; checksum: string; sql: string };

async function readMigrations(directory: string): Promise<Migration[]> {
  const files = (await readdir(directory)).filter((file) => file.toLowerCase().endsWith(".sql")).sort();
  const migrations: Migration[] = [];
  for (const file of files) {
    const match = /^(\d{14})_([a-z0-9_]+)\.sql$/u.exec(file);
    if (!match || migrations.some((item) => item.version === match[1])) {
      throw new Error(`Invalid migration filename or duplicate version: ${file}`);
    }
    const bytes = await readFile(join(directory, file));
    const raw = bytes.toString("utf8").replace(/^\uFEFF/u, "");
    const begins = [...raw.matchAll(/^[ \t]*begin[ \t]*;[ \t]*(?:\r?\n)?/gim)];
    const commits = [...raw.matchAll(/^[ \t]*commit[ \t]*;[ \t]*(?:\r?\n)?/gim)];
    if (
      begins.length !== commits.length ||
      begins.length > 1 ||
      (begins.length === 1 && begins[0]!.index! >= commits[0]!.index!)
    ) {
      throw new Error(`Unsupported transaction wrapper: ${file}`);
    }
    let sql = raw;
    if (begins.length === 1) {
      const begin = begins[0]!;
      const commit = commits[0]!;
      sql =
        raw.slice(0, begin.index!) +
        raw.slice(begin.index! + begin[0].length, commit.index!) +
        raw.slice(commit.index! + commit[0].length);
    }
    migrations.push({ version: match[1]!, name: match[2]!, checksum: createHash("sha256").update(bytes).digest("hex"), sql });
  }
  return migrations;
}

export async function runMigrations(client: MigrationClient, directory: string, backup: BackupPort): Promise<string[]> {
  const migrations = await readMigrations(directory);
  await client.query("SELECT pg_advisory_lock(1936876914, 22)");
  let failed = false;
  try {
    const exists = await client.query("SELECT to_regclass('supabase_migrations.migration_checksums') IS NOT NULL AS present");
    const history = await client.query(exists.rows[0]?.present
      ? "SELECT m.version, c.checksum FROM supabase_migrations.schema_migrations m LEFT JOIN supabase_migrations.migration_checksums c USING (version) ORDER BY m.version"
      : "SELECT version, NULL::text AS checksum FROM supabase_migrations.schema_migrations ORDER BY version");
    for (const [index, row] of history.rows.entries()) {
      const migration = migrations[index];
      if (!migration || row.version !== migration.version) {
        throw new Error(`Migration history is not an exact prefix: ${String(row.version)}`);
      }
      if (row.checksum !== migration.checksum) {
        throw new Error(`Migration checksum mismatch or missing checksum: ${migration.version}`);
      }
    }
    const pending = migrations.slice(history.rows.length);
    if (pending.length === 0) return [];
    await backup.backupBeforeMigrate();
    const applied: string[] = [];
    for (const migration of pending) {
      await client.query("BEGIN");
      try {
        await client.query("CREATE TABLE IF NOT EXISTS supabase_migrations.migration_checksums (version text PRIMARY KEY REFERENCES supabase_migrations.schema_migrations(version), checksum text NOT NULL)");
        await client.query(migration.sql);
        await client.query("INSERT INTO supabase_migrations.schema_migrations (version, name, statements) VALUES ($1, $2, $3)", [migration.version, migration.name, [migration.sql]]);
        await client.query("INSERT INTO supabase_migrations.migration_checksums (version, checksum) VALUES ($1, $2)", [migration.version, migration.checksum]);
        await client.query("COMMIT");
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          throw new Error("Migration failed and rollback failed; discard the database session", { cause: error });
        }
        throw error;
      }
      applied.push(migration.version);
    }
    return applied;
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock(1936876914, 22)");
    } catch (unlockError) {
      if (!failed) {
        throw new Error("Migration advisory unlock failed; discard the database session", { cause: unlockError });
      }
    }
  }
}
