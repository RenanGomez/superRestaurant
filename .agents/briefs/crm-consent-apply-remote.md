# Brief — aplicar `crm-consent` al remoto (lo ejecuta Emmanuel)

Nivel A, migración `supabase/migrations/20261202000100_customer_consents.sql` (tabla + trigger + índice + dos
funciones). **Sin datos, sin políticas nuevas** salvo la tabla. PR #197.

## Estado previo verificado en local (2026-12-01)

- `verify:customer-consents-schema:rollback` → `status=ok`, `priorMigrationsApplied=96`,
  `baseline 69/15/164 → migrated 70/15/166 → postcheck 69/15/164`, `local_cleanup stopped=true`.
- Contrato y pruebas: `pnpm --filter @super-restaurant/shared-types test` verde (incluye hash de los tres textos).
- API `typecheck` y `lint` en 0; `ci.yml` en verde en el PR.

## Comandos exactos (mismo protocolo §19.6 que las migraciones anteriores)

1. **Preflight READ_ONLY** (sin escribir nada):
   `pnpm --filter @super-restaurant/api preflight:migrations`
   Esperado: `lastRemote` = la última aplicada antes de esta; `localMissingInRemote` solo la candidata.
2. **Respaldo schema-only** (si el runbook lo pide): `pg_dump --schema-only` a un archivo fuera del repo y verificar
   tamaño y número de `CREATE TABLE`; borrarlo tras el postcheck.
3. **Dry-run exacto**:
   `npx supabase db push --db-url <URL> --skip-vault --dry-run`
   Esperado: anuncia **exactamente** `20261202000100_customer_consents.sql` y nada más.
4. **Apply único** (solo si el dry-run coincide):
   `npx supabase db push --db-url <URL> --skip-vault`
   Esperado: exit 0; una sola fila de versión nueva.
5. **Postcheck**:
   `pnpm --filter @super-restaurant/api postcheck:migrations`
   Esperado: `lastRemote=20261202000100`; función `app_private.record_customer_consent` y
   `read_customer_consent_state` con `prosecdef=true`, `search_path=""`, owner `postgres`;
   `app_api` con `EXECUTE`; `authenticated`/`anon`/`service_role` sin ACL; tabla `app.customer_consents` existente y
   sin políticas.
6. **Segundo dry-run**: `{"upToDate":true,"migrations":[]}`.

## Si algo falla

No reintentes a ciegas: el `apply` es idempotente por versión, pero un postcheck incompleto se investiga leyendo el
estado real (no se edita una migración aplicada). Devuelve el resultado y el orquestador marca la tarea DONE o
BLOCKED con evidencia.
