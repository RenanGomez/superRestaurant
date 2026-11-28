# Brief rev-report-export-endpoint (revisión de par, solo lectura, escritor: gemini)

**No edites archivos. No hagas commit ni push.**

## Qué revisas

El diff de codex en la rama `harness/report-export-endpoint`:

```
git diff main...harness/report-export-endpoint -- apps/api/src
```

Contrato: `docs/plans/plan-2026-11-28-ola7-exportaciones.md` §2.2 y `.agents/briefs/report-export-endpoint.md`.

## Criterios

1. **P1 — autorización**: ¿el endpoint reutiliza `ReportsService.daySummary` (que autoriza `reports.read` en la sucursal exacta) o hay una ruta que esquiva esa validación? ¿Un `restaurantId` de query de otro restaurante se rechaza? ¿Se puede pedir una sucursal ajena sin 403?
2. **P1 — un día, una sucursal**: ¿un rango (`from`/`to`, `date=a,b`) o una fecha inválida devuelve 400 y no intenta exportar? ¿`format` distinto de `csv` se rechaza?
3. **P1 — importes**: ¿hay aritmética monetaria, `Number`, `toFixed`, `toLocaleString` o recálculo de totales en el endpoint? No debe haber ninguna: serializa lo que devuelve el servicio. ¿Se usa `daySummaryRows` del módulo del serializador en vez de duplicar el mapeo?
4. **P1 — límites**: 50 000 filas / 20 MB → 413 con `{ rows, maxRows }` y **sin** cuerpo parcial (no se debe haber escrito la respuesta antes de decidir); 30 s → 504. Verifica que el conteo de filas es de las filas reales del CSV.
5. **P1 — cabeceras**: `content-disposition: attachment; filename="day-summary_<branchId>_<date>_<YYYYMMDDTHHmmssZ>.csv"` exacto; `content-type: text/csv; charset=utf-8`; `Cache-Control: private, no-store`. Un día sin pagos no es 404.
6. **P2**: ¿el test del controlador podría pasar con un handler roto (p. ej. comparar solo el status)? ¿Cubre 403, 400 y el BOM?
7. **P3**: estilo, imports, coherencia con `reports.controller.ts`.

## Salida (`.agents/reports/rev-report-export-endpoint.md`, máximo 15 líneas)

```
VEREDICTO: APROBAR | RECHAZAR
P1 (<n>): <archivo:línea> — <qué> — <cómo corregirlo>
P2 (<n>): ...
P3 (<n>): ...
```
