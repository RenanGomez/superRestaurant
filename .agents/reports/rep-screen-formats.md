I'll start by reading the project's AGENTS.md and the files I need to modify.
Now I'll implement the helpers in `report-export.ts`.
Now the component with three independent buttons:
## Estado
done — tres botones CSV/Excel/PDF con estado independiente; puertas locales en 0.
## Qué hice
- `range-export-button.tsx`: grupo "Exportar periodo" con 3 botones `min-h-11`, foco visible, `busy`/`error`/`aria-busy` por formato.
- `report-export.ts`: `rangeExportUrl`, `RANGE_FORMAT_LABELS`, `rangeExportFilenameFallback` y `rangeExportErrorMessage` (400/413, 504, 401/403).
- `report-export.test.ts`: URL de los 3 formatos + escapado y mapeo de errores; `reports-day.spec.ts`: descarga `.csv/.xlsx/.pdf` y auditor de red/consola.
## Archivos tocados
4 del brief + `apps/web/src/app/api/reports/branch-range/export/route.ts` (extra necesario: fijaba `format: "csv"` y `accept: text/csv`; ahora reenvía/valida `csv|xlsx|pdf`).
## Verificación
```text
$ pnpm --filter @super-restaurant/web run test  -> exit 0
ℹ tests 8, ℹ pass 8, ℹ fail 0   (lib/report-export.test.js)
$ ... run typecheck -> 0 | run lint -> 0 | run e2e:typecheck -> 0
```
NO VERIFICADO: pasada E2E visual (requiere `E2E_VISUAL=1`, stack local y `pnpm e2e:auth`); la corre el orquestador. El spec fallará hasta que el API acepte `xlsx|pdf`.