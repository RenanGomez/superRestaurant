# OL-22h — P2 de #216 (sanitizePgError single-read & getter-safe)

**Estado:** DONE (rama `harness/OL-22g`).
**Cambios:** `sanitizePgError` lee `record.code` y `record.severity` una sola vez dentro de `try/catch` (retornando `undefined` si algún getter lanza), luego valida y asigna las constantes locales `code` y `severity`. Se añadieron dos pruebas en `migrate.test.ts`: getter que devuelve un valor válido en la primera lectura y un secreto en lecturas posteriores, y getter que lanza sin tapar el `MigrationError` original.
**Archivos:** `apps/local-host/src/migrate.ts`, `apps/local-host/src/migrate.test.ts`, `.agents/reports/OL-22h.md`.
**Verificación:** `pnpm test` en `apps/local-host` 37/37 pass; `pnpm lint` y `pnpm typecheck` sin errores (exit 0).

```text
$ pnpm test (apps/local-host)
1..37
# tests 37
# pass 37
# fail 0
# cancelled 0
# skipped 0
```

```text
$ pnpm lint (apps/local-host)
$ eslint --max-warnings=0 --config ../../eslint.config.mjs src
$ pnpm typecheck (apps/local-host)
$ tsc --noEmit --project tsconfig.json
```

**Riesgos/pendientes:** Ninguno dentro del alcance; solo se tocaron `apps/local-host/src/migrate.ts`, `apps/local-host/src/migrate.test.ts` y el informe `.agents/reports/OL-22h.md`.
