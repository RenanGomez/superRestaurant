// OL-64: turns the repository's production build outputs into the release
// "sources" tree that tools/release/bundle.mjs consumes:
//   sources/{api,web,kds,local-host,sql}
// It never builds anything: the caller runs `pnpm build` first. Usage:
//   node tools/release/assemble.mjs [--root <repo>] [--out <dir>] [--skip-deploy]
// The deployed API/local-host trees come from `pnpm deploy --legacy` so their
// production node_modules travel with them; web comes from Next standalone and
// kds from the Vite build plus a generated static server.
import { spawn } from "node:child_process";
import console from "node:console";
import { access, copyFile, cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");

export class AssembleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "AssembleError";
    this.code = code;
  }
}

const REQUIRED_ARTIFACTS = [
  ["api", ["dist/main.js", "package.json"]],
  ["web", [".next"]],
  ["kds", ["dist/index.html"]],
  ["local-host", ["dist/index.js", "package.json"]],
  ["sql", ["00a-pre-gotrue.sql", "00b-post-gotrue.sql", "01-storage-shim.sql"]],
];

const PRUNABLE_NAMES = new Set([
  ".env",
  ".env.local",
  ".env.example",
  ".env.tenancy.example",
  "src",
  "test",
  "tests",
  "__tests__",
  ".turbo",
  "tsconfig.json",
  "tsconfig.build.json",
  "tsconfig.test.build.json",
  "tsconfig.e2e.json",
  ".test-dist",
]);

const PRUNABLE_SUFFIXES = [".test.js", ".test.d.ts", ".test.js.map", ".map"];

export function parseArgs(argv) {
  const options = { root: repoRoot, outDir: "", skipDeploy: false, environment: process.env };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--root") options.root = resolve(argv[(index += 1)]);
    else if (arg === "--out") options.outDir = resolve(argv[(index += 1)]);
    else if (arg === "--skip-deploy") options.skipDeploy = true;
    else throw new AssembleError("ASSEMBLE_BAD_ARGS", `Unknown argument: ${arg}`);
  }
  return options;
}

async function exists(path) {
  return (await access(path).catch(() => null)) !== null;
}

/** Fails closed when any required production artifact is missing. */
export async function validateAssembleInputs(root) {
  const missing = [];
  for (const [part, files] of REQUIRED_ARTIFACTS) {
    for (const file of files) {
      const base = join(root, "apps", part);
      const target = part === "sql" ? join(root, "infra", "local", "sql", file) : join(base, file);
      if (!(await exists(target))) missing.push(relative(root, target));
    }
  }
  if (missing.length > 0) {
    throw new AssembleError("ASSEMBLE_MISSING_ARTIFACT", `Missing build artifacts: ${missing.join(", ")}`);
  }
}

function run(command, args, cwd, env = process.env) {
  return new Promise((settle, fail) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => (stdout += chunk.toString("utf8")));
    child.stderr?.on("data", (chunk) => (stderr += chunk.toString("utf8")));
    child.on("error", (error) => fail(new AssembleError("ASSEMBLE_DEPLOY_FAILED", error.message)));
    child.on("close", (code) => {
      if (code === 0) settle({ stdout, stderr });
      else fail(new AssembleError("ASSEMBLE_DEPLOY_FAILED", `${command} ${args.join(" ")} exited ${code}: ${stderr.slice(-2000)}`));
    });
  });
}

/**
 * `pnpm deploy --legacy` plus a hoisted node_modules: the release tree is copied
 * dereferencing symlinks, so an isolated `.pnpm` layout would lose each
 * package's sibling dependencies (for example `pg` without `pg-pool`). A flat
 * node_modules keeps every runtime dependency resolvable after the copy.
 */
export function deployEnvironment(environment = process.env) {
  return { ...environment, PNPM_CONFIG_NODE_LINKER: "hoisted" };
}

export async function deployPackage(root, filterName, destination, environment = process.env) {
  await rm(destination, { recursive: true, force: true });
  await mkdir(dirname(destination), { recursive: true });
  const result = await run(
    environment.PNPM_BIN ?? "pnpm",
    ["--filter", filterName, "deploy", "--prod", "--legacy", destination],
    root,
    deployEnvironment(environment),
  );
  if (!(await exists(join(destination, "package.json")))) {
    throw new AssembleError("ASSEMBLE_DEPLOY_EMPTY", `pnpm deploy produced no package.json at ${destination}`);
  }
  return result;
}

/** Removes sources, env files, tests and maps that must never ship. */
export async function pruneAssembledPart(partDir) {
  const removed = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const target = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        if (PRUNABLE_NAMES.has(entry.name)) {
          await rm(target, { recursive: true, force: true });
          removed.push(target);
          continue;
        }
        await walk(target);
        continue;
      }
      if (PRUNABLE_NAMES.has(entry.name) || PRUNABLE_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))) {
        await rm(target, { force: true });
        removed.push(target);
      }
    }
  }
  await walk(partDir);
  return removed;
}

/**
 * Finds the directory that holds Next's generated server.js. Standalone output
 * in a monorepo may nest the app under apps/web/, keeping node_modules at the
 * standalone root, so the caller gets both paths.
 */
export async function findNextServer(standaloneDir, depth = 0) {
  for (const entry of await readdir(standaloneDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name === "server.js") return standaloneDir;
  }
  if (depth >= 4) return null;
  for (const entry of await readdir(standaloneDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "node_modules" || entry.name === ".next") continue;
    const found = await findNextServer(join(standaloneDir, entry.name), depth + 1);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Next's standalone output with pnpm leaves the app's packages as junctions
 * into `node_modules/.pnpm`, and the sibling dependencies (for example
 * `@swc/helpers`) live only inside `.pnpm/<pkg>/node_modules`. Copying the tree
 * with dereference turns those junctions into real directories and loses that
 * reachability, so the release web server crashed with MODULE_NOT_FOUND. This
 * flattens pnpm's hoisted store (`.pnpm/node_modules`) into the standalone
 * `node_modules` of the destination so every traced dependency stays resolvable.
 */
export async function hoistNextStandaloneModules(standalone, destination) {
  const hoisted = join(standalone, "node_modules", ".pnpm", "node_modules");
  if (!(await exists(hoisted))) return [];
  const target = join(destination, "node_modules");
  await mkdir(target, { recursive: true });
  const copied = [];
  for (const entry of await readdir(hoisted, { withFileTypes: true })) {
    if (entry.name === "." || entry.name === "..") continue;
    const to = join(target, entry.name);
    if (await exists(to)) continue;
    await cp(join(hoisted, entry.name), to, { recursive: true, dereference: true });
    copied.push(entry.name);
  }
  return copied;
}

/**
 * CommonJS entry wrapper so app/web/server.js exists even when Next nested the
 * app (for example apps/web/server.js); Next standalone server.js is CJS.
 */
export function webServerWrapper(relativeTarget) {
  const target = relativeTarget.split(sep).join("/");
  return [
    "// Generated by tools/release/assemble.mjs: hands control to Next standalone.",
    `require(${JSON.stringify(`./${target}`)});`,
    "",
  ].join("\n");
}

export async function prepareWeb(root, destination) {
  const standalone = join(root, "apps", "web", ".next", "standalone");
  const serverDir = await findNextServer(standalone);
  if (serverDir === null) {
    throw new AssembleError("ASSEMBLE_WEB_STANDALONE_MISSING", "Next standalone has no server.js");
  }
  const nested = relative(standalone, serverDir);
  await rm(destination, { recursive: true, force: true });
  await cp(standalone, destination, { recursive: true, dereference: true });
  await hoistNextStandaloneModules(standalone, destination);

  const relocatedServer = nested === "" ? destination : join(destination, nested);
  if (resolve(relocatedServer) !== resolve(destination)) {
    await writeFile(
      join(destination, "server.js"),
      webServerWrapper(relative(destination, join(relocatedServer, "server.js"))),
      "utf8",
    );
  }

  const staticSource = join(root, "apps", "web", ".next", "static");
  if (await exists(staticSource)) {
    await cp(staticSource, join(relocatedServer, ".next", "static"), { recursive: true, dereference: true });
  }
  const publicSource = join(root, "apps", "web", "public");
  if (await exists(publicSource)) {
    await cp(publicSource, join(relocatedServer, "public"), { recursive: true, dereference: true });
  }
  return { serverDir: relocatedServer, root: destination };
}

/** Static server for the Vite KDS that also publishes /config.json from env. */
export function kdsServerSource() {
  return `// Generated by tools/release/assemble.mjs.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import process from "node:process";

const root = resolve(process.cwd());
const host = process.env.HOSTNAME ?? "127.0.0.1";
const port = Number(process.env.PORT ?? "3002");
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

function configPayload() {
  return JSON.stringify({
    apiBaseUrl: process.env.KDS_API_BASE_URL ?? "",
    supabaseUrl: process.env.KDS_SUPABASE_URL ?? "",
    supabasePublishableKey: process.env.KDS_SUPABASE_PUBLISHABLE_KEY ?? "",
  });
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/config.json") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      response.end(configPayload());
      return;
    }
    if (url.pathname === "/health") {
      response.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      response.end("{\\"status\\":\\"ok\\"}");
      return;
    }
    const requested = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const safe = normalize(requested).replace(/^([/\\\\])+/, "");
    const file = resolve(join(root, safe));
    if (file !== root && !file.startsWith(root + sep)) {
      response.writeHead(403);
      response.end();
      return;
    }
    const body = await readFile(file);
    response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not found");
  }
});

server.listen(port, host, () => console.log(\`KDS listening on http://\${host}:\${port}\`));
`;
}

export async function prepareKds(root, destination) {
  await rm(destination, { recursive: true, force: true });
  await cp(join(root, "apps", "kds", "dist"), destination, { recursive: true, dereference: true });
  await writeFile(join(destination, "server.js"), kdsServerSource(), "utf8");
}

export async function prepareSql(root, destination) {
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  const migrations = await readdir(join(root, "supabase", "migrations"));
  for (const name of migrations) {
    if (!name.endsWith(".sql")) continue;
    await copyFile(join(root, "supabase", "migrations", name), join(destination, name));
  }
  const bootstrap = join(destination, "bootstrap");
  await mkdir(bootstrap, { recursive: true });
  for (const name of ["00a-pre-gotrue.sql", "00b-post-gotrue.sql", "01-storage-shim.sql"]) {
    await copyFile(join(root, "infra", "local", "sql", name), join(bootstrap, name));
  }
}

export async function prepareCaddy(root, localHostDestination) {
  const caddy = join(localHostDestination, "caddy");
  await mkdir(caddy, { recursive: true });
  await copyFile(join(root, "infra", "local", "caddy", "render-caddyfile.mjs"), join(caddy, "render-caddyfile.mjs"));
  await copyFile(join(root, "infra", "local", "Caddyfile.tmpl"), join(localHostDestination, "Caddyfile.tmpl"));
}

/**
 * Assembles `outDir` with the five release parts. `skipDeploy` is for tests and
 * offline packaging: it copies apps/<part> instead of running pnpm deploy.
 */
export async function assemble({ root = repoRoot, outDir, skipDeploy = false, environment = process.env } = {}) {
  const rootDir = resolve(root);
  const target = resolve(outDir ?? join(rootDir, "dist-release-sources"));
  await validateAssembleInputs(rootDir);
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });

  for (const part of ["api", "local-host"]) {
    const source = join(rootDir, "apps", part);
    const destination = join(target, part);
    if (skipDeploy) {
      await cp(source, destination, { recursive: true, dereference: true });
    } else {
      const filter = part === "api" ? "@super-restaurant/api" : "@super-restaurant/local-host";
      await deployPackage(rootDir, filter, destination, environment);
    }
    await pruneAssembledPart(destination);
  }
  await prepareWeb(rootDir, join(target, "web"));
  await prepareKds(rootDir, join(target, "kds"));
  await prepareSql(rootDir, join(target, "sql"));
  await prepareCaddy(rootDir, join(target, "local-host"));
  return { outDir: target };
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const result = await assemble({ root: options.root, outDir: options.outDir, skipDeploy: options.skipDeploy });
  console.log(`sources assembled: ${result.outDir}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`${error.code ?? "ASSEMBLE_ERROR"}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
