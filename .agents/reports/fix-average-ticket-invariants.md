# Informe fix-average-ticket-invariants
Estado: ok
Cambios:
- `supabase/tests/branch_day_summary_invariants.sql`: restaurado a `main` y 3 comparaciones de `ordersPaid` cambiadas a `((result->'ordersPaid') - 'averageMinor')` (paréntesis necesarios por precedencia de `-` sobre `->` en PostgreSQL).
- `supabase/tests/branch_day_summary_average_ticket_invariants.sql`: nuevo archivo autocontenido (`pg_temp.at_*`) con las 3 comprobaciones (3 órdenes=`100001`→`33334`, día vacío→`averageMinor: null` con `count=0`, propiedad de redondeo en 3 días).
- `.github/workflows/ci.yml`: hook `run_invariant branch_day_summary_average_ticket_invariants.sql` tras `20261128000100_branch_day_summary_average_ticket.sql`.
- `apps/api/src/operations/run-branch-day-summary-schema-verification.ts`: corre `branch_day_summary_invariants.sql` tras `20261007000500` y `branch_day_summary_average_ticket_invariants.sql` + regresión tras `20261128000100`, todos con `SAVEPOINT`/`ROLLBACK TO SAVEPOINT`.
Verificación:
- `pnpm --filter @super-restaurant/api run verify:branch-day-summary-schema:rollback` → exit 0:
  `{"stage":"branch_day_summary_rollback","status":"ok","runId":"c24ce8354e2d4a949cd6d397a7fbecdd","priorMigrationsApplied":56,"baseline":{"securedTables":48,"policies":5,"securityDefinerFunctions":94},"migrated":{"securedTables":48,"policies":5,"securityDefinerFunctions":95},"postcheck":{"securedTables":48,"policies":5,"securityDefinerFunctions":94}}`
  `{"stage":"local_cleanup","status":"ok","stopped":true,"runId":"c24ce8354e2d4a949cd6d397a7fbecdd","marker":"LOCAL_BRANCH_DAY_SUMMARY_ONLY"}`
- `pnpm --filter @super-restaurant/api run typecheck` → exit 0 (`tsc --noEmit --project tsconfig.json`).
- `pnpm --filter @super-restaurant/api run lint` → exit 0 (`eslint --max-warnings=0 --config ../../eslint.config.mjs src`).
Restricciones respetadas: sin commit/push, sin tocar migración `20261128000100`, sin tocar `packages/shared-types`, `apps/web` ni Supabase remoto.
