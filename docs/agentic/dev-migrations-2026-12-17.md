# Migración de desarrollo aplicada - 2026-12-17: nombres de colonias en zonas de entrega

## Migración

- **Versión:** `20261217000100`
- **Archivo:** `supabase/migrations/20261217000100_delivery_zone_settlement_details.sql`
- **Cambio:** `create or replace function app_private.delivery_zone_to_jsonb(app.delivery_zones)` para añadir la clave aditiva `settlements` con el resumen legible de cada colonia (`settlementId`, `name`, `postalCode`, `settlementType`, `municipality`, `state`, `countryCode`). Conserva `settlementIds`, no crea tablas ni políticas ni cambia datos; el conteo de funciones `SECURITY DEFINER` queda igual (se reemplaza la existente).

## Procedimiento ejecutado (dev, `zwbyiefqeujstyzysydn`)

- **Preflight READ_ONLY:** `lastRemote` `20261202000100`; `localMissingInRemote` contenía solo `20260908000100` (histórico ya aplicado de otra forma, excluido) y `20261217000100` (candidata real); `remoteMissingLocally`: las cinco ADR históricas esperadas. Catálogo: 70 tablas aseguradas, 15 policies, 166 funciones `SECURITY DEFINER`.
- **Sonda rollback-only contra el remoto:** `{"stage":"migration_rollback_probe","statementCount":4,"status":"ok"}`.
- **Respaldo de rollback:** se guardó localmente la definición previa de `app_private.delivery_zone_to_jsonb` (fuera del repo, sin secretos); además la definición anterior permanece íntegra en `supabase/migrations/20261121000100_delivery_zones_settlements.sql`.
- **Apply único en transacción:** migración + inserción de historial `20261217000100` (`delivery_zone_settlement_details`) en `supabase_migrations.schema_migrations`; `{"applied":"20261217000100","insertedHistory":true}`.
- **Postcheck READ_ONLY:** `lastRemote` `20261217000100`, `missingVersions: []`, `duplicateVersions: []`, `upToDate: true`, catálogo 70/15/166; segundo preflight sin candidatas nuevas.
- **Verificación funcional:** `delivery_zone_to_jsonb` de una zona con 7 colonias devolvió `7` resúmenes y nombre `La Herradura` en el primer elemento.

## Notas

- Sin secretos en este informe: la URL de conexión, contraseña y CA se usaron por nombre y nunca se imprimieron.
- No se tocaron datos de negocio ni se editó una migración previamente aplicada.
- La API local debe reiniciarse para recoger el nuevo contrato de `@super-restaurant/shared-types` (incluye `settlements` opcional en `DeliveryZoneV1`).
