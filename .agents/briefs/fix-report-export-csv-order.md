# Brief fix-report-export-csv-order (nivel B, escritor: dsh)

Corriges un hallazgo **P1** de la revisión de par sobre tu propio trabajo. Trabajas en el repo del orquestador (rama `feat/o7-report-export-csv`), **no** en un worktree. **No hagas commit.** Alcance cerrado a dos archivos.

## Hallazgo (codex, `apps/api/src/reports/export/csv.ts:43`)

El contrato del plan (§2.1) lista las filas por secciones: **todas** las `turno`, después **todas** las `caja`, después **todos** los `movimiento`. Tu implementación las intercala (turno, caja, movimientos de esa caja, caja siguiente…), y la prueba reproduce el orden incorrecto.

## Archivos (solo estos)

1. `apps/api/src/reports/export/csv.ts`
2. `apps/api/src/reports/export/csv.test.ts`

## Cambio exacto

- `daySummaryRows` devuelve, en este orden: `turno` de todos los turnos → `caja` de todos los turnos y cajas → `movimiento` de todas las cajas. Conserva el orden relativo dentro de cada sección (turnos por `summary.shifts`, cajas por `shift.registers`, movimientos por `register.movements`).
- Mismas columnas y mismos valores que hoy; solo cambia el orden de salida.
- La prueba debe comparar el array **completo** incluyendo ahora un caso con **dos turnos** (el segundo con una caja y un movimiento) para que el agrupado quede demostrado; ajusta el caso existente y añade el nuevo.
- No cambies el serializador ni el resto del mapeo.

## Hecho cuando

```
pnpm --filter @super-restaurant/api exec tsc --project tsconfig.test.build.json
node .test-dist/reports/export/csv.test.js
```

Salida real esperada: todos los tests en verde (`fail 0`). Si `pnpm` no resuelve, dilo.

## Reglas

- No commit, no push, no Supabase.
- Informe en `.agents/reports/fix-report-export-csv-order.md`, máximo 10 líneas, con la salida real.
