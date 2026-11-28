# rep-range-summary - hecha (gemini, nivel A)

Contrato BranchRangeSummaryV1 + parseBranchRangeSummaryRequestV1/parseBranchRangeSummaryV1 en packages/shared-types/src/reports.ts (rango <=31 dias, dias consecutivos, totals exactos, averageMinor con la formula del dia en BigInt). Migracion 20261129000100_branch_range_summary.sql: itera pp_private.read_branch_day_summary, propaga denied/rejected/conflict, grants solo a app_api. Invariantes nuevos y verificador que aplica la migracion tras la del ticket (+2 funciones) y corre el archivo nuevo. Hook en ci.yml.

Puertas ejecutadas por el orquestador (no por el motor; pnpm del worktree no resolvio):
```
pnpm --filter @super-restaurant/shared-types run build   # exit=0
pnpm --filter @super-restaurant/shared-types run test    # exit=0 (49 tests + aserciones del rango)
pnpm --filter @super-restaurant/api run build/typecheck/lint  # exit=0
node apps/api/dist/operations/run-branch-day-summary-schema-verification.js --local-disposable-only
# {"stage":"branch_day_summary_rollback","status":"ok",... "securityDefinerFunctions":96 ...}
# {"stage":"local_cleanup","status":"ok","stopped":true}
```
Pendiente: revision cruzada (codex) y merge; migracion remota en el corte.