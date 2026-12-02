import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";

export interface InstallPorts {
  readonly web: number;
  readonly api: number;
  readonly kds: number;
  readonly auth: number;
  readonly postgres: number;
  readonly gateway: number;
}

export interface TunnelConfig {
  readonly hostname: string;
}

export interface BackupConfig {
  readonly hour: number;
  readonly externalDir?: string;
}

/**
 * On-disk `install.json` contract. It deliberately holds no secrets: passwords,
 * tokens and keys belong in `secrets.dat` (see `secrets.ts`). Unknown fields are
 * rejected so a secret can never be smuggled into this plaintext file.
 */
export interface InstallConfig {
  readonly deploymentMode: "local";
  readonly ports: InstallPorts;
  readonly dataDir: string;
  readonly corsOrigins: string[];
  readonly tunnel?: TunnelConfig;
  readonly backup?: BackupConfig;
}

export class InstallConfigError extends Error {
  public constructor(code: string) {
    super(code);
    this.name = "InstallConfigError";
  }
}

const TOP_LEVEL_KEYS = ["deploymentMode", "ports", "dataDir", "corsOrigins", "tunnel", "backup"] as const;
const PORT_NAMES = ["web", "api", "kds", "auth", "postgres", "gateway"] as const;
const TUNNEL_KEYS = ["hostname"] as const;
const BACKUP_KEYS = ["hour", "externalDir"] as const;
const MIN_PORT = 1024;
const MAX_PORT = 65_535;

export async function readInstallConfig(path: string): Promise<InstallConfig> {
  const raw = await readFile(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InstallConfigError("INSTALL_CONFIG_INVALID_JSON");
  }
  return parseInstallConfig(parsed);
}

export function parseInstallConfig(value: unknown): InstallConfig {
  const root = asObject(value, "INSTALL_CONFIG_INVALID");
  rejectUnknownKeys(root, TOP_LEVEL_KEYS, "INSTALL_CONFIG_UNKNOWN_FIELD");

  if (root.deploymentMode !== "local") throw new InstallConfigError("INSTALL_CONFIG_DEPLOYMENT_MODE_INVALID");

  const ports = parsePorts(root.ports);
  const dataDir = asNonEmptyString(root.dataDir, "INSTALL_CONFIG_DATA_DIR_INVALID");
  const corsOrigins = parseCorsOrigins(root.corsOrigins);
  const tunnel = parseTunnel(root.tunnel);
  const backup = parseBackup(root.backup);

  return {
    deploymentMode: "local",
    ports,
    dataDir,
    corsOrigins,
    ...(tunnel === undefined ? {} : { tunnel }),
    ...(backup === undefined ? {} : { backup }),
  };
}

export async function writeInstallConfig(path: string, config: InstallConfig): Promise<void> {
  const validated = parseInstallConfig(config);
  const serialized = `${JSON.stringify(validated, null, 2)}\n`;
  await mkdir(dirname(path), { recursive: true });
  await writeAtomically(path, serialized);
}

async function writeAtomically(path: string, contents: string): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(temporaryPath, "w", 0o600);
    await handle.writeFile(contents, { encoding: "utf8" });
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporaryPath, path);
  } catch (error) {
    if (handle !== undefined) {
      await handle.close().catch(() => undefined);
    }
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

function parsePorts(value: unknown): InstallPorts {
  const ports = asObject(value, "INSTALL_CONFIG_PORTS_INVALID");
  rejectUnknownKeys(ports, PORT_NAMES, "INSTALL_CONFIG_PORTS_UNKNOWN_FIELD");

  const parsed: Record<(typeof PORT_NAMES)[number], number> = {
    web: 0,
    api: 0,
    kds: 0,
    auth: 0,
    postgres: 0,
    gateway: 0,
  };
  const seen = new Set<number>();
  for (const name of PORT_NAMES) {
    const port = asPort(ports[name]);
    if (seen.has(port)) throw new InstallConfigError("INSTALL_CONFIG_PORTS_DUPLICATED");
    seen.add(port);
    parsed[name] = port;
  }
  return {
    web: parsed.web,
    api: parsed.api,
    kds: parsed.kds,
    auth: parsed.auth,
    postgres: parsed.postgres,
    gateway: parsed.gateway,
  };
}

function asPort(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < MIN_PORT || value > MAX_PORT) {
    throw new InstallConfigError("INSTALL_CONFIG_PORT_OUT_OF_RANGE");
  }
  return value;
}

function parseCorsOrigins(value: unknown): string[] {
  if (!Array.isArray(value)) throw new InstallConfigError("INSTALL_CONFIG_CORS_ORIGINS_INVALID");
  return value.map((origin) => asNonEmptyString(origin, "INSTALL_CONFIG_CORS_ORIGINS_INVALID"));
}

function parseTunnel(value: unknown): TunnelConfig | undefined {
  if (value === undefined) return undefined;
  const tunnel = asObject(value, "INSTALL_CONFIG_TUNNEL_INVALID");
  rejectUnknownKeys(tunnel, TUNNEL_KEYS, "INSTALL_CONFIG_TUNNEL_INVALID");
  return { hostname: asNonEmptyString(tunnel.hostname, "INSTALL_CONFIG_TUNNEL_INVALID") };
}

function parseBackup(value: unknown): BackupConfig | undefined {
  if (value === undefined) return undefined;
  const backup = asObject(value, "INSTALL_CONFIG_BACKUP_INVALID");
  rejectUnknownKeys(backup, BACKUP_KEYS, "INSTALL_CONFIG_BACKUP_INVALID");

  const hour = backup.hour;
  if (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new InstallConfigError("INSTALL_CONFIG_BACKUP_HOUR_INVALID");
  }
  if (backup.externalDir === undefined) return { hour };
  return { hour, externalDir: asNonEmptyString(backup.externalDir, "INSTALL_CONFIG_BACKUP_EXTERNAL_DIR_INVALID") };
}

function asObject(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new InstallConfigError(code);
  return value as Record<string, unknown>;
}

function asNonEmptyString(value: unknown, code: string): string {
  if (typeof value !== "string" || value.trim() === "") throw new InstallConfigError(code);
  return value;
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: readonly string[], code: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new InstallConfigError(code);
  }
}
