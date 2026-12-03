// Downloads the pinned Windows x64 runtime artifacts listed in third-party.lock.json.
// Only fetches and verifies bytes: it never executes, extracts or installs anything it downloads.
/* global fetch */
import { createHash } from "node:crypto";
import console from "node:console";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import process from "node:process";
import { URL, fileURLToPath, pathToFileURL } from "node:url";

const LOCK_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "third-party.lock.json");
const SHA256 = /^[0-9a-f]{64}$/u;

export class ReleaseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ReleaseError";
    this.code = code;
  }
}

export async function loadLock(lockPath = LOCK_PATH) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(lockPath, "utf8"));
  } catch (error) {
    throw new ReleaseError("RELEASE_LOCK_UNREADABLE", `Cannot read ${lockPath}: ${error.message}`);
  }
  if (!Array.isArray(parsed?.entries)) throw new ReleaseError("RELEASE_LOCK_INVALID", "Lock must contain an entries array");
  const ids = new Set();
  for (const entry of parsed.entries) {
    if (typeof entry?.id !== "string" || entry.id.length === 0) throw new ReleaseError("RELEASE_LOCK_INVALID", "Every entry needs a string id");
    if (ids.has(entry.id)) throw new ReleaseError("RELEASE_LOCK_INVALID", `Duplicate entry id: ${entry.id}`);
    ids.add(entry.id);
  }
  return parsed;
}

export function findEntry(lock, id) {
  const entry = lock.entries.find((candidate) => candidate.id === id);
  if (!entry) throw new ReleaseError("RELEASE_UNKNOWN_ENTRY", `Unknown entry: ${id}`);
  return entry;
}

export function assertFetchable(entry) {
  if (typeof entry.sha256 !== "string" || !SHA256.test(entry.sha256)) {
    throw new ReleaseError("RELEASE_MISSING_SHA256", `Refusing ${entry.id}: sha256 is null or unverified (${entry.todo ?? "no TODO marker"})`);
  }
  if (typeof entry.url !== "string" || entry.url.length === 0) {
    throw new ReleaseError("RELEASE_MISSING_URL", `Refusing ${entry.id}: no download URL`);
  }
  let url;
  try {
    url = new URL(entry.url);
  } catch {
    throw new ReleaseError("RELEASE_INVALID_URL", `Refusing ${entry.id}: invalid URL ${entry.url}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ReleaseError("RELEASE_INVALID_URL", `Refusing ${entry.id}: unsupported protocol ${url.protocol}`);
  }
  if (basename(entry.file) !== entry.file || entry.file.length === 0) {
    throw new ReleaseError("RELEASE_INVALID_FILENAME", `Refusing ${entry.id}: unsafe file name ${entry.file}`);
  }
  return entry;
}

export async function downloadEntry(entry, { destDir, fetchImpl = fetch } = {}) {
  assertFetchable(entry);
  if (typeof destDir !== "string" || destDir.length === 0) throw new ReleaseError("RELEASE_MISSING_DEST", "A destination directory is required");
  await mkdir(destDir, { recursive: true });
  const target = resolve(destDir, entry.file);
  const partial = `${target}.part`;

  const response = await fetchImpl(entry.url, { redirect: "follow" });
  if (!response.ok) {
    await response.body?.cancel?.();
    throw new ReleaseError("RELEASE_HTTP_STATUS", `Refusing ${entry.id}: HTTP ${response.status} from ${entry.url}`);
  }
  if (!response.body) throw new ReleaseError("RELEASE_EMPTY_BODY", `Refusing ${entry.id}: empty response body`);

  const hash = createHash("sha256");
  const handle = await open(partial, "w");
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      hash.update(chunk);
      bytes += chunk.length;
      await handle.write(chunk);
    }
  } catch (error) {
    await handle.close();
    await rm(partial, { force: true });
    throw new ReleaseError("RELEASE_DOWNLOAD_FAILED", `Refusing ${entry.id}: download failed (${error.message})`);
  }
  await handle.close();

  const actual = hash.digest("hex");
  if (actual !== entry.sha256) {
    await rm(partial, { force: true });
    throw new ReleaseError("RELEASE_HASH_MISMATCH", `Refusing ${entry.id}: expected ${entry.sha256}, got ${actual}`);
  }
  await rename(partial, target);
  return { id: entry.id, file: entry.file, path: target, sha256: actual, bytes };
}

export async function fetchEntries({ lock, destDir, ids, all = false, fetchImpl = fetch } = {}) {
  const selected = all ? lock.entries : ids.map((id) => findEntry(lock, id));
  if (selected.length === 0) throw new ReleaseError("RELEASE_NO_SELECTION", "Pass --all or at least one --id");
  const results = [];
  for (const entry of selected) results.push(await downloadEntry(entry, { destDir, fetchImpl }));
  return results;
}

export function parseArgs(argv) {
  const options = { all: false, ids: [], lockPath: LOCK_PATH, destDir: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--all") options.all = true;
    else if (arg === "--id") options.ids.push(argv[(index += 1)]);
    else if (arg === "--dest") options.destDir = argv[(index += 1)];
    else if (arg === "--lock") options.lockPath = resolve(argv[(index += 1)]);
    else throw new ReleaseError("RELEASE_BAD_ARGS", `Unknown argument: ${arg}`);
  }
  if (!options.destDir) throw new ReleaseError("RELEASE_BAD_ARGS", "Missing --dest <directory>");
  return options;
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const lock = await loadLock(options.lockPath);
  const results = await fetchEntries({ lock, destDir: options.destDir, ids: options.ids, all: options.all });
  for (const result of results) console.log(`${result.id} ${result.sha256} ${result.bytes}B -> ${result.path}`);
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`${error.code ?? "RELEASE_ERROR"}: ${error.message}`);
    process.exitCode = 1;
  });
}
