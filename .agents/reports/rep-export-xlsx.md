# rep-export-xlsx — hecha
Estado: done — `GET /api/v1/reports/branch-range/export?format=xlsx` genera XLSX real en centavos enteros; CSV intacto; puertas en 0.
Cambios:
- `xlsx.ts`: `serializeRangeXlsx` y `countRangeXlsxRows` con 6 hojas (`Resumen`, `Por día`, `Canales`, `Métodos`, `Turnos`, `Movimientos`), encabezado `importe (centavos)` + `moneda` aparte, enteros puros y `WorkbookWriter` en streaming si supera 2 000 filas.
- `reports.controller.ts`: quita `@Header("Content-Type")` de `exportRangeSummary`, acepta `csv|xlsx`, comparte `loadWithExportTimeout` y `assertExportSize`, fija `Content-Type` y `Content-Disposition` por formato.
- `package.json` / `pnpm-lock.yaml`: instala `exceljs@4.4.0`, `pdfkit@0.21.0`, `@types/pdfkit@0.17.7` y agrega `xlsx.test.js` al script `test`.
- `xlsx.test.ts` y `reports.range.test.ts` (extra necesario: validaba rechazo de `xlsx`, metadata `@Header("Content-Type")` y retorno `string` estricto).
Verificación (Node v24.19.0 / pnpm 11.19.0):
- `pnpm --filter @super-restaurant/api run build` → exit 0 (`tsc --project tsconfig.build.json`)
- `pnpm --filter @super-restaurant/api run typecheck` → exit 0 (`tsc --noEmit --project tsconfig.json`)
- `pnpm --filter @super-restaurant/api run lint` → exit 0 (`eslint --max-warnings=0 --config ../../eslint.config.mjs src`)
- `pnpm --filter @super-restaurant/api run test` → exit 0 (`xlsx.test.js`: 3/3 pass — 6 hojas/centavos/match CSV, `averageMinor: null`, streaming >2000 filas; `reports.range.test.js`: CSV + XLSX + rechazo `xml` pass)
Riesgos/pendientes: Ninguno; `pdfkit` y `@types/pdfkit` ya quedaron listos para `rep-export-pdf`.
