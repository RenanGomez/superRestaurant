# Entrega — Cierre MVP 1.0 (2026-12-12)

Orquestador único: **DeepSeek V4.1 Flash 1017** (AGENTS §19.7). Sin push, sin migraciones remotas, sin credenciales.

## 1. Qué se pidió y qué se encontró

Emmanuel pidió ejecutar `PLAN_CIERRE_MVP_1.0.md`. Ese archivo **no existía** ni en el repo ni en Documentos/Desktop/Downloads (búsqueda recursiva). En su lugar había `docs/plans/mvp-cierre-2026-11-22.md` (definición del MVP, 75 % estimado) y el plan Operable local con criterios S1–S10.

Se creó `PLAN_CIERRE_MVP_1.0.md` como plan operativo vigente y `MVP_PROGRESS.html` como tablero standalone.

## 2. Entregables

| Entregable | Ruta | Estado |
|---|---|---|
| Plan de cierre | `PLAN_CIERRE_MVP_1.0.md` | entregado |
| Tablero standalone | `MVP_PROGRESS.html` | entregado; se regenera con `node tools/agentic/build-mvp-progress.mjs` |
| Datos del tablero | `docs/agentic/mvp-progress.json` | fuente de verdad del avance |
| Instrucciones | `AGENTS.md` §19.7 | entregado |
| Auditoría REVIEW | `docs/agentic/review-map-2026-12-12.md` | entregado (61 filas) |
| Evidencia de puertas | `docs/agentic/ol-evidence/gates-2026-12-12.md` | entregado |
| Smoke de la fecha | `docs/smoke/smoke-2026-12-12.html` | entregado |

## 3. Puertas

- **Typecheck:** 15/15, exit 0.
- **Lint:** 11/11, 35 s, exit 0 (el shim `pnpm→eslint` cuelga; se usó el binario directo y quedó en deuda P3).
- **Tests:** 15/15 paquetes verdes. El único fallo fue el timeout de 30 s de la prueba real de DPAPI bajo carga; aislada pasó en 1,3 s. Deuda P3.
- **Build:** 11/11 en CI (`Verify`, 3m19s), incluido el export Android en Linux. En local, 10/11; el export se atascó en Metro tras corregir `babel-preset-expo`.
- **pg-verify:** verde en CI (`PostgreSQL verification`, 2m26s): migraciones desde cero + invariantes.
- **Playwright smoke:** verde en CI (1m41s). **Compose smoke:** verde (3m31s).
- **PR #235:** 4/4 jobs verdes y fusionado en `main` como `e3af7520`.

## 4. Defectos reales corregidos

1. `apps/mobile/package.json`: faltaba `babel-preset-expo@57.0.11`, que `babel.config.js` exige por nombre. Sin él, `expo export` falla con `MODULE_NOT_FOUND`.
2. `tools/agentic/local-stack/start.mjs`: lanzaba la web con `pnpm exec next dev` y `shell: true`; en este Windows el shim no resolvía `next`, la web nunca arrancaba y el stack limpiaba Postgres/API/Auth. Ahora lanza `next` directamente con el Node actual.

## 5. Cierre documental

Diez filas pasaron a DONE con evidencia reproducible:

- registro de evidencia ya existente en `main`: `m1-k0b2-customer-open-captures`, `m1-pg-verify-clean`, `capture-halves-ids-projection`, `small-debts-20261006`, `migration-preflight-scripts`;
- respaldadas por CI: `tech-block-20261006`, `api-http-flow-iteration-2`, `api-http-postgres-tests`, `order-account-name`, `resolveAddress` (prueba de `settlement_unknown` en `delivery-zones.test.ts`).

## 6. Lo que falta y por qué

| Frente | Estado | Motivo |
|---|---|---|
| Journeys J1–J12 | pendiente | el smoke de rutas pasa en CI; falta correr los journeys con catálogo sembrado y sesión autenticada |
| J8 descuentos | deuda | no existe `orders.discount.apply`; implementarlo exige reglas de auditoría/RBAC y migración |
| Operable local S1–S10 | parcial | Ola 8: instalación limpia (S1), asistente (S3), E2E sobre el paquete (S4) y caos/restauración (S6–S8) siguen abiertos. Ruta y estado por criterio en `docs/agentic/s1-s10-evidence-2026-12-12.md` (M-34); ningún S se declara verde completo. |
| Mobile APK y túnel | parcial | falta workflow de release y emulador por quick tunnel |
| Lote H | abierto | PC real, teléfonos, impresora Bluetooth, firma de código y credenciales reales de Cloudflare |

## 7. Siguiente acción mínima

1. Terminar la corrida E2E de rutas y journeys y adjuntar la salida a `docs/agentic/ol-evidence/`.
2. Sembrar catálogo de prueba en el stack local (categoría/producto Pizza Personalizada, tamaño Grande, grupos Ingredientes y Orillas) para que J4–J7/J9–J12 dejen de saltarse.
3. Cerrar `pg-verify` y publicar el corte con CI verde.
