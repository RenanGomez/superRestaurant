# Migración de desarrollo aplicada — 2026-11-29 (Ola 8, corte 1: rango)

Aplicación al Supabase de **desarrollo** `zwbyiefqeujstyzysydn` de la única migración nueva del corte 1,
con el protocolo de AGENTS §19.6. No se editó ninguna migración ya aplicada ni el historial.

## Migración

| Versión | Qué hace |
|---|---|
| `20261129000100_branch_range_summary.sql` | Crea `app_private.read_branch_range_summary(uuid, jsonb)`: `SECURITY DEFINER`, `STABLE`, `search_path = ''`. Valida `from`/`to` (fechas reales, `from <= to`, máximo 31 días inclusivos), itera día a día llamando a `app_private.read_branch_day_summary` y devuelve `days[]` + `totals` sumados. `averageMinor` se calcula con la fórmula del día sobre `ordersPaidAmountMinor`. Sin `truncated`. Grants: `REVOKE` a `public/anon/authenticated/service_role/app_api` y `GRANT EXECUTE` solo a `app_api`. Solo añade una función; no toca tablas, políticas ni la función del día. |

## Puertas ejecutadas (en orden)

1. **Local desde cero:** `verify:branch-day-summary-schema:rollback` → `status=ok`, `priorMigrationsApplied=56`,
   96 funciones `SECURITY DEFINER` en la migración y 94 en el postcheck (`baseline + 2`), `local_cleanup
   stopped=true`; el archivo `branch_range_summary_invariants.sql` en verde.
2. **Preflight READ_ONLY:** candidata exacta `20261129000100` (más la excluida `20260908000100`).
3. **Sonda rollback-only:** `run-migration-rollback-probe supabase/migrations/20261129000100_…sql` →
   `{"statementCount":5,"status":"ok"}`.
4. **Respaldo:** `pg_dump --schema-only --no-owner --no-privileges` con `sslmode=verify-full` y la CA del
   proyecto, en contenedor `postgres:17` → **2 844 106 bytes, 130 `CREATE TABLE`**, exit 0 (fuera del repo,
   borrado tras el postcheck).
5. **Dry-run:** staging temporal con `supabase/config.toml`, cinco marcadores de las versiones históricas
   `20260825..20260829` y el resto de `supabase/migrations` sin `20260908000100`;
   `supabase db push --dry-run` anunció **exactamente** `20261129000100_branch_range_summary.sql`.
6. **Apply único:** `supabase db push --skip-vault` (CLI 2.118.0 vía `npx`) → aplicada, exit 0.
7. **Postcheck:** función presente, `prosecdef=true`, owner `postgres`, `proconfig={"search_path=\"\""}`;
   `app_api` con `EXECUTE` y `authenticated`/`anon`/`service_role` sin él; una sola fila para la versión;
   `max(version)=20261129000100`.
8. **Segundo dry-run:** `{"upToDate":true,"migrations":[]}`.

## Notas

- Staging: no hay proyecto de staging provisionado; el destino fue dev, como en los cortes anteriores.
- `20260908000100` sigue sin fila en el historial remoto (sus objetos existen); se excluyó del staging y
  **no** se tocó `supabase_migrations.schema_migrations`.
- El CLI exigió la CA del proyecto en `NODE_EXTRA_CA_CERTS` además de `sslmode=verify-full`.
- El respaldo y el staging se borraron después del segundo dry-run; no quedan artefactos en el repo.
