## Estado
partial — orden por secciones corregido y pruebas 5/5 en verde; `tsc` sale con exit 2 por un TS2322 ajeno preexistente.

## Qué hice
- `daySummaryRows`: tres pasadas en orden todas `turno`, todas `caja`, todos `movimiento`; mismo mapeo y orden relativo.
- Prueba: caso "rich day" ahora con dos turnos (el segundo con una caja y un movimiento) comparando el array completo.

## Archivos tocados
- apps/api/src/reports/export/csv.ts — agrupado por sección.
- apps/api/src/reports/export/csv.test.ts — fixture del segundo turno y orden esperado.

## Verificación
- `pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json` (desde `apps/api`) → exit 2, error en archivo **no modificado** de otra tarea:
```
src/reports.export.test.ts(15,21): error TS2322: Type '{ restaurantId: string; branchId: string; }' is not assignable to type 'BranchScope'.
```
- `node .test-dist/reports/export/csv.test.js` (emitido en la misma corrida):
```
# tests 5
# pass 5
# fail 0
```
- `git diff --check -- apps/api/src/reports/export`: sin hallazgos.

## Riesgos / dudas
- El TS2322 de `src/reports.export.test.ts:15` (sin modificar por mí) impide el exit 0 de `tsc`; déjalo a la tarea que lo introdujo.

## Notas propuestas
- ninguna