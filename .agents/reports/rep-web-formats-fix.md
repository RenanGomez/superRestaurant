I'll start by reading the four files I'm allowed to modify.
Now I'll apply the three fixes.
Now the tests.
# rep-web-formats-fix — hecha
Cambios: guard `isRangeExportFormat` movido a `report-export.ts` sobre un `Set` cerrado (rechaza `toString|constructor|__proto__|CSV`); `parseExportFilename(disposition, fallback)` usa `rangeExportFilenameFallback(format)`; 400/413 se prefijan con la etiqueta del formato; `from/to` limpia errores sin tocar `busy`.
Archivos: `apps/web/src/lib/report-export.ts`, `apps/web/src/lib/report-export.test.ts`, `apps/web/src/app/api/reports/branch-range/export/route.ts`, `apps/web/src/app/app/reports/day/range-export-button.tsx`
Verificación:
```
$ pnpm --filter @super-restaurant/web run test
✔ isRangeExportFormat only accepts the three closed formats (0.386ms)
✔ rangeExportErrorMessage prefixes the format so two simultaneous limits differ (0.449ms)
ℹ tests 10 · ℹ pass 10 · ℹ fail 0
$ ... run typecheck     → $ tsc --noEmit --project tsconfig.json       EXIT=0
$ ... run lint          → $ eslint --max-warnings=0 --config ../../eslint.config.mjs src   EXIT=0
$ ... run e2e:typecheck → $ tsc --noEmit --project tsconfig.e2e.json   EXIT=0
```
Riesgos/pendientes: NO VERIFICADO: pasada E2E visual real (`E2E_VISUAL=1`) de las tres descargas y del respaldo de nombre contra el API real; no la ejecuté.
Notas: el efecto de limpieza solo anula `error`, conserva `busy` para no duplicar una descarga en vuelo; el prefijo no se aplicó a 401/403/504 por quedar fuera del brief.