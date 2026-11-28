# Brief o5-p3-invalid-scope (nivel B, escritor: codex)

Trabajas en un worktree (rama `harness/o5-p3-invalid-scope`). No hagas commit ni push. No toques Supabase.

## Objetivo

Cerrar la deuda P3 de `docs/agentic/debt.md`: un evento con `restaurantId`/`branchId` mal formado se rechaza hoy como `AUTH_REVOKED` (`apps/api/src/sync/sync-merge-executor.ts:52` vía `classifyRejection("INVALID_SCOPE")`), y `AUTH_REVOKED` es código de **revocación**: el motor del cliente revoca el scope entero y manda los pagos pendientes a revisión manual por un evento mal formado. Debe viajar con su propio código y ser **rechazo terminal de ese evento**, no del dispositivo.

## Hecho verificado antes de tocar nada

- `classifyRejection` (líneas 31–34) mapea todo lo que no sea `DEVICE_UNKNOWN`/`ACTOR_MISMATCH`/`DEVICE_REVOKED` a `AUTH_REVOKED`.
- En `packages/sync-engine/src/engine.ts:1133-1146` un resultado `rejected` cuyo `code` **no** está en `SYNC_REVOCATION_CODES` ni en `SYNC_RECOVERABLE_REJECTION_CODES` se aplica con `transitionOutboxState(..., { status: "rejected" })`: el evento queda rechazado y el scope sigue activo. Eso es exactamente lo que queremos para scope inválido.
- `SyncEventResultV1.code` es `string | null` (`packages/shared-types/src/sync.ts:220`), no una unión cerrada: no hay que tocar `shared-types`.

## Cambio exacto

Solo en `apps/api/src/sync/sync-merge-executor.ts`:

1. `type RejectionCode` pasa a incluir `"INVALID_SCOPE"`.
2. `classifyRejection` devuelve `{ code: "INVALID_SCOPE", reason }` cuando `reason === "INVALID_SCOPE"`, antes de la rama de revocación. El resto del mapeo no cambia.
3. Actualiza el comentario JSDoc de las líneas 21–30: `INVALID_SCOPE` ya **no** viaja como revocación; es rechazo terminal del evento (el scope del cliente se queda activo) porque un scope mal formado no dice nada de las credenciales ni del dispositivo. Deja claro que los códigos de revocación siguen siendo solo `AUTH_REVOKED`/`DEVICE_REVOKED`.

No cambies nada más del ejecutor (ni el orden de las comprobaciones ni el ledger). No añadas `INVALID_SCOPE` a `SYNC_RECOVERABLE_REJECTION_CODES`.

## Prueba

Archivo nuevo `apps/api/src/sync/sync-rejection.test.ts` con `node:test` + `node:assert/strict`, importando `classifyRejection` de `./sync-merge-executor.js`. Casos:

- `classifyRejection("INVALID_SCOPE")` → `{ code: "INVALID_SCOPE", reason: "INVALID_SCOPE" }`;
- `AUTH_REVOKED` → `code: "AUTH_REVOKED"`; `DEVICE_REVOKED` → `DEVICE_REVOKED`; `DEVICE_UNKNOWN` → `DEVICE_UNKNOWN`; `ACTOR_MISMATCH` → `ACTOR_MISMATCH` (que el arreglo no cambie los otros cuatro);
- el código resultante de `INVALID_SCOPE` **no** está en `SYNC_REVOCATION_CODES` ni en `SYNC_RECOVERABLE_REJECTION_CODES` (importa ambas de `@super-restaurant/shared-types`): eso es lo que prueba que es rechazo por evento, ni revocación ni reintento.

Registra el test en la cadena del script `test` de `apps/api/package.json` justo después de `node .test-dist/sync/sync-result.test.js`.

## Hecho cuando

```
pnpm --filter @super-restaurant/shared-types run build
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
node apps/api/.test-dist/sync/sync-rejection.test.js   (o pnpm --filter @super-restaurant/api run test)
```

Si `pnpm` no resuelve en tu worktree por falta de `node_modules`, dilo con el error literal y entrega el diff; el orquestador corre las puertas. Pega la salida real.

## Informe

En `agents_out/reports/o5-p3-invalid-scope.md` (el harness lo mueve a `.agents/reports/`). Máximo 15 líneas: cambio, prueba, salida real, desviaciones.
