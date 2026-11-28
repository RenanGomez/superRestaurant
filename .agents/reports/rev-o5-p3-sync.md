VEREDICTO: APROBAR

- P3 `apps/api/src/sync/sync-rejection.test.ts:7-18`: prueba `classifyRejection` en unidad pero no `SyncMergeExecutor.execute()` con `restaurantId`/`branchId` mal formados (no bloqueante; sí falla si `INVALID_SCOPE` vuelve a `AUTH_REVOKED` o entra en `SYNC_REVOCATION_CODES`/`SYNC_RECOVERABLE_REJECTION_CODES`).
- Focos 1, 2 y 4 OK: `classifyRejection` solo cambia `INVALID_SCOPE` con ramas disjuntas; en `packages/sync-engine/src/engine.ts:1071-1145` `INVALID_SCOPE` no está en `REVOCATION_CODES` ni `RECOVERABLE_REJECTION_CODES` y cae a `transitionOutboxState(..., { type: "result", status: "rejected" })` con scope activo (sin `SCOPE_REVOKED`, reintento ni `manual_review`); JSDoc coherente (`apps/api/src/sync/sync-merge-executor.ts:28-29`).

Verificación:
```text
$ git diff --stat main...fix/o5-p3-invalid-scope
 apps/api/package.json                    |  2 +-
 apps/api/src/sync/sync-merge-executor.ts |  7 ++++---
 apps/api/src/sync/sync-rejection.test.ts | 18 ++++++++++++++++++
```

NO VERIFICADO: ejecución de `sync-rejection.test.ts` (revisión solo lectura; rama activa `feat/o6-rbac-compras-read`).
NO VERIFICADO: plantilla AGENTS.md §10 (§10 trata multi-restaurante/autorización, no plantilla de reporte).