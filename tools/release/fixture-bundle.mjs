// Builds a fixture release tree for the Windows installer smoke test (OL-80/M-30).
// It exercises tools/release/bundle.mjs + infra/installer/superRestaurant.iss with
// placeholder app artifacts and a placeholder runtime: it verifies packaging,
// silent install, junction, shortcuts and data preservation, NOT that the real
// services boot. Usage: node tools/release/fixture-bundle.mjs [--out <dir>] [--version <ver>]
import console from "node:console";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createBundle } from "./bundle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");

export const FIXTURE_APP_PARTS = {
  api: ["main.js"],
  web: ["server.js"],
  kds: ["index.html"],
  "local-host": ["index.js"],
  sql: ["0001-fixture.sql"],
};
export const FIXTURE_RUNTIME_PARTS = ["node", "pgsql", "gotrue", "caddy", "cloudflared"];

export function parseArgs(argv) {
  const options = { version: "1.0.0", outDir: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--version") options.version = argv[(index += 1)];
    else if (arg === "--out") options.outDir = argv[(index += 1)];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!/^\d+\.\d+\.\d+$/u.test(options.version)) throw new Error(`Invalid version: ${options.version}`);
  return options;
}

async function writeFixture(dir, files) {
  for (const [relative, contents] of Object.entries(files)) {
    const target = join(dir, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents, "utf8");
  }
}

export async function createFixtureBundle({ version = "1.0.0", outDir, baseDir } = {}) {
  const workDir = baseDir ?? join(tmpdir(), `sr-installer-fixture-${process.pid}-${Date.now()}`);
  const sources = join(workDir, "sources");
  const runtimeSrc = join(workDir, "runtime");
  for (const [part, files] of Object.entries(FIXTURE_APP_PARTS)) {
    const entries = {};
    for (const file of files) entries[`${part}/${file}`] = `fixture ${part}/${file}\n`;
    await writeFixture(sources, entries);
  }
  for (const part of FIXTURE_RUNTIME_PARTS) {
    await writeFixture(runtimeSrc, { [`${part}/runtime.txt`]: `fixture runtime ${part}\n` });
  }
  const target = outDir ? resolve(outDir) : join(workDir, "dist-release", `superRestaurant-${version}`);
  const result = await createBundle({
    version,
    sources,
    runtimeSrc,
    batSrc: join(root, "infra", "local", "bat"),
    outDir: target,
    root,
    force: true,
  });
  return { ...result, workDir };
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const result = await createFixtureBundle({ version: options.version, outDir: options.outDir });
  console.log(
    JSON.stringify(
      { outDir: result.outDir, version: result.version, files: result.files, bytes: result.bytes },
      null,
      2,
    ),
  );
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
