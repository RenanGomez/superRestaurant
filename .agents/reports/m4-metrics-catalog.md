# Informe m4-metrics-catalog — estado: ok
- Archivo creado: `docs/architecture/metrics-catalog.md` (39 líneas; sin cambios en código, migraciones ni contratos).
- Filas en la tabla: 15 (8 `implementada`, 4 `parcial`, 3 `no existe`).
- Huecos detectados (Ola 7): `sql-sales-gross-net-tax`, `sql-average-ticket`, `sql-refunds-and-cancellation-reasons`, `sql-historical-recipe-cost`, `sql-inventory-consumption-waste-report`.
- Fuentes verificadas (`git grep -n`):
  1. `supabase/migrations/20261007000700_cancellation_actor_and_summary.sql:117`: `create or replace function app_private.read_branch_day_summary(p_actor_id uuid, p_request jsonb)`
  2. `supabase/migrations/20261126001100_inventory_costing_api.sql:7,85,352`: `list_inventory_alerts`, `inventory_average_cost`, `read_inventory_product_margin`
  3. `packages/shared-types/src/reports.ts:9,46`: `BRANCH_DAY_SUMMARY_SCHEMA_VERSION = 1`, `readonly salesMinor: number`
- Verificación en worktree (`harness/m4-metrics-catalog`, sin commit ni push):
```text
$ git status --short
?? docs/architecture/metrics-catalog.md
$ git diff --stat
(vacío)
```
