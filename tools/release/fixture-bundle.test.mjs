import assert from "node:assert/strict";
import { readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";

import { createFixtureBundle, FIXTURE_APP_PARTS, FIXTURE_RUNTIME_PARTS } from "./fixture-bundle.mjs";

test("fixture bundle produces the installer input layout and a matching inventory", async (t) => {
  const baseDir = join(tmpdir(), `sr-fixture-test-${process.pid}-${Date.now()}`);
  t.after(() => rm(baseDir, { recursive: true, force: true }));

  const result = await createFixtureBundle({ version: "9.9.9", baseDir });
  assert.equal(result.version, "9.9.9");
  const out = result.outDir;

  for (const [part, files] of Object.entries(FIXTURE_APP_PARTS)) {
    for (const file of files) {
      assert.match(await readFile(join(out, "app", "9.9.9", part, file), "utf8"), /^fixture /u);
    }
  }
  for (const part of FIXTURE_RUNTIME_PARTS) {
    assert.match(await readFile(join(out, "runtime", part, "runtime.txt"), "utf8"), /^fixture runtime /u);
  }
  for (const part of ["pgdata", "storage", "config", "logs", "backups", "ca"]) {
    assert.deepEqual(await readdir(join(out, "data", part)), []);
  }

  assert.deepEqual(
    (await readdir(out)).filter((name) => name.toLowerCase().endsWith(".bat")).sort(),
    [
      "Detener.bat",
      "Diagnostico.bat",
      "Estado.bat",
      "Iniciar superRestaurant.bat",
      "Respaldar.bat",
      "Restablecer-Acceso.bat",
      "Restaurar.bat",
      "_comun.bat",
    ].sort(),
  );

  const inventory = (await readFile(join(out, "INVENTARIO.sha256"), "utf8")).trimEnd().split("\n");
  assert.equal(inventory.length, result.files);
  assert.ok(inventory.some((line) => line.endsWith("app/9.9.9/api/main.js")));
});
