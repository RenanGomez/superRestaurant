# Migración de desarrollo aplicada — 2026-11-30 (Ola 9, corte 1: dashboard)

Aplicación al Supabase de **desarrollo** `zwbyiefqeujstyzysydn` de la única migración nueva del corte 1 de la
Ola 9, con el protocolo de AGENTS §19.6. No se editó ninguna migración ya aplicada ni el historial.

## Migración

| Versión | Qué hace |
|---|---|
| `20261130000100_branch_operational_dashboard.sql` | Crea `app_private.read_branch_operational_dashboard(uuid, jsonb)` y `app_private.read_branch_kitchen_times(uuid, jsonb)`, ambas `SECURITY DEFINER`, `STABLE`, `search_path = ''`, con `EXECUTE` solo para `app_api`. Añade el índice de cobertura `app.kds_events_branch_received_idx (restaurant_id, branch_id, received_at) include (order_item_id, station_id, status)`. **Sin tablas, políticas ni datos**: es aditiva. |

## Puertas ejecutadas (en orden)

1. **Local desde cero:** `verify:branch-day-summary-schema:rollback` → `status=ok`, `priorMigrationsApplied=56`,
   `161` funciones `SECURITY DEFINER` antes y después de sumar las dos nuevas (`163`) y `161` en el postcheck,
   `local_cleanup stopped=true`; el archivo `branch_operational_dashboard_invariants.sql` en verde.
2. **Preflight READ_ONLY:** `lastRemote=20261129000100`, `localMissingInRemote` solo `20260908000100`,
   `remoteMissingLocally` las cinco versiones históricas `20260825..20260829`.
3. **Estado previo por catálogo:** `to_regprocedure` de las dos funciones y `to_regclass` del índice devolvieron
   `null`; historial con **98** filas.
4. **Sonda rollback-only:** `run-migration-rollback-probe` sobre la migración →
   `{"statementCount":11,"status":"ok"}`.
5. **Dry-run:** staging con `supabase/config.toml`, las cinco versiones históricas como marcadores y el resto de
   `supabase/migrations` sin `20260908000100`; anunció **exactamente**
   `20261130000100_branch_operational_dashboard.sql`.
6. **Apply único:** `supabase db push --db-url … --skip-vault` (CLI 2.118.0 vía `npx`) → aplicada, exit 0.
7. **Postcheck:** ambas funciones presentes, `prosecdef=true`, owner `postgres`, `proconfig={"search_path=\"\""}`;
   `app_api` con `EXECUTE`, `authenticated`/`anon`/`service_role` sin él; índice presente; **una** fila de la
   versión; `max(version)=20261130000100`; historial **99** filas.
8. **Segundo dry-run:** `{"upToDate":true,"migrations":[]}`. Staging borrado.

## Desviación

- **Sin respaldo `pg_dump`:** el motor de Docker Desktop no está corriendo y no hay `pg_dump` local. Se registró el
  estado previo por catálogo (funciones e índice inexistentes, historial de 98 filas) y se comprobó que la
  migración es **aditiva**: no altera tablas, políticas ni datos. La reversa sería `DROP FUNCTION` de las dos
  funciones y `DROP INDEX` del índice. La migración no se ha aplicado a producción.
- `20260908000100` sigue sin fila en el historial remoto con sus objetos existentes; se excluyó del staging y
  **no** se tocó `supabase_migrations.schema_migrations`.
- El CLI exigió la CA del proyecto en `NODE_EXTRA_CA_CERTS` además de `sslmode=verify-full`.
