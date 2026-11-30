# rep-export-pdf — exportación PDF del periodo
Agente: codex · Nivel: B · Tiempo estimado: 35 min · Depende de rep-export-xlsx

## Objetivo
`GET /api/v1/reports/branch-range/export?format=pdf` devuelve un PDF con portada y una tabla por día, con importes enteros en centavos. CSV y XLSX no cambian.

## Archivos (solo estos)
- Nuevo: `apps/api/src/reports/export/pdf.ts`
- Nuevo: `apps/api/src/reports/export/pdf.test.ts`
- Editable: `apps/api/src/reports.controller.ts` (solo la rama `format=pdf` de `exportRangeSummary`)
- Editable: `apps/api/package.json` (solo la línea de test; `pdfkit` y `@types/pdfkit` ya están instalados)

## Contexto exacto
`exportRangeSummary` ya acepta `csv` y `xlsx`: reutiliza el mismo helper que hace `Promise.race` de 30 s (`REPORT_EXPORT_TIMEOUT`), `assertExportSize` (50 000 filas / 20 MB) y el sello de nombre `new Date().toISOString().replace(/[-:]/gu,"").replace(/\.\d{3}Z$/u,"Z")`. `BranchRangeSummaryV1` trae `scope`, `from`, `to`, `timeZone`, `currency`, `totals` y `days[]`; cada día trae `date`, `totals`, `ordersPaid`, `cancellations`, `salesByChannel`, `salesByMethod`.

## Cambio exacto
1. `pdf.ts`: `export async function serializeRangePdf(summary: BranchRangeSummaryV1, options?: { readonly compress?: boolean }): Promise<Buffer>` con `pdfkit`.
   - Portada: sucursal (`summary.scope.branchId`), rango `from`–`to`, zona, moneda y fecha de generación.
   - Una tabla por día: ventas, propinas, pagos, órdenes pagadas y ticket promedio (`—` si `null`).
   - Bloque final con los totales del rango. Importes como entero en centavos con encabezado `importe (centavos)`.
   - Sin HTML ni navegador headless. `compress` por defecto `true`.
2. `reports.controller.ts`: `format=pdf` usa el mismo `race` y límites, fija `Content-Type: application/pdf` y `Content-Disposition: attachment; filename="range-summary_<branchId>_<from>_<to>_<sello>.pdf"`. Formato desconocido sigue 400 `REPORT_EXPORT_FORMAT_REJECTED`.
3. `pdf.test.ts`:
   - `{ compress: false }`: el buffer empieza por `%PDF-1.` y los totales aparecen literalmente (p. ej. `100001`).
   - 31 días: cuenta `/Type /Page` y exige `<= 40` páginas.
   - El texto incluye el rango y la zona horaria.
   - Añade `node .test-dist/reports/export/pdf.test.js` a la cadena del script `test`.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/api run build
pnpm --filter @super-restaurant/api run typecheck
pnpm --filter @super-restaurant/api run lint
pnpm --filter @super-restaurant/api run test
```
Todo en 0; pega en el informe la salida real de cada comando.

## Reglas
- Aplica Ponytail (AGENTS.md de DietrichGebert/ponytail): el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push, no toques Supabase remoto ni migraciones. No toques `csv.ts`, `xlsx.ts` ni la web.
- No añadas dependencias: `pdfkit` ya está.
- Si `pnpm` no resuelve, dilo y entrega el diff; el orquestador corre las puertas.

## Informe
`.agents/reports/rep-export-pdf.md`, máximo 15 líneas con la salida real.
