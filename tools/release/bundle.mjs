// Assembles dist-release/superRestaurant-<version>/ (PLAN.md §2.2) from production build
// artifacts, verifies the tree carries no secrets/test sources, and writes INVENTARIO.sha256.
// Usage: node tools/release/bundle.mjs --version <ver> --sources <dir> (--runtime-src <dir> | --fetch-runtime) [--out <dir>]
// It never runs builds and never executes or extracts the runtime archives: the caller (OL-64)
// supplies app artifacts and either an extracted runtime/ or asks fetch-runtime.mjs to download.
import { createHash } from "node:crypto";
import console from "node:console";
import { createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fetchEntries, findEntry, loadLock } from "./fetch-runtime.mjs";

const VERSION_RE = /^[0-9A-Za-z](?:[0-9A-Za-z._-]{0,62}[0-9A-Za-z_-])?$/u;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;
const SHA256 = /^[0-9a-f]{64}$/u;
const APP_PARTS = ["api", "web", "kds", "local-host", "sql"];
const RUNTIME_PARTS = ["node", "pgsql", "gotrue", "caddy", "cloudflared"];
const DATA_PARTS = ["pgdata", "storage", "config", "logs", "backups", "ca"];
const RUNTIME_LOCK_IDS = { node: "node", pgsql: "postgresql", gotrue: "gotrue", caddy: "caddy", cloudflared: "cloudflared" };
const DEV_ONLY = new Set(["eslint", "turbo", "typescript", "typescript-eslint", "@eslint/js", "@super-restaurant/config"]);

export class BundleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "BundleError";
    this.code = code;
  }
}

/** Masks secret-looking values in messages before they reach logs or the console. */
export function redactSecrets(text) {
  return String(text)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/giu, "Bearer [REDACTED]")
    .replace(/("?(?:password|passwd|secret|token|api[_-]?key|authorization)"?\s*[:=]\s*)("?)([^"'\s,;}]+)\2/giu, "$1$2[REDACTED]$2");
}

export function validateVersion(version) {
  if (
    typeof version !== "string" ||
    !VERSION_RE.test(version) ||
    version.includes("..") ||
    version === "current" ||
    WINDOWS_RESERVED_RE.test(version)
  ) {
    throw new BundleError("BUNDLE_INVALID_VERSION", `Refusing version: ${String(version)}`);
  }
  return version;
}

export function parseArgs(argv) {
  const options = { version: "", sources: "", runtimeSrc: "", batSrc: "", outDir: "", root: process.cwd(), force: false, fetchRuntime: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--version") options.version = argv[(index += 1)];
    else if (arg === "--sources") options.sources = argv[(index += 1)];
    else if (arg === "--runtime-src") options.runtimeSrc = argv[(index += 1)];
    else if (arg === "--bat-src") options.batSrc = argv[(index += 1)];
    else if (arg === "--out") options.outDir = argv[(index += 1)];
    else if (arg === "--root") options.root = argv[(index += 1)];
    else if (arg === "--force") options.force = true;
    else if (arg === "--fetch-runtime") options.fetchRuntime = true;
    else throw new BundleError("BUNDLE_BAD_ARGS", `Unknown argument: ${arg}`);
  }
  if (!options.version) throw new BundleError("BUNDLE_BAD_ARGS", "Missing --version <ver>");
  if (!options.sources) throw new BundleError("BUNDLE_BAD_ARGS", "Missing --sources <dir>");
  if (options.runtimeSrc && options.fetchRuntime) throw new BundleError("BUNDLE_BAD_ARGS", "Pass --runtime-src or --fetch-runtime, not both");
  if (typeof options.version !== "string" || typeof options.sources !== "string") throw new BundleError("BUNDLE_BAD_ARGS", "Missing value for an option");
  return options;
}

async function pathInfo(path) {
  return stat(path).catch(() => null);
}

async function readDirSorted(path) {
  return (await readdir(path)).sort();
}

function isSecretFile(name) {
  return name.toLowerCase().startsWith(".env");
}

function isForbidden(name, isDirectory) {
  if (isSecretFile(name)) return true;
  if (name === ".git" || name === "coverage" || name === ".test-dist" || name === "__tests__") return true;
  if (name.endsWith(".tsbuildinfo")) return true;
  if (!isDirectory && /\.(?:test|spec)\.[^.]+$/iu.test(name)) return true;
  return false;
}

/**
 * Copies `src` into `dest`, dereferencing symlinks so the release tree is real files.
 * Cycles are rejected; every file ends up as a regular file.
 */
async function copyEntry(src, dest, visiting) {
  const info = await lstat(src);
  if (info.isSymbolicLink()) {
    const real = await realpath(src);
    return copyEntry(real, dest, visiting);
  }
  if (info.isDirectory()) {
    const real = await realpath(src);
    if (visiting.has(real)) throw new BundleError("BUNDLE_SYMLINK_CYCLE", `Symlink cycle at ${real}`);
    visiting.add(real);
    try {
      await mkdir(dest, { recursive: true });
      for (const name of await readDirSorted(src)) await copyEntry(join(src, name), join(dest, name), visiting);
    } finally {
      visiting.delete(real);
    }
    return;
  }
  if (info.isFile()) {
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(src, dest);
    return;
  }
  throw new BundleError("BUNDLE_UNSUPPORTED_FILE", `Refusing non-regular file: ${src}`);
}

/** Returns every forbidden path (relative, posix separators) in an assembled tree. */
export async function scanForbidden(root) {
  const violations = [];
  async function walk(dir, rel) {
    for (const name of await readDirSorted(dir)) {
      const abs = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      const info = await lstat(abs);
      if (info.isSymbolicLink()) continue;
      if (isForbidden(name, info.isDirectory())) {
        violations.push(relPath);
        continue;
      }
      if (info.isDirectory()) {
        if (name === "node_modules") continue;
        await walk(abs, relPath);
      }
    }
  }
  await walk(root, "");
  return violations;
}

/** Rejects dev-only packages that must never ship (heuristic guard for bad build inputs). */
export async function scanDevModules(root) {
  const violations = [];
  async function walk(dir, rel) {
    for (const name of await readDirSorted(dir)) {
      const abs = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      const info = await lstat(abs);
      if (info.isSymbolicLink() || !info.isDirectory()) continue;
      if (name === "node_modules") {
        for (const moduleName of await readDirSorted(abs)) {
          if (DEV_ONLY.has(moduleName)) violations.push(`${relPath}/${moduleName}`);
          else if (moduleName.startsWith("@")) {
            for (const scoped of await readDirSorted(join(abs, moduleName))) {
              if (DEV_ONLY.has(`${moduleName}/${scoped}`)) violations.push(`${relPath}/${moduleName}/${scoped}`);
            }
          }
        }
        continue;
      }
      await walk(abs, relPath);
    }
  }
  await walk(root, "");
  return violations;
}

async function sha256File(path) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { sha256: hash.digest("hex"), bytes };
}

/** Sorted sha256 inventory of every regular file under `root`; symlinks are excluded. */
export async function hashTree(root) {
  const entries = [];
  async function walk(dir, rel) {
    for (const name of await readDirSorted(dir)) {
      const abs = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      const info = await lstat(abs);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        await walk(abs, relPath);
        continue;
      }
      if (!info.isFile()) continue;
      entries.push({ path: relPath, ...(await sha256File(abs)) });
    }
  }
  await walk(root, "");
  entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return entries;
}

export function formatInventory(entries) {
  return `${entries.map((entry) => `${entry.sha256}  ${entry.path}`).join("\n")}\n`;
}

/** Validates the pinned runtime lock and that an extracted runtime has the five expected dirs. */
export async function verifyRuntime(runtimeSrc, lockPath) {
  const lock = await loadLock(lockPath);
  const missing = [];
  for (const [dirName, id] of Object.entries(RUNTIME_LOCK_IDS)) {
    const entry = findEntry(lock, id);
    if (entry.sha256 !== null && !SHA256.test(String(entry.sha256).toLowerCase())) {
      throw new BundleError("BUNDLE_INVALID_LOCK", `Entry ${id} has an invalid sha256`);
    }
    if (!(await pathInfo(join(runtimeSrc, dirName)))?.isDirectory()) missing.push(dirName);
  }
  if (missing.length > 0) throw new BundleError("BUNDLE_MISSING_RUNTIME_DIR", `runtime is missing: ${missing.join(", ")}`);
  return lock;
}

async function installRuntime(staging, { runtimeSrc, download, lockPath }) {
  const runtimeDir = join(staging, "runtime");
  await mkdir(runtimeDir, { recursive: true });
  if (runtimeSrc) {
    await verifyRuntime(runtimeSrc, lockPath);
    for (const part of RUNTIME_PARTS) await copyEntry(join(runtimeSrc, part), join(runtimeDir, part), new Set());
    return;
  }
  await download(runtimeDir);
  const filled = (await readdir(runtimeDir)).length > 0;
  if (!filled) throw new BundleError("BUNDLE_EMPTY_RUNTIME", "Runtime download produced no files");
}

/**
 * Builds the release tree atomically. `sources` is a directory with api/web/kds/local-host/sql.
 * Runtime comes from `runtimeSrc` (extracted dirs) or `download(dir)` (fetch-runtime port).
 */
export async function createBundle({
  version,
  sources,
  runtimeSrc,
  download,
  batSrc,
  outDir,
  root = process.cwd(),
  force = false,
  lockPath = join(dirname(fileURLToPath(import.meta.url)), "third-party.lock.json"),
} = {}) {
  validateVersion(version);
  if (!sources) throw new BundleError("BUNDLE_MISSING_SOURCE", "No sources directory");
  if (!runtimeSrc && typeof download !== "function") throw new BundleError("BUNDLE_MISSING_RUNTIME", "Pass runtimeSrc or download");
  const rootDir = resolve(root);
  const out = outDir ? resolve(rootDir, outDir) : join(rootDir, "dist-release", `superRestaurant-${version}`);
  const staging = `${out}.partial-${process.pid}`;
  const sourcesDir = resolve(rootDir, sources);
  if (!(await pathInfo(sourcesDir))?.isDirectory()) throw new BundleError("BUNDLE_MISSING_SOURCE", `No such sources directory: ${sourcesDir}`);

  for (const part of APP_PARTS) {
    if (!(await pathInfo(join(sourcesDir, part)))?.isDirectory()) {
      throw new BundleError("BUNDLE_MISSING_SOURCE", `sources is missing ${part}/`);
    }
  }
  if (batSrc !== undefined && !(await pathInfo(resolve(rootDir, batSrc)))?.isDirectory()) {
    throw new BundleError("BUNDLE_MISSING_SOURCE", `No such bat directory: ${batSrc}`);
  }

  if (await pathInfo(out)) {
    if (!force) throw new BundleError("BUNDLE_EXISTS", `Refusing to overwrite ${out}; pass --force`);
    await rm(out, { recursive: true, force: true });
  }

  const versionDir = join(staging, "app", version);
  try {
    await rm(staging, { recursive: true, force: true });
    await mkdir(versionDir, { recursive: true });
    for (const part of APP_PARTS) await copyEntry(join(sourcesDir, part), join(versionDir, part), new Set());

    if (batSrc !== undefined) {
      const batDir = resolve(rootDir, batSrc);
      for (const name of await readDirSorted(batDir)) {
        if (!name.toLowerCase().endsWith(".bat")) continue;
        await copyEntry(join(batDir, name), join(staging, name), new Set());
      }
    }

    for (const part of DATA_PARTS) await mkdir(join(staging, "data", part), { recursive: true });
    await installRuntime(staging, { runtimeSrc: runtimeSrc ? resolve(rootDir, runtimeSrc) : undefined, download, lockPath });

    const forbidden = [...(await scanForbidden(staging)), ...(await scanDevModules(staging))];
    if (forbidden.length > 0) {
      throw new BundleError("BUNDLE_FORBIDDEN_FILES", `Release tree contains forbidden files: ${forbidden.slice(0, 10).join(", ")}`);
    }

    const entries = await hashTree(staging);
    await writeFile(join(staging, "INVENTARIO.sha256"), formatInventory(entries), "utf8");
    await mkdir(dirname(out), { recursive: true });
    await rename(staging, out);
    return { outDir: out, version, files: entries.length, bytes: entries.reduce((total, entry) => total + entry.bytes, 0), entries };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const root = resolve(options.root);
  const lockPath = join(dirname(fileURLToPath(import.meta.url)), "third-party.lock.json");
  const lock = await loadLock(lockPath);
  const download = async (destDir) => {
    const ids = lock.entries.filter((entry) => typeof entry.sha256 === "string").map((entry) => entry.id);
    await fetchEntries({ lock, destDir, ids });
  };
  const defaultRuntime = join(root, "runtime");
  const defaultBat = join(root, "infra", "local", "bat");
  const batSrc = options.batSrc || ((await pathInfo(defaultBat))?.isDirectory() ? defaultBat : undefined);
  const runtimeSrc =
    options.runtimeSrc || (!options.fetchRuntime && (await pathInfo(defaultRuntime))?.isDirectory() ? defaultRuntime : undefined);
  if (!runtimeSrc && !options.fetchRuntime) {
    throw new BundleError("BUNDLE_MISSING_RUNTIME", "Pass --runtime-src <dir> or --fetch-runtime");
  }
  const result = await createBundle({
    version: options.version,
    sources: options.sources,
    runtimeSrc: runtimeSrc || undefined,
    download: runtimeSrc ? undefined : download,
    batSrc,
    outDir: options.outDir || undefined,
    root,
    force: options.force,
    lockPath,
  });
  console.log(`bundle ${result.version}: ${result.files} files, ${result.bytes}B -> ${result.outDir}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`${error.code ?? "BUNDLE_ERROR"}: ${redactSecrets(error instanceof Error ? error.message : String(error))}`);
    process.exitCode = 1;
  });
}
