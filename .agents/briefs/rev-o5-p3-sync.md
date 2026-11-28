# Brief rev-o5-p3-sync (revisión de diff, gemini, solo lectura)

NO escribas código, NO commitees, NO hagas push, NO ejecutes PostgreSQL. Solo lees el diff y escribes tu informe.

## Qué revisar

PR #153, rama `fix/o5-p3-invalid-scope` sobre `main`:

```
git diff main...fix/o5-p3-invalid-scope
```

Tres archivos: `apps/api/src/sync/sync-merge-executor.ts`, `apps/api/src/sync/sync-rejection.test.ts` y la cadena de `test` de `apps/api/package.json`.

Contexto: un evento con `restaurantId`/`branchId` mal formado se rechazaba como `AUTH_REVOKED`, que es código de **revocación**: el motor del cliente revocaba el scope entero y mandaba los pagos pendientes a revisión manual. El cambio le da su propio código y lo deja como rechazo terminal de ese evento.

## Focos

1. `classifyRejection` cambia **solo** `INVALID_SCOPE` y deja intactos `AUTH_REVOKED`, `DEVICE_REVOKED`, `DEVICE_UNKNOWN` y `ACTOR_MISMATCH`. ¿El orden de las ramas es correcto?
2. En `packages/sync-engine/src/engine.ts` (léelo, no lo modifiques), líneas ~1071-1146: un resultado `rejected` cuyo `code` no está en `REVOCATION_CODES` ni en `RECOVERABLE_REJECTION_CODES` termina en `transitionOutboxState(..., { status: "rejected" })` con el scope activo. Confirma que es cierto para `INVALID_SCOPE` y señala si algún camino puede producir `SCOPE_REVOKED`, reintento infinito o `manual_review`.
3. ¿La prueba falla de verdad si alguien vuelve a mapear `INVALID_SCOPE` a `AUTH_REVOKED` o lo mete en alguna de las dos listas? ¿Falta algún caso?
4. ¿El comentario JSDoc del módulo quedó coherente con el código (nada de «stays on the revocation path»)?

## Reporte

Escribe el informe en `C:\Users\Emmanuel G\Documents\ChatGPT\superRestaurant\.agents\reports\rev-o5-p3-sync.md` (ruta absoluta), máximo 20 líneas:

1. `VEREDICTO: APROBAR` o `VEREDICTO: CAMBIOS`.
2. Hallazgos `P1`/`P2`/`P3` con `archivo:línea` y una frase de por qué.
3. Qué no pudiste verificar.
