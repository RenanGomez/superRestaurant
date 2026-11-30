# dash-sync-health — tarjeta de salud de sync
Agente: dsh · Nivel: B · Tiempo estimado: 30 min

## Objetivo
Una lectura de cliente que reutiliza el estado de sync que ya existe (pendientes, revisiones, última confirmación y motivo de «no soy líder») y lo convierte en texto para la tarjeta del dashboard. **No añade endpoint, columna ni tabla.**

## Archivos (solo estos)
- Nuevo: `apps/web/src/lib/sync-health.ts`
- Nuevo: `apps/web/src/lib/sync-health.test.ts`
- Nuevo: `apps/web/src/components/sync-health-card.tsx`
- Editable: `apps/web/package.json` (solo añadir `node --import ./test/proxy-esm-loader.mjs .test-dist/lib/sync-health.test.js` a la cadena de `test`)

## Contexto exacto
- `apps/web/src/components/sync-status-bar.tsx` ya pinta `Pendientes: {counts.pendingCount}` y escucha el evento `WEB_SYNC_STATE_CHANGED_EVENT`; copia de ahí la fuente de conteos, no la reinventes.
- `apps/web/src/lib/offline/runtime-sync-runner.ts` exporta `getSyncFollowerNotice()` y las constantes `SYNC_FOLLOWER_NOTICE` y `SYNC_UNSUPPORTED_NOTICE` (motivo de «no soy líder»).
- `apps/web/src/lib/sync-ui.ts` tiene los mensajes canónicos de sincronización; reutiliza sus textos, no los dupliques.
- No toques `layout.tsx`, `sync-status-bar.tsx` ni el API: la tarjeta se montará en el dashboard en otra tarea.

## Cambio exacto
1. `sync-health.ts`: una función pura `buildSyncHealth(input)` que recibe `{ pendingCount, pendingReviewCount, lastConfirmedAt, followerNotice, online }` y devuelve `{ headline, detail, tone }`:
   - `pendingCount = 0` → «0 pendientes» y tono neutro.
   - `pendingCount > 0` → «N pendientes» y tono de atención.
   - `followerNotice` no nulo → ese motivo manda sobre el resto (es la razón por la que esta pestaña no envía).
   - sin conexión → lo dice sin ocultar los pendientes.
   - `lastConfirmedAt` nulo → «sin confirmaciones todavía», nunca una fecha inventada.
2. `sync-health-card.tsx`: componente cliente que obtiene el estado con la misma fuente que `SyncStatusBar` (evento + lectura del runtime) y pinta `headline`/`detail` con `role="status"`, `min-h-11` si hay acción y sin `alert/confirm/prompt`.
3. `sync-health.test.ts`: cubre outbox vacío, pendientes, sin liderazgo (el motivo gana), sin conexión y sin confirmación.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
```
Todo en 0; pega la salida real, incluida la línea de `sync-health.test.js`.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques el API ni `layout.tsx`.
- Sin fechas ni cálculos de negocio en el cliente más allá de formatear lo que ya llega.
- Si `pnpm` no resuelve, dilo y entrega el diff.

## Informe
`.agents/reports/dash-sync-health.md`, máximo 15 líneas.
