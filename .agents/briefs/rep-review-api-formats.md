# rep-review-api-formats — revisión cruzada del API de exportación
Agente: gemini · Nivel: B · Solo lectura · Tiempo estimado: 15 min

## Objetivo
Revisar los cambios sin commitear del API (XLSX de gemini y PDF de dsh) y devolver veredicto y hallazgos. No escribas código ni commitees.

## Qué revisar
```powershell
git diff -- apps/api/src/reports.controller.ts apps/api/package.json apps/api/src/reports.range.test.ts
```
Lee además completos `apps/api/src/reports/export/xlsx.ts`, `apps/api/src/reports/export/pdf.ts` y sus tests, y `apps/api/src/reports/export/csv.ts` como referencia.

## Criterios (Ponytail: bugs, seguridad, carga real, tests, qué sobra)
- XLSX: importes enteros en centavos con `moneda` aparte; sin `numFmt` que aparente pesos; streaming por encima de 2 000 filas; 6 hojas; totales que coinciden con el CSV.
- PDF: `pdfkit` sin HTML ni navegador; portada con sucursal/rango/zona/fecha; una tabla por día; totales literales; páginas razonables para 31 días.
- Controller: `csv|xlsx|pdf` y 400 `REPORT_EXPORT_FORMAT_REJECTED` para lo demás; `Content-Type` y `Content-Disposition` por formato; el CSV y su `bom` no cambian; el error de formato se valida antes de tocar la base; límites 50 000 filas / 20 MB y timeout 30 s compartidos sin duplicar el `race`.
- Sin PII, sin dinero calculado en cliente, sin dependencias nuevas más allá de `exceljs`, `pdfkit` y `@types/pdfkit`.

## Salida
`.agents/reports/rep-review-api-formats.md`, máximo 15 líneas: veredicto APROBAR/CAMBIOS, hallazgos archivo:línea con P1/P2/P3, y qué no pudiste comprobar.

## Reglas
- Solo lectura. No toques archivos, no commitees, no hagas push.
- No inventes hallazgos.
