import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createBundle,
  formatInventory,
  hashTree,
  parseArgs,
  redactSecrets,
  scanDevModules,
  scanForbidden,
  validateVersion,
  verifyRuntime,
} from "./bundle.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function tempRoot(t) {
  const directory = await mkdtemp(join(tmpdir(), "ol61-bundle-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function writeFileAt(root, rel, content = "") {
  const path = join(root, rel);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

// Fake build inputs: the five app parts plus a bat directory. Never runs a real build.
async function fakeSources(root) {
  const sources = join(root, "sources");
  for (const [part, file] of [
    ["api", "main.js"],
    ["web", "server.js"],
    ["kds", "index.html"],
    ["local-host", "index.js"],
    ["sql", "0001.sql"],
  ]) {
    await writeFileAt(sources, `${part}/${file}`, `${part} artifact\n`);
  }
  await writeFileAt(sources, "api/node_modules/prod-dep/package.json", "{}");
  const batSrc = join(root, "bat");
  await writeFileAt(batSrc, "Iniciar superRestaurant.bat", "@echo off\n");
  await writeFileAt(batSrc, "not-a-bat.txt", "ignored\n");
  return { sources, batSrc };
}

function fakeRuntimeDownload(calls = []) {
  return async (destDir) => {
    calls.push(destDir);
    for (const part of ["node", "pgsql", "gotrue", "caddy", "cloudflared"]) {
      await writeFileAt(destDir, `${part}/runtime.txt`, `${part} runtime\n`);
    }
  };
}

async function fakeRuntimeDir(root) {
  const runtime = join(root, "runtime-extracted");
  for (const part of ["node", "pgsql", "gotrue", "caddy", "cloudflared"]) {
    await writeFileAt(runtime, `${part}/runtime.txt`, `${part} runtime\n`);
  }
  return runtime;
}

test("validateVersion accepts a release version and rejects escapes", () => {
  assert.equal(validateVersion("1.2.3"), "1.2.3");
  assert.equal(validateVersion("v2.0.0-rc.1"), "v2.0.0-rc.1");
  for (const bad of ["", "../1.0.0", "1..0", "current", "CON", "a/b", " 1.0.0"]) {
    assert.throws(() => validateVersion(bad), (error) => error.code === "BUNDLE_INVALID_VERSION");
  }
});

test("parseArgs requires version and sources and rejects conflicting runtime flags", () => {
  const options = parseArgs(["--version", "1.0.0", "--sources", "dist", "--runtime-src", "rt"]);
  assert.equal(options.version, "1.0.0");
  assert.equal(options.sources, "dist");
  assert.equal(options.runtimeSrc, "rt");
  assert.equal(options.force, false);
  assert.throws(() => parseArgs(["--version", "1.0.0"]), (error) => error.code === "BUNDLE_BAD_ARGS");
  assert.throws(() => parseArgs(["--sources", "dist"]), (error) => error.code === "BUNDLE_BAD_ARGS");
  assert.throws(
    () => parseArgs(["--version", "1.0.0", "--sources", "dist", "--runtime-src", "rt", "--fetch-runtime"]),
    (error) => error.code === "BUNDLE_BAD_ARGS",
  );
  assert.throws(() => parseArgs(["--version", "1.0.0", "--sources", "dist", "--nope"]), (error) => error.code === "BUNDLE_BAD_ARGS");
});

test("redactSecrets masks values while keeping the key", () => {
  assert.equal(redactSecrets("password=hunter2"), "password=[REDACTED]");
  assert.equal(redactSecrets('{"token":"abc.def"}'), '{"token":"[REDACTED]"}');
  assert.equal(redactSecrets("api_key: sk-live-123"), "api_key: [REDACTED]");
  assert.match(redactSecrets("Authorization: Bearer abc.def"), /REDACTED/u);
  assert.doesNotMatch(redactSecrets("password=hunter2"), /hunter2/u);
});

test("hashTree returns a stable sorted sha256 inventory", async (t) => {
  const root = await tempRoot(t);
  await writeFileAt(root, "b.txt", "b");
  await writeFileAt(root, "a/z.txt", "z");
  const entries = await hashTree(root);
  assert.deepEqual(
    entries.map((entry) => entry.path),
    ["a/z.txt", "b.txt"],
  );
  assert.equal(entries[0].sha256, sha256("z"));
  assert.equal(entries[1].sha256, sha256("b"));
  assert.equal(formatInventory(entries), `${entries[0].sha256}  a/z.txt\n${entries[1].sha256}  b.txt\n`);
});

test("scanForbidden reports secrets and test sources but allows production files", async (t) => {
  const root = await tempRoot(t);
  await writeFileAt(root, ".env", "SECRET=1");
  await writeFileAt(root, "app/.env.local", "SECRET=1");
  await writeFileAt(root, "app/foo.test.ts", "test()");
  await writeFileAt(root, "app/spec/index.spec.js", "test()");
  await writeFileAt(root, "__tests__/x.js", "");
  await writeFileAt(root, "coverage/lcov.info", "");
  await writeFileAt(root, ".git/config", "");
  await writeFileAt(root, "app/tsconfig.tsbuildinfo", "{}");
  await writeFileAt(root, "app/main.js", "ok");
  await writeFileAt(root, "app/index.html", "ok");
  const violations = await scanForbidden(root);
  assert.deepEqual(
    violations.sort(),
    [".env", ".git", "app/.env.local", "app/foo.test.ts", "app/spec/index.spec.js", "app/tsconfig.tsbuildinfo", "__tests__", "coverage"].sort(),
  );
});

test("scanDevModules flags dev-only packages and ignores production dependencies", async (t) => {
  const root = await tempRoot(t);
  await writeFileAt(root, "api/node_modules/eslint/package.json", "{}");
  await writeFileAt(root, "api/node_modules/@eslint/js/package.json", "{}");
  await writeFileAt(root, "api/node_modules/@super-restaurant/config/package.json", "{}");
  await writeFileAt(root, "api/node_modules/express/package.json", "{}");
  await writeFileAt(root, "web/node_modules/@types/node/package.json", "{}");
  const violations = await scanDevModules(root);
  assert.deepEqual(
    violations.sort(),
    ["api/node_modules/@eslint/js", "api/node_modules/@super-restaurant/config", "api/node_modules/eslint"].sort(),
  );
});

test("createBundle assembles §2.2 layout, filters bat files and writes a matching inventory", async (t) => {
  const root = await tempRoot(t);
  const { sources, batSrc } = await fakeSources(root);
  const runtimeSrc = await fakeRuntimeDir(root);
  const outDir = join(root, "dist-release", "superRestaurant-1.2.3");

  const result = await createBundle({ version: "1.2.3", sources, batSrc, runtimeSrc, outDir, root });

  assert.equal(result.outDir, outDir);
  for (const part of ["api/main.js", "web/server.js", "kds/index.html", "local-host/index.js", "sql/0001.sql"]) {
    assert.match(await readFile(join(outDir, "app", "1.2.3", part), "utf8"), /artifact/u);
  }
  for (const part of ["node", "pgsql", "gotrue", "caddy", "cloudflared"]) {
    assert.match(await readFile(join(outDir, "runtime", part, "runtime.txt"), "utf8"), /runtime/u);
  }
  for (const part of ["pgdata", "storage", "config", "logs", "backups", "ca"]) {
    assert.deepEqual(await readdir(join(outDir, "data", part)), []);
  }
  assert.equal(await readFile(join(outDir, "Iniciar superRestaurant.bat"), "utf8"), "@echo off\n");
  assert.deepEqual((await readdir(outDir)).includes("not-a-bat.txt"), false);

  const inventory = (await readFile(join(outDir, "INVENTARIO.sha256"), "utf8")).trimEnd().split("\n");
  assert.equal(inventory.length, result.files);
  const paths = inventory.map((line) => line.slice(66));
  assert.deepEqual(paths, [...paths].sort());
  for (const line of inventory) {
    assert.match(line, /^[0-9a-f]{64} {2}/u);
  }
  const firstApp = inventory.find((line) => line.endsWith("app/1.2.3/api/main.js"));
  assert.equal(firstApp.slice(0, 64), sha256("api artifact\n"));
});

test("createBundle can fill runtime through the injected download port", async (t) => {
  const root = await tempRoot(t);
  const { sources, batSrc } = await fakeSources(root);
  const calls = [];
  const download = fakeRuntimeDownload(calls);
  const outDir = join(root, "out");

  const result = await createBundle({ version: "1.0.0", sources, batSrc, download, outDir, root });

  assert.equal(calls.length, 1);
  assert.equal(result.files > 0, true);
  assert.match(await readFile(join(outDir, "runtime", "gotrue", "runtime.txt"), "utf8"), /gotrue/u);
});

test("createBundle refuses to overwrite unless forced", async (t) => {
  const root = await tempRoot(t);
  const { sources, batSrc } = await fakeSources(root);
  const outDir = join(root, "out");
  await mkdir(outDir, { recursive: true });
  await writeFileAt(outDir, "stale.txt", "old");

  await assert.rejects(createBundle({ version: "1.0.0", sources, batSrc, download: fakeRuntimeDownload(), outDir, root }), (error) => {
    assert.equal(error.code, "BUNDLE_EXISTS");
    return true;
  });

  await createBundle({ version: "2.0.0", sources, batSrc, download: fakeRuntimeDownload(), outDir, root, force: true });
  assert.equal((await readdir(outDir)).includes("stale.txt"), false);
  assert.deepEqual(await readdir(join(outDir, "app")), ["2.0.0"]);
});

test("createBundle rejects forbidden inputs and leaves no partial tree", async (t) => {
  const root = await tempRoot(t);
  const { sources, batSrc } = await fakeSources(root);
  await writeFileAt(sources, "api/.env", "SECRET=1");
  const outDir = join(root, "out");

  await assert.rejects(createBundle({ version: "1.0.0", sources, batSrc, download: fakeRuntimeDownload(), outDir, root }), (error) => {
    assert.equal(error.code, "BUNDLE_FORBIDDEN_FILES");
    assert.match(error.message, /api\/\.env/u);
    return true;
  });

  const leftovers = (await readdir(root)).filter((name) => name.startsWith("out.partial"));
  assert.deepEqual(leftovers, []);
  assert.deepEqual((await readdir(root)).includes("out"), false);
});

test("createBundle fails cleanly when a required source is missing", async (t) => {
  const root = await tempRoot(t);
  const { sources, batSrc } = await fakeSources(root);
  await rm(join(sources, "kds"), { recursive: true, force: true });
  await assert.rejects(createBundle({ version: "1.0.0", sources, batSrc, download: fakeRuntimeDownload(), outDir: join(root, "out"), root }), (error) => {
    assert.equal(error.code, "BUNDLE_MISSING_SOURCE");
    assert.match(error.message, /kds/u);
    return true;
  });
});

test("verifyRuntime checks the pinned lock and the five runtime directories", async (t) => {
  const root = await tempRoot(t);
  const runtimeSrc = await fakeRuntimeDir(root);
  const lock = await verifyRuntime(runtimeSrc, join(import.meta.dirname, "third-party.lock.json"));
  assert.equal(lock.entries.some((entry) => entry.id === "gotrue" && entry.sha256 === null), true);

  await rm(join(runtimeSrc, "caddy"), { recursive: true, force: true });
  await assert.rejects(verifyRuntime(runtimeSrc, join(import.meta.dirname, "third-party.lock.json")), (error) => {
    assert.equal(error.code, "BUNDLE_MISSING_RUNTIME_DIR");
    assert.match(error.message, /caddy/u);
    return true;
  });
});
