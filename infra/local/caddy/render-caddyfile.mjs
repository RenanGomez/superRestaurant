#!/usr/bin/env node
import console from "node:console";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const DEFAULT_TEMPLATE_PATH = resolve(here, "..", "Caddyfile.tmpl");
export const DEFAULT_UPSTREAMS = Object.freeze({ web: 3000, api: 3001, kds: 3002 });

const ROOT_KEYS = ["deploymentMode", "ports", "dataDir", "corsOrigins", "tunnel", "backup"];
const PORT_KEYS = ["web", "api", "kds", "auth", "postgres", "gateway"];

export function validateInstallConfig(value) {
  const root = asObject(value, "INSTALL_CONFIG_INVALID");
  rejectUnknownKeys(root, ROOT_KEYS, "INSTALL_CONFIG_UNKNOWN_FIELD");
  if (root.deploymentMode !== "local") throw new Error("INSTALL_CONFIG_DEPLOYMENT_MODE_INVALID");

  const ports = asObject(root.ports, "INSTALL_CONFIG_PORTS_INVALID");
  rejectUnknownKeys(ports, PORT_KEYS, "INSTALL_CONFIG_PORTS_UNKNOWN_FIELD");
  for (const key of PORT_KEYS) asPort(ports[key]);

  const dataDir = root.dataDir;
  if (typeof dataDir !== "string" || dataDir.trim() === "" || /[\r\n"]/.test(dataDir)) {
    throw new Error("INSTALL_CONFIG_DATA_DIR_INVALID");
  }

  return { dataDir, ports };
}

export function renderCaddyfile(config, template, upstreams = DEFAULT_UPSTREAMS) {
  const { dataDir, ports } = validateInstallConfig(config);
  const resolvedUpstreams = asObject(upstreams, "INSTALL_CONFIG_UPSTREAMS_INVALID");
  for (const key of ["web", "api", "kds"]) asPort(resolvedUpstreams[key]);
  const values = {
    WEB_PORT: ports.web,
    API_PORT: ports.api,
    KDS_PORT: ports.kds,
    AUTH_UPSTREAM_PORT: ports.auth,
    WEB_UPSTREAM_PORT: resolvedUpstreams.web,
    API_UPSTREAM_PORT: resolvedUpstreams.api,
    KDS_UPSTREAM_PORT: resolvedUpstreams.kds,
    SERVER_CERT: caddyPath(join(dataDir, "ca", "server.crt")),
    SERVER_KEY: caddyPath(join(dataDir, "ca", "server.key")),
    STORAGE_DIR: caddyPath(join(dataDir, "storage")),
  };

  let rendered = template;
  for (const [key, value] of Object.entries(values)) {
    rendered = rendered.replaceAll(`{{${key}}}`, String(value));
  }
  const missing = rendered.match(/\{\{[^}]+\}\}/);
  if (missing !== null) throw new Error(`PLANTILLA_PLACEHOLDER_DESCONOCIDO:${missing[0]}`);

  return rendered.endsWith("\n") ? rendered : `${rendered}\n`;
}

export async function generateCaddyfile(options) {
  const installConfigPath = resolve(options.installConfigPath);
  const templatePath = resolve(options.templatePath ?? DEFAULT_TEMPLATE_PATH);
  const rawConfig = JSON.parse(await readFile(installConfigPath, "utf8"));
  const config = validateInstallConfig(rawConfig);
  const template = await readFile(templatePath, "utf8");
  const outputPath = resolve(options.outputPath ?? join(config.dataDir, "config", "Caddyfile"));

  const generated = renderCaddyfile(rawConfig, template, options.upstreams);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, generated, "utf8");
  return { outputPath, contents: generated };
}

function caddyPath(path) {
  return path.replaceAll("\\", "/");
}

function asObject(value, code) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(code);
  return value;
}

function asPort(value) {
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new Error("INSTALL_CONFIG_PORT_OUT_OF_RANGE");
  }
  return value;
}

function rejectUnknownKeys(value, allowed, code) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(code);
  }
}

async function main(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    const value = argv[index + 1];
    if (!["--install", "--out", "--template"].includes(name) || value === undefined) {
      console.error("Uso: node infra/local/caddy/render-caddyfile.mjs --install <install.json> [--out <Caddyfile>] [--template <plantilla>]");
      return 2;
    }
    args.set(name, value);
  }

  const installConfigPath = args.get("--install");
  if (installConfigPath === undefined) {
    console.error("Falta --install <install.json>.");
    return 2;
  }

  try {
    const result = await generateCaddyfile({
      installConfigPath,
      ...(args.has("--out") ? { outputPath: args.get("--out") } : {}),
      ...(args.has("--template") ? { templatePath: args.get("--template") } : {}),
    });
    console.log(result.outputPath);
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
