/**
 * Local-host PostgreSQL migration runner.
 *
 * Design note (existing rows without checksum):
 * Existing rows in `supabase_migrations.schema_migrations` without a matching
 * checksum in `supabase_migrations.migration_checksums` are intentionally
 * rejected with `CHECKSUM_MISMATCH`. Inherited/legacy databases must be adopted
 * via a separate adoption tool rather than silently backfilled here.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface BackupPort {
  backupBeforeMigrate(): Promise<void>;
}

interface MigrationClientBase {
  query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

// The client must be a dedicated PostgreSQL session for the entire call,
// providing at least one session-destruction method (`release` or `end`).
export type MigrationClient =
  | (MigrationClientBase & {
      release(destroy?: boolean): void | Promise<void>;
      end?: () => void | Promise<void>;
    })
  | (MigrationClientBase & {
      release?: (destroy?: boolean) => void | Promise<void>;
      end(): void | Promise<void>;
    });

export interface SanitizedPgError {
  code?: string;
  severity?: string;
}

export type MigrationErrorCode =
  | "INVALID_FILENAME"
  | "DUPLICATE_VERSION"
  | "FORBIDDEN_TRANSACTION_CONTROL"
  | "LOCK_FAILED"
  | "HISTORY_INIT_FAILED"
  | "HISTORY_READ_FAILED"
  | "HISTORY_PREFIX_MISMATCH"
  | "CHECKSUM_MISMATCH"
  | "BACKUP_FAILED"
  | "MIGRATION_EXECUTION_FAILED"
  | "TRANSACTION_CLOSED_BY_MIGRATION"
  | "ROLLBACK_FAILED"
  | "UNLOCK_FAILED"
  | "MIGRATION_AND_UNLOCK_FAILED"
  | "SESSION_DESTROY_FAILED";

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  readonly file?: string;
  readonly discardSession: boolean;

  constructor(
    code: MigrationErrorCode,
    message: string,
    options: { file?: string; discardSession?: boolean; cause?: SanitizedPgError | MigrationError } = {}
  ) {
    super(message);
    this.name = "MigrationError";
    this.code = code;
    if (options.file !== undefined) {
      this.file = options.file;
    }
    this.discardSession = options.discardSession ?? false;
    if (options.cause !== undefined) {
      Object.defineProperty(this, "cause", {
        value: options.cause,
        enumerable: false,
        writable: true,
        configurable: true
      });
    }
  }
}

const PG_ERROR_CODE_RE = /^[0-9A-Z]{5}$/u;
const PG_ERROR_SEVERITIES = new Set(["ERROR", "FATAL", "PANIC", "WARNING", "NOTICE", "DEBUG", "INFO", "LOG"]);

function sanitizePgError(error: unknown): SanitizedPgError | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const record = error as Record<string, unknown>;
  let code: unknown;
  let severity: unknown;
  try {
    code = record.code;
    severity = record.severity;
  } catch {
    return undefined;
  }
  const sanitized: SanitizedPgError = {};
  if (typeof code === "string" && PG_ERROR_CODE_RE.test(code)) {
    sanitized.code = code;
  }
  if (typeof severity === "string" && PG_ERROR_SEVERITIES.has(severity)) {
    sanitized.severity = severity;
  }
  return sanitized.code !== undefined || sanitized.severity !== undefined ? sanitized : undefined;
}

type Migration = { file: string; version: string; name: string; checksum: string; sql: string };

const DOLLAR_TAG_RE = /\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/uy;
const IDENT_START_RE = /[A-Za-z_\u0080-\uffff]/u;
const IDENT_CONT_RE = /[A-Za-z0-9_$\u0080-\uffff]/u;

function matchForbiddenTransactionControl(tokens: string[]): string | null {
  const first = tokens[0];
  if (!first) return null;
  const second = tokens[1];
  if (first === "ROLLBACK") {
    return second === "TO" ? "ROLLBACK TO" : "ROLLBACK";
  }
  if (first === "RELEASE") {
    return second === "SAVEPOINT" ? "RELEASE SAVEPOINT" : "RELEASE";
  }
  if (
    first === "BEGIN" ||
    first === "COMMIT" ||
    first === "END" ||
    first === "ABORT" ||
    first === "SAVEPOINT"
  ) {
    return first;
  }
  if (first === "START" && second === "TRANSACTION") {
    return "START TRANSACTION";
  }
  if (first === "PREPARE" && second === "TRANSACTION") {
    return "PREPARE TRANSACTION";
  }
  return null;
}

function scanSingleQuotedString(sql: string, startQuoteIndex: number, escapeBackslash: boolean): number {
  let i = startQuoteIndex + 1;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (escapeBackslash && ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "'") {
      if (sql[i + 1] === "'") {
        i += 2;
        continue;
      }
      return i + 1;
    }
    i++;
  }
  return sql.length;
}

interface TopLevelStatement {
  readonly start: number;
  readonly end: number;
  readonly tokens: string[];
}

function scanTopLevelStatements(sql: string): TopLevelStatement[] {
  let i = 0;
  let parenDepth = 0;
  let statementTokens: string[] = [];
  let statementStart = -1;
  const statements: TopLevelStatement[] = [];

  const pushToken = (token: string, at: number): void => {
    if (parenDepth !== 0) return;
    if (statementStart === -1) statementStart = at;
    if (statementTokens.length < 2) statementTokens.push(token);
  };

  const closeStatement = (end: number): void => {
    if (statementStart === -1) {
      statementTokens = [];
      return;
    }
    statements.push({ start: statementStart, end, tokens: statementTokens });
    statementTokens = [];
    statementStart = -1;
  };

  while (i < sql.length) {
    const ch = sql[i]!;

    // Whitespace
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      i++;
      continue;
    }

    // Line comment: -- ...
    if (ch === "-" && sql[i + 1] === "-") {
      const nl = sql.indexOf("\n", i + 2);
      i = nl === -1 ? sql.length : nl + 1;
      continue;
    }

    // Block comment: /* ... */ (PostgreSQL supports nested block comments)
    if (ch === "/" && sql[i + 1] === "*") {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (sql[i] === "*" && sql[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      continue;
    }

    // Escape string literal: E'...' / e'...'
    if ((ch === "E" || ch === "e") && sql[i + 1] === "'") {
      pushToken("<literal>", i);
      i = scanSingleQuotedString(sql, i + 1, true);
      continue;
    }

    // Standard single-quoted string literal: '...'
    if (ch === "'") {
      pushToken("<literal>", i);
      i = scanSingleQuotedString(sql, i, false);
      continue;
    }

    // Dollar-quoted string literal: $tag$...$tag$
    if (ch === "$") {
      DOLLAR_TAG_RE.lastIndex = i;
      const tagMatch = DOLLAR_TAG_RE.exec(sql);
      if (tagMatch) {
        const tag = tagMatch[0];
        pushToken("<literal>", i);
        const closeIndex = sql.indexOf(tag, i + tag.length);
        i = closeIndex === -1 ? sql.length : closeIndex + tag.length;
        continue;
      }
      pushToken("$", i);
      i++;
      continue;
    }

    // Double-quoted identifier: "..."
    if (ch === '"') {
      pushToken("<ident>", i);
      i++;
      while (i < sql.length) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Parentheses
    if (ch === "(") {
      pushToken("(", i);
      parenDepth++;
      i++;
      continue;
    }
    if (ch === ")") {
      if (parenDepth > 0) parenDepth--;
      i++;
      continue;
    }

    // Top-level statement terminator
    if (ch === ";") {
      if (parenDepth === 0) closeStatement(i + 1);
      i++;
      continue;
    }

    // Unquoted identifier / keyword
    if (IDENT_START_RE.test(ch)) {
      const start = i;
      i++;
      while (i < sql.length && IDENT_CONT_RE.test(sql[i]!)) {
        i++;
      }
      pushToken(sql.slice(start, i).toUpperCase(), start);
      continue;
    }

    // Any other character/operator/digit
    pushToken(ch, i);
    i++;
  }

  closeStatement(sql.length);
  return statements;
}

function findTopLevelTransactionControl(sql: string): string | null {
  for (const statement of scanTopLevelStatements(sql)) {
    const forbidden = matchForbiddenTransactionControl(statement.tokens);
    if (forbidden) return forbidden;
  }
  return null;
}

/**
 * Repository migrations wrap their body in one outer `BEGIN; ... COMMIT;`. The
 * runner already executes each migration inside its own transaction, so that
 * single outer pair is removed before execution; any other top-level
 * transaction control is still rejected. The checksum is always computed over
 * the original bytes.
 */
function stripOuterTransactionWrapper(sql: string): string {
  const statements = scanTopLevelStatements(sql);
  if (statements.length < 2) return sql;
  const first = statements[0]!;
  const last = statements[statements.length - 1]!;
  const opens = first.tokens.length === 1 && first.tokens[0] === "BEGIN";
  const closes = last.tokens.length === 1 && (last.tokens[0] === "COMMIT" || last.tokens[0] === "END");
  if (!opens || !closes) return sql;
  return sql.slice(first.end, last.start).trim();
}

const STAGED_OPENING_BEGIN_RE = /^\s*begin\s*;\s*/iu;
const STAGED_CLOSING_COMMIT_RE = /\s*commit\s*;\s*$/iu;

/**
 * Self-host init stages migrations with their outer wrapper already removed, and
 * existing installations recorded checksums over those staged bytes. The pair is
 * removed only when both ends match; otherwise (for example, comments before
 * BEGIN) the file is left whole for `stripOuterTransactionWrapper`, because
 * dropping just the COMMIT would leave an orphan BEGIN.
 */
export function stageMigrationSql(raw: string): string {
  const sql = raw.replace(/^\uFEFF/u, "");
  if (!STAGED_OPENING_BEGIN_RE.test(sql) || !STAGED_CLOSING_COMMIT_RE.test(sql)) return sql;
  return sql.replace(STAGED_OPENING_BEGIN_RE, "").replace(STAGED_CLOSING_COMMIT_RE, "");
}

async function destroyClient(client: MigrationClient, file?: string): Promise<void> {
  const release = typeof client.release === "function" ? client.release.bind(client) : undefined;
  const end = typeof client.end === "function" ? client.end.bind(client) : undefined;
  if (!release && !end) {
    throw new MigrationError(
      "SESSION_DESTROY_FAILED",
      "Failed to destroy database session: client missing release/end",
      { ...(file ? { file } : {}), discardSession: true }
    );
  }
  try {
    if (release) {
      await release(true);
    } else if (end) {
      await end();
    }
  } catch (destroyError) {
    const cause = sanitizePgError(destroyError);
    throw new MigrationError(
      "SESSION_DESTROY_FAILED",
      "Failed to destroy database session; discard the database session",
      {
        ...(file ? { file } : {}),
        discardSession: true,
        ...(cause ? { cause } : {})
      }
    );
  }
}

async function readMigrations(directory: string): Promise<Migration[]> {
  const files = (await readdir(directory)).filter((file) => file.toLowerCase().endsWith(".sql")).sort();
  const migrations: Migration[] = [];
  for (const file of files) {
    const match = /^(\d{14})_([a-z0-9_]+)\.sql$/u.exec(file);
    if (!match) {
      throw new MigrationError("INVALID_FILENAME", `Invalid migration filename: ${file}`, { file });
    }
    if (migrations.some((item) => item.version === match[1])) {
      throw new MigrationError("DUPLICATE_VERSION", `Duplicate migration version: ${file}`, { file });
    }
    const bytes = await readFile(join(directory, file));
    const sql = stripOuterTransactionWrapper(bytes.toString("utf8").replace(/^\uFEFF/u, ""));
    const forbidden = findTopLevelTransactionControl(sql);
    if (forbidden) {
      throw new MigrationError(
        "FORBIDDEN_TRANSACTION_CONTROL",
        `Migration contains forbidden top-level transaction control (${forbidden}): ${file}`,
        { file }
      );
    }
    migrations.push({
      file,
      version: match[1]!,
      name: match[2]!,
      checksum: createHash("sha256").update(bytes).digest("hex"),
      sql
    });
  }
  return migrations;
}

export async function runMigrations(
  client: MigrationClient,
  directory: string,
  backup: BackupPort
): Promise<string[]> {
  const migrations = await readMigrations(directory);

  try {
    await client.query("SELECT pg_advisory_lock(1936876914, 22)");
  } catch (error) {
    await destroyClient(client);
    const cause = sanitizePgError(error);
    throw new MigrationError(
      "LOCK_FAILED",
      "Failed to acquire migration advisory lock; discard the database session",
      {
        discardSession: true,
        ...(cause ? { cause } : {})
      }
    );
  }

  let primaryError: MigrationError | undefined;
  let sessionPoisoned = false;
  const applied: string[] = [];

  try {
    try {
      await client.query("CREATE SCHEMA IF NOT EXISTS supabase_migrations");
      await client.query(
        "CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text)"
      );
    } catch (error) {
      const cause = sanitizePgError(error);
      throw new MigrationError("HISTORY_INIT_FAILED", "Failed to initialize migration history schema", {
        ...(cause ? { cause } : {})
      });
    }

    let history: { rows: Record<string, unknown>[] };
    try {
      const exists = await client.query(
        "SELECT to_regclass('supabase_migrations.migration_checksums') IS NOT NULL AS present"
      );
      history = await client.query(
        exists.rows[0]?.present
          ? "SELECT m.version, c.checksum FROM supabase_migrations.schema_migrations m LEFT JOIN supabase_migrations.migration_checksums c USING (version) ORDER BY m.version"
          : "SELECT version, NULL::text AS checksum FROM supabase_migrations.schema_migrations ORDER BY version"
      );
    } catch (error) {
      const cause = sanitizePgError(error);
      throw new MigrationError("HISTORY_READ_FAILED", "Failed to read migration history", {
        ...(cause ? { cause } : {})
      });
    }

    for (const [index, row] of history.rows.entries()) {
      const migration = migrations[index];
      if (!migration || row.version !== migration.version) {
        throw new MigrationError(
          "HISTORY_PREFIX_MISMATCH",
          `Migration history is not an exact prefix: ${String(row.version)}`,
          migration ? { file: migration.file } : {}
        );
      }
      if (row.checksum !== migration.checksum) {
        throw new MigrationError(
          "CHECKSUM_MISMATCH",
          `Migration checksum mismatch or missing checksum: ${migration.file}`,
          { file: migration.file }
        );
      }
    }

    const pending = migrations.slice(history.rows.length);
    if (pending.length > 0) {
      try {
        await backup.backupBeforeMigrate();
      } catch (error) {
        const cause = sanitizePgError(error);
        throw new MigrationError("BACKUP_FAILED", "Pre-migration backup failed", {
          ...(cause ? { cause } : {})
        });
      }

      for (const migration of pending) {
        try {
          await client.query("BEGIN");
          const txStart = await client.query("SELECT txid_current()::text AS txid");
          const expectedTxId = txStart.rows[0]?.txid;
          if (typeof expectedTxId !== "string" || expectedTxId.length === 0) {
            throw new MigrationError(
              "TRANSACTION_CLOSED_BY_MIGRATION",
              `Failed to establish migration transaction: ${migration.file}`,
              { file: migration.file }
            );
          }
          await client.query(
            "CREATE TABLE IF NOT EXISTS supabase_migrations.migration_checksums (version text PRIMARY KEY REFERENCES supabase_migrations.schema_migrations(version), checksum text NOT NULL)"
          );
          await client.query(migration.sql);
          const txCheck = await client.query("SELECT txid_current_if_assigned()::text AS txid");
          if (txCheck.rows[0]?.txid !== expectedTxId) {
            throw new MigrationError(
              "TRANSACTION_CLOSED_BY_MIGRATION",
              `Migration closed or replaced the active transaction: ${migration.file}`,
              { file: migration.file }
            );
          }
          await client.query(
            "INSERT INTO supabase_migrations.schema_migrations (version, name, statements) VALUES ($1, $2, $3)",
            [migration.version, migration.name, [migration.sql]]
          );
          await client.query(
            "INSERT INTO supabase_migrations.migration_checksums (version, checksum) VALUES ($1, $2)",
            [migration.version, migration.checksum]
          );
          await client.query("COMMIT");
        } catch (error) {
          const sanitizedCause = error instanceof MigrationError ? error : sanitizePgError(error);
          const wrapped =
            error instanceof MigrationError
              ? error
              : new MigrationError("MIGRATION_EXECUTION_FAILED", `Migration failed: ${migration.file}`, {
                  file: migration.file,
                  ...(sanitizedCause ? { cause: sanitizedCause } : {})
                });
          try {
            await client.query("ROLLBACK");
          } catch {
            sessionPoisoned = true;
            throw new MigrationError(
              "ROLLBACK_FAILED",
              `Migration failed and rollback failed; discard the database session: ${migration.file}`,
              {
                file: migration.file,
                discardSession: true,
                ...(sanitizedCause ? { cause: sanitizedCause } : {})
              }
            );
          }
          throw wrapped;
        }
        applied.push(migration.version);
      }
    }
  } catch (error) {
    if (error instanceof MigrationError) {
      primaryError = error;
    } else {
      const cause = sanitizePgError(error);
      primaryError = new MigrationError("MIGRATION_EXECUTION_FAILED", "Migration run failed", {
        ...(cause ? { cause } : {})
      });
    }
  }

  if (sessionPoisoned) {
    await destroyClient(client, primaryError?.file);
    throw primaryError!;
  }

  let unlockFailed = false;
  let unlockError: unknown;
  try {
    const unlockResult = await client.query("SELECT pg_advisory_unlock(1936876914, 22)");
    if (unlockResult.rows[0]?.pg_advisory_unlock !== true) {
      unlockFailed = true;
    }
  } catch (error) {
    unlockFailed = true;
    unlockError = error;
  }

  if (unlockFailed) {
    await destroyClient(client, primaryError?.file);
    if (primaryError) {
      const fileSuffix = primaryError.file ? `: ${primaryError.file}` : "";
      throw new MigrationError(
        "MIGRATION_AND_UNLOCK_FAILED",
        `Migration failed and advisory unlock failed; discard the database session${fileSuffix}`,
        {
          ...(primaryError.file ? { file: primaryError.file } : {}),
          discardSession: true,
          cause: primaryError
        }
      );
    }
    const cause = sanitizePgError(unlockError);
    throw new MigrationError(
      "UNLOCK_FAILED",
      "Migration advisory unlock failed; discard the database session",
      {
        discardSession: true,
        ...(cause ? { cause } : {})
      }
    );
  }

  if (primaryError) {
    throw primaryError;
  }

  return applied;
}
