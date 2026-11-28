# rep-range-endpoint — ok
Cambios: `apps/api/src/reports.ts` (`rangeSummary` en puerto/adaptador/servicio + código `"range"`), `apps/api/src/reports.controller.ts` (`POST /reports/branch-range`, `GET /reports/branch-range/export`, helper `exportCsv` compartido), `apps/api/src/reports.range.test.ts`, `apps/api/package.json`.
Deuda: 504 `REPORT_EXPORT_TIMEOUT` en `GET /reports/branch-range/export` comparte `exportCsv` con el export diario y no tiene prueba unitaria propia de timer.
```
pnpm --filter @super-restaurant/shared-types run build   # exit 0
pnpm --filter @super-restaurant/domain run build         # exit 0
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json  # exit 0
node apps/api/.test-dist/reports.range.test.js           # tests 8, pass 8, fail 0
pnpm --filter @super-restaurant/api run typecheck        # exit 0
pnpm --filter @super-restaurant/api run lint             # exit 0 (0 warnings)
pnpm --filter @super-restaurant/api run build            # exit 0
pnpm --filter @super-restaurant/api run test             # exit 0 (todas las suites)
```
