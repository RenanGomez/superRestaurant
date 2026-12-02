import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_TEMPLATE_PATH,
  generateCaddyfile,
  renderCaddyfile,
} from "./render-caddyfile.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const scriptPath = join(here, "render-caddyfile.mjs");

function sampleConfig() {
  return {
    deploymentMode: "local",
    ports: { web: 8443, api: 8444, kds: 8445, auth: 9999, postgres: 54322, gateway: 8440 },
    dataDir: "C:\\superRestaurant\\data",
    corsOrigins: ["https://localhost:8444"],
    tunnel: { hostname: "app.example.com" },
    backup: { hour: 3 },
  };
}

function normalize(text) {
  return text.replaceAll("\r\n", "\n");
}

async function withTempDir(run) {
  const directory = await mkdtemp(join(tmpdir(), "ol24-caddy-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("renderiza el snapshot de infra/local/Caddyfile.tmpl desde install.json", async () => {
  const template = normalize(await readFile(DEFAULT_TEMPLATE_PATH, "utf8"));
  const expected = normalize(await readFile(join(here, "Caddyfile.expected"), "utf8"));

  assert.equal(renderCaddyfile(sampleConfig(), template), expected);
});

test("genera en <dataDir>/config/Caddyfile y no deja marcadores", async () => {
  await withTempDir(async (directory) => {
    const dataDir = join(directory, "data");
    const installConfigPath = join(directory, "install.json");
    await writeFile(installConfigPath, JSON.stringify({ ...sampleConfig(), dataDir }, null, 2), "utf8");

    const result = await generateCaddyfile({ installConfigPath });

    assert.equal(result.outputPath, join(dataDir, "config", "Caddyfile"));
    assert.equal(await readFile(result.outputPath, "utf8"), result.contents);
    assert.doesNotMatch(result.contents, /\{\{[^}]+\}\}/);
    assert.match(result.contents, /reverse_proxy 127\.0\.0\.1:9999/);
    assert.match(result.contents, /reverse_proxy 127\.0\.0\.1:3001/);
    assert.match(result.contents, /reverse_proxy 127\.0\.0\.1:3002/);
  });
});

test("bloquea las rutas administrativas de GoTrue antes del proxy", async () => {
  const template = normalize(await readFile(DEFAULT_TEMPLATE_PATH, "utf8"));
  const rendered = renderCaddyfile(sampleConfig(), template);

  assert.match(
    rendered,
    /@gotrueAdmin path \/auth\/v1\/admin \/auth\/v1\/admin\/\* \/auth\/v1\/invite \/auth\/v1\/generate_link\n\thandle @gotrueAdmin \{\n\t\trespond 403\n\t\}/,
  );
  assert.ok(
    rendered.indexOf("respond 403") < rendered.indexOf("reverse_proxy 127.0.0.1:9999"),
    "el 403 debe aparecer antes del proxy de GoTrue",
  );
});

test("redirige /api y /kds sin barra final a la version con barra", async () => {
  const template = normalize(await readFile(DEFAULT_TEMPLATE_PATH, "utf8"));
  const rendered = renderCaddyfile(sampleConfig(), template);

  assert.match(rendered, /handle \/api \{\n\t\tredir \* \/api\/ 308\n\t\}/);
  assert.match(rendered, /handle \/kds \{\n\t\tredir \* \/kds\/ 308\n\t\}/);
});

test("usa los upstreams indicados y los valida con asPort", async () => {
  const template = normalize(await readFile(DEFAULT_TEMPLATE_PATH, "utf8"));
  const rendered = renderCaddyfile(sampleConfig(), template, { web: 4000, api: 4001, kds: 4002 });

  assert.match(rendered, /reverse_proxy 127\.0\.0\.1:4000/);
  assert.match(rendered, /reverse_proxy 127\.0\.0\.1:4001/);
  assert.match(rendered, /reverse_proxy 127\.0\.0\.1:4002/);

  for (const key of ["web", "api", "kds"]) {
    for (const invalid of ["3000\n", 3000.5, 80, null]) {
      assert.throws(
        () => renderCaddyfile(sampleConfig(), template, { web: 3000, api: 3001, kds: 3002, [key]: invalid }),
        /INSTALL_CONFIG_PORT_OUT_OF_RANGE/,
      );
    }
  }
});

test("rechaza un install.json con secretos, puertos invalidos o dataDir con comillas", async () => {
  const template = normalize(await readFile(DEFAULT_TEMPLATE_PATH, "utf8"));

  assert.throws(
    () => renderCaddyfile({ ...sampleConfig(), secrets: { jwt: "x" } }, template),
    /INSTALL_CONFIG_UNKNOWN_FIELD/,
  );
  assert.throws(
    () => renderCaddyfile({ ...sampleConfig(), ports: { ...sampleConfig().ports, web: 80 } }, template),
    /INSTALL_CONFIG_PORT_OUT_OF_RANGE/,
  );
  assert.throws(
    () => renderCaddyfile({ ...sampleConfig(), dataDir: 'C:\\x"\n' }, template),
    /INSTALL_CONFIG_DATA_DIR_INVALID/,
  );
});

test("CLI valida la entrada y escribe el Caddyfile", async () => {
  await withTempDir(async (directory) => {
    const installConfigPath = join(directory, "install.json");
    const outputPath = join(directory, "Caddyfile");
    await writeFile(installConfigPath, JSON.stringify(sampleConfig()), "utf8");

    const result = spawnSync(
      process.execPath,
      [scriptPath, "--install", installConfigPath, "--out", outputPath],
      { encoding: "utf8" },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), outputPath);
    assert.match(await readFile(outputPath, "utf8"), /https:\/\/:8444 \{/);
  });
});
