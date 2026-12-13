# M-61 — Smoke y tablero sin verdes sin evidencia (2026-12-12)

- **Unidad:** M-61 (W6, nivel D). Gate: «Sin estados verdes sin evidencia».
- **Método:** comprobación reproducible sobre `docs/agentic/mvp-progress.json` y regeneración del tablero y del smoke de la fecha. No se cambió código de producto.
- **Alcance de la comprobación:** cada item en estado `done` debe declarar `evidence` y cada ruta de archivo citada (excluyendo URLs) debe existir en el repositorio. No se re-ejecutan las suites: la evidencia de cada unidad es la que ya está registrada en su archivo y en el historial de Git.

## 1. Auditoría de evidencias

Script ejecutado: `node <temp>/evidence-audit.mjs` (misma lógica que `docs/agentic/ol-evidence/m61-evidence-audit-2026-12-12.json`; lee el JSON del tablero, separa `evidence` por `·`, quita paréntesis y `:línea`, y comprueba `existsSync` de rutas `docs/`, `apps/`, `supabase/`, `tools/`, `packages/`, `.harness/` y los archivos raíz citados).

Salida (guardada en `docs/agentic/ol-evidence/m61-evidence-audit-2026-12-12.json`):

```json
{
  "totalItems": 34,
  "done": 22,
  "pending": 8,
  "blocked": 4,
  "evidencePathsChecked": 47,
  "missing": []
}
```

- 22 items `done`, todos con `evidence`; **48 rutas comprobadas, 0 faltantes**.
- 4 `blocked` (M-10, M-11, M-22, M-23) y 8 `pending` (M-13, M-30, M-31, M-32, M-33, M-41, M-42, M-62) con motivo registrado en el tablero.

## 2. Coherencia TODO ↔ tablero

Comprobación programática de las filas de la sección «Cierre MVP 1.0» de `TODO.md` contra el JSON:

```text
todoMvpRows: 26 (W1–W6)
bad: []
```

Los 26 items de W1–W6 coinciden 1:1 en estado (`done` → `DONE`, `pending` → `PENDIENTE`, `blocked` → `BLOCKED`). Los 8 items de W0 no tienen fila individual: van resumidos en la cabecera de la sección, igual que en M-60.

## 3. Regeneración

```text
$ node tools/agentic/build-mvp-progress.mjs
MVP_PROGRESS.html generado (49%) — 22/34 items

$ node tools/agentic/build-smoke-html.mjs 2026-12-12
docs/smoke/smoke-2026-12-12.html generado (25436 bytes)

$ node tools/agentic/mvp-progress-status.mjs --json
{ "closed": 49, "built": 78, "finished": false,
  "counts": { "done": 22, "in_progress": 0, "pending": 8, "blocked": 4 } }
```

El smoke se actualizó con los cierres que faltaban (M-20/M-21/M-23a, M-34, M-52), los bloqueos vigentes (B-3 en journeys/stack, journeys desktop-only, paquete instalable/emulador, lote H) y la entrada de M-61. El tablero deja W6 con 2/3 items done (`built` 50) y sólo M-62 abierta en esa ola.

## 4. Standalone y limpieza

- `MVP_PROGRESS.html` y `docs/smoke/smoke-2026-12-12.html` no tienen `src="http…"`, `href="http…"`, `@import` ni `url(http…)`. Las URLs de `evidence` son texto informativo, no recursos cargados; ningún archivo necesita red para abrirse.
- `git diff --check` → sin errores (`diff-check-ok`).

## 5. Límites declarados

- La auditoría demuestra que **toda fila verde tiene una ruta de evidencia existente**; no demuestra que cada prueba se haya vuelto a correr en esta iteración. La corrida de cada unidad está anotada en su evidencia e historial.
- `mvp-progress-status.mjs` elige como «next» el primer `pending` del array (M-13), pero M-13 depende de M-10/M-11, que están `blocked` por entorno. La siguiente unidad realmente ejecutable es M-62.
- Sin migración, sin credenciales, sin datos reales, sin push.
