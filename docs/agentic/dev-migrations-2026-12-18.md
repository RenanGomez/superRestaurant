# Migraciones de desarrollo aplicadas — 2026-12-18: correcciones smoke 2026-12-15

Aplicación al Supabase de **desarrollo** `zwbyiefqeujstyzysydn` de las cuatro migraciones nuevas de la rama `fix/smoke-2026-12-15-notes`, con el protocolo de AGENTS §19.6. No se editó ninguna migración ya aplicada ni se tocó manualmente el historial.

## Migraciones

| Versión | Qué hace |
|---|---|
| `20261218000100_delivery_coverage_setting_and_settlement_search.sql` | Añade `app.branches.delivery_coverage_enabled boolean not null default true`, la tabla de auditoría `app.delivery_coverage_setting_events` (append-only, RLS forzada, sin grants de cliente) y las funciones `app_private.get_branch_delivery_coverage_enabled`, `read_delivery_coverage_setting` y `set_delivery_coverage_setting` (SECURITY DEFINER, EXECUTE solo `app_api`). Reemplaza `app_private.search_settlements` para búsqueda parcial por `strpos`, conservando firma y grants. |
| `20261218000200_customer_directory_segment_pages.sql` | Crea `app_private.list_customer_directory_segments(uuid, jsonb)` (SECURITY DEFINER, `search_path = ''`, EXECUTE solo `app_api`) para el directorio paginado 10/20/50 con segmentación de todo el historial. No crea tablas. |
| `20261218000300_pizza_specialty_implicit_extras.sql` | Reemplaza `app_private.build_pizza_halves_input_v2(uuid, uuid, text, jsonb)` para permitir extras cobrados en especialidades sin `customize_at_order` (solo se mantiene bloqueada la remoción de ingredientes de receta). Conserva firma y grants. |
| `20261218000400_menu_product_usage.sql` | Crea `app_private.menu_products_in_orders(uuid, uuid[])` (SECURITY DEFINER, `search_path = ''`, EXECUTE solo `app_api`) para bloquear la remoción definitiva de productos presentes en pedidos. No crea tablas. |

## Puertas ejecutadas (en orden)

1. **Preflight READ_ONLY:** `lastRemote=20261217000100`; `localMissingInRemote` solo `20260908000100` (histórica excluida a propósito) y `20261218000100..00000400` (las cuatro candidatas); `remoteMissingLocally` las cinco históricas `20260825..20260829`; resumen 15 policies / 70 tablas aseguradas / 166 funciones `SECURITY DEFINER`.
2. **Sondas rollback-only por candidata:** todas `status=ok` y sin persistir:
   - `20261218000100`: `statementCount=23`
   - `20261218000200`: `statementCount=5`
   - `20261218000300`: `statementCount=3`
   - `20261218000400`: `statementCount=5`
3. **Respaldo de rollback:** las definiciones previas de `search_settlements` y `build_pizza_halves_input_v2` permanecen íntegras en `supabase/migrations/20261121000100_delivery_zones_settlements.sql` y `20261120000100_pizza_model_v2.sql`. Los demás cambios son aditivos (columna con default, tabla nueva, funciones nuevas); no hay borrado de datos.
4. **Dry-run:** staging temporal con `supabase/config.toml`, las cinco migraciones históricas ADR ya aplicadas y el resto de `supabase/migrations` sin `20260908000100`; anunció **exactamente** las cuatro candidatas:
   `20261218000100`, `20261218000200`, `20261218000300`, `20261218000400`.
5. **Apply único en transacción:** `npx --yes supabase@2.118.0 db push --db-url … --skip-vault` (sin `--dry-run`) aplicó las cuatro migraciones, exit 0.
6. **Postcheck READ_ONLY:** `lastRemote=20261218000400`, `missingVersions=[]`, `duplicateVersions=[]`, `upToDate=true`; resumen 15 policies / 71 tablas aseguradas / 171 funciones `SECURITY DEFINER` (+1 tabla, +5 funciones; las dos funciones reemplazadas no alteran el conteo).
7. **Segundo dry-run:** `{"upToDate":true,"dryRun":true,"migrations":[],"seeds":[],"roles":[]}`. Staging temporal eliminado.

## Notas

- `20260908000100` sigue presente en local sin fila en el historial remoto (excluida del staging, como en cortes anteriores); no se tocó `supabase_migrations.schema_migrations`.
- Sin secretos en este informe: URL de conexión, contraseña y CA se usaron por nombre; la URL con `sslrootcert` solo se pasó al CLI en memoria.
- No se tocaron datos de negocio.
- Reiniciar la API local si está levantada para cargar los nuevos endpoints/contratos (`coverage-setting/read|set`, `segments-page`, `order-usage`).
