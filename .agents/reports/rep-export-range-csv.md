# rep-export-range-csv - hecha (dsh, nivel B)

angeSummaryRows(summary) en pps/api/src/reports/export/csv.ts: cabecera de 8 columnas con echa primero, filas de cada dia en orden (secciones del dia con la fecha delante) y bloque final ango,totales. 	icket= vacio si verageMinor es null. daySummaryRows no cambia (7 columnas, sin fecha).

Puertas ejecutadas por el orquestador (el motor murio al verificar; pnpm del worktree no resolvio):
```
pnpm --filter @super-restaurant/shared-types run build                  # exit=0
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node apps/api/.test-dist/reports/export/csv.test.js                     # tests 13, pass 13, fail 0
pnpm --filter @super-restaurant/api run typecheck                       # exit=0
pnpm --filter @super-restaurant/api run lint                            # exit=0
```
Pendiente: revision cruzada y merge.