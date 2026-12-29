import assert from "node:assert/strict";
import test from "node:test";

import { pushTrailEntry, resolveBackTarget, type TrailEntry } from "./back-target.js";

function entry(label: string, href: string): TrailEntry {
  return { id: `root:${href}`, label, href, basePath: href.split("?")[0] ?? href };
}

const customers = entry("Clientes", "/app/customers");
const customer = entry("Denisse Gomez", "/app/customers?customerId=1");

test("goes back to the previous trail entry", () => {
  assert.deepEqual(resolveBackTarget("/app/customers", [customers, customer]), { entry: customers, index: 0 });
  const capture = entry("Nueva captura", "/app/capture");
  assert.deepEqual(resolveBackTarget("/app/capture", [customers, customer, capture]), { entry: customer, index: 1 });
});

test("a single entry goes to Inicio", () => {
  const target = resolveBackTarget("/app/customers", [customers]);
  assert.equal(target?.entry.label, "Inicio");
  assert.equal(target?.entry.href, "/app");
  assert.equal(target?.index, 0);
});

test("Inicio and unlabelled roots have no back target", () => {
  assert.equal(resolveBackTarget("/app", [entry("Inicio", "/app")]), undefined);
  assert.equal(resolveBackTarget("/app", [customers, entry("Inicio", "/app")]), undefined);
  assert.equal(resolveBackTarget("/app/unknown", [entry("Inicio", "/app/unknown")]), undefined);
  assert.equal(resolveBackTarget("/app/customers", []), undefined);
});

test("sync and system administration without history go back to the section that opens them", () => {
  for (const width of ["narrow", "wide"] as const) {
    assert.equal(resolveBackTarget("/app/sync", [entry("Sincronización", "/app/sync")], width)?.entry.href, "/app/settings/conexion");
    assert.equal(resolveBackTarget("/app/system-admin/restaurants", [entry("Administración", "/app/system-admin/restaurants")], width)?.entry.href, "/app/settings/sistema");
  }
  assert.equal(resolveBackTarget("/app/sync", [customers, entry("Sincronización", "/app/sync")])?.entry, customers);
});

test("sync opened from a section returns to that section", () => {
  const section = entry("Configuración", "/app/settings/conexion");
  assert.equal(resolveBackTarget("/app/sync", [section, entry("Sincronización", "/app/sync")], "wide")?.entry, section);
});

test("a section goes back to the list on narrow screens and out of Configuración on wide ones", () => {
  for (const section of ["general", "clientes", "entregas", "conexion", "cuenta", "sistema"]) {
    const trail = [entry("Configuración", `/app/settings/${section}`)];
    assert.equal(resolveBackTarget(`/app/settings/${section}`, trail, "narrow")?.entry.href, "/app/settings");
    assert.equal(resolveBackTarget(`/app/settings/${section}`, trail, "wide")?.entry.href, "/app");
  }
});

test("the settings index goes to Inicio", () => {
  for (const width of ["narrow", "wide"] as const) {
    assert.equal(resolveBackTarget("/app/settings", [entry("Configuración", "/app/settings")], width)?.entry.href, "/app");
  }
});

test("a section opened from another screen goes back to it", () => {
  const zones = entry("Zonas de entrega", "/app/delivery-zones");
  assert.equal(resolveBackTarget("/app/settings/entregas", [zones, entry("Configuración", "/app/settings/entregas")], "wide")?.entry, zones);
});

test("moving to a new screen stacks it", () => {
  const capture = entry("Nueva captura", "/app/capture");
  assert.deepEqual(pushTrailEntry([], customers), [customers]);
  assert.deepEqual(pushTrailEntry([customers, customer], capture), [customers, customer, capture]);
});

test("going round between two screens does not grow the trail", () => {
  const delivery = entry("Configuración", "/app/settings/entregas");
  const zones = entry("Zonas de entrega", "/app/delivery-zones");
  let trail: readonly TrailEntry[] = [delivery];
  for (let round = 0; round < 3; round += 1) {
    trail = pushTrailEntry(trail, zones);
    assert.deepEqual(trail, [delivery, zones]);
    trail = pushTrailEntry(trail, delivery);
    assert.deepEqual(trail, [delivery]);
  }
});

test("returning to an earlier screen keeps what came before it", () => {
  const home = entry("Mesas", "/app/tables");
  const delivery = entry("Configuración", "/app/settings/entregas");
  const zones = entry("Zonas de entrega", "/app/delivery-zones");
  assert.deepEqual(pushTrailEntry([home, delivery, zones], delivery), [home, delivery]);
});

test("returning to a record's screen goes back to its root, so «atrás» from the record is the list", () => {
  const tables = entry("Mesas", "/app/tables");
  const capture = entry("Nueva captura", "/app/capture");
  // The record is a child entry with the same base path as its list; the page adds it again once loaded.
  const trail = pushTrailEntry([tables, customers, customer, capture], customers);
  assert.deepEqual(trail, [tables, customers]);
  assert.equal(resolveBackTarget("/app/customers", [...trail, customer])?.entry, customers);
});
