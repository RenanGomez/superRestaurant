# M-21 — `resolveAddress` / `settlement_unknown` (2026-12-12)

- Unidad: M-21 (W2, nivel B) — `resolveAddress` no debe propagar un `settlementId` que el catálogo de la sucursal no confirme; debe responder `settlement_unknown`.
- Estado de partida: el cambio ya está en `main` desde `4d8d3639` (PR #11). Esta iteración solo verifica y cierra con evidencia, sin tocar producto.
- Código: `apps/api/src/delivery-zones.ts` — en `resolveAddress`, cuando llega `facts.settlementId` y no coincide con una fila confirmada del catálogo, devuelve `resolution(null, null, null, "settlement_unknown", facts.neighborhood ?? null)` (no hace eco del id del cliente).
- Prueba de contrato: `apps/api/src/delivery-zones.test.ts:463` — «matchAddress: a client-supplied settlementId the catalog cannot confirm is not echoed and reports settlement_unknown». También cubre el caso confirmado (línea 30/«a settlementId confirmed by the catalog still resolves…»).

## Comandos y resultado

Ejecutados en `apps/api` (Windows, Node 22.20.0, tsc del workspace):

```
node ../../node_modules/typescript/bin/tsc --project tsconfig.test.build.json
node .test-dist/delivery-zones.test.js
→ tests 44 · pass 44 · fail 0 (incluye #29 settlement_unknown y #38 HTTP contract 401/400/200/403/503)
```

```
node ../../node_modules/typescript/bin/tsc --noEmit --project tsconfig.json
→ typecheck OK (exit 0)

node ../../node_modules/eslint/bin/eslint.js --max-warnings=0 --config ../../eslint.config.mjs src/delivery-zones.ts src/delivery-zones.test.ts
→ lint OK (exit 0)
```

## Notas

- No se ejecutó HTTP contra un stack levantado en esta sesión; el contrato HTTP de `/delivery-zones/match` se cubre con el test #38 ya incluido en la misma suite y con `test:http:local`/CI documentados en la fila original. No se declara nada que no se haya corrido.
- Sin migraciones, sin credenciales, sin push.
