import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  AssembleError,
  assemble,
  deployEnvironment,
  findNextServer,
  kdsServerSource,
  prepareWeb,
  pruneAssembledPart,
  validateAssembleInputs,
  webServerWrapper,
} from "./assemble.mjs";

async function write(root, relative, contents = "x\n") {
  const target = join(root, relative);
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, contents, "utf8");
}

async function exists(path) {
  return (await stat(path).catch(() => null)) !== null;
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "sr-assemble-"));
  await write(root, "apps/api/dist/main.js");
  await write(root, "apps/api/package.json", '{"name":"api"}\n');
  await write(root, "apps/api/.env.example");
  await write(root, "apps/api/src/index.ts");
  await write(root, "apps/api/node_modules/pg/package.json", '{"name":"pg"}\n');
  await write(root, "apps/api/operations/deliveries.test.js");
  await write(root, "apps/api/chunk.js.map");
  await write(root, "apps/web/.next/standalone/node_modules/next/package.json", '{"name":"next"}\n');
  await write(root, "apps/web/.next/standalone/node_modules/.pnpm/node_modules/@swc/helpers/package.json", '{"name":"@swc/helpers"}\n');
  await write(root, "apps/web/.next/standalone/apps/web/server.js", "// next server\n");
  await write(root, "apps/web/.next/static/chunks/app.js");
  await write(root, "apps/web/public/icon.png");
  await write(root, "apps/kds/dist/index.html", "<html></html>\n");
  await write(root, "apps/local-host/dist/index.js");
  await write(root, "apps/local-host/package.json", '{"name":"local-host"}\n');
  await write(root, "apps/local-host/src/index.ts");
  await write(root, "infra/local/sql/00a-pre-gotrue.sql");
  await write(root, "infra/local/sql/00b-post-gotrue.sql");
  await write(root, "infra/local/sql/01-storage-shim.sql");
  await write(root, "infra/local/caddy/render-caddyfile.mjs");
  await write(root, "infra/local/Caddyfile.tmpl", "template\n");
  await write(root, "supabase/migrations/20260101000000_fixture.sql");
  return root;
}

test("validateAssembleInputs rejects a missing build artifact", async () => {
  const root = await fixture();
  try {
    await rm(join(root, "apps/api/dist/main.js"));
    await assert.rejects(validateAssembleInputs(root), (error) => {
      assert.ok(error instanceof AssembleError);
      assert.equal(error.code, "ASSEMBLE_MISSING_ARTIFACT");
      assert.match(error.message, /dist[\\/]main\.js/u);
      return true;
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("pruneAssembledPart drops env files, sources, tests and maps but keeps runtime modules", async () => {
  const root = await fixture();
  try {
    const removed = await pruneAssembledPart(join(root, "apps/api"));
    assert.ok(removed.length >= 4);
    assert.equal(await exists(join(root, "apps/api/.env.example")), false);
    assert.equal(await exists(join(root, "apps/api/src")), false);
    assert.equal(await exists(join(root, "apps/api/operations/deliveries.test.js")), false);
    assert.equal(await exists(join(root, "apps/api/chunk.js.map")), false);
    assert.equal(await exists(join(root, "apps/api/node_modules/pg/package.json")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("deployEnvironment forces a hoisted node_modules for the deployable tree", () => {
  const env = deployEnvironment({ PATH: "C:\\bin", PNPM_CONFIG_NODE_LINKER: "isolated" });
  assert.equal(env.PNPM_CONFIG_NODE_LINKER, "hoisted");
  assert.equal(env.PATH, "C:\\bin");
});

test("webServerWrapper requires the nested Next server without top-level await", () => {  const source = webServerWrapper(join("apps", "web", "server.js"));
  assert.match(source, /require\("\.\/apps\/web\/server\.js"\)/u);
  assert.doesNotMatch(source, /await /u);
});

test("kdsServerSource serves /config.json and a /health probe", () => {
  const source = kdsServerSource();
  assert.match(source, /config\.json/u);
  assert.match(source, /KDS_SUPABASE_PUBLISHABLE_KEY/u);
  assert.match(source, /\/health/u);
});

test("findNextServer locates a nested standalone server", async () => {
  const root = await fixture();
  try {
    const found = await findNextServer(join(root, "apps/web/.next/standalone"));
    assert.equal(found, join(root, "apps/web/.next/standalone/apps/web"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prepareWeb hoists pnpm's store so Next sibling dependencies resolve", async () => {
  const root = await fixture();
  try {
    const out = join(root, "web");
    await prepareWeb(root, out);
    assert.equal(await exists(join(out, "node_modules/@swc/helpers/package.json")), true);
    assert.equal(await exists(join(out, "apps/web/server.js")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("assemble builds the five release parts from build outputs", async () => {
  const root = await fixture();
  const out = join(root, "sources");
  try {
    const result = await assemble({ root, outDir: out, skipDeploy: true });
    assert.equal(result.outDir, out);
    for (const part of ["api", "web", "kds", "local-host", "sql"]) {
      assert.equal(await exists(join(out, part)), true, part);
    }
    assert.equal(await exists(join(out, "api/dist/main.js")), true);
    assert.equal(await exists(join(out, "api/src")), false);
    assert.equal(await exists(join(out, "api/package.json")), true);

    const wrapper = await readFile(join(out, "web/server.js"), "utf8");
    assert.match(wrapper, /require\("\.\/apps\/web\/server\.js"\)/u);
    assert.equal(await exists(join(out, "web/apps/web/server.js")), true);
    assert.equal(await exists(join(out, "web/apps/web/.next/static/chunks/app.js")), true);
    assert.equal(await exists(join(out, "web/apps/web/public/icon.png")), true);

    assert.equal(await exists(join(out, "kds/index.html")), true);
    assert.equal(await exists(join(out, "kds/server.js")), true);
    assert.equal(await exists(join(out, "sql/20260101000000_fixture.sql")), true);
    assert.equal(await exists(join(out, "sql/bootstrap/00a-pre-gotrue.sql")), true);
    assert.equal(await exists(join(out, "local-host/caddy/render-caddyfile.mjs")), true);
    assert.equal(await exists(join(out, "local-host/Caddyfile.tmpl")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
