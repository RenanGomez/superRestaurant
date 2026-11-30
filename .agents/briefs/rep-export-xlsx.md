# rep-export-xlsx — exportación XLSX del periodo
Agente: gemini · Nivel: B · Tiempo estimado: 40 min

## Objetivo
`GET /api/v1/reports/branch-range/export?format=xlsx` devuelve un XLSX real del mismo `BranchRangeSummaryV1` que el CSV, con importes enteros en centavos. El CSV no cambia.

## Archivos (solo estos)
- Nuevo: `apps/api/src/reports/export/xlsx.ts`
- Nuevo: `apps/api/src/reports/export/xlsx.test.ts`
- Editable: `apps/api/src/reports.controller.ts` (solo `exportRangeSummary` y el helper privado de exportación)
- Editable: `apps/api/package.json` (dependencias + una línea de test)
- Generado por pnpm: `pnpm-lock.yaml`

## Contexto exacto
`exportRangeSummary` hoy (líneas 81-110 del controller):
- Tiene `@Header("Content-Type", "text/csv; charset=utf-8")` en el método: **quítalo**; cada formato fija su tipo con `response.setHeader`.
- Rechaza todo lo que no sea `csv` con `BadRequestException({ code: "REPORT_EXPORT_FORMAT_REJECTED" })` (línea 89).
- Llama a `private exportCsv(...)` (líneas 112-141): `Promise.race` de 30 s con `REPORT_EXPORT_TIMEOUT`, `assertExportSize` (50 000 filas / 20 MB) y `Content-Disposition` con sello `toISOString().replace(/[-:]/gu,"").replace(/\.\d{3}Z$/u,"Z")`.
`rangeSummaryRows` en `apps/api/src/reports/export/csv.ts` (líneas 67-84) muestra qué datos trae el resumen. **No lo modifiques.**

## Cambio exacto
1. `xlsx.ts`: `export async function serializeRangeXlsx(summary: BranchRangeSummaryV1): Promise<Buffer>`.
   - Hojas en orden: `Resumen`, `Por día`, `Canales`, `Métodos`, `Turnos`, `Movimientos`.
   - Encabezado monetario literal `importe (centavos)` y columna `moneda` aparte; cada celda monetaria es un entero `number` (centavos), sin `numFmt` `#,##0` ni floats.
   - `Resumen`: ventas, propinas, propinas en efectivo, pagos, órdenes pagadas, importe de órdenes pagadas y ticket promedio (`""` si es `null`).
   - `Por día`: una fila por `summary.days` con fecha y las mismas columnas.
   - `Canales`/`Métodos`: una fila por día y fila de `salesByChannel`/`salesByMethod` con `paymentCount > 0`.
   - `Turnos`/`Movimientos`: las mismas filas `turno`/`movimiento` del CSV.
   - Más de 2 000 filas: `WorkbookWriter` en streaming; por debajo, `Workbook` en buffer.
2. `apps/api/package.json`: añade las tres dependencias de golpe porque package.json tiene un solo dueño:
   `pnpm --filter @super-restaurant/api add -E exceljs pdfkit` y `pnpm --filter @super-restaurant/api add -E -D @types/pdfkit`.
   Añade `node .test-dist/reports/export/xlsx.test.js` a la cadena del script `test`.
3. `reports.controller.ts`: `format` acepta `csv|xlsx`. Para xlsx carga el resumen con el mismo `race` y los mismos límites (extrae un helper privado si hace falta: **no dupliques el `setTimeout`**), llama a `serializeRangeXlsx`, fija `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` y `Content-Disposition: attachment; filename="range-summary_<branchId>_<from>_<to>_<sello>.xlsx"`. Formato desconocido sigue siendo 400 `REPORT_EXPORT_FORMAT_REJECTED`.
4. `xlsx.test.ts`: resumen de 2 días con importes distintos; escribe y **lee de vuelta con `exceljs`**; toda celda monetaria es entero; los totales de `Resumen` coinciden sin tolerancia con el bloque `rango` de `rangeSummaryRows` del mismo resumen.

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
- No commitees, no hagas push, no toques Supabase remoto ni migraciones. No toques `csv.ts` ni `range-export-button.tsx`.
- Sin dinero calculado en cliente y sin columnas que el contrato no trae.
- Si `pnpm` no resuelve, dilo y entrega el diff; el orquestador corre las puertas.

## Informe
`.agents/reports/rep-export-xlsx.md`, máximo 15 líneas con la salida real.
