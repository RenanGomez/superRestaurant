# Migración de desarrollo aplicada — 2026-11-30b (Ola 10, corte 1: segmentos)

Aplicación al Supabase de **desarrollo** `zwbyiefqeujstyzysydn` de la única migración nueva del corte 1 de la
Ola 10, con el protocolo de AGENTS §19.6. No se editó ninguna migración ya aplicada ni el historial.

## Migración

| Versión | Qué hace |
|---|---|
| `20261201000100_customer_segments.sql` | Crea `app_private.list_customer_segments(uuid, jsonb)`: `SECURITY DEFINER`, `search_path = ''`, `EXECUTE` solo para `app_api`. Añade el índice parcial `order_fulfillment_snapshots_restaurant_customer_idx (restaurant_id, customer_id, branch_id, order_id)`. **Sin tablas, políticas ni datos.** |

## Puertas ejecutadas (en orden)

1. **Local desde cero:** `verify:branch-day-summary-schema:rollback` → `status=ok`, `+1` función
   (`163 → 164`, postcheck `163`), `local_cleanup stopped=true`; `customer_segments_invariants.sql` en verde.
2. **Preflight READ_ONLY:** `lastRemote=20261130000100`, `localMissingInRemote` solo `20260908000100` (excluida) y
   la nueva; `remoteMissingLocally` las cinco históricas `20260825..20260829`; 163 funciones `SECURITY DEFINER`.
3. **Sonda rollback-only:** `run-migration-rollback-probe` →
   `{"statementCount":6,"status":"ok"}`.
4. **Dry-run:** staging con `supabase/config.toml`, las cinco históricas como marcadores y el resto de
   `supabase/migrations` sin `20260908000100`; anunció **exactamente**
   `20261201000100_customer_segments.sql`.
5. **Apply único:** `supabase db push --db-url … --skip-vault` (CLI 2.118.0 vía `npx`) → aplicada, exit 0.
6. **Postcheck:** función e índice presentes; `prosecdef=true`, owner `postgres`, `proconfig={"search_path=\"\""}`;
   `app_api` con `EXECUTE`, `authenticated`/`anon`/`service_role` sin él; **una** fila de la versión;
   `max(version)=20261201000100`; historial **100** filas (antes 99).
7. **Segundo dry-run:** `{"upToDate":true,"migrations":[]}`. Staging borrado.

## Desviación

- **Sin respaldo `pg_dump`:** el motor de Docker Desktop no está corriendo y no hay `pg_dump` local. La migración es
  **aditiva** (una función y un índice parcial; ni tablas ni datos) y el preflight registró el estado previo
  (163 funciones). La reversa sería `DROP FUNCTION` y `DROP INDEX`.
- `20260908000100` sigue sin fila en el historial remoto con sus objetos existentes; se excluyó del staging y
  **no** se tocó `supabase_migrations.schema_migrations`.
- El CLI exigió la CA del proyecto en `NODE_EXTRA_CA_CERTS` además de `sslmode=verify-full`.
