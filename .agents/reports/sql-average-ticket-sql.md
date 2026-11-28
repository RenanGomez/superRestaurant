Estoy esperando a que termine la instalación automática de `pnpm` y la verificación de `tsc --noEmit` en `@super-restaurant/api`.
`pnpm` ya terminó de instalar las dependencias en el worktree y ahora está corriendo `tsc --noEmit`; sigo esperando su resultado.
Estoy esperando el resultado de `tsc --noEmit` en `@super-restaurant/api`.
Estoy esperando el resultado de `verify:branch-day-summary-schema:rollback`.
# sql-average-ticket-sql — NO VERIFICADO (Docker / `.cache/postgres-local` ausente en worktree)

Informe guardado en [sql-average-ticket-sql.md](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/sql-average-ticket-sql/.agents/reports/sql-average-ticket-sql.md). Sin commits ni cambios fuera de los 3 archivos del brief:

- [20261128000100_branch_day_summary_average_ticket.sql](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/sql-average-ticket-sql/supabase/migrations/20261128000100_branch_day_summary_average_ticket.sql): migración aditiva con `create or replace function app_private.read_branch_day_summary(p_actor_id uuid, p_request jsonb)` copiada de `20261007000700_cancellation_actor_and_summary.sql:117-316` y único cambio en `ordersPaid.averageMinor` (división entera `bigint` con redondeo medio hacia arriba; `null` si `count = 0`).
- [run-branch-day-summary-schema-verification.ts](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/sql-average-ticket-sql/apps/api/src/operations/run-branch-day-summary-schema-verification.ts): aplica el cuerpo de `20261128000100_branch_day_summary_average_ticket.sql` tras `candidateSql` en la misma transacción rollback-only; falla cerrado con `LOCAL_AVERAGE_TICKET_MIGRATION_MISSING` si falta.
- [branch_day_summary_invariants.sql](file:///C:/Users/Emmanuel%20G/Documents/ChatGPT/superRestaurant/.harness/worktrees/sql-average-ticket-sql/supabase/tests/branch_day_summary_invariants.sql): alinea las aserciones existentes de `ordersPaid`/`cancellations` (`averageMinor`, `refundPendingMinor` y filas de `app.order_cancellations`) y agrega al final los 3 invariantes de `sql-average-ticket` (`100001/3 = 33334`, día vacío con `averageMinor = null` presente, y propiedad de redondeo).

```text
pnpm --filter @super-restaurant/api exec tsc --noEmit --project tsconfig.json -> exit 0
extractMigrationBody ok: 11551 26879
pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback -> exit 1
{"stage":"configuration","status":"failed","code":"LOCAL_BRANCH_DAY_SUMMARY_FAILED","message":"ENOENT: no such file or directory, lstat 'C:\\Users\\Emmanuel G\\Documents\\ChatGPT\\superRestaurant\\.harness\\worktrees\\sql-average-ticket-sql\\.cache'"}
```