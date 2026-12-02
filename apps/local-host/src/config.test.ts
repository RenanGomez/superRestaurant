import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  InstallConfigError,
  parseInstallConfig,
  readInstallConfig,
  writeInstallConfig,
  type InstallConfig,
} from "./config.js";

function validConfig(): InstallConfig {
  return {
    deploymentMode: "local",
    ports: { web: 8443, api: 8444, kds: 8445, auth: 9999, postgres: 54322, gateway: 8440 },
    dataDir: "C:\\superRestaurant\\data",
    corsOrigins: ["https://localhost:8443", "https://app.example.com"],
    tunnel: { hostname: "app.example.com" },
    backup: { hour: 3, externalDir: "D:\\superRestaurant-backups" },
  };
}

async function withTemporaryDirectory(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "ol20-config-"));
  try {
    await run(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("writes and reads a validated install config atomically", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "install.json");
    const config = validConfig();

    await writeInstallConfig(path, config);

    assert.deepEqual(await readInstallConfig(path), config);
    assert.deepEqual(await readdir(directory), ["install.json"]);

    const onDisk = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    assert.equal(onDisk.deploymentMode, "local");
    assert.equal("secrets" in onDisk, false);
  });
});

test("rejects unknown top-level fields such as a smuggled secret", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "install.json");
    await writeFile(path, JSON.stringify({ ...validConfig(), dbPassword: "hunter2" }), "utf8");

    await assert.rejects(readInstallConfig(path), (error: unknown) => {
      assert.ok(error instanceof InstallConfigError);
      assert.equal(error.message, "INSTALL_CONFIG_UNKNOWN_FIELD");
      return true;
    });
  });
});

test("rejects unknown fields nested in ports, tunnel and backup", () => {
  const base = validConfig();

  assert.throws(
    () => parseInstallConfig({ ...base, ports: { ...base.ports, extra: 8446 } }),
    (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_PORTS_UNKNOWN_FIELD",
  );
  assert.throws(
    () => parseInstallConfig({ ...base, tunnel: { hostname: "app.example.com", token: "leak" } }),
    (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_TUNNEL_INVALID",
  );
  assert.throws(
    () => parseInstallConfig({ ...base, backup: { hour: 3, password: "leak" } }),
    (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_BACKUP_INVALID",
  );
});

test("rejects ports outside 1024-65535, non-integers and duplicates", () => {
  const base = validConfig();

  for (const invalidPort of [0, 80, 1023, 65_536, 3.5, Number.NaN, "8443"]) {
    assert.throws(
      () => parseInstallConfig({ ...base, ports: { ...base.ports, web: invalidPort } }),
      (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_PORT_OUT_OF_RANGE",
    );
  }

  assert.throws(
    () => parseInstallConfig({ ...base, ports: { ...base.ports, api: base.ports.web } }),
    (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_PORTS_DUPLICATED",
  );
});

test("rejects an invalid deployment mode, empty data directory and bad backup hour", () => {
  const base = validConfig();

  assert.throws(
    () => parseInstallConfig({ ...base, deploymentMode: "hosted" }),
    (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_DEPLOYMENT_MODE_INVALID",
  );
  assert.throws(
    () => parseInstallConfig({ ...base, dataDir: "   " }),
    (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_DATA_DIR_INVALID",
  );
  for (const invalidHour of [-1, 24, 3.5, "3"]) {
    assert.throws(
      () => parseInstallConfig({ ...base, backup: { hour: invalidHour } }),
      (error: unknown) => error instanceof InstallConfigError && error.message === "INSTALL_CONFIG_BACKUP_HOUR_INVALID",
    );
  }
});

test("does not write anything when the config is invalid", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "install.json");
    const invalid = { ...validConfig(), ports: { ...validConfig().ports, web: 80 } };

    await assert.rejects(writeInstallConfig(path, invalid as unknown as InstallConfig), InstallConfigError);
    assert.deepEqual(await readdir(directory), []);
  });
});

test("rejects malformed JSON on disk", async () => {
  await withTemporaryDirectory(async (directory) => {
    const path = join(directory, "install.json");
    await writeFile(path, "{not json", "utf8");

    await assert.rejects(readInstallConfig(path), (error: unknown) => {
      assert.ok(error instanceof InstallConfigError);
      assert.equal(error.message, "INSTALL_CONFIG_INVALID_JSON");
      return true;
    });
  });
});
