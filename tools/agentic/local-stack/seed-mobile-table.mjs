#!/usr/bin/env node
// Siembra una zona y una mesa en el stack local para la prueba móvil de M-42.
// Lee .harness/state/tmp/local-stack/stack.json (solo stack desechable).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const stack = JSON.parse(readFileSync(".harness/state/tmp/local-stack/stack.json", "utf8"));
const token = stack.tokens.manager;
const { restaurantId, branchId } = stack.fixtures;
const base = stack.apiBaseUrl ?? "http://127.0.0.1:3000";
const api = `${base.replace(/\/+$/u, "")}/api/v1`;
const now = new Date().toISOString();
const deviceId = randomUUID();

async function post(path, body) {
  const res = await fetch(`${api}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const zoneId = randomUUID();
const zone = await post("/dining/zones", {
  schemaVersion: 1, scope: { restaurantId, branchId }, zoneId,
  eventId: randomUUID(), idempotencyKey: randomUUID(), deviceId, occurredAt: now, name: "Salon M-42",
});
if (zone.status !== 201) throw new Error(`zona: ${zone.status} ${JSON.stringify(zone.body)}`);

const tableId = randomUUID();
const table = await post("/dining/tables", {
  schemaVersion: 1, scope: { restaurantId, branchId }, tableId, zoneId,
  eventId: randomUUID(), idempotencyKey: randomUUID(), deviceId: randomUUID(), occurredAt: now,
  name: "Mesa M-42", capacity: 4, shape: "round", layout: { x: 2, y: 3, width: 4, height: 4 },
});
if (table.status !== 201) throw new Error(`mesa: ${table.status} ${JSON.stringify(table.body)}`);
console.log(`zona ${zoneId} y mesa ${tableId} listas`);
