# OL-22g — P2 de #211 (sanitizePgError)

**Estado:** DONE (worktree, commiteado en rama `harness/OL-22g`).
**Cambios:** `sanitizePgError` ahora valida `code` con `/^[0-9A-Z]{5}$/u` y `severity` contra `{ERROR,FATAL,PANIC,WARNING,NOTICE,DEBUG,INFO,LOG}`; valores no válidos se omiten. Se añadió prueba con códigos/severidades válidos y con contenido arbitrario (posible secreto), verificando descarte y conservación vía `error.cause` y ausencia de marcadores en `inspect(error)`.
**Archivos:** `apps/local-host/src/migrate.ts`, `apps/local-host/src/migrate.test.ts`, `.agents/reports/OL-22g.md`.
**Verificación:** `pnpm --filter @super-restaurant/local-host test` → 35/35 pass, 0 fail. `lint` y `typecheck` del paquete → sin salida (éxito, exit 0).
**Riesgos/pendientes:** Ninguno dentro del alcance. No se tocó nada fuera de los dos archivos del brief.
