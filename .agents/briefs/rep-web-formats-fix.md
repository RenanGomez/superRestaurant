# rep-web-formats-fix — correcciones de la revisión cruzada
Agente: dsh · Nivel: C · Tiempo estimado: 20 min · Solo los 4 archivos de abajo

## Objetivo
Cerrar los hallazgos de `rep-review-web-formats.md` sin ampliar el alcance: 1 P2 (guard de formato por prototipo) y 2 P3 (respaldo de nombre y alertas por formato).

## Archivos (solo estos)
- Editable: `apps/web/src/app/api/reports/branch-range/export/route.ts`
- Editable: `apps/web/src/app/app/reports/day/range-export-button.tsx`
- Editable: `apps/web/src/lib/report-export.ts`
- Editable: `apps/web/src/lib/report-export.test.ts`

## Cambio exacto
1. **P2, `route.ts`:** `value in FORMATS` acepta claves heredadas (`toString`, `constructor`, `__proto__`). Mueve el guard puro a `report-export.ts` (p. ej. `isRangeExportFormat(value: string): value is RangeExportFormat`) usando `Object.hasOwn(FORMATS, value)` o un `Set` cerrado, y úsalo en la ruta. Añade prueba en `report-export.test.ts` de que `toString`, `constructor`, `__proto__` y `"CSV"` devuelven `false`, y `csv|xlsx|pdf` `true`.
2. **P3, nombre de archivo:** `parseExportFilename` cae al respaldo del día (`day-summary.csv`) cuando hay `Content-Disposition` sin `filename`. Añade un parámetro opcional de respaldo (`parseExportFilename(disposition, fallback = EXPORT_FILENAME_FALLBACK)`) y en el botón pasa `rangeExportFilenameFallback(format)`. Prueba: disposición sin `filename` para `xlsx` da `range-summary.xlsx`.
3. **P3, alertas:** al cambiar `from`/`to` limpia los errores pendientes (los estados de error no deben sobrevivir a un periodo nuevo). En 400/413, precede el mensaje con la etiqueta del formato (`Excel: el periodo máximo…`) para que dos alertas simultáneas no se confundan. Prueba del texto en `report-export.test.ts`.

## Hecho cuando
```powershell
. .\tools\agentic\use-node24.ps1
pnpm --filter @super-restaurant/web run test
pnpm --filter @super-restaurant/web run typecheck
pnpm --filter @super-restaurant/web run lint
pnpm --filter @super-restaurant/web run e2e:typecheck
```
Todo en 0; pega la salida real.

## Reglas
- Aplica Ponytail: el cambio más pequeño correcto, reutiliza lo existente, sin recortar validación/errores/seguridad/tests.
- No commitees, no hagas push. No toques el API ni `page.tsx`.
- Sin `alert/confirm/prompt`, targets de 44 px.

## Informe
`.agents/reports/rep-web-formats-fix.md`, máximo 15 líneas.
