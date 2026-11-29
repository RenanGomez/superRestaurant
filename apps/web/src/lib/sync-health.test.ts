import assert from "node:assert/strict";
import test from "node:test";

import { SYNC_FOLLOWER_NOTICE } from "./offline/runtime-sync-runner.js";
import { buildSyncHealth, type SyncHealthInput } from "./sync-health.js";
import { SYNC_MATRIX_MESSAGES } from "./sync-ui.js";

const BASE: SyncHealthInput = {
  followerNotice: null,
  lastConfirmedAt: "2026-11-29T18:05:00.000Z",
  online: true,
  pendingCount: 0,
  pendingReviewCount: 0,
};

test("outbox vacío: 0 pendientes y tono neutro", () => {
  const health = buildSyncHealth(BASE);
  assert.equal(health.headline, "0 pendientes");
  assert.equal(health.tone, "neutral");
  assert.match(health.detail, /Última confirmación: \d{2}:\d{2}\./u);
});

test("pendientes: cuenta real y tono de atención", () => {
  const health = buildSyncHealth({ ...BASE, pendingCount: 3 });
  assert.equal(health.headline, "3 pendientes");
  assert.equal(health.tone, "attention");
  assert.ok(health.detail.includes(SYNC_MATRIX_MESSAGES.pendingQueue(3)));
});

test("sin liderazgo: el motivo manda sobre el resto", () => {
  const health = buildSyncHealth({ ...BASE, followerNotice: SYNC_FOLLOWER_NOTICE, pendingCount: 2 });
  assert.equal(health.headline, "Esta pestaña no sincroniza");
  assert.equal(health.tone, "attention");
  assert.ok(health.detail.startsWith(SYNC_FOLLOWER_NOTICE));
  assert.ok(health.detail.includes(SYNC_MATRIX_MESSAGES.pendingQueue(2)));
});

test("sin conexión: lo dice y no oculta los pendientes", () => {
  const health = buildSyncHealth({ ...BASE, online: false, pendingCount: 4 });
  assert.equal(health.headline, "Sin conexión");
  assert.equal(health.tone, "offline");
  assert.ok(health.detail.includes(SYNC_MATRIX_MESSAGES.offlineSavedLocally));
  assert.ok(health.detail.includes(SYNC_MATRIX_MESSAGES.pendingQueue(4)));
});

test("sin confirmación: nunca inventa una fecha", () => {
  const health = buildSyncHealth({ ...BASE, lastConfirmedAt: null });
  assert.ok(health.detail.includes("Sin confirmaciones todavía"));
  assert.doesNotMatch(health.detail, /\d{2}:\d{2}/u);
});

test("revisiones pendientes: suben el tono sin inventar envíos", () => {
  const health = buildSyncHealth({ ...BASE, pendingReviewCount: 2 });
  assert.equal(health.headline, "0 pendientes");
  assert.equal(health.tone, "attention");
  assert.ok(health.detail.includes("Revisiones pendientes: 2"));
});
