import assert from "node:assert/strict";
import test from "node:test";

import { resolveBackTarget, type TrailEntry } from "./back-target.js";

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

test("settings screens without history go back to Configuración", () => {
  for (const path of ["/app/sync", "/app/system-admin/restaurants"]) {
    assert.equal(resolveBackTarget(path, [entry("Sección", path)])?.entry.href, "/app/settings");
  }
  assert.equal(resolveBackTarget("/app/settings", [entry("Configuración", "/app/settings")])?.entry.href, "/app");
  assert.equal(resolveBackTarget("/app/sync", [customers, entry("Sincronización", "/app/sync")])?.entry, customers);
});
