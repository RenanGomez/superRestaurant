import assert from "node:assert/strict";
import test from "node:test";

import { runUpdate, UpdateError, type UpdatePorts } from "./update.js";

interface World {
  current: string;
  running: boolean;
  /** Montos en unidades menores (enteros). */
  orders: number[];
  schema: number;
  backups: Map<string, { orders: number[]; schema: number }>;
  calls: string[];
  logs: string[];
}

interface Faults {
  backup?: boolean;
  migrate?: "fail-after-partial";
  health?: boolean;
  restore?: boolean;
  prepare?: boolean;
}

function makeWorld(): World {
  return { current: "1.0.0", running: true, orders: [1250, 9900], schema: 1, backups: new Map(), calls: [], logs: [] };
}

function makePorts(world: World, faults: Faults = {}): UpdatePorts {
  return {
    async backup() {
      world.calls.push("backup");
      if (faults.backup) throw new Error("pg_dump fallo password=hunter2");
      const path = "pre-update.dump";
      world.backups.set(path, { orders: [...world.orders], schema: world.schema });
      return { path };
    },
    async stopServices() {
      world.calls.push("stop");
      world.running = false;
    },
    async startServices() {
      world.calls.push("start");
      world.running = true;
    },
    async currentVersion() {
      return world.current;
    },
    async prepareVersion() {
      world.calls.push("prepare");
      if (faults.prepare) throw new Error("zip corrupto");
    },
    async switchCurrent(version) {
      assert.equal(world.running, false, "la junction solo cambia con servicios parados");
      world.calls.push(`switch:${version}`);
      world.current = version;
    },
    async migrate() {
      world.calls.push("migrate");
      world.schema = 2;
      if (faults.migrate) {
        world.orders.push(-1); // estado parcial corrupto
        throw new Error("migracion 0042 fallo");
      }
      return ["0042_nueva"];
    },
    async waitForHealth() {
      world.calls.push("health");
      if (faults.health) throw new Error("HEALTH_TIMEOUT");
    },
    async restoreBackup(path) {
      world.calls.push("restore");
      if (faults.restore) throw new Error("restore fallo");
      const snapshot = world.backups.get(path);
      assert.ok(snapshot);
      world.orders = [...snapshot.orders];
      world.schema = snapshot.schema;
    },
    logger: (message) => world.logs.push(message),
  };
}

test("actualizacion buena: nueva version activa, datos intactos, servicios arriba", async () => {
  const world = makeWorld();
  const result = await runUpdate("1.1.0", makePorts(world));
  assert.equal(result.status, "updated");
  assert.equal(world.current, "1.1.0");
  assert.deepEqual(world.orders, [1250, 9900]);
  assert.equal(world.running, true);
  assert.deepEqual(result.migrationsApplied, ["0042_nueva"]);
  assert.deepEqual(world.calls, ["backup", "stop", "prepare", "switch:1.1.0", "migrate", "start", "health"]);
});

test("migracion que falla: junction revertida, base restaurada, servicios arriba", async () => {
  const world = makeWorld();
  const result = await runUpdate("1.1.0", makePorts(world, { migrate: "fail-after-partial" }));
  assert.equal(result.status, "rolled_back");
  assert.equal(result.failedStep, "migrate");
  assert.equal(result.databaseRestored, true);
  assert.equal(world.current, "1.0.0");
  assert.deepEqual(world.orders, [1250, 9900]);
  assert.equal(world.schema, 1);
  assert.equal(world.running, true);
});

test("salud que falla: junction revertida, base restaurada, servicios arriba", async () => {
  const world = makeWorld();
  const result = await runUpdate("1.1.0", makePorts(world, { health: true }));
  assert.equal(result.status, "rolled_back");
  assert.equal(result.failedStep, "health");
  assert.equal(world.current, "1.0.0");
  assert.deepEqual(world.orders, [1250, 9900]);
  assert.equal(world.schema, 1);
  assert.equal(world.running, true);
  assert.deepEqual(world.calls.slice(-4), ["stop", "switch:1.0.0", "restore", "start"]);
});

test("respaldo que falla: aborta sin tocar servicios ni version", async () => {
  const world = makeWorld();
  const result = await runUpdate("1.1.0", makePorts(world, { backup: true }));
  assert.equal(result.status, "aborted");
  assert.deepEqual(world.calls, ["backup"]);
  assert.equal(world.running, true);
  assert.equal(world.current, "1.0.0");
  assert.ok(!(result.error ?? "").includes("hunter2"));
});

test("preparacion que falla: no se migro, no se restaura, datos intactos", async () => {
  const world = makeWorld();
  const result = await runUpdate("1.1.0", makePorts(world, { prepare: true }));
  assert.equal(result.status, "rolled_back");
  assert.equal(result.databaseRestored, false);
  assert.ok(!world.calls.includes("restore"));
  assert.equal(world.current, "1.0.0");
  assert.equal(world.running, true);
  assert.deepEqual(world.orders, [1250, 9900]);
});

test("rollback que falla se reporta y deja servicios parados", async () => {
  const world = makeWorld();
  const result = await runUpdate("1.1.0", makePorts(world, { health: true, restore: true }));
  assert.equal(result.status, "rollback_failed");
  assert.equal(result.servicesRunning, false);
  assert.equal(world.running, false);
  assert.equal(result.activeVersion, "1.0.0");
});

test("version invalida se rechaza", async () => {
  await assert.rejects(runUpdate("../evil", makePorts(makeWorld())), UpdateError);
  await assert.rejects(runUpdate("current", makePorts(makeWorld())), UpdateError);
});
