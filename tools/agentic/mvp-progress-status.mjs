#!/usr/bin/env node
// Estado del cierre MVP para el loop: qué falta, cuánto está cerrado y cuál es la siguiente unidad.
// Uso: node tools/agentic/mvp-progress-status.mjs [--json]
import { readFileSync } from "node:fs";

const data = JSON.parse(readFileSync("docs/agentic/mvp-progress.json", "utf8"));
const score = (s) => (s === "done" ? 1 : s === "in_progress" ? 0.5 : 0);
const waveScore = (w) =>
  w.items.length === 0 ? 0 : w.items.reduce((a, i) => a + score(i.status), 0) / w.items.length;
const totalWeight = data.waves.reduce((a, w) => a + (w.weight || 1), 0);
const closed = Math.round(
  (data.waves.reduce((a, w) => a + (w.weight || 1) * waveScore(w), 0) / totalWeight) * 100,
);
const built = Math.round(
  (data.waves.reduce((a, w) => a + (w.weight || 1) * ((w.built ?? 0) / 100), 0) / totalWeight) * 100,
);
const items = data.waves.flatMap((w) => w.items.map((i) => ({ ...i, wave: w.id })));
const open = items.filter((i) => i.status === "pending" || i.status === "in_progress");
const blocked = items.filter((i) => i.status === "blocked");
const blockedNonExternal = blocked.filter((i) => i.external !== true);
// El plan solo termina cuando no queda trabajo abierto y todo bloqueo es externo
// (hardware, credenciales reales, emulador). Un "blocked" sin esa marca NO cierra nada.
const finished = open.length === 0 && blockedNonExternal.length === 0;
const next = open[0] ?? blockedNonExternal[0] ?? null;

console.log(
  JSON.stringify(
    {
      closed,
      built,
      finished,
      next: next ? { id: next.id, title: next.title, wave: next.wave, status: next.status } : null,
      counts: {
        done: items.filter((i) => i.status === "done").length,
        in_progress: items.filter((i) => i.status === "in_progress").length,
        pending: items.filter((i) => i.status === "pending").length,
        blocked: blocked.length,
        blocked_non_external: blockedNonExternal.length,
      },
    },
    null,
    2,
  ),
);
